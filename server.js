require('dotenv').config();

const crypto = require('crypto');
const express = require('express');
const compression = require('compression');
const { webAssets } = require('./lib/web-assets');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { pool } = require('./lib/db');
const { createStoreContact, normalizeWhatsapp } = require('./lib/store-contact');
const storeContact = createStoreContact(pool, process.env.STORE_WHATSAPP);
const images = require('./lib/image-storage').createImageStorage(process.env);
const { normalizeProductImage, productImageError } = require('./lib/product-image');
const { sendRecoveryCode } = require('./lib/email');

if (!process.env.DATABASE_URL) {
  console.error('Falta DATABASE_URL. Copiá .env.example a .env y completá las variables.');
  process.exit(1);
}
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 24) {
  console.error('SESSION_SECRET debe existir y tener al menos 24 caracteres.');
  process.exit(1);
}

const app = express();
const isProduction = process.env.NODE_ENV === 'production';
const assets = webAssets(isProduction);
// A local cloudflared tunnel terminates HTTPS before forwarding over loopback.
// Trust only the local proxy in development, never arbitrary remote headers.
app.set('trust proxy', isProduction ? 1 : 'loopback');
app.disable('x-powered-by');

app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      connectSrc: ["'self'"],
      fontSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  }
}));
app.use(compression({ threshold: 1024 }));
images.install(app);
// Static assets and the home page never need a database/session round trip.
assets.install(app);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.body != null && (typeof req.body !== 'object' || Array.isArray(req.body))) {
    return res.status(400).json({ error: 'La solicitud no es válida.' });
  }
  req.body ??= {};
  next();
});

// Public contact must remain available even when catalog/session storage is down.
app.get('/api/contact', async (_req, res) => {
  const whatsapp = await storeContact.get({ allowFallback: true });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ whatsapp });
});

app.use('/api', verifySameOrigin);
app.use('/api', session({
  store: new PgSession({ pool, tableName: 'user_sessions', createTableIfMissing: true }),
  name: 'pa.sid',
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction ? true : 'auto',
    maxAge: 1000 * 60 * 60 * 24 * 7
  }
}));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });
const recoveryLimiter = rateLimit({ windowMs: 30 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false });
const orderLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 40, standardHeaders: 'draft-8', legacyHeaders: false });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!/^image\/(png|webp)$/.test(file.mimetype)) return cb(productImageError('Subí una imagen PNG o WebP con el fondo transparente.'));
    cb(null, true);
  }
});

function normalizeEmail(value) { return String(value || '').trim().toLowerCase(); }
function normalizeDni(value) { return String(value || '').replace(/\D/g, ''); }
function normalizePhone(value) { return String(value || '').replace(/[^0-9+]/g, '').slice(0, 30); }
function clampInt(value, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}
function recordId(value) {
  const id = Number(value);
  if (!/^[1-9]\d*$/.test(String(value)) || !Number.isSafeInteger(id)) {
    const error = new Error('Identificador inválido.');
    error.status = 400;
    throw error;
  }
  return id;
}
async function discardUploadedImage(publicId) {
  if (!publicId) return;
  try { await images.destroy(publicId); }
  catch { console.warn('No se pudo limpiar una imagen que no llegó a guardarse.'); }
}
function cleanText(value, max = 200) { return String(value || '').trim().slice(0, max); }
function publicUser(row) {
  if (!row) return null;
  return { id: String(row.id), role: row.role, name: row.name, email: row.email || '', dni: row.dni || '', phone: row.phone || '' };
}
function productImage(row) {
  return assets.url(images.deliveryUrl(row.image_url, row.image_public_id) || '/img/logo-ayacucho.png');
}
function requireAuth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Necesitás iniciar sesión.' });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.session.user || req.session.user.role !== 'superadmin') return res.status(403).json({ error: 'Acceso exclusivo del dueño.' });
  next();
}
function verifySameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next();
  const expected = `${req.protocol}://${req.get('host')}`;
  if (origin !== expected) return res.status(403).json({ error: 'Origen no permitido.' });
  next();
}
// Revalidate persisted sessions so disabled accounts lose access immediately.
app.use('/api', async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.session.user) {
      const result = await pool.query('SELECT id,role,name,email,dni,phone FROM users WHERE id=$1 AND active=TRUE', [req.session.user.id]);
      req.session.user = publicUser(result.rows[0]);
    }
    next();
  } catch (error) { next(error); }
});

function storeMeta() {
  return {
    name: 'Pañales Ayacucho',
    descriptor: 'pañales & cuidado',
    announcement: 'Todo para su cuidado, en un solo lugar',
    heroEyebrow: 'BIENESTAR Y CUIDADO PARA ADULTOS',
    heroTitle: 'Comodidad y cuidado.\nTodos los días.',
    heroText: 'Pañales para adultos y productos de higiene para vivir cada día con comodidad y confianza.',
    heroImage: assets.url('/img/adultos-mayores.jpg'),
    currency: 'ARS',
    locale: 'es-AR',
    deliveryText: 'El pago y la entrega se coordinan directamente por WhatsApp.',
    colors: { primary: '#184f82', accent: '#d9efff', background: '#f7fafc' }
  };
}

const orderMoneyFormatter = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });

async function catalogFor(req) {
  const wholesale = req.session.user?.role === 'wholesale';
  const result = await pool.query(`
    SELECT p.id,p.name,p.detail,p.price,p.wholesale_price,p.wholesale_min,p.stock,p.badge,p.image_url,p.image_public_id,p.color,
           COALESCE(c.name,'General') AS category
    FROM products p
    LEFT JOIN categories c ON c.id=p.category_id
    WHERE p.active=TRUE
    ORDER BY p.created_at DESC, p.id DESC
  `);
  return result.rows.map((p) => ({
    id: String(p.id), name: p.name, detail: p.detail, category: p.category,
    price: wholesale ? Number(p.wholesale_price) : Number(p.price),
    retailPrice: wholesale ? Number(p.price) : undefined,
    minQty: wholesale ? Number(p.wholesale_min) : 1,
    stock: Number(p.stock), badge: p.badge, image: productImage(p), color: p.color,
    wholesale
  }));
}

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

app.get('/api/store', async (req, res, next) => {
  try {
    const [products, categoriesResult, contactResult] = await Promise.all([
      catalogFor(req),
      pool.query(`SELECT name FROM categories WHERE active=TRUE ORDER BY sort_order,id`),
      pool.query("SELECT key,value FROM settings WHERE key IN ('whatsapp','instagram','email')")
    ]);
    const contact = { whatsapp: process.env.STORE_WHATSAPP || '', instagram: process.env.STORE_INSTAGRAM || '', email: process.env.STORE_EMAIL || '', ...Object.fromEntries(contactResult.rows.map(row => [row.key, row.value])) };
    contact.whatsapp = storeContact.fromRows(contactResult.rows);
    res.json({
      store: { ...storeMeta(), contact },
      session: req.session.user || null,
      categories: ['Todos', ...categoriesResult.rows.map((r) => r.name)],
      products
    });
  } catch (error) { next(error); }
});

app.get('/api/session', (req, res) => res.json({ user: req.session.user || null }));

app.post('/api/auth/register', authLimiter, async (req, res, next) => {
  try {
    const name = cleanText(req.body.name, 100);
    const email = normalizeEmail(req.body.email);
    const phone = normalizePhone(req.body.phone);
    const password = String(req.body.password || '');
    if (name.length < 2 || !email.includes('@') || password.length < 8) {
      return res.status(400).json({ error: 'Completá los datos correctamente. La contraseña debe tener al menos 8 caracteres.' });
    }
    const exists = await pool.query('SELECT id FROM users WHERE LOWER(email)=LOWER($1) LIMIT 1', [email]);
    if (exists.rowCount) return res.status(409).json({ error: 'Ya existe una cuenta con ese correo.' });
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query(`INSERT INTO users(role,name,email,phone,password_hash) VALUES('retail',$1,$2,$3,$4) RETURNING *`, [name, email, phone, hash]);
    const newUser = publicUser(result.rows[0]);
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.user = newUser;
      res.status(201).json({ user: newUser });
    });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Ya existe una cuenta con ese correo.' });
    next(error);
  }
});

app.post('/api/auth/login', authLimiter, async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body.email);
    const password = String(req.body.password || '');
    const result = await pool.query('SELECT * FROM users WHERE LOWER(email)=LOWER($1) AND active=TRUE LIMIT 1', [email]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
    if (user.role === 'wholesale') return res.status(403).json({ error: 'Esta cuenta es mayorista. Usá “Soy mayorista”.' });
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.user = publicUser(user);
      res.json({ user: req.session.user });
    });
  } catch (error) { next(error); }
});

app.post('/api/auth/wholesale-login', authLimiter, async (req, res, next) => {
  try {
    const dni = normalizeDni(req.body.dni);
    const password = String(req.body.password || '');
    const result = await pool.query(`SELECT * FROM users WHERE dni=$1 AND role='wholesale' AND active=TRUE LIMIT 1`, [dni]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: 'DNI o contraseña incorrectos.' });
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.user = publicUser(user);
      res.json({ user: req.session.user });
    });
  } catch (error) { next(error); }
});

app.post('/api/auth/logout', (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie('pa.sid');
    res.json({ ok: true });
  });
});

app.post('/api/auth/recovery/request', recoveryLimiter, async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body.email);
    const result = await pool.query('SELECT id,name,email FROM users WHERE LOWER(email)=LOWER($1) AND active=TRUE LIMIT 1', [email]);
    if (result.rowCount) {
      const user = result.rows[0];
      const code = String(crypto.randomInt(100000, 1000000));
      const pepper = process.env.RECOVERY_PEPPER || process.env.SESSION_SECRET;
      const hash = crypto.createHash('sha256').update(`${code}:${pepper}`).digest('hex');
      await pool.query('DELETE FROM recovery_codes WHERE user_id=$1 OR expires_at < NOW()', [user.id]);
      await pool.query(`INSERT INTO recovery_codes(user_id,code_hash,expires_at) VALUES($1,$2,NOW()+INTERVAL '15 minutes')`, [user.id, hash]);
      await sendRecoveryCode({ to: user.email, name: user.name, code });
    }
    res.json({ ok: true, message: 'Si el correo pertenece a una cuenta activa, vas a recibir un código.' });
  } catch (error) { next(error); }
});

app.post('/api/auth/recovery/verify', recoveryLimiter, async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body.email);
    const code = String(req.body.code || '').replace(/\D/g, '');
    const password = String(req.body.password || '');
    if (code.length !== 6 || password.length < 8) return res.status(400).json({ error: 'Código inválido o contraseña demasiado corta.' });
    const userResult = await pool.query('SELECT id FROM users WHERE LOWER(email)=LOWER($1) AND active=TRUE LIMIT 1', [email]);
    const user = userResult.rows[0];
    if (!user) return res.status(400).json({ error: 'Código inválido o vencido.' });
    const pepper = process.env.RECOVERY_PEPPER || process.env.SESSION_SECRET;
    const hash = crypto.createHash('sha256').update(`${code}:${pepper}`).digest('hex');
    const codeResult = await pool.query(`SELECT id FROM recovery_codes WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL AND expires_at>NOW() ORDER BY created_at DESC LIMIT 1`, [user.id, hash]);
    if (!codeResult.rowCount) return res.status(400).json({ error: 'Código inválido o vencido.' });
    const passwordHash = await bcrypt.hash(password, 12);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const claimed = await client.query('UPDATE recovery_codes SET used_at=NOW() WHERE id=$1 AND used_at IS NULL AND expires_at>NOW() RETURNING id', [codeResult.rows[0].id]);
      if (!claimed.rowCount) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Código inválido o vencido.' });
      }
      await client.query('UPDATE users SET password_hash=$1,updated_at=NOW() WHERE id=$2', [passwordHash, user.id]);
      await client.query("DELETE FROM user_sessions WHERE sess->'user'->>'id'=$1", [String(user.id)]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.post('/api/orders/whatsapp', orderLimiter, async (req, res, next) => {
  try {
    const customerName = typeof req.body.customerName === 'string' ? req.body.customerName.replace(/\s+/g, ' ').trim() : '';
    if (customerName.length < 2 || customerName.length > 100) {
      return res.status(400).json({ error: 'Ingresá un nombre para el pedido, de entre 2 y 100 caracteres.' });
    }
    const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
    if (rawItems.some((item) => !item || !/^[1-9]\d*$/.test(String(item.id)) || !Number.isSafeInteger(Number(item.id)) || !Number.isInteger(item.qty) || item.qty < 1 || item.qty > 999)) {
      return res.status(400).json({ error: 'El pedido contiene productos o cantidades inválidas.' });
    }
    const requested = rawItems
      .map((item) => ({ id: String(item.id || ''), qty: clampInt(item.qty, 0, 999) }))
      .filter((item) => item.id && item.qty > 0);
    if (!requested.length) return res.status(400).json({ error: 'El carrito está vacío.' });
    if (new Set(requested.map((item) => item.id)).size !== requested.length) {
      return res.status(400).json({ error: 'Cada producto debe aparecer una sola vez en el pedido.' });
    }

    const ids = requested.map((i) => Number(i.id)).filter(Number.isFinite);
    const dbProducts = await pool.query(`
      SELECT p.id,p.name,p.price,p.wholesale_price,p.wholesale_min,p.stock
      FROM products p WHERE p.active=TRUE AND p.id = ANY($1::bigint[])
    `, [ids]);
    const map = new Map(dbProducts.rows.map((p) => [String(p.id), p]));
    const wholesale = req.session.user?.role === 'wholesale';
    const items = [];
    let total = 0;
    for (const item of requested) {
      const p = map.get(item.id);
      if (!p) return res.status(400).json({ error: 'Uno de los productos ya no está disponible.' });
      if (item.qty > Number(p.stock)) return res.status(400).json({ error: `No hay stock suficiente de ${p.name}.` });
      if (wholesale && item.qty < Number(p.wholesale_min)) return res.status(400).json({ error: `${p.name}: el mínimo mayorista es ${p.wholesale_min}.` });
      const unitPrice = wholesale ? Number(p.wholesale_price) : Number(p.price);
      const subtotal = unitPrice * item.qty;
      total += subtotal;
      if (!Number.isSafeInteger(total) || total > 2147483647) return res.status(400).json({ error: 'El importe del pedido supera el máximo permitido. Dividilo en pedidos más pequeños.' });
      items.push({ id: String(p.id), name: p.name, qty: item.qty, unitPrice, subtotal });
    }

    let code;
    const user = req.session.user || null;
    const customerEmail = normalizeEmail(req.body.customerEmail || user?.email || '');
    const customerPhone = normalizePhone(req.body.customerPhone || user?.phone || '');
    const role = user?.role || 'guest';

    const whatsapp = await storeContact.get();
    if (!whatsapp) return res.status(503).json({ error: 'El WhatsApp del negocio todavía no está configurado.' });

    let result;
    const serializedItems = JSON.stringify(items);
    const codeSuffix = crypto.randomInt(10, 100);
    for (let attempt = 0; attempt < 3; attempt++) {
      // Keep the existing code format, retrying only a code collision.
      code = `PA-${Date.now().toString().slice(-8)}${10 + (codeSuffix - 10 + attempt) % 90}`;
      try {
        result = await pool.query(`
          INSERT INTO orders(code,user_id,customer_name,customer_email,customer_phone,customer_role,items,total)
          VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8) RETURNING id
        `, [code, user?.id || null, customerName, customerEmail, customerPhone, role, serializedItems, total]);
        break;
      } catch (error) {
        if (error.code !== '23505' || error.constraint !== 'orders_code_key' || attempt === 2) throw error;
      }
    }
    const money = (n) => orderMoneyFormatter.format(n);
    const lines = [
      '¡Hola! 👋 Me gustaría hacer este pedido:',
      '',
      '🛍️ *Pañales Ayacucho*',
      `*Pedido:* ${code}`,
      `*Cliente:* ${customerName}`,
      `*Tipo de compra:* ${wholesale ? 'Mayorista' : 'Particular'}`,
      '',
      '📦 *Productos*',
      '',
      ...items.flatMap((i) => [
        `• *${i.name}*`,
        `  ${i.qty} × ${money(i.unitPrice)} = ${money(i.subtotal)}`,
        ''
      ]),
      '──────────────',
      `*Total estimado: ${money(total)}*`,
      '──────────────',
      '',
      '💳 *Medio de pago*',
      'Por favor, confirmá si vas a pagar en *efectivo* o por *transferencia*.',
      '',
      '🏦 *Datos para transferencia*',
      '*Alias:* decora.rulo.once.mp',
      '*CVU:* 0000003100075510901262',
      '*Nombre:* Nestor Enrique Gonzalez',
      '',
      '📲 Si pagás por transferencia, enviá el comprobante a este número.',
      `🛍️ Si pasás a retirar y pagás en efectivo, presentá el código de compra: *${code}*.`,
      '',
      '¿Me confirman disponibilidad y cómo coordinar la entrega?',
      '¡Muchas gracias! 💙'
    ];
    const whatsappUrl = `https://wa.me/${whatsapp}?text=${encodeURIComponent(lines.join('\n'))}`;
    res.status(201).json({ order: { id: String(result.rows[0].id), code, total }, whatsappUrl });
  } catch (error) { next(error); }
});

// ---------------- ADMIN ----------------
const orderStatuses = ['Pendiente','Contactado','Confirmado','Pagado','Cancelado'];
app.get('/api/admin/dashboard', requireAdmin, async (_req, res, next) => {
  try {
    const result = await pool.query(`SELECT COUNT(*)::int AS products,
      COALESCE(SUM(stock),0)::float8 AS stock,
      COUNT(*) FILTER (WHERE stock<=5)::int AS "lowStock",
      (SELECT COUNT(*)::int FROM categories WHERE active=TRUE) AS categories,
      (SELECT COUNT(*)::int FROM users WHERE role='wholesale' AND active=TRUE) AS wholesalers,
      (SELECT COUNT(*)::int FROM orders WHERE status='Pendiente') AS pending
      FROM products WHERE active=TRUE`);
    res.json(result.rows[0]);
  } catch (error) { next(error); }
});

app.get('/api/admin/products', requireAdmin, async (_req, res, next) => {
  try {
    const result = await pool.query(`SELECT p.*,COALESCE(c.name,'General') AS category FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.active=TRUE ORDER BY p.created_at DESC,p.id DESC`);
    res.json(result.rows.map((p) => ({ id:String(p.id),name:p.name,detail:p.detail,category:p.category,categoryId:p.category_id?String(p.category_id):'',price:Number(p.price),wholesalePrice:Number(p.wholesale_price),wholesaleMin:Number(p.wholesale_min),stock:Number(p.stock),badge:p.badge,image:productImage(p),color:p.color })));
  } catch (error) { next(error); }
});

app.post('/api/admin/products', requireAdmin, upload.single('image'), async (req, res, next) => {
  let uploadedPublicId;
  let saved = false;
  try {
    const name = cleanText(req.body.name, 120);
    const detail = cleanText(req.body.detail, 220);
    const categoryId = recordId(req.body.categoryId);
    const price = clampInt(req.body.price, 0, 1000000000);
    const wholesalePrice = clampInt(req.body.wholesalePrice, 0, 1000000000);
    const wholesaleMin = clampInt(req.body.wholesaleMin, 1, 100000);
    const stock = clampInt(req.body.stock, 0, 10000000);
    const badge = cleanText(req.body.badge, 40);
    if (!name || wholesalePrice > price) return res.status(400).json({ error: 'Revisá nombre y precios. El precio mayorista no puede superar al minorista.' });
    const category = await pool.query('SELECT id FROM categories WHERE id=$1 AND active=TRUE', [categoryId]);
    if (!category.rowCount) return res.status(400).json({ error: 'La categoría seleccionada no existe.' });
    let imageUrl = '/img/logo-ayacucho.png';
    let imagePublicId = '';
    if (req.file) {
      const uploaded = await images.uploadBuffer(await normalizeProductImage(req.file.buffer));
      imageUrl = uploaded.secure_url;
      imagePublicId = uploaded.public_id;
      uploadedPublicId = uploaded.public_id;
    }
    const result = await pool.query(`
      INSERT INTO products(name,detail,category_id,price,wholesale_price,wholesale_min,stock,badge,image_url,image_public_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id
    `, [name, detail, categoryId, price, wholesalePrice, wholesaleMin, stock, badge, imageUrl, imagePublicId]);
    saved = true;
    res.status(201).json({ id: String(result.rows[0].id) });
  } catch (error) {
    if (!saved) await discardUploadedImage(uploadedPublicId);
    next(error);
  }
});

app.patch('/api/admin/products/:id', requireAdmin, upload.single('image'), async (req, res, next) => {
  let uploadedPublicId;
  let saved = false;
  try {
    const id = recordId(req.params.id);
    const currentResult = await pool.query('SELECT * FROM products WHERE id=$1 AND active=TRUE', [id]);
    if (!currentResult.rowCount) return res.status(404).json({ error: 'Producto no encontrado.' });
    const current = currentResult.rows[0];
    const data = {
      name: req.body.name !== undefined ? cleanText(req.body.name,120) : current.name,
      detail: req.body.detail !== undefined ? cleanText(req.body.detail,220) : current.detail,
      categoryId: req.body.categoryId !== undefined ? recordId(req.body.categoryId) : Number(current.category_id),
      price: req.body.price !== undefined ? clampInt(req.body.price,0,1000000000) : Number(current.price),
      wholesalePrice: req.body.wholesalePrice !== undefined ? clampInt(req.body.wholesalePrice,0,1000000000) : Number(current.wholesale_price),
      wholesaleMin: req.body.wholesaleMin !== undefined ? clampInt(req.body.wholesaleMin,1,100000) : Number(current.wholesale_min),
      stock: req.body.stock !== undefined ? clampInt(req.body.stock,0,10000000) : Number(current.stock),
      badge: req.body.badge !== undefined ? cleanText(req.body.badge,40) : current.badge,
      imageUrl: current.image_url,
      imagePublicId: current.image_public_id
    };
    if (!data.name || data.wholesalePrice > data.price) return res.status(400).json({ error: 'Revisá nombre y precios.' });
    const category = await pool.query('SELECT id FROM categories WHERE id=$1 AND active=TRUE', [data.categoryId]);
    if (!category.rowCount) return res.status(400).json({ error: 'La categoría seleccionada no existe.' });
    if (req.file) {
      const uploaded = await images.uploadBuffer(await normalizeProductImage(req.file.buffer));
      data.imageUrl = uploaded.secure_url;
      data.imagePublicId = uploaded.public_id;
      uploadedPublicId = uploaded.public_id;
    }
    await pool.query(`UPDATE products SET name=$1,detail=$2,category_id=$3,price=$4,wholesale_price=$5,wholesale_min=$6,stock=$7,badge=$8,image_url=$9,image_public_id=$10,updated_at=NOW() WHERE id=$11`, [data.name,data.detail,data.categoryId,data.price,data.wholesalePrice,data.wholesaleMin,data.stock,data.badge,data.imageUrl,data.imagePublicId,id]);
    saved = true;
    if (req.file) await images.destroy(current.image_public_id);
    res.json({ ok: true });
  } catch (error) {
    if (!saved) await discardUploadedImage(uploadedPublicId);
    next(error);
  }
});

app.delete('/api/admin/products/:id', requireAdmin, async (req, res, next) => {
  try {
    const id = recordId(req.params.id);
    const result = await pool.query('UPDATE products SET active=FALSE,updated_at=NOW() WHERE id=$1 AND active=TRUE RETURNING image_public_id', [id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Producto no encontrado.' });
    await images.destroy(result.rows[0].image_public_id);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.get('/api/admin/categories', requireAdmin, async (_req, res, next) => {
  try {
    const result = await pool.query(`SELECT c.id,c.name,COUNT(p.id)::int AS product_count FROM categories c LEFT JOIN products p ON p.category_id=c.id AND p.active=TRUE WHERE c.active=TRUE GROUP BY c.id ORDER BY c.sort_order,c.id`);
    res.json(result.rows.map((r) => ({ id:String(r.id),name:r.name,productCount:r.product_count })));
  } catch (error) { next(error); }
});
app.post('/api/admin/categories', requireAdmin, async (req, res, next) => {
  try {
    const name = cleanText(req.body.name, 40);
    if (name.length < 2 || name.toLowerCase() === 'todos') return res.status(400).json({ error: 'Ingresá un nombre de categoría válido.' });
    const result = await pool.query('INSERT INTO categories(name) VALUES($1) RETURNING id,name', [name]);
    res.status(201).json({ id:String(result.rows[0].id),name:result.rows[0].name });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Esa categoría ya existe.' });
    next(error);
  }
});
app.patch('/api/admin/categories/:id', requireAdmin, async (req, res, next) => {
  try {
    const name = cleanText(req.body.name, 40);
    if (name.length < 2 || name.toLowerCase() === 'todos') return res.status(400).json({ error: 'Nombre inválido.' });
    const result = await pool.query('UPDATE categories SET name=$1 WHERE id=$2 AND active=TRUE RETURNING id,name', [name, recordId(req.params.id)]);
    if (!result.rowCount) return res.status(404).json({ error: 'Categoría no encontrada.' });
    res.json({ id:String(result.rows[0].id),name:result.rows[0].name });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Esa categoría ya existe.' });
    next(error);
  }
});
app.delete('/api/admin/categories/:id', requireAdmin, async (req, res, next) => {
  try {
    const id = recordId(req.params.id);
    const used = await pool.query('SELECT COUNT(*)::int AS n FROM products WHERE category_id=$1 AND active=TRUE', [id]);
    if (used.rows[0].n > 0) return res.status(409).json({ error: 'Primero mové los productos de esta categoría a otra.' });
    const result = await pool.query('UPDATE categories SET active=FALSE WHERE id=$1 AND active=TRUE RETURNING id', [id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Categoría no encontrada.' });
    res.json({ ok:true });
  } catch (error) { next(error); }
});

app.get('/api/admin/wholesalers', requireAdmin, async (_req, res, next) => {
  try {
    const result = await pool.query(`SELECT id,name,email,dni,phone,active,created_at FROM users WHERE role='wholesale' ORDER BY created_at DESC`);
    res.json(result.rows.map((u) => ({ id:String(u.id),name:u.name,email:u.email||'',dni:u.dni||'',phone:u.phone||'',active:u.active })));
  } catch (error) { next(error); }
});
app.post('/api/admin/wholesalers', requireAdmin, async (req, res, next) => {
  try {
    const name = cleanText(req.body.name,100);
    const dni = normalizeDni(req.body.dni);
    const email = normalizeEmail(req.body.email);
    const phone = normalizePhone(req.body.phone);
    const password = String(req.body.password || '');
    if (name.length < 2 || dni.length < 7 || !email.includes('@') || password.length < 8) return res.status(400).json({ error: 'Completá los datos. La contraseña debe tener al menos 8 caracteres.' });
    const hash = await bcrypt.hash(password, 12);
    const result = await pool.query(`INSERT INTO users(role,name,email,dni,phone,password_hash) VALUES('wholesale',$1,$2,$3,$4,$5) RETURNING id`, [name,email,dni,phone,hash]);
    res.status(201).json({ id:String(result.rows[0].id) });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Ya existe una cuenta con ese DNI o correo.' });
    next(error);
  }
});
app.patch('/api/admin/wholesalers/:id', requireAdmin, async (req, res, next) => {
  try {
    const id = recordId(req.params.id);
    const fields = [];
    const values = [];
    const add = (sql, value) => { values.push(value); fields.push(`${sql}=$${values.length}`); };
    if (req.body.email !== undefined) add('email', normalizeEmail(req.body.email));
    if (req.body.active !== undefined) add('active', Boolean(req.body.active));
    if (req.body.phone !== undefined) add('phone', normalizePhone(req.body.phone));
    if (req.body.name !== undefined) add('name', cleanText(req.body.name,100));
    if (req.body.password !== undefined && String(req.body.password).length >= 8) add('password_hash', await bcrypt.hash(String(req.body.password),12));
    if (!fields.length) return res.status(400).json({ error: 'No hay cambios para guardar.' });
    values.push(id);
    const passwordChanged = fields.some(field => field.startsWith('password_hash='));
    const client = passwordChanged ? await pool.connect() : pool;
    try {
      if (passwordChanged) await client.query('BEGIN');
      const result = await client.query(`UPDATE users SET ${fields.join(',')},updated_at=NOW() WHERE id=$${values.length} AND role='wholesale' RETURNING id`, values);
      if (!result.rowCount) {
        if (passwordChanged) await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Mayorista no encontrado.' });
      }
      if (passwordChanged) {
        await client.query("DELETE FROM user_sessions WHERE sess->'user'->>'id'=$1", [String(id)]);
        await client.query('COMMIT');
      }
    } catch (error) {
      if (passwordChanged) await client.query('ROLLBACK');
      throw error;
    } finally { if (passwordChanged) client.release(); }
    res.json({ ok:true });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Ese correo ya está en uso.' });
    next(error);
  }
});

app.get('/api/admin/orders', requireAdmin, async (req, res, next) => {
  try {
    const status = cleanText(req.query.status, 20);
    const query = cleanText(req.query.q, 100);
    const params = [];
    const conditions = [];
    if (orderStatuses.includes(status)) { params.push(status); conditions.push(`status=$${params.length}`); }
    if (query) {
      params.push(`%${query.replace(/[\\%_]/g, '\\$&')}%`);
      conditions.push(`(code ILIKE $${params.length} OR customer_name ILIKE $${params.length})`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(`SELECT * FROM orders ${where} ORDER BY created_at DESC LIMIT 500`, params);
    res.json(result.rows.map((o) => ({ id:String(o.id),code:o.code,date:o.created_at,status:o.status,role:o.customer_role,total:Number(o.total),customer:{name:o.customer_name,email:o.customer_email,phone:o.customer_phone},items:o.items })));
  } catch (error) { next(error); }
});
app.patch('/api/admin/orders/:id/status', requireAdmin, async (req, res, next) => {
  try {
    const status = cleanText(req.body.status,20);
    if (!orderStatuses.includes(status)) return res.status(400).json({ error: 'Estado inválido.' });
    const result = await pool.query('UPDATE orders SET status=$1,updated_at=NOW() WHERE id=$2 RETURNING id', [status,recordId(req.params.id)]);
    if (!result.rowCount) return res.status(404).json({ error: 'Solicitud no encontrada.' });
    res.json({ ok:true });
  } catch (error) { next(error); }
});
app.delete('/api/admin/orders/:id', requireAdmin, async (req, res, next) => {
  try {
    const result = await pool.query('DELETE FROM orders WHERE id=$1 RETURNING id', [recordId(req.params.id)]);
    if (!result.rowCount) return res.status(404).json({ error: 'Solicitud no encontrada.' });
    res.json({ ok:true });
  } catch (error) { next(error); }
});
app.delete('/api/admin/orders/closed/all', requireAdmin, async (_req, res, next) => {
  try {
    const result = await pool.query(`DELETE FROM orders WHERE status IN ('Confirmado','Cancelado')`);
    res.json({ ok:true, deleted: result.rowCount });
  } catch (error) { next(error); }
});

app.get('/api/admin/settings', requireAdmin, async (_req, res, next) => {
  try { res.json({ whatsapp: await storeContact.get() }); }
  catch (error) { next(error); }
});
app.patch('/api/admin/settings', requireAdmin, async (req, res, next) => {
  try {
    const whatsapp = normalizeWhatsapp(req.body.whatsapp);
    if (whatsapp && whatsapp.length < 10) return res.status(400).json({ error: 'Ingresá el WhatsApp con código de país y área.' });
    await storeContact.set(whatsapp);
    res.json({ ok:true, whatsapp });
  } catch (error) { next(error); }
});

app.get('/api/admin/backup', requireAdmin, async (_req, res, next) => {
  try {
    const [products,categories,wholesalers,orders,settings] = await Promise.all([
      pool.query('SELECT * FROM products ORDER BY id'),
      pool.query('SELECT * FROM categories ORDER BY id'),
      pool.query(`SELECT id,role,name,email,dni,phone,active,created_at,updated_at FROM users WHERE role='wholesale' ORDER BY id`),
      pool.query('SELECT * FROM orders ORDER BY id'),
      pool.query('SELECT * FROM settings ORDER BY key')
    ]);
    res.setHeader('Content-Disposition', `attachment; filename="panales-ayacucho-backup-${new Date().toISOString().slice(0,10)}.json"`);
    res.json({ version:2, exportedAt:new Date().toISOString(), products:products.rows, categories:categories.rows, wholesalers:wholesalers.rows, orders:orders.rows, settings:settings.rows });
  } catch (error) { next(error); }
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Ruta no encontrada.' }));

app.use((_req, res) => res.status(404).type('text').send('Página no encontrada.'));

app.use((error, _req, res, _next) => {
  if (res.headersSent) return _next(error);
  if (error.code === 'INVALID_PRODUCT_IMAGE') return res.status(400).json({ error: error.message });
  if (error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ error: error.status === 404 ? 'Recurso no encontrado.' : error.status === 413 ? 'El contenido enviado es demasiado grande.' : 'La solicitud no es válida.' });
  }
  console.error(error);
  if (error instanceof multer.MulterError) return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'La imagen supera los 5 MB.' : 'No se pudo procesar la imagen.' });
  if (error.code === 'CLOUDINARY_NOT_CONFIGURED') return res.status(503).json({ error: 'Falta configurar Cloudinary para subir imágenes.' });
  res.status(500).json({ error: isProduction ? 'Ocurrió un error interno.' : error.message });
});

const port = Number(process.env.PORT || 3000);
const server = app.listen({ port, host: process.env.BIND_HOST || undefined }, () => {
  console.log(`Pañales Ayacucho: http://${process.env.BIND_HOST || 'localhost'}:${port}`);
});

async function shutdown() {
  console.log('Cerrando servidor...');
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

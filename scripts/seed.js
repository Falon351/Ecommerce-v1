require('dotenv').config();
const bcrypt = require('bcryptjs');
const { pool } = require('../lib/db');

const initialProducts = [
  ['Pañales suaves RN', 'Paquete x 36 · Recién nacido', 'Pañales', 12900, 11200, 4, 25, 'Más elegido', '/img/images.jpg', '#e7f3ff'],
  ['Pañales confort M', 'Paquete x 48 · Talle M', 'Pañales', 16900, 14500, 4, 20, '', '/img/images (1).jpg', '#f6ecdf'],
  ['Pañales confort G', 'Paquete x 44 · Talle G', 'Pañales', 17900, 15400, 4, 18, '', '/img/images (2).jpg', '#f9efcf'],
  ['Toallitas delicadas', 'Pack x 80 · Sin alcohol', 'Toallitas', 4900, 3900, 6, 40, '', '/img/images2.jpg', '#e2f4f3']
];

(async () => {
  if (process.env.NODE_ENV === 'production') throw new Error('El seed de demostración está deshabilitado en producción. Usá npm run db:init.');
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL en .env');
  const adminEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = String(process.env.ADMIN_PASSWORD || '');
  if (!adminEmail || adminPassword.length < 8) {
    throw new Error('Definí ADMIN_EMAIL y ADMIN_PASSWORD (mínimo 8 caracteres) antes de ejecutar el seed.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const hash = await bcrypt.hash(adminPassword, 12);
    const existingAdmin = await client.query('SELECT id FROM users WHERE LOWER(email)=LOWER($1) LIMIT 1', [adminEmail]);
    if (existingAdmin.rowCount) {
      await client.query(`UPDATE users SET role='superadmin',name=$1,dni=$2,password_hash=$3,active=TRUE,updated_at=NOW() WHERE id=$4`, [
        process.env.ADMIN_NAME || 'Dueño Pañales Ayacucho',
        process.env.ADMIN_DNI || '00000000',
        hash,
        existingAdmin.rows[0].id
      ]);
    } else {
      await client.query(`INSERT INTO users(role,name,email,dni,password_hash,active) VALUES('superadmin',$1,$2,$3,$4,TRUE)`, [
        process.env.ADMIN_NAME || 'Dueño Pañales Ayacucho', adminEmail, process.env.ADMIN_DNI || '00000000', hash
      ]);
    }

    for (const category of ['Pañales', 'Toallitas']) {
      await client.query(`INSERT INTO categories(name) VALUES($1) ON CONFLICT DO NOTHING`, [category]);
    }

    const count = Number((await client.query('SELECT COUNT(*)::int AS count FROM products')).rows[0].count);
    if (count === 0) {
      for (const p of initialProducts) {
        const category = await client.query('SELECT id FROM categories WHERE LOWER(name)=LOWER($1) LIMIT 1', [p[2]]);
        await client.query(`
          INSERT INTO products(name,detail,category_id,price,wholesale_price,wholesale_min,stock,badge,image_url,color)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        `, [p[0], p[1], category.rows[0]?.id || null, p[3], p[4], p[5], p[6], p[7], p[8], p[9]]);
      }
    }

    const settings = {
      whatsapp: process.env.STORE_WHATSAPP || '',
      instagram: process.env.STORE_INSTAGRAM || '',
      email: process.env.STORE_EMAIL || ''
    };
    for (const [key, value] of Object.entries(settings)) {
      await client.query(`INSERT INTO settings(key,value) VALUES($1,$2::jsonb) ON CONFLICT (key) DO NOTHING`, [key, JSON.stringify(value)]);
    }

    await client.query('COMMIT');
    console.log('Datos iniciales creados.');
    console.log(`Superadmin: ${adminEmail}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

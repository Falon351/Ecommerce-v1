const bcrypt = require('bcryptjs');
const { normalizeWhatsapp } = require('../lib/store-contact');

async function initializeProduction(pool, env = process.env) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(724301128)');
    const owners = await client.query("SELECT id FROM users WHERE role='superadmin' LIMIT 1");
    if (!owners.rows.length) {
      const email = String(env.ADMIN_EMAIL || '').trim().toLowerCase();
      const password = String(env.ADMIN_PASSWORD || '');
      if (!email.includes('@') || password.length < 12) {
        throw new Error('Para crear al dueño definí ADMIN_EMAIL y ADMIN_PASSWORD (mínimo 12 caracteres).');
      }
      const existing = await client.query('SELECT id FROM users WHERE LOWER(email)=LOWER($1)', [email]);
      if (existing.rows.length) {
        throw new Error('El email inicial pertenece a otra cuenta. No se modificaron sus permisos ni su contraseña.');
      }
      await client.query("INSERT INTO users(role,name,email,dni,password_hash,active) VALUES('superadmin',$1,$2,$3,$4,TRUE)", [
        String(env.ADMIN_NAME || 'Dueño Pañales Ayacucho').trim(), email,
        String(env.ADMIN_DNI || '').replace(/\D/g, '') || null, await bcrypt.hash(password, 12)
      ]);
    }
    const settings = {
      whatsapp: normalizeWhatsapp(env.STORE_WHATSAPP),
      instagram: env.STORE_INSTAGRAM || '',
      email: env.STORE_EMAIL || ''
    };
    for (const [key, value] of Object.entries(settings)) {
      await client.query('INSERT INTO settings(key,value) VALUES($1,$2::jsonb) ON CONFLICT(key) DO NOTHING', [key, JSON.stringify(value)]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

if (require.main === module) {
  require('dotenv').config();
  const { pool } = require('../lib/db');
  initializeProduction(pool)
    .then(() => console.log('Configuración inicial lista. Se conservaron las cuentas y los productos existentes.'))
    .catch(error => { console.error(error.code ? `No se pudo inicializar la base (${error.code}).` : error.message); process.exitCode = 1; })
    .finally(() => pool.end());
}

module.exports = { initializeProduction };

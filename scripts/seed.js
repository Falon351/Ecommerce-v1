const { initializeProduction } = require('./init-production');

const initialProducts = [
  ['Pañales suaves RN', 'Paquete x 36 · Recién nacido', 'Pañales', 12900, 11200, 4, 25, 'Más elegido', '/img/images.jpg', '#e7f3ff'],
  ['Pañales confort M', 'Paquete x 48 · Talle M', 'Pañales', 16900, 14500, 4, 20, '', '/img/images (1).jpg', '#f6ecdf'],
  ['Pañales confort G', 'Paquete x 44 · Talle G', 'Pañales', 17900, 15400, 4, 18, '', '/img/images (2).jpg', '#f9efcf'],
  ['Toallitas delicadas', 'Pack x 80 · Sin alcohol', 'Toallitas', 4900, 3900, 6, 40, '', '/img/images2.jpg', '#e2f4f3']
];

async function seedDevelopment(pool, env = process.env) {
  if (env.NODE_ENV === 'production') throw new Error('El seed de demostración está deshabilitado en producción. Usá npm run db:init.');
  // Share the safe initializer: never reset or promote an existing account.
  await initializeProduction(pool, env);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(724301128)');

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
  seedDevelopment(pool)
    .then(() => console.log('Datos de demostración listos. Se conservaron las cuentas y productos existentes.'))
    .catch(error => { console.error(error.code ? `No se pudo cargar la demostración (${error.code}).` : error.message); process.exitCode = 1; })
    .finally(() => pool.end());
}

module.exports = { seedDevelopment };

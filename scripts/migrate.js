const fs = require('fs');
const path = require('path');

async function migrate(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize deployments and commit the SQL and its ledger entry together.
    await client.query('SELECT pg_advisory_xact_lock(724301128)');
    await client.query(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
    const applied = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map(row => row.name));
    const migrations = path.join(__dirname, '..', 'db', 'migrations');
    for (const file of fs.readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) {
      if (applied.has(file)) continue;
      await client.query(fs.readFileSync(path.join(migrations, file), 'utf8'));
      await client.query('INSERT INTO schema_migrations(name) VALUES($1)', [file]);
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
  migrate(pool)
    .then(() => console.log('Base de datos migrada correctamente.'))
    .catch(error => { console.error('No se pudo migrar la base de datos:', error.code || 'error de conexión/configuración'); process.exitCode = 1; })
    .finally(() => pool.end());
}

module.exports = { migrate };

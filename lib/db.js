const { Pool } = require('pg');

const sslEnabled = String(process.env.DATABASE_SSL || '').toLowerCase() === 'true';
let connectionString = process.env.DATABASE_URL;
if (sslEnabled && connectionString) {
  // pg lets URL parameters replace the SSL object. Keep explicit verified TLS.
  const url = new URL(connectionString);
  for (const key of ['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'uselibpqcompat']) url.searchParams.delete(key);
  connectionString = url.toString();
}
const ca = process.env.DATABASE_SSL_CA?.replace(/\\n/g, '\n');

const pool = new Pool({
  connectionString,
  ssl: sslEnabled ? { rejectUnauthorized: true, ...(ca ? { ca } : {}) } : undefined,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL error:', err);
});

module.exports = { pool };

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { migrate } = require('../scripts/migrate');
const { initializeProduction } = require('../scripts/init-production');
const { configurationErrors } = require('../scripts/check-production');

function database(query) {
  let released = 0;
  const calls = [];
  return {
    calls,
    get released() { return released; },
    async connect() {
      return {
        async query(sql, params) { calls.push({ sql, params }); return await query(sql, params) || { rows: [] }; },
        release() { released++; }
      };
    }
  };
}

test('production initialization preserves an existing owner and never inserts demo products', async () => {
  const db = database(sql => sql.includes("role='superadmin'") ? { rows: [{ id: 1 }] } : undefined);
  await initializeProduction(db, {});
  assert.ok(!db.calls.some(({ sql }) => /UPDATE users|INSERT INTO users|INSERT INTO products|INSERT INTO categories/.test(sql)));
  assert.ok(db.calls.filter(({ sql }) => sql.startsWith('INSERT INTO settings')).every(({ sql }) => sql.includes('DO NOTHING')));
  assert.equal(db.calls.at(-1).sql, 'COMMIT');
  assert.equal(db.released, 1);
});

test('new owner requires a strong password and cannot take over another account', async () => {
  const env = { ADMIN_EMAIL: 'owner@example.test', ADMIN_PASSWORD: 'a-strong-test-password', STORE_WHATSAPP: '5493624662654' };
  const db = database(() => ({ rows: [] }));
  await initializeProduction(db, env);
  const insert = db.calls.find(({ sql }) => sql.startsWith('INSERT INTO users'));
  assert.equal(insert.params[2], null, 'No fictitious DNI');
  assert.ok(await bcrypt.compare(env.ADMIN_PASSWORD, insert.params[3]));
  const conflict = database(sql => sql.includes('LOWER(email)') ? { rows: [{ id: 42 }] } : { rows: [] });
  await assert.rejects(initializeProduction(conflict, env), /pertenece a otra cuenta/);
  assert.equal(conflict.calls.at(-1).sql, 'ROLLBACK');
  assert.ok(!conflict.calls.some(({ sql }) => /UPDATE users|INSERT INTO users/.test(sql)));
  await assert.rejects(initializeProduction(database(() => ({ rows: [] })), { ...env, ADMIN_PASSWORD: 'short' }), /12 caracteres/);
});

test('migrations run once so a later owner number edit survives another deploy', async () => {
  const applied = new Set();
  let writes = 0;
  const db = database((sql, params) => {
    if (sql === 'SELECT name FROM schema_migrations') return { rows: [...applied].map(name => ({ name })) };
    if (sql.startsWith('INSERT INTO schema_migrations')) applied.add(params[0]);
    if (sql.includes("VALUES('whatsapp'")) writes++;
  });
  await migrate(db);
  const first = applied.size;
  assert.ok(first >= 2);
  assert.equal(writes, 1);
  await migrate(db);
  assert.equal(applied.size, first);
  assert.equal(writes, 1);
  assert.equal(db.calls.filter(({ sql }) => sql === 'COMMIT').length, 2);
});

test('migration failures roll back and release the database connection', async () => {
  const db = database(sql => {
    if (sql.includes("VALUES('whatsapp'")) throw new Error('write failed');
  });
  await assert.rejects(migrate(db), /write failed/);
  assert.equal(db.calls.at(-1).sql, 'ROLLBACK');
  assert.ok(!db.calls.some(({ sql }) => sql === 'COMMIT'));
  assert.equal(db.released, 1);
});

test('production checks reject incomplete services and never include secret values in errors', () => {
  const secret = 's'.repeat(32);
  const env = {
    NODE_ENV: 'production', IMAGE_STORAGE: 'cloudinary', DATABASE_URL: 'postgresql://user:secret@db/store', SESSION_SECRET: secret,
    RECOVERY_PEPPER: 'p'.repeat(32), STORE_WHATSAPP: '5493624662654', CLOUDINARY_CLOUD_NAME: 'test',
    CLOUDINARY_API_KEY: 'test', CLOUDINARY_API_SECRET: 'test', SMTP_HOST: 'smtp.example.test',
    SMTP_USER: 'test', SMTP_PASS: 'test', SMTP_FROM: 'Tienda <store@example.test>'
  };
  assert.deepEqual(configurationErrors(env), []);
  const errors = configurationErrors({ ...env, SMTP_FROM: '', CLOUDINARY_API_KEY: '', RECOVERY_PEPPER: secret });
  assert.equal(errors.length, 3);
  assert.ok(!errors.join().includes(secret));
  assert.ok(configurationErrors({}).length > 5);
});

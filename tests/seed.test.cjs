const test = require('node:test');
const assert = require('node:assert/strict');
const { seedDevelopment } = require('../scripts/seed');

test('demo seed never opens a production database', async () => {
  await assert.rejects(seedDevelopment({ connect() { throw new Error('Must not connect'); } }, { NODE_ENV: 'production' }), /deshabilitado/);
});

test('repeating the demo seed preserves existing passwords, roles, contacts and products', async () => {
  const calls = [];
  let count = 0;
  const pool = { async connect() { return {
    async query(sql) {
      calls.push(sql);
      if (sql.includes("role='superadmin'")) return { rows: [{ id: 1 }] };
      if (sql.includes('COUNT(*)')) return { rows: [{ count }] };
      if (sql.startsWith('SELECT id FROM categories')) return { rows: [{ id: 1 }] };
      if (sql.includes('INSERT INTO products')) count++;
      return { rows: [] };
    }, release() {}
  }; } };
  for (let i = 0; i < 2; i++) await seedDevelopment(pool, { NODE_ENV: 'development' });
  assert.equal(count, 4);
  assert.ok(!calls.some(sql => /UPDATE users|INSERT INTO users|UPDATE settings/.test(sql)));
  assert.ok(calls.filter(sql => sql.includes('INSERT INTO settings')).every(sql => sql.includes('DO NOTHING')));
});

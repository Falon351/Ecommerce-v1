function normalizeWhatsapp(value) {
  return String(value || '').replace(/\D/g, '').slice(0, 20);
}

// All public links and order destinations share the owner's persisted setting.
function createStoreContact(pool, fallback = '') {
  const initial = normalizeWhatsapp(fallback);
  let lastKnown = initial;
  function fromRows(rows) {
    const row = rows.find(item => item.key === 'whatsapp');
    lastKnown = row ? normalizeWhatsapp(row.value) : initial;
    return lastKnown;
  }
  return {
    fromRows,
    async get({ allowFallback = false } = {}) {
      try {
        const result = await pool.query('SELECT value FROM settings WHERE key=$1', ['whatsapp']);
        return fromRows(result.rows.map(row => ({ key: 'whatsapp', value: row.value })));
      } catch (error) {
        if (!allowFallback) throw error;
        return lastKnown;
      }
    },
    async set(value) {
      const number = normalizeWhatsapp(value);
      await pool.query('INSERT INTO settings(key,value,updated_at) VALUES($1,$2::jsonb,NOW()) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()', ['whatsapp', JSON.stringify(number)]);
      lastKnown = number;
      return number;
    }
  };
}

module.exports = { createStoreContact, normalizeWhatsapp };

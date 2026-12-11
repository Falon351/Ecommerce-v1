const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function poolOptions(env) {
  let options;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../lib/db.js'), 'utf8'), {
    process: { env }, URL, console, module: { exports: {} },
    require: () => ({ Pool: class { constructor(value) { options = value; } on() {} } })
  });
  return options;
}

test('explicit PostgreSQL TLS checks certificates even if the URL asks for no verification', () => {
  const options = poolOptions({ DATABASE_URL: 'postgresql://u:p@db/store?ssl=0&sslmode=no-verify&application_name=shop', DATABASE_SSL: 'true' });
  assert.equal(options.ssl.rejectUnauthorized, true);
  const url = new URL(options.connectionString);
  assert.equal(url.searchParams.has('sslmode'), false);
  assert.equal(url.searchParams.has('ssl'), false);
  assert.equal(url.searchParams.get('application_name'), 'shop');
  assert.equal(poolOptions({ DATABASE_SSL: 'true', DATABASE_SSL_CA: 'line1\\nline2' }).ssl.ca, 'line1\nline2');
  assert.equal(poolOptions({ DATABASE_SSL: 'false', DATABASE_URL: 'postgresql://u:p@db/store' }).ssl, undefined);
});

test('recovery emails reuse the transport and bound waits on an unavailable SMTP server', async () => {
  let builds = 0;
  let config;
  const messages = [];
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../lib/email.js'), 'utf8'), {
    module, console, process: { env: { SMTP_HOST: 'smtp.example.test', SMTP_USER: 'test', SMTP_PASS: 'test' } },
    require: () => ({ createTransport(options) {
      builds++; config = options;
      return { async sendMail(message) { messages.push(message); } };
    } })
  });
  await module.exports.sendRecoveryCode({ to: 'one@example.test', name: 'Uno', code: '123456' });
  await module.exports.sendRecoveryCode({ to: 'two@example.test', name: 'Dos', code: '654321' });
  assert.equal(builds, 1);
  assert.equal(messages.length, 2);
  assert.equal(messages[1].to, 'two@example.test');
  for (const key of ['connectionTimeout', 'greetingTimeout', 'socketTimeout']) assert.ok(config[key] > 0 && config[key] <= 30000);
});

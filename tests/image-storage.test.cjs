const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const express = require('express');
const sharp = require('sharp');
const { createImageStorage, storageConfiguration, checkStorageAccess } = require('../lib/image-storage');
const { normalizeProductImage } = require('../lib/product-image');
const { configurationErrors } = require('../scripts/check-production');
const { configureLocalImages } = require('../scripts/configure-local-images');
const dotenv = require('dotenv');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'panales-images-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const env = { NODE_ENV: 'production', IMAGE_STORAGE: 'local', UPLOAD_DIR: path.join(root, 'products') };
  return { root, env, storage: createImageStorage(env) };
}

test('local photos persist across restarts; replacements get a different URL and deletes stay confined', async t => {
  const { root, env, storage } = await fixture(t);
  await checkStorageAccess(env);
  assert.deepEqual(await fs.readdir(env.UPLOAD_DIR), []);
  const cutout = await sharp({create:{width:20,height:40,channels:4,background:'#ffffff'}})
    .extend({top:5,bottom:5,left:5,right:5,background:{r:0,g:0,b:0,alpha:0}}).png().toBuffer();
  const buffer = await normalizeProductImage(cutout);
  const first = await storage.uploadBuffer(buffer);
  const replacement = await storage.uploadBuffer(buffer);
  assert.notEqual(first.secure_url, replacement.secure_url);
  const restarted = createImageStorage(env);
  assert.equal(restarted.deliveryUrl(first.secure_url, first.public_id), first.secure_url);
  assert.deepEqual(await fs.readFile(path.join(env.UPLOAD_DIR, path.basename(first.secure_url))), buffer);
  const outside = path.join(root, 'secret.webp');
  await fs.writeFile(outside, 'private');
  for (const id of ['local/../secret.webp', 'local/..\\secret.webp', 'local/%2e%2e/secret.webp', 'remote/product', undefined]) await restarted.destroy(id);
  assert.equal(await fs.readFile(outside, 'utf8'), 'private');
  await restarted.destroy(first.public_id);
  await restarted.destroy(first.public_id);
  assert.deepEqual(await fs.readdir(env.UPLOAD_DIR), [path.basename(replacement.secure_url)]);
});

test('local images serve as cached WebP without exposing other files or accepting writes', async t => {
  const { env, storage } = await fixture(t);
  const buffer = await sharp({create:{width:10,height:10,channels:4,background:'#ffffff'}}).webp().toBuffer();
  const image = await storage.uploadBuffer(buffer);
  await fs.writeFile(path.join(env.UPLOAD_DIR, '.env'), 'SECRET=private');
  const app = express();
  storage.install(app);
  app.use((_req, res) => res.status(404).end());
  app.use((error, _req, res, _next) => res.status(error.status || 500).end());
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  function request(url, method = 'GET') {
    return new Promise((resolve, reject) => {
      const req = http.request({ host:'127.0.0.1', port:server.address().port, path:url, method }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({ status:res.statusCode, headers:res.headers, body:Buffer.concat(chunks) }));
      });
      req.on('error', reject); req.end();
    });
  }
  const response = await request(image.secure_url);
  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /image\/webp/);
  assert.match(response.headers['cache-control'], /max-age=31536000.*immutable/);
  assert.deepEqual(response.body, buffer);
  assert.equal((await request(image.secure_url, 'HEAD')).body.length, 0);
  for (const url of ['/uploads/products/', '/uploads/products/.env', '/uploads/products/%2e%2e/.env', '/uploads/products/%ZZ', '/uploads/products/file.svg']) {
    const rejected = await request(url);
    assert.equal(rejected.status, 404);
    assert.ok(!rejected.body.includes('private'));
  }
  assert.equal((await request(image.secure_url, 'POST')).status, 405);
  await storage.destroy(image.public_id);
  assert.equal((await request(image.secure_url)).status, 404);
});

test('production local storage needs persistent space outside the code and no Cloudinary keys', async t => {
  const { env } = await fixture(t);
  for (const invalid of [{NODE_ENV:'production'}, {...env,UPLOAD_DIR:'relative'}, {...env,UPLOAD_DIR:path.resolve(__dirname,'..','public')}]) {
    assert.throws(() => storageConfiguration(invalid));
  }
  assert.throws(() => storageConfiguration({...env,IMAGE_STORAGE:'unknown'}));
  const valid = {...env,DATABASE_URL:'postgresql://user@localhost/store',SESSION_SECRET:'s'.repeat(32),RECOVERY_PEPPER:'r'.repeat(32),STORE_WHATSAPP:'5493624662654',SMTP_HOST:'smtp.example.test',SMTP_USER:'test',SMTP_PASS:'test',SMTP_FROM:'test@example.test'};
  assert.deepEqual(configurationErrors(valid), []);
  const errors = configurationErrors({...valid,IMAGE_STORAGE:'cloudinary'});
  assert.equal(errors.filter(error => error.includes('CLOUDINARY_')).length, 3);
  await fs.writeFile(env.UPLOAD_DIR, 'not a directory');
  await assert.rejects(checkStorageAccess(env));
});

test('configuring local images preserves existing credentials and is safe to repeat', async t => {
  const { root, env } = await fixture(t);
  const file = path.join(root, '.env');
  const credentials = 'SMTP_PASS="test$\\secret#space here"\nSESSION_SECRET=test-secret\n';
  await fs.writeFile(file, credentials + 'IMAGE_STORAGE=cloudinary\nUPLOAD_DIR=\n');
  for (let i = 0; i < 2; i++) {
    await configureLocalImages(env.UPLOAD_DIR, file);
    const text = await fs.readFile(file, 'utf8');
    assert.ok(text.startsWith(credentials));
    const parsed = dotenv.parse(text);
    assert.equal(parsed.IMAGE_STORAGE, 'local');
    assert.equal(path.resolve(parsed.UPLOAD_DIR), env.UPLOAD_DIR);
    assert.equal(parsed.SMTP_PASS, dotenv.parse(credentials).SMTP_PASS);
  }
  const before = await fs.readFile(file, 'utf8');
  await assert.rejects(configureLocalImages('relative', file));
  assert.equal(await fs.readFile(file, 'utf8'), before);
  assert.deepEqual((await fs.readdir(root)).sort(), ['.env', 'products']);
});

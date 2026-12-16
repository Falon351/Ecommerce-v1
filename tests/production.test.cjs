const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const zlib = require('node:zlib');
const express = require('express');
const root = path.join(__dirname, '..');
const serverRequire = require('node:module').createRequire(path.join(root, 'server.js'));

test('production serves compressed versioned assets without session/database work', async () => {
  const app = express();
  const listen = app.listen;
  app.listen = () => ({ close(){} });
  const queries = [];
  let sessions = 0;
  const pool = { query: async sql => {
    queries.push(sql);
    if (sql.includes('FROM products')) return { rows: [] };
    if (sql.includes('FROM categories')) return { rows: [{name:'Pañales'}] };
    if (sql.includes('FROM settings')) return { rows: [{key:'whatsapp',value:'5491112345678'}] };
    throw new Error(`Unexpected query: ${sql}`);
  }};
  const mocks = {
    dotenv:{config(){}}, express:Object.assign(() => app, express), './lib/db':{pool},
    'express-session':() => (req,_res,next) => { sessions++; req.session={}; next(); },
    'connect-pg-simple':() => class {}, './lib/email':{}, './lib/image-storage':{createImageStorage:()=>({install(){}})}
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'server.js'), 'utf8'), {
    require:name => mocks[name] || serverRequire(name), __dirname:root, console,
    process:{env:{NODE_ENV:'production',DATABASE_URL:'test',SESSION_SECRET:'test-secret-with-at-least-24-chars'},on(){}}
  });
  app.listen = listen;
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve,reject) => { server.once('listening',resolve); server.once('error',reject); });
  async function get(url, headers = {}, method = 'GET') {
    return new Promise((resolve,reject) => {
      http.get({host:'127.0.0.1',port:server.address().port,path:url,headers,method}, res => {
        const chunks=[];
        res.on('data',chunk=>chunks.push(chunk));
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
      }).on('error',reject);
    });
  }
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root,'dist/manifest.json'),'utf8'));
    const page = await get('/');
    assert.equal(page.status,200);
    assert.match(page.headers['cache-control'],/no-cache/);
    assert.ok(page.body.toString().includes(manifest['/app.js']));
    assert.doesNotMatch(page.headers['content-security-policy'], /wasm-unsafe-eval/);
    const worker = await get(manifest['/cutout/worker.js']);
    assert.match(worker.headers['content-security-policy'], /wasm-unsafe-eval/);
    for (const file of ['ort-wasm-simd-threaded.wasm','u2netp.onnx','ort.wasm.bundle.min.mjs']) {
      const path = manifest['/cutout/'+file];
      assert.ok(worker.body.toString().includes(path));
      assert.ok(!page.body.toString().includes(path));
      const asset = await get(path,{'accept-encoding':'gzip'},'HEAD');
      assert.equal(asset.status,200);
      assert.equal(asset.headers['content-encoding'],'gzip');
      assert.match(asset.headers['cache-control'],/immutable/);
      if (file.endsWith('.wasm')) assert.match(asset.headers['content-type'],/application\/wasm/);
    }
    for (const source of ['/app.js','/styles.css','/index.html']) {
      const url = manifest[source] || source;
      const file = path.join(root, 'dist', url.slice(1));
      const asset = await get(url,{'accept-encoding':'gzip'});
      assert.equal(asset.status,200);
      assert.equal(asset.headers['content-encoding'],'gzip');
      assert.match(asset.headers['cache-control'],source === '/index.html' ? /no-cache/ : /max-age=31536000, immutable/);
      assert.match(asset.headers.vary,/Accept-Encoding/i);
      assert.deepEqual(asset.body, fs.readFileSync(file + '.gz'), 'Serve the gzip prepared at build time');
      assert.ok(zlib.gunzipSync(asset.body).length > asset.body.length);
      const cached = await get(url,{'if-none-match':asset.headers.etag,'accept-encoding':'gzip'});
      assert.equal(cached.status,304);
      const br = await get(url, {'accept-encoding':'br, gzip'});
      assert.equal(br.headers['content-encoding'],'br');
      assert.deepEqual(br.body, fs.readFileSync(file + '.br'));
      assert.deepEqual(zlib.brotliDecompressSync(br.body),fs.readFileSync(file));
      const plain = await get(url, {'accept-encoding':'br;q=0, gzip;q=0, identity;q=1'});
      assert.equal(plain.headers['content-encoding'], undefined);
      assert.deepEqual(plain.body,fs.readFileSync(file));
      const preferredGzip = await get(url, {'accept-encoding':'br;q=0.5, gzip;q=1'});
      assert.equal(preferredGzip.headers['content-encoding'],'gzip');
      const head = await get(url, {'accept-encoding':'br'}, 'HEAD');
      assert.equal(head.body.length,0);
      assert.equal(Number(head.headers['content-length']),br.body.length);
      assert.equal((await get(url, {'accept-encoding':'*;q=0'})).status,406);
    }
    assert.equal(manifest['/img/logo.png'],manifest['/img/logo-ayacucho.png'], 'Identical logos share one cached file');
    const logo = await get(manifest['/img/logo-ayacucho.png']);
    assert.match(logo.headers['content-type'],/image\/webp/);
    assert.ok(logo.body.length < 20000);
    const legacy = await get('/img/images%20(1).jpg');
    assert.equal(legacy.status,302);
    assert.equal(legacy.headers.location,manifest['/img/images (1).jpg']);
    assert.equal((await get('/missing.js')).status,404);
    assert.equal((await get('/img/%E0%A4%A')).status,400, 'Malformed encodings do not cause a server error');
    assert.equal((await get('/assets/missing.js')).status,404);
    assert.equal(sessions,0);
    assert.equal(queries.length,0);
    const store = await get('/api/store');
    assert.equal(store.status,200);
    assert.equal(store.headers['cache-control'],'no-store');
    const data = JSON.parse(store.body);
    assert.equal(data.store.heroImage,manifest['/img/adultos-mayores.jpg']);
    assert.equal(data.store.contact.whatsapp,'5491112345678');
    assert.equal(queries.length,3);
    assert.equal(sessions,1);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('updated mailer generates a recovery email without contacting SMTP', async () => {
  const nodemailer = require('nodemailer');
  const transport = nodemailer.createTransport({streamTransport:true,buffer:true});
  let message;
  const module = {exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'lib/email.js'),'utf8'), {
    module, console, process:{env:{SMTP_HOST:'test',SMTP_USER:'test',SMTP_PASS:'test'}},
    require:() => ({ createTransport:() => ({sendMail:async options => {message=options;return transport.sendMail(options);}}) })
  });
  await module.exports.sendRecoveryCode({to:'customer@example.com',name:'Ana <Test>',code:'123456'});
  assert.equal(message.to,'customer@example.com');
  assert.match(message.html,/Ana &lt;Test&gt;/);
  assert.match(message.text,/123456/);
});

test('product images use a bounded Cloudinary delivery size and preserve the version', () => {
  const module = {exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'lib/cloudinary.js'),'utf8'), {
    module, console, require,
    process:{env:{CLOUDINARY_CLOUD_NAME:'demo',CLOUDINARY_API_KEY:'test',CLOUDINARY_API_SECRET:'test'}}
  });
  const url = module.exports.deliveryUrl('https://res.cloudinary.com/demo/image/upload/v12345/shop/product.png','shop/product');
  assert.match(url,/w_640/);
  assert.match(url,/f_auto/);
  assert.match(url,/v12345\/shop\/product/);
  assert.equal(module.exports.deliveryUrl('/img/images.jpg',''),'/img/images.jpg');
});

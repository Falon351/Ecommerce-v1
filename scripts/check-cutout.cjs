// Local browser test. No account, external services or live storage required.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const express = require('express');
const helmet = require('helmet');
const sharp = require('sharp');
const multer = require('multer');
const { webAssets } = require('../lib/web-assets');
const { normalizeProductImage } = require('../lib/product-image');
const path = require('node:path');
const fs = require('node:fs');

(async () => {
  const app = express();
  app.use(helmet({contentSecurityPolicy:{directives:{imgSrc:["'self'",'data:','blob:','https:']}}}));
  const assets = webAssets(process.env.CHECK_PRODUCTION !== 'false');
  assets.install(app);
  const requests = [];
  const uploads = [];
  const product = { id: '1', name: 'Pack', categoryId: '1', image: assets.url('/img/images.jpg'), price: 10, wholesalePrice: 8, wholesaleMin: 1, stock: 2 };
  app.get('/api/store', (_, res) => res.json({
    store: { name: 'Prueba', heroImage: product.image }, session: { role: 'superadmin', name: 'Prueba' },
    products: [product], categories: ['Todos']
  }));
  app.get('/api/contact', (_, res) => res.json({ whatsapp: '5491112345678' }));
  app.get('/api/admin/dashboard', (_,res) => res.json({}));
  app.get('/api/admin/settings', (_,res) => res.json({}));
  app.get('/api/admin/categories', (_, res) => res.json([{id:'1', name:'Prueba'}]));
  app.get('/api/admin/products', (_, res) => res.json([product]));
  app.all(['/api/admin/products', '/api/admin/products/1'], multer().single('image'), async (req,res) => {
    const output = await normalizeProductImage(req.file.buffer);
    uploads.push({ method: req.method, file: req.file, output });
    res.json({ok:true});
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE });
    const page = await browser.newPage({viewport:{width:390,height:780}});
    page.setDefaultTimeout(20000);
    page.on('console', msg => { if (['warning','error'].includes(msg.type())) console.log(msg.text()); });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', res => { if (res.status() >= 400) errors.push(res.url()); });
    page.on('request', req => requests.push(req.url()));
    const base = 'http://127.0.0.1:' + server.address().port;
    await page.goto(base);
    await page.click('#accountButton');
    await page.click('#adminPanelButton');
    await page.click('[data-admin-tab="products"]');
    const create = page.locator('#productImageInput');
    const update = page.locator('[data-product-image="1"]');
    await update.waitFor({state:'attached'});
    const heavy = () => requests.filter(x=>/\.wasm|\.onnx/.test(x)).length;
    assert.equal(heavy(), 0);
    const ready = () => page.waitForSelector('#photoDialog[open] #photoAccept:enabled');
    const transparent = await sharp('public/img/images.jpg').ensureAlpha().extend({
      top:10,bottom:10,left:10,right:10,background:'#00000000'
    }).png().toBuffer();
    await create.setInputFiles({name:'listo.png', mimeType:'image/png', buffer:transparent});
    await ready();
    assert.equal(heavy(),0);
    await page.click('#photoAccept');
    await create.setInputFiles({name:'rota.png',mimeType:'image/png',buffer:Buffer.from('invalida')});
    await page.getByText(/No pudimos leer/).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#photoDialog').waitFor({state:'hidden'});
    assert.ok(await page.isVisible('#adminModal'));
    await create.setInputFiles('public/img/images.jpg');
    await page.click('#photoCancel');
    assert.match(await page.innerText('#productImagePreview'), /listo.png/);
    for (const [field, value] of Object.entries({name:'Pack', detail:'Prueba', price:'12', wholesalePrice:'10'})) {
      await page.fill('#createProductForm [name='+field+']', value);
    }
    await page.click('#createProductForm [type=submit]');
    await page.getByText('Producto guardado.').waitFor();
    assert.deepEqual(uploads[0].file.buffer,transparent);
    assert.equal(uploads[0].method,'POST');
    fs.mkdirSync('artifacts',{recursive:true});
    for (const [i,name] of ['images.jpg','images (2).jpg','images2.jpg','images (1).jpg'].entries()) {
      const file = path.join('public/img',name);
      const format = ['jpeg','png','webp','jpeg'][i];
      const buffer = await sharp(file).toFormat(format).toBuffer();
      await (i ? update : create).setInputFiles({name:'prueba.'+format,mimeType:'image/'+format,buffer});
      await ready();
      assert.match(await page.innerText('#photoMode'), /con IA/);
      if (i === 1) {
        const alpha = await page.locator('#photoCanvas').evaluate(c => c.getContext('2d').getImageData(270,100,1,1).data[3]);
        assert.equal(alpha,255,'Pale packaging must remain opaque');
      }
      await page.locator('#photoDialog').screenshot({path:'artifacts/recorte-'+i+'.png'});
      if (!i) {
        assert.equal(heavy(),0,'No model download for a pack on a flat background');
        await page.click('#photoMode');
        await ready();
        assert.match(await page.innerText('#photoMode'), /fondo liso/);
        await page.click('#photoMode');
        await ready();
        await page.click('#photoAccept');
        await page.locator('#productImagePreview img').waitFor();
        await page.setViewportSize({width:1280,height:900});
        continue;
      }
      assert.equal(uploads.length,i);
      const response = page.waitForResponse(res=>res.request().method()==='PATCH');
      await page.click('#photoAccept');
      assert.equal((await response).status(),200);
      assert.equal(uploads[i].file.mimetype,'image/png');
      const meta = await sharp(uploads[i].output).metadata();
      assert.ok(meta.hasAlpha && meta.width === 800 && meta.height === 800);
      await page.waitForSelector('[data-product-image="1"]:enabled',{state:'attached'});
    }
    const previous = heavy();
    await update.setInputFiles('public/img/adultos-mayores.jpg');
    await ready();
    assert.ok(heavy()>previous, 'Non-uniform photo automatically invokes AI');
    await page.click('#photoCancel');
    assert.equal(uploads.length,4);
    assert.ok(requests.every(url => url.startsWith(base) || url.startsWith('blob:')));
    assert.deepEqual(errors, []);
    console.log('PASS: local AI, JPEG/PNG/WebP, transparency, cancel, create and replace.');
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode=1; });

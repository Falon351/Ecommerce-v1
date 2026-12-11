// Run with Playwright available: node scripts/check-ui.cjs
// Uses a local static server and API fixtures; never writes to the real database.
const { chromium } = require('playwright');
const express = require('express');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { webAssets } = require('../lib/web-assets');
const compression = require('compression');

(async () => {
  const app = express();
  const assets = webAssets(process.env.CHECK_PRODUCTION === 'true');
  app.use(compression());
  assets.install(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) });
    const page = await browser.newPage();
    const errors = [];
    const requests = [];
    const checkoutRequests = [];
    let checkoutFails = false;
    let checkoutGate = null;
    const orderQueries = [];
    await page.addInitScript(() => Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copiedOrder=text;}}}));
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
    let user = null;
    const fixtureOrders = [
      {id:'1',code:'PA-2439571876',date:'2026-10-28T18:53:17Z',status:'Pendiente',role:'retail',total:9800,customer:{name:'Paula Solís',email:'paula.solis@example.com',phone:'3624000000'},items:[{name:'Toallitas delicadas',qty:2,unitPrice:4900,subtotal:9800}]},
      {id:'2',code:'PA-2439571877',date:'2026-10-28T18:55:00Z',status:'Confirmado',role:'guest',total:23000,customer:{name:'Cliente de prueba con un nombre largo',email:'nombre.largo.para.probar.el.diseno.del.pedido@example.com',phone:''},items:[{name:'Pañales premium para recién nacidos · presentación con nombre largo',qty:2,unitPrice:10000,subtotal:20000},{name:'Toallitas',qty:1,unitPrice:3000,subtotal:3000}]},
      {id:'3',code:'PA-2439571878',date:'2026-10-28T19:00:00Z',status:'Cancelado',role:'retail',total:1000,customer:{name:'Otra cuenta'},items:[]}
    ];
    const fixtureProducts = Array.from({length:500}, (_, i) => ({id:String(i+1),name:`Pañales ${i+1}`,detail:'Pack de prueba',category:'Pañales',categoryId:'1',price:1000,wholesalePrice:800,stock:20,minQty:1,wholesaleMin:2,image:assets.url('/img/images.jpg')}));
    const store = { name:'Pañales Ayacucho', heroEyebrow:'BIENESTAR Y CUIDADO PARA ADULTOS', heroTitle:'Comodidad y cuidado.\nTodos los días.', heroText:'Pañales para adultos y productos de higiene para vivir cada día con comodidad y confianza.', heroImage:assets.url('/img/adultos-mayores.jpg'), announcement:'Todo para su cuidado, en un solo lugar' };
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      requests.push(`${route.request().method()} ${url.pathname}`);
      let data = { ok:true };
      if (url.pathname === '/api/store') {
        await new Promise(resolve => setTimeout(resolve, 200));
        data = { store, session:user, categories:['Todos','Pañales'], products:fixtureProducts };
      }
      else if (/\/auth\/(login|register|wholesale-login)$/.test(url.pathname)) {
        if (url.pathname === '/api/auth/register') assert.equal('dni' in route.request().postDataJSON(),false);
        const ownerLogin = url.pathname === '/api/auth/login' && route.request().postDataJSON().email === 'owner@example.test';
        user = { id:'1', name:'Prueba', role:url.pathname.endsWith('wholesale-login') ? 'wholesale' : ownerLogin ? 'superadmin' : 'retail' };
        data = { user };
      } else if (url.pathname === '/api/auth/logout') user = null;
      else if (url.pathname === '/api/admin/dashboard') data = { products:0, categories:1, wholesalers:0, stock:0, lowStock:0, pending:0 };
      else if (url.pathname === '/api/admin/categories') data = [{id:'1',name:'Pañales',productCount:0}];
      else if (url.pathname === '/api/admin/products') data = fixtureProducts;
      else if (url.pathname === '/api/orders/whatsapp') {
        checkoutRequests.push(route.request().postDataJSON());
        if (checkoutGate) await checkoutGate;
        await new Promise(resolve => setTimeout(resolve, 250));
        if (checkoutFails) return route.fulfill({status:400,json:{error:'El stock cambió. Revisá tu carrito.'}});
        data={order:{id:'test',code:'PA-TEST'},whatsappUrl:base+'/#checkout-complete'};
      }
      else if (url.pathname === '/api/admin/orders') {
        const q=(url.searchParams.get('q')||'').toLowerCase(),status=url.searchParams.get('status');
        orderQueries.push({q,status});
        data=fixtureOrders.filter(order=>(!status||order.status===status)&&`${order.code} ${order.customer.name}`.toLowerCase().includes(q));
      }
      else if (/\/api\/admin\/orders\/\d+\/status$/.test(url.pathname)) {
        fixtureOrders.find(order => order.id === url.pathname.split('/')[4]).status = route.request().postDataJSON().status;
      }
      else if (/\/admin\/(products|wholesalers|orders)$/.test(url.pathname)) data = [];
      await route.fulfill({json:data});
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(base);
    // The hero is already populated while the store request is still pending.
    assert.match(await page.locator('#heroTitle').textContent(), /Comodidad y cuidado/);
    await page.waitForFunction(() => document.querySelectorAll('.product-card').length === 24);
    assert.equal(await page.locator('.product-card').count(), 24);
    const firstProductCard = await page.locator('.product-card').first().elementHandle();
    await page.click('#loadMoreProducts');
    assert.equal(await page.locator('.product-card').count(), 48);
    assert.equal(await firstProductCard.evaluate(node => node === document.querySelector('.product-card')), true, 'Loading more keeps existing cards and image nodes');
    await page.fill('#searchInput', 'Pañales 500');
    await page.waitForFunction(() => document.querySelectorAll('.product-card').length === 1);
    assert.match(await page.locator('.product-card h3').textContent(), /500/);
    await page.click('[data-add="500"]');
    assert.equal(await page.locator('#cartCount').textContent(), '1');
    assert.equal(await page.locator('#cartItems img').count(), 0, 'A closed cart does not create image requests');
    assert.equal(requests.includes('GET /api/contact'),false,'Healthy catalog includes contact without an extra request');
    await page.fill('#searchInput', '');
    await page.waitForFunction(() => document.querySelectorAll('.product-card').length === 24);
    await page.evaluate(() => scrollTo(0,0));
    const output = path.join(__dirname, '../artifacts');
    fs.mkdirSync(output, { recursive:true });
    await page.click('#cartButton');
    assert.equal(await page.locator('#cartItems .cart-row').count(),1,'Opening the cart renders the latest contents');
    assert.equal(await page.locator('#checkoutName').inputValue(),'');
    await page.click('#startCheckout');
    assert.equal(checkoutRequests.length,0,'A guest must provide a name before an order is sent');
    assert.equal(await page.locator('#checkoutName').evaluate(input=>input.validity.valid),false);
    await page.fill('#checkoutName','  Ana   Pérez  ');
    for (const [width,height] of [[390,844],[320,568]]) {
      await page.setViewportSize({width,height});
      await page.locator('#startCheckout').scrollIntoViewIfNeeded();
      assert.equal(await page.locator('#drawer').evaluate(drawer=>drawer.scrollWidth>drawer.clientWidth),false);
      await page.screenshot({path:path.join(output,`checkout-name-${width}.png`)});
    }
    const shopUrl = page.url();
    let finishCheckout;
    checkoutGate = new Promise(resolve => { finishCheckout = resolve; });
    const popupPromise = page.waitForEvent('popup');
    await page.click('#startCheckout');
    const orderPopup = await popupPromise;
    await page.locator('#cartItems [data-qty="1"]').click();
    assert.equal(await page.locator('#startCheckout').isDisabled(), true, 'Changing quantities must not allow a second in-flight order');
    await page.locator('#startCheckout').evaluate(button => button.dispatchEvent(new MouseEvent('click')));
    assert.equal(checkoutRequests.length, 1, 'The in-flight guard also prevents repeated checkout events');
    finishCheckout();
    checkoutGate = null;
    await orderPopup.waitForURL(/#checkout-complete$/);
    assert.equal(page.url(), shopUrl, 'Checkout keeps the store open');
    assert.equal(await orderPopup.evaluate(() => window.opener), null);
    assert.equal(await page.locator('#cartItems .cart-row').count(), 1, 'Checkout preserves the cart');
    await orderPopup.close();
    assert.equal(checkoutRequests[0].customerName,'Ana Pérez');
    assert.equal(checkoutRequests[0].items[0].id,'500');
    assert.equal(checkoutRequests[0].items[0].qty,1,'The submitted order preserves the quantity at click time');

    // Blocked popups retain an explicit link without creating a second order.
    await page.evaluate(() => { window.realOpen = window.open; window.open = () => null; });
    await page.click('#startCheckout');
    await page.waitForFunction(() => !!document.querySelector('#checkoutNote a'));
    assert.equal(page.url(), shopUrl);
    assert.equal(await page.locator('#checkoutNote a').getAttribute('target'), '_blank');
    await page.evaluate(() => { window.open = window.realOpen; delete window.realOpen; });
    const ordersBeforeLink = checkoutRequests.length;
    const fallbackPromise = page.waitForEvent('popup');
    await page.click('#checkoutNote a');
    const fallbackPopup = await fallbackPromise;
    await fallbackPopup.waitForURL(/#checkout-complete$/);
    assert.equal(checkoutRequests.length, ordersBeforeLink);
    await fallbackPopup.close();

    for (const restrictedOperation of ['open', 'navigate']) {
      await page.evaluate(operation => {
        window.realOpen = window.open;
        window.open = () => {
          if (operation === 'open') throw new Error('Window opening restricted');
          return { opener:null, closed:false, location:{ replace(){ throw new Error('Navigation restricted'); } } };
        };
      }, restrictedOperation);
      const before = checkoutRequests.length;
      await page.click('#startCheckout');
      await page.waitForFunction(() => !!document.querySelector('#checkoutNote a'));
      assert.equal(checkoutRequests.length, before + 1);
      assert.match(await page.locator('#checkoutNote').textContent(), /Solicitud PA-TEST creada/);
      assert.equal(page.url(), shopUrl);
      await page.evaluate(() => { window.open = window.realOpen; delete window.realOpen; });
    }

    // A rejected order closes the reserved tab and leaves the cart usable.
    checkoutFails = true;
    const failedPopupPromise = page.waitForEvent('popup');
    await page.click('#startCheckout');
    const failedPopup = await failedPopupPromise;
    if (!failedPopup.isClosed()) await failedPopup.waitForEvent('close');
    await page.waitForFunction(() => !document.getElementById('startCheckout').disabled);
    assert.match(await page.locator('#checkoutNote').textContent(), /El stock cambió/);
    assert.equal(await page.locator('#checkoutNote a').count(), 0);
    assert.equal(page.url(), shopUrl);
    assert.equal(errors.pop(), `400 ${base}/api/orders/whatsapp`);
    checkoutFails = false;
    await page.click('#copyOrder');
    await page.waitForFunction(()=>window.copiedOrder?.includes('*Cliente:* Ana Pérez'));
    await page.click('[data-close="drawer"]');
    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({width, height:900});
      const layout = await page.evaluate(() => {
        const hero = document.querySelector('.hero').getBoundingClientRect();
        const cta = document.querySelector('.hero .primary-button').getBoundingClientRect();
        return { overflow:document.documentElement.scrollWidth > innerWidth, contained:cta.bottom <= hero.bottom && cta.right <= hero.right, height:hero.height };
      });
      assert.equal(layout.overflow, false, `Horizontal overflow at ${width}`);
      assert.equal(layout.contained, true, `CTA outside hero at ${width}`);
      if (width >= 768) assert.ok(layout.height <= 420, `Hero too tall at ${width}`);
      if ([1440,390].includes(width)) await page.screenshot({path:path.join(output, `home-${width}.png`)});
    }
    await page.setViewportSize({width:1440,height:1000});
    // Dispatch a real DOM event: currentTarget becomes null after dispatch returns.
    async function submit(id, values) {
      await page.evaluate(({id,values}) => {
        const form = document.getElementById(id);
        for (const [key,value] of Object.entries(values)) form.elements.namedItem(key).value = value;
        form.dispatchEvent(new Event('submit', {bubbles:true,cancelable:true}));
      }, {id,values});
      await page.waitForFunction(id => !document.getElementById(id).hasAttribute('aria-busy'), id);
    }
    for (const [id, role] of [['loginForm','superadmin'], ['loginForm','retail'], ['registerForm','retail'], ['wholesaleLoginForm','wholesale']]) {
      await page.click('#accountButton');
      await submit(id, id === 'wholesaleLoginForm' ? {dni:'30111222',password:'password123'} : id === 'loginForm' ? {email:role === 'superadmin' ? 'owner@example.test' : 'test@example.com',password:'password123'} : {name:'Test',email:'test@example.com',phone:'12345678',password:'password123'});
      assert.equal(await page.locator('#registerForm [name="dni"]').count(),0);
      assert.equal(await page.locator('#checkoutName').inputValue(),'Prueba');
      assert.equal(await page.locator('#accountLabel').textContent(), role === 'superadmin' ? 'Dueño' : 'Prueba');
      assert.equal(await page.locator(`#${id} input[name=password]`).inputValue(), '');
      await page.click('#accountButton');
      for (const width of [1440, 390]) {
        await page.setViewportSize({width, height:1000});
        assert.equal(await page.locator('#adminPanelButton').isVisible(), role === 'superadmin', `Owner option visibility for ${role} at ${width}`);
      }
      if (role !== 'superadmin') {
        const before = requests.filter(request => request.includes('/api/admin/')).length;
        await page.locator('#adminPanelButton').evaluate(button => button.click());
        assert.equal(await page.locator('#adminModal').isVisible(), false);
        assert.equal(requests.filter(request => request.includes('/api/admin/')).length, before);
        await page.click('#accountButton');
      }
      await page.click('#logoutButton');
      await page.waitForFunction(() => document.getElementById('accountLabel').textContent === 'Ingresar');
      assert.equal(await page.locator('#checkoutName').inputValue(),'');
      assert.equal(await page.locator('#adminPanelButton').evaluate(button => getComputedStyle(button).display), 'none', 'Owner option stays hidden after logout');
    }
    await page.setViewportSize({width:1440,height:1000});
    await submit('recoveryRequestForm', {email:'test@example.com'});
    await submit('recoveryVerifyForm', {code:'123456',password:'password123',confirmPassword:'password123'});
    assert.equal(await page.locator('#recoverySuccess').evaluate(el => el.hidden), false);
    await submit('loginForm', {email:'owner@example.test',password:'password123'});
    await page.click('#accountButton'); await page.click('#adminPanelButton');
    await page.waitForFunction(() => document.getElementById('adminLoadMessage').textContent === '');
    assert.equal(requests.includes('GET /api/admin/products'), false, 'Dashboard must not download products');
    assert.equal(requests.includes('GET /api/admin/orders'), false, 'Dashboard must not download orders');
    await page.click('[data-admin-tab="products"]');
    await page.waitForFunction(() => document.getElementById('productCategorySelect').options.length > 0);
    assert.equal(await page.locator('.admin-product-card').count(), 30);
    await page.click('#loadMoreAdminProducts');
    assert.equal(await page.locator('.admin-product-card').count(), 60);
    await page.fill('#adminProductSearch', 'Pañales 500');
    await page.waitForFunction(() => document.querySelectorAll('.admin-product-card').length === 1);
    await page.click('[data-admin-tab="categories"]');
    await submit('createCategoryForm', {name:'Nueva categoría'});
    assert.match(await page.locator('#categoryCreateMessage').textContent(), /creada correctamente/);
    await page.click('[data-admin-tab="products"]');
    await submit('createProductForm', {name:'Producto',price:'100',wholesalePrice:'80',wholesaleMin:'2',stock:'10'});
    assert.equal(await page.locator('#createProductForm input[name=name]').inputValue(), '');
    await page.click('[data-admin-tab="wholesalers"]');
    await submit('createWholesaleForm', {name:'Mayorista',email:'may@example.com',dni:'30111222',phone:'123',password:'password123'});
    assert.equal(await page.locator('#createWholesaleForm input[name=name]').inputValue(), '');
    await page.click('[data-admin-tab="orders"]');
    await page.waitForFunction(() => document.querySelectorAll('.order-row').length === 3);
    await page.fill('#orderSearch','PAULA');
    await page.waitForFunction(() => document.querySelectorAll('.order-row').length === 1 && document.querySelector('.order-row').dataset.orderId === '1');
    assert.equal(orderQueries.at(-1).q,'paula');
    await page.fill('#orderSearch','2439571877');
    await page.waitForFunction(() => document.querySelectorAll('.order-row').length === 1 && document.querySelector('.order-row').dataset.orderId === '2');
    await page.fill('#orderSearch','No existe este pedido');
    await page.waitForFunction(() => document.querySelectorAll('.order-row').length === 0);
    await page.fill('#orderSearch','');
    await page.waitForFunction(() => document.querySelectorAll('.order-row').length === 3);
    assert.equal(await page.locator('[data-order-id="3"] [data-mark-paid]').count(),0);
    await page.click('[data-order-detail="2"]');
    for (const width of [1440,390,320]) {
      await page.setViewportSize({width,height:950});
      const layout = await page.locator('#orderDetailModal').evaluate(modal => {
        const contact = [...modal.querySelectorAll('dd')].map(node=>node.getBoundingClientRect());
        const first = modal.querySelector('.order-detail-items li');
        const name = first.firstElementChild.getBoundingClientRect();
        const amount = first.lastElementChild.getBoundingClientRect();
        return {overflow:modal.scrollWidth>modal.clientWidth,contactSeparated:contact[0].bottom<=contact[1].top,nameSeparated:name.right<=amount.left};
      });
      assert.equal(layout.overflow,false,`Order details overflow at ${width}`);
      assert.equal(layout.contactSeparated,true);
      assert.equal(layout.nameSeparated,true);
      assert.match(await page.locator('.order-detail-customer').textContent(),/No informado/);
      await page.locator('#orderDetailModal').screenshot({path:path.join(output,`order-details-${width}.png`)});
    }
    await page.click('#markOrderPaid');
    await page.waitForFunction(() => document.querySelector('#orderDetailMeta .order-status-badge').textContent === 'Pagado');
    assert.equal(await page.locator('#markOrderPaid').isVisible(),false);
    await page.click('#orderDetailModal .order-detail-actions [data-close]');
    await page.setViewportSize({width:1440,height:1000});
    await page.selectOption('#orderStatusFilter','Pagado');
    assert.equal(await page.locator('.order-row').count(),1);
    assert.equal(await page.locator('[data-mark-paid="2"]').isDisabled(),true);
    await page.selectOption('[data-order-status="2"]','Confirmado');
    await page.waitForFunction(() => document.querySelectorAll('.order-row').length === 0);
    await page.selectOption('#orderStatusFilter','all');
    await page.click('[data-mark-paid="1"]');
    await page.waitForFunction(() => document.querySelector('[data-order-id="1"]').dataset.status === 'Pagado');
    await page.selectOption('#orderStatusFilter','Pagado');
    await page.fill('#orderSearch','paula');
    await page.waitForFunction(() => document.querySelectorAll('.order-row').length === 1 && document.querySelector('.order-row').dataset.orderId === '1');
    await page.fill('#orderSearch','2439571877');
    await page.waitForFunction(() => document.querySelectorAll('.order-row').length === 0);
    assert.equal(orderQueries.at(-1).status,'Pagado');
    await page.selectOption('#orderStatusFilter','Confirmado');
    await page.waitForFunction(() => document.querySelectorAll('.order-row').length === 1 && document.querySelector('.order-row').dataset.orderId === '2');
    await page.fill('#orderSearch','');
    await page.selectOption('#orderStatusFilter','all');
    await page.waitForFunction(() => document.querySelectorAll('.order-row').length === 3);
    await page.locator('#adminModal').screenshot({path:path.join(output,'orders-paid-desktop.png')});
    await page.reload();
    await page.waitForFunction(() => document.getElementById('accountLabel').textContent === 'Dueño');
    await page.click('#accountButton'); await page.click('#adminPanelButton');
    await page.click('[data-admin-tab="orders"]');
    await page.waitForFunction(() => document.querySelector('[data-order-id="1"]')?.dataset.status === 'Pagado');
    assert.deepEqual(errors, []);
    for (const corrupt of ['"broken"','[]','42','null']) {
      await page.evaluate(value => localStorage.setItem('pa-cart-v3', value), corrupt);
      await page.reload();
      await page.waitForFunction(() => document.querySelectorAll('.product-card').length === 24);
      assert.deepEqual(errors, []);
    }
    const outagePage = await browser.newPage({ viewport: { width:390, height:844 } });
    let contactFallbackRequests = 0;
    await outagePage.route('**/api/**', async route => {
      if (new URL(route.request().url()).pathname === '/api/contact') {
        contactFallbackRequests++;
        return route.fulfill({ json:{whatsapp:'5491100000000'} });
      }
      return route.fulfill({ status:503, json:{error:'Base de datos no disponible'} });
    });
    await outagePage.goto(base);
    await outagePage.locator('#floatingWhatsapp').waitFor({state:'visible'});
    assert.equal(await outagePage.locator('#floatingWhatsapp').getAttribute('href'),'https://wa.me/5491100000000');
    assert.equal(contactFallbackRequests,1,'Contact remains available when the catalog fails');
    await outagePage.close();
    // A slow initial anonymous request must not undo a later login or its catalog.
    for (const staleStatus of [200, 503]) {
      const racePage = await browser.newPage();
      const raceErrors = [];
      racePage.on('pageerror', error => raceErrors.push(error.message));
      let finishInitial, initialStarted;
      const initialGate = new Promise(resolve => { finishInitial = resolve; });
      const started = new Promise(resolve => { initialStarted = resolve; });
      let storeRequests = 0;
      const signedInUser = { id:'10', name:'Dueño de prueba', role:'superadmin' };
      await racePage.route('**/api/**', async route => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === '/api/store') {
          if (++storeRequests === 1) {
            initialStarted();
            await initialGate;
            return route.fulfill({ status:staleStatus, json: staleStatus === 200
              ? { store, session:null, categories:['Todos'], products:[] }
              : { error:'Old request failed' } });
          }
          return route.fulfill({ json:{ store, session:signedInUser, categories:['Todos'], products:fixtureProducts } });
        }
        if (pathname === '/api/auth/login') return route.fulfill({ json:{ user:signedInUser } });
        throw new Error(`Unexpected race request: ${pathname}`);
      });
      await racePage.goto(base);
      await started;
      await racePage.click('#accountButton');
      await racePage.locator('#loginForm [name=email]').fill('owner@example.test');
      await racePage.locator('#loginForm [name=password]').fill('password123');
      await racePage.locator('#loginForm button[type=submit]').click();
      await racePage.waitForFunction(() => document.getElementById('accountLabel').textContent === 'Dueño');
      finishInitial();
      await racePage.waitForLoadState('networkidle');
      assert.equal(await racePage.locator('#accountLabel').textContent(), 'Dueño');
      assert.equal(await racePage.locator('.product-card').count(), 24);
      assert.deepEqual(raceErrors, []);
      await racePage.close();
    }
    console.log('PASS: 7 asynchronous forms, owner-only menu across roles and logout, 5 responsive widths, 500 products, catalog/admin pagination and search, lazy admin requests, invalid cart data, no browser errors.');
  } finally {
    await browser?.close();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode=1; });

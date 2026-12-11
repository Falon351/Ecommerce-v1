const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const serverRequire = require('node:module').createRequire(path.join(__dirname, '../server.js'));

function setup(query, cloud = {}, env = {}) {
  const routes = new Map();
  const guards = new Map();
  const middleware = [];
  const app = { set(){}, disable(){}, use(...args){ middleware.push(args); }, listen(){ return {close(){}}; } };
  for (const method of ['get','post','patch','delete']) app[method] = (url,...handlers) => {
    routes.set(`${method} ${url}`,handlers.at(-1));
    guards.set(`${method} ${url}`,handlers.slice(0,-1));
  };
  const noop = () => () => {};
  const express = Object.assign(() => app, {json:noop,urlencoded:noop,static:noop});
  const multer = Object.assign(() => ({single:noop}), {memoryStorage:()=>({}),MulterError:class extends Error{}});
  const pool = {query,connect:async()=>({query,release(){}})};
  const mocks = {dotenv:{config(){}},express,helmet:noop,'express-rate-limit':noop,'express-session':noop,'connect-pg-simple':()=>class{},bcryptjs:{hash:async()=> 'hash'},multer,'./lib/db':{pool},'./lib/cloudinary':{deliveryUrl:url=>url,...cloud},'./lib/email':{}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../server.js'),'utf8'), {
    require:name => mocks[name] || serverRequire(name), __dirname:path.join(__dirname,'..'), console,
    process:{env:{DATABASE_URL:'test',SESSION_SECRET:'test-secret-with-at-least-24-chars',...env},on(){}}
  });
  return {routes,middleware,guards};
}
function response() {
  return {statusCode:200,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;},setHeader(){}};
}
const fail = error => { throw error; };

test('public WhatsApp uses the owner setting and falls back to configuration during a database outage', async () => {
  const env = { STORE_WHATSAPP: '5491100000000' };
  for (const [query, expected] of [
    [async()=>({rowCount:1,rows:[{value:'+54 9 11 1234-5678'}]}), '5491112345678'],
    [async()=>({rowCount:1,rows:[{value:''}]}), ''],
    [async()=>({rowCount:0,rows:[]}), env.STORE_WHATSAPP],
    [async()=>{throw new Error('Database unavailable');}, env.STORE_WHATSAPP]
  ]) {
    const {routes} = setup(query, {}, env);
    const res = response();
    await routes.get('get /api/contact')({}, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.whatsapp, expected);
    assert.deepEqual(Object.keys(res.body), ['whatsapp']);
  }
});

test('retail registration works without a DNI and keeps email uniqueness', async () => {
  const inserts = [];
  const {routes} = setup(async (sql,params) => {
    if (sql.startsWith('SELECT')) return {rowCount:0,rows:[]};
    inserts.push({sql,params});
    return {rows:[{id:inserts.length,role:'retail',name:params[0],email:params[1],phone:params[2],dni:null}]};
  });
  for (const email of ['one@example.test','two@example.test']) {
    const req = {body:{name:'Ana Pérez',email,phone:'3624000000',password:'password123'},session:{regenerate(callback){callback();}}};
    const res = response();
    await routes.get('post /api/auth/register')(req,res,fail);
    assert.equal(res.statusCode,201);
    assert.equal(res.body.user.role,'retail');
    assert.equal(res.body.user.dni,'');
    assert.equal(req.session.user.email,email);
  }
  assert.equal(inserts.length,2);
  for (const insert of inserts) assert.doesNotMatch(insert.sql,/\bdni\b/);
  const duplicate = setup(async()=>({rowCount:1,rows:[{id:1}]}));
  const res = response();
  await duplicate.routes.get('post /api/auth/register')({body:{name:'Ana',email:'one@example.test',password:'password123'}},res,fail);
  assert.equal(res.statusCode,409);
});

test('owner number changes reach the catalog, floating contact and checkout together', async () => {
  let number = '5493624662654';
  let offline = false;
  const { routes } = setup(async (sql, params) => {
    if (offline) throw new Error('Database unavailable');
    if (sql.startsWith('INSERT INTO settings')) { number = JSON.parse(params[1]); return { rows: [] }; }
    if (sql.includes('FROM settings')) return { rows: [{ key: 'whatsapp', value: number }] };
    if (sql.includes('FROM categories')) return { rows: [] };
    if (sql.includes('FROM products')) return { rows: [{ id: '1', name: 'Producto', price: 100, stock: 10 }] };
    if (sql.includes('INSERT INTO orders')) return { rows: [{ id: '1' }] };
    throw new Error(sql);
  }, {}, { STORE_WHATSAPP: '5491100000000' });
  for (const value of ['+54 9 362 466-2654', '+54 9 11 1234-5678']) {
    const update = response();
    await routes.get('patch /api/admin/settings')({ body: { whatsapp: value } }, update, fail);
    for (const key of ['get /api/contact', 'get /api/admin/settings', 'get /api/store']) {
      const res = response();
      await routes.get(key)({ session: {} }, res, fail);
      assert.equal(res.body.store?.contact.whatsapp ?? res.body.whatsapp, number);
    }
    const order = response();
    await routes.get('post /api/orders/whatsapp')({ body: { customerName: 'Ana Pérez', items: [{ id: '1', qty: 1 }] }, session: {} }, order, fail);
    assert.equal(order.statusCode, 201);
    assert.equal(new URL(order.body.whatsappUrl).pathname, '/' + number);
  }
  offline = true;
  const fallback = response();
  await routes.get('get /api/contact')({}, fallback);
  assert.equal(fallback.body.whatsapp, number, 'An outage must not restore the outdated environment number');
  await assert.rejects(routes.get('post /api/orders/whatsapp')({ body: { customerName: 'Ana', items: [{ id: '1', qty: 1 }] }, session: {} }, response(), fail), /Database unavailable/);
});

test('every order requires a name before querying products, even with a signed-in account', async () => {
  const {routes} = setup(async()=>{throw new Error('No database query is needed for a missing name');});
  for (const customerName of [undefined,'','  ','A','A'.repeat(101),{},123]) {
    for (const user of [null,{id:'1',name:'Account name',role:'retail'}]) {
      const res = response();
      await routes.get('post /api/orders/whatsapp')({body:{customerName,items:[{id:'1',qty:1}]},session:{user}},res,fail);
      assert.equal(res.statusCode,400);
      assert.match(res.body.error,/nombre/);
    }
  }
});

test('order search uses the database and combines customer name/code with status safely', async () => {
  let captured;
  const {routes} = setup(async(sql,params)=>{captured={sql,params};return {rows:[]};});
  await routes.get('get /api/admin/orders')({query:{q:'Ana Pérez',status:'Pagado'}},response(),fail);
  assert.match(captured.sql,/code ILIKE \$2 OR customer_name ILIKE \$2/);
  assert.equal(captured.params[0],'Pagado');
  assert.equal(captured.params[1],'%Ana Pérez%');
  assert.ok(captured.sql.indexOf('WHERE')<captured.sql.indexOf('LIMIT'));
  await routes.get('get /api/admin/orders')({query:{q:'PA-123_%'}},response(),fail);
  assert.equal(captured.params[0],'%PA-123\\_\\%%');
  assert.doesNotMatch(captured.sql,/PA-123/);
});

test('only the owner can mark orders paid; paid status can be filtered and corrected', async () => {
  const calls = [];
  const {routes,guards} = setup(async (sql,params) => {
    calls.push({sql,params});
    return {rowCount:1,rows:[{id:7,status:params?.[0],total:100,items:[]}]};
  });
  const key = 'patch /api/admin/orders/:id/status';
  const guard = guards.get(key)[0];
  for (const user of [null,{role:'retail'},{role:'wholesale'}]) {
    const res = response();
    guard({session:{user}},res,()=>{throw new Error('Only the owner may change payment status');});
    assert.equal(res.statusCode,403);
  }
  let allowed = false;
  guard({session:{user:{role:'superadmin'}}},response(),()=>{allowed=true;});
  assert.equal(allowed,true);
  assert.equal(calls.length,0);
  for (const status of ['Pagado','Confirmado']) {
    const res = response();
    await routes.get(key)({params:{id:'7'},body:{status}},res,fail);
    assert.equal(res.statusCode,200);
    assert.equal(calls.at(-1).params[0],status);
    assert.equal(calls.at(-1).params[1],7);
  }
  const before = calls.length;
  const invalid = response();
  await routes.get(key)({params:{id:'7'},body:{status:'Invalid'}},invalid,fail);
  assert.equal(invalid.statusCode,400);
  assert.equal(calls.length,before);
  const filtered = response();
  await routes.get('get /api/admin/orders')({query:{status:'Pagado'}},filtered,fail);
  assert.match(calls.at(-1).sql,/WHERE status=\$1/);
  assert.equal(calls.at(-1).params[0],'Pagado');
  assert.equal(filtered.body[0].status,'Pagado');
  await routes.get('delete /api/admin/orders/closed/all')({},response(),fail);
  assert.doesNotMatch(calls.at(-1).sql,/Pagado/,'Paid orders must not be removed by cleaning confirmed/cancelled requests');
});

test('product creation and photo replacement validate transparency before upload or database changes', async () => {
  const sharp = require('sharp');
  const current = {id:1,name:'Product',detail:'',category_id:1,price:100,wholesale_price:80,wholesale_min:1,stock:5,badge:'',image_url:'old.webp',image_public_id:'old'};
  let uploads = 0, writes = 0, deleted;
  const { routes } = setup(async sql => {
    if (sql.startsWith('SELECT * FROM products')) return {rowCount:1,rows:[current]};
    if (sql.startsWith('SELECT id FROM categories')) return {rowCount:1,rows:[{id:1}]};
    writes++;
    return {rowCount:1,rows:[{id:2}]};
  }, {
    uploadBuffer: async buffer => {
      const metadata = await sharp(buffer).metadata();
      assert.equal(metadata.width,800);
      assert.equal(metadata.height,800);
      assert.equal(metadata.format,'webp');
      assert.equal(metadata.hasAlpha,true);
      uploads++;
      return {secure_url:'new.webp',public_id:'new'};
    },
    destroy: async id => {assert.ok(writes > 0, 'Old image must survive until the database update'); deleted=id;}
  });
  const opaque = await sharp({create:{width:20,height:30,channels:4,background:'#fff'}}).png().toBuffer();
  const body = {name:'Product',categoryId:1,price:100,wholesalePrice:80};
  for (const route of ['post /api/admin/products','patch /api/admin/products/:id']) {
    await assert.rejects(routes.get(route)({body,params:{id:'1'},file:{buffer:opaque}},response(),fail), {code:'INVALID_PRODUCT_IMAGE'});
  }
  assert.equal(uploads,0);
  assert.equal(writes,0);
  assert.equal(deleted,undefined);
  const cutout = await sharp({create:{width:20,height:30,channels:4,background:'#fff'}})
    .extend({top:10,bottom:40,left:10,right:50,background:{r:0,g:0,b:0,alpha:0}}).png().toBuffer();
  for (const [route,status] of [['post /api/admin/products',201],['patch /api/admin/products/:id',200]]) {
    const res = response();
    await routes.get(route)({body,params:{id:'1'},file:{buffer:cutout}},res,fail);
    assert.equal(res.statusCode,status);
  }
  assert.equal(uploads,2);
  assert.equal(writes,2);
  assert.equal(deleted,'old');
});

test('orders reject duplicate products and malformed quantities before querying', async () => {
  const {routes} = setup(async () => {throw new Error('Unexpected DB query');});
  const handler = routes.get('post /api/orders/whatsapp');
  for (const items of [[{id:'1',qty:2},{id:'1',qty:3}],[null],[{id:'abc',qty:1}],[{id:'1',qty:1.5}],[{id:'1',qty:-1}],[]]) {
    const res = response();
    await handler({body:{customerName:'Ana Pérez',items},session:{}},res,fail);
    assert.equal(res.statusCode,400);
  }
});
test('orders validate stock and wholesale minimum and calculate server prices', async () => {
  const product = {id:'1',name:'Pañales',price:100,wholesale_price:80,wholesale_min:3,stock:10};
  let saved;
  const {routes} = setup(async (sql,params) => {
    if (sql.includes('FROM products')) return {rows:[product]};
    if (sql.includes('FROM settings')) return {rowCount:1,rows:[{value:'5491112345678'}]};
    if (sql.includes('INSERT INTO orders')) {saved=params;return {rows:[{id:'5'}]};}
    throw new Error(sql);
  });
  const handler = routes.get('post /api/orders/whatsapp');
  for (const [qty,role,expected] of [[11,'retail',400],[2,'wholesale',400],[3,'wholesale',201]]) {
    const res = response();
    await handler({body:{customerName:'  Ana\n Pérez  ',items:[{id:'1',qty,price:1}]},session:{user:{id:'1',role}}},res,fail);
    assert.equal(res.statusCode,expected);
    if (expected === 201) {
      assert.equal(saved[2],'Ana Pérez');
      const message = new URL(res.body.whatsappUrl).searchParams.get('text');
      assert.ok(message.includes(`*Pedido:* ${res.body.order.code}\n*Cliente:* Ana Pérez`));
    }
  }
  assert.equal(saved.at(-1),240);
  assert.equal(JSON.parse(saved.at(-2))[0].unitPrice,80);
});
test('disabled accounts lose persisted role on the next request', async () => {
  const {middleware} = setup(async () => ({rows:[]}));
  const refresh = middleware.find(args => args[0] === '/api' && args[1].constructor.name === 'AsyncFunction')[1];
  const req = {session:{user:{id:'1',role:'wholesale'}}};
  let continued = false;
  await refresh(req,response(),error => {if(error) throw error;continued=true;});
  assert.equal(req.session.user,null);
  assert.equal(continued,true);
});

test('catalog batches settings and keeps retail/wholesale prices isolated', async () => {
  const queries = [];
  const {routes} = setup(async sql => {
    queries.push(sql);
    if (sql.includes('FROM products')) return {rows:[{id:'1',name:'Pañales',price:100,wholesale_price:80,wholesale_min:4,stock:20}]};
    if (sql.includes('FROM categories')) return {rows:[{name:'Pañales'}]};
    if (sql.includes('FROM settings')) return {rows:[{key:'whatsapp',value:'5491112345678'}]};
    throw new Error(sql);
  });
  for (const [role,price,min] of [['retail',100,1],['wholesale',80,4]]) {
    const res = response();
    const before = queries.length;
    await routes.get('get /api/store')({session:{user:{role}}},res,fail);
    assert.equal(queries.length-before,3);
    assert.equal(res.body.products[0].price,price);
    assert.equal(res.body.products[0].minQty,min);
    assert.equal(res.body.store.contact.whatsapp,'5491112345678');
    assert.equal(res.body.products[0].wholesale_price,undefined);
  }
});
test('recovery code reuse is rejected atomically without changing password', async () => {
  const queries = [];
  const {routes} = setup(async sql => {
    queries.push(sql);
    if (sql.startsWith('SELECT')) return {rowCount:1,rows:[{id:'1'}]};
    return {rowCount:0,rows:[]};
  });
  const res = response();
  await routes.get('post /api/auth/recovery/verify')({body:{email:'a@b.com',code:'123456',password:'password123'}},res,fail);
  assert.equal(res.statusCode,400);
  assert.ok(queries.includes('ROLLBACK'));
  assert.ok(!queries.some(sql => sql.startsWith('UPDATE users')));
});

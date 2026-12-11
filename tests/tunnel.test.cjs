const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const express = require('express');
const session = require('express-session');
const root = path.join(__dirname, '..');
const serverRequire = require('node:module').createRequire(path.join(root, 'server.js'));

test('local HTTPS tunnel supports login and sessions without allowing foreign origins', async () => {
  const app = express(), listen = app.listen;
  app.listen = () => ({ close(){} });
  let queries = 0;
  const user = {id:'1',role:'retail',name:'Tester',email:'test@example.test',password_hash:'test-only-hash'};
  const mocks = {
    dotenv:{config(){}}, express:Object.assign(() => app, express),
    './lib/db':{pool:{query:async sql => {
      assert.match(sql,/FROM users/);
      queries++;
      return {rows:[user],rowCount:1};
    }}},
    // Use a real session middleware and an in-memory test store, never PostgreSQL.
    'connect-pg-simple':() => session.MemoryStore,
    bcryptjs:{compare:async password => password === 'test-password'},
    './lib/email':{}, './lib/image-storage':{createImageStorage:()=>({install(){}})}
  };
  vm.runInNewContext(fs.readFileSync(path.join(root,'server.js'),'utf8'), {
    require:name => mocks[name] || serverRequire(name), __dirname:root, console,
    process:{env:{NODE_ENV:'development',DATABASE_URL:'test',SESSION_SECRET:'test-secret-with-at-least-24-chars'},on(){}}
  });
  app.listen = listen;
  const trust = app.get('trust proxy fn');
  assert.equal(trust('127.0.0.1'),true);
  assert.equal(trust('::1'),true);
  assert.equal(trust('203.0.113.20'),false);
  const server = app.listen(0,'127.0.0.1');
  await new Promise((resolve,reject) => {server.once('listening',resolve);server.once('error',reject);});
  const publicHost = 'preview.example.test';
  const tunnelHeaders = {host:publicHost,origin:`https://${publicHost}`,'x-forwarded-proto':'https'};
  async function request(headers, method='POST', url='/api/auth/login') {
    return new Promise((resolve,reject) => {
      const req=http.request({host:'127.0.0.1',port:server.address().port,path:url,method,headers:{'content-type':'application/json',...headers}},res=>{
        const chunks=[];
        res.on('data',chunk=>chunks.push(chunk));
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:JSON.parse(Buffer.concat(chunks).toString())}));
      });
      req.on('error',reject);
      req.end(method==='POST' ? JSON.stringify({email:user.email,password:'test-password'}) : undefined);
    });
  }
  try {
    const login = await request(tunnelHeaders);
    assert.equal(login.status,200);
    assert.equal(login.body.user.id,'1');
    const cookie=login.headers['set-cookie'][0];
    assert.match(cookie,/; Secure/);
    assert.match(cookie,/; HttpOnly/);
    const persisted=await request({...tunnelHeaders,cookie:cookie.split(';')[0]},'GET','/api/session');
    assert.equal(persisted.status,200);
    assert.equal(persisted.body.user.id,'1');
    const local=await request({host:'localhost:3000',origin:'http://localhost:3000'});
    assert.equal(local.status,200);
    assert.doesNotMatch(local.headers['set-cookie'][0],/; Secure/);
    const before=queries;
    for(const headers of [
      {...tunnelHeaders,origin:'https://other.example.test'},
      {...tunnelHeaders,origin:'null'},
      {...tunnelHeaders,origin:'https://other.example.test','x-forwarded-host':'other.example.test'},
      {host:'localhost:3000',origin:'http://localhost:4000'}
    ]) assert.equal((await request(headers)).status,403);
    assert.equal(queries,before,'Rejected origins must not reach the login query');
    app.set('trust proxy',false);
    assert.equal((await request(tunnelHeaders)).status,403,'Forwarded HTTPS is ignored without a trusted proxy');
  } finally {await new Promise(resolve=>server.close(resolve));}
});

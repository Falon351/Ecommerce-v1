const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const dotenv = require('dotenv');
const { microsoftConfiguration, saveAuthorization, readAuthorization, createMicrosoftTokenProvider, authorizeMicrosoft } = require('../lib/microsoft-mail');
const { connectMicrosoftMail } = require('../scripts/connect-microsoft-mail');
const { configurationErrors } = require('../scripts/check-production');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'panales-mail-'));
  t.after(() => fs.rm(root, {recursive:true,force:true}));
  const env = { SMTP_AUTH:'microsoft',SMTP_USER:'sender@hotmail.com',MICROSOFT_CLIENT_ID:'00000000-0000-4000-8000-000000000001',MICROSOFT_TOKEN_FILE:path.join(root,'private','mail.oauth.json') };
  return {root,env,config:microsoftConfiguration(env)};
}
const response = (data, ok = true) => ({ok, async json(){return data;}});

test('Microsoft token refresh is shared, cached, rotated privately and renewed after expiry/rejection', async t => {
  const {env,config} = await fixture(t);
  await saveAuthorization(config,'refresh-0');
  let clock = 1000, calls = 0;
  const getToken = createMicrosoftTokenProvider(env, {now:()=>clock, fetchImpl:async(url, options) => {
    assert.equal(url,'https://login.microsoftonline.com/consumers/oauth2/v2.0/token');
    assert.equal(options.body.get('refresh_token'),`refresh-${calls}`);
    assert.match(options.body.get('scope'), /SMTP.Send/);
    assert.ok(options.signal);
    calls++;
    return response({access_token:`access-${calls}`,refresh_token:`refresh-${calls}`,expires_in:3600});
  }});
  const results = await Promise.all([getToken(), getToken(), getToken()]);
  assert.equal(calls,1);
  assert.ok(results.every(value=>value.accessToken==='access-1'));
  await getToken();
  assert.equal(calls,1);
  clock += 3600000;
  assert.equal((await getToken()).accessToken,'access-2');
  assert.equal((await getToken(true)).accessToken,'access-3');
  assert.equal((await readAuthorization(config)).refreshToken,'refresh-3');
  const saved = await fs.readFile(config.file,'utf8');
  assert.ok(!saved.includes('access-'));
  if(process.platform !== 'win32') assert.equal((await fs.stat(config.file)).mode & 0o777,0o600);
  assert.deepEqual(await fs.readdir(path.dirname(config.file)),['mail.oauth.json']);
});

test('Microsoft rejects mismatched authorization and sanitizes remote errors without leaking credentials', async t => {
  const {env,config} = await fixture(t);
  await saveAuthorization(config,'private-refresh');
  let calls = 0;
  const fetchImpl = async()=> {calls++;return response({error:'invalid_grant',error_description:'private-refresh secret'},false);};
  await assert.rejects(createMicrosoftTokenProvider({...env,SMTP_USER:'other@hotmail.com'},{fetchImpl})(), /no corresponde/);
  assert.equal(calls,0);
  const provider = createMicrosoftTokenProvider(env,{fetchImpl});
  for(let i=0;i<2;i++) await assert.rejects(provider(), error=>error.code==='invalid_grant' && !error.message.includes('private-refresh'));
  assert.equal(calls,2,'A failure must not leave a rejected promise cached forever');
  assert.equal((await readAuthorization(config)).refreshToken,'private-refresh');
  assert.throws(()=>microsoftConfiguration({...env,MICROSOFT_TOKEN_FILE:path.resolve(__dirname,'../public/token.json')}));
  assert.throws(()=>microsoftConfiguration({...env,UPLOAD_DIR:path.dirname(config.file)}));
});

test('device authorization waits for user consent, slows polling and does not print tokens', async t => {
  const {config} = await fixture(t);
  const displayed=[], waits=[];
  let clock=0, polls=0;
  const result=await authorizeMicrosoft(config, {
    now:()=>clock, display:text=>displayed.push(text), sleep:async ms=>{waits.push(ms);clock+=ms;},
    fetchImpl:async url=> {
      if(url.endsWith('/devicecode')) return response({device_code:'private-device',user_code:'ABCD-1234',expires_in:900,interval:5});
      polls++;
      if(polls===1) return response({error:'authorization_pending'},false);
      if(polls===2) return response({error:'slow_down'},false);
      return response({access_token:'private-access',refresh_token:'private-refresh'});
    }
  });
  assert.deepEqual(waits,[5000,5000,10000]);
  assert.equal(result.refresh_token,'private-refresh');
  assert.match(displayed.join(),/ABCD-1234/);
  assert.doesNotMatch(displayed.join(),/private-/);
});

test('device authorization stops on cancellation and expiry', async t => {
  const {config}=await fixture(t);
  for(const cancelled of [true,false]) {
    let clock=0,polls=0;
    await assert.rejects(authorizeMicrosoft(config,{
      display(){},now:()=>clock,sleep:async ms=>{clock+=ms;},
      fetchImpl:async url=> {
        if(url.endsWith('/devicecode')) return response({device_code:'private',user_code:'ABCD',expires_in:11,interval:5});
        polls++;
        return response({error:cancelled?'authorization_declined':'authorization_pending'},false);
      }
    }),cancelled?/authorization_declined/:/Venció/);
    assert.equal(polls,cancelled?1:2);
  }
});

test('connecting Microsoft verifies the selected mailbox without sending and preserves store configuration', async t => {
  const {root,env,config}=await fixture(t);
  const original='DATABASE_URL="postgresql://panales@localhost/panales?host=/var/run/postgresql"\nSESSION_SECRET="keep$#\\literal"\nSMTP_PASS="old"\n';
  const file=path.join(root,'.env');
  await fs.writeFile(file,original);
  let checked=0,closed=0,fail=true;
  const options={root,authorize:async()=>({access_token:'private-access',refresh_token:'private-refresh'}),createTransport:settings=>{
    assert.equal(settings.auth.user,config.user);
    assert.equal(settings.requireTLS,true);
    return {async verify(){checked++;if(fail)throw new Error('private-access');},close(){closed++;},sendMail(){assert.fail('Must not send mail during authorization');}};
  }};
  await assert.rejects(connectMicrosoftMail(config.clientId,config.user,config.file,options),/no aceptó/);
  assert.equal(await fs.readFile(file,'utf8'),original);
  await assert.rejects(fs.access(config.file));
  fail=false;
  await connectMicrosoftMail(config.clientId,config.user,config.file,options);
  const updated=await fs.readFile(file,'utf8'),parsed=dotenv.parse(updated);
  assert.ok(updated.startsWith(original.split('SMTP_PASS')[0]));
  assert.equal(parsed.SMTP_PASS,'');
  assert.equal(parsed.SMTP_AUTH,'microsoft');
  assert.equal(parsed.SESSION_SECRET,dotenv.parse(original).SESSION_SECRET);
  assert.doesNotMatch(updated,/private-access|private-refresh/);
  assert.equal((await readAuthorization(config)).refreshToken,'private-refresh');
  assert.equal(checked,2);assert.equal(closed,2);
  assert.deepEqual(configurationErrors({...env,NODE_ENV:'production',IMAGE_STORAGE:'local',UPLOAD_DIR:path.join(root,'photos'),DATABASE_URL:'postgresql://user@localhost/store',SESSION_SECRET:'s'.repeat(32),RECOVERY_PEPPER:'r'.repeat(32),STORE_WHATSAPP:'5493624662654'}),[]);
});

test('Microsoft mail uses OAuth and sends each code only to its customer, never the owner', async () => {
  const messages=[],renewals=[];
  let builds=0,settings;
  const module={exports:{}};
  vm.runInNewContext(await fs.readFile(path.join(__dirname,'../lib/email.js'),'utf8'),{
    module,console,process:{env:{SMTP_AUTH:'microsoft',SMTP_USER:'sender@hotmail.com',MICROSOFT_CLIENT_ID:'test',MICROSOFT_TOKEN_FILE:'private'}},
    require:name=>name==='nodemailer'?{createTransport:options=>{builds++;settings=options;return{async sendMail(message){messages.push(message);}};}}:{createMicrosoftTokenProvider:()=>async renew=>{renewals.push(renew);return{accessToken:'test-token',expires:200000};}}
  });
  for(const [to,code] of [['first@example.test','123456'],['second@example.test','654321']]) {
    await module.exports.sendRecoveryCode({to,name:'Ana',code});
    assert.equal(messages.at(-1).to,to);
    assert.equal(messages.at(-1).from.address,'sender@hotmail.com');
    assert.match(messages.at(-1).text,new RegExp(code));
    assert.equal(messages.at(-1).cc,undefined);assert.equal(messages.at(-1).bcc,undefined);
  }
  assert.equal(builds,1);assert.equal(settings.auth.type,'OAuth2');
  assert.equal(settings.auth.pass,undefined);assert.equal(settings.requireTLS,true);
  for(const force of [false,true]) await new Promise((resolve,reject)=>settings.auth.provisionCallback('sender@hotmail.com',force,(error,token,expires)=>{
    if(error)return reject(error);
    assert.equal(token,'test-token');assert.equal(expires,140000);resolve();
  }));
  assert.deepEqual(renewals,[false,true]);
});

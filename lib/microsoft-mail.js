const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const SCOPE = 'https://outlook.office.com/SMTP.Send offline_access';
const AUTHORITY = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/';
const ROOT = path.resolve(__dirname, '..');

function inside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

function microsoftConfiguration(env = process.env) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(env.MICROSOFT_CLIENT_ID || '')) {
    throw new Error('Falta un MICROSOFT_CLIENT_ID válido de la aplicación de Microsoft.');
  }
  const file = env.MICROSOFT_TOKEN_FILE;
  if (!file || !path.isAbsolute(file) || inside(ROOT, path.resolve(file)) ||
      (env.UPLOAD_DIR && inside(path.resolve(env.UPLOAD_DIR), path.resolve(file)))) {
    throw new Error('MICROSOFT_TOKEN_FILE debe ser una ruta absoluta privada fuera del código y de las fotos.');
  }
  const user = String(env.SMTP_USER || '').trim().toLowerCase();
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(user)) throw new Error('SMTP_USER debe ser el correo de la cuenta Microsoft autorizada.');
  return { clientId: env.MICROSOFT_CLIENT_ID, file: path.resolve(file), user };
}

async function microsoftRequest(endpoint, parameters, fetchImpl = fetch) {
  if (!['token', 'devicecode'].includes(endpoint)) throw new Error('Solicitud Microsoft inválida.');
  let response, data;
  try {
    response = await fetchImpl(AUTHORITY + endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(parameters), signal: AbortSignal.timeout(10000), redirect: 'error'
    });
    data = await response.json();
  } catch { throw new Error('No se pudo conectar con Microsoft. Intentá nuevamente.'); }
  if (!response.ok || data.error) {
    const known = ['authorization_pending', 'slow_down', 'authorization_declined', 'expired_token', 'invalid_grant', 'invalid_client', 'unauthorized_client', 'invalid_scope'];
    const code = known.includes(data.error) ? data.error : 'microsoft_auth_error';
    // Never include provider response bodies, credentials or token values in logs.
    throw Object.assign(new Error(`Microsoft no autorizó el correo (${code}).`), { code });
  }
  return data;
}

async function saveAuthorization(config, refreshToken) {
  if (typeof refreshToken !== 'string' || !refreshToken) throw new Error('Microsoft no entregó autorización para renovar el acceso.');
  await fs.mkdir(path.dirname(config.file), { recursive: true, mode: 0o700 });
  const temporary = `${config.file}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify({clientId:config.clientId, user:config.user, refreshToken}), { flag:'wx', mode:0o600 });
    await fs.rename(temporary, config.file);
  } finally {
    await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

async function readAuthorization(config) {
  let saved;
  try { saved = JSON.parse(await fs.readFile(config.file, 'utf8')); }
  catch { throw new Error('Falta conectar la cuenta Microsoft o no se puede leer su autorización privada.'); }
  if (saved.clientId !== config.clientId || saved.user !== config.user || typeof saved.refreshToken !== 'string' || !saved.refreshToken) {
    throw new Error('La autorización guardada no corresponde a esta cuenta y aplicación. Volvé a conectar Microsoft.');
  }
  return saved;
}

function createMicrosoftTokenProvider(env = process.env, { fetchImpl = fetch, now = Date.now } = {}) {
  const config = microsoftConfiguration(env);
  let cached, pending;
  async function refresh() {
    const saved = await readAuthorization(config);
    const data = await microsoftRequest('token', {
      client_id:config.clientId, grant_type:'refresh_token', refresh_token:saved.refreshToken, scope:SCOPE
    }, fetchImpl);
    if (typeof data.access_token !== 'string' || !data.access_token || !Number.isFinite(Number(data.expires_in)) || Number(data.expires_in) <= 0) {
      throw new Error('Microsoft devolvió una autorización incompleta.');
    }
    if (data.refresh_token) await saveAuthorization(config, data.refresh_token);
    cached = { accessToken:data.access_token, expires:now() + Number(data.expires_in) * 1000 };
    return cached;
  }
  return function getToken(force = false) {
    if (pending) return pending;
    if (!force && cached && cached.expires > now() + 60000) return Promise.resolve(cached);
    pending = refresh().finally(() => { pending = null; });
    return pending;
  };
}

async function authorizeMicrosoft(config, { fetchImpl = fetch, display = console.log, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = Date.now } = {}) {
  const device = await microsoftRequest('devicecode', {client_id:config.clientId,scope:SCOPE}, fetchImpl);
  if (typeof device.device_code !== 'string' || !/^[A-Z0-9-]+$/i.test(device.user_code || '') || !(Number(device.expires_in) > 0)) {
    throw new Error('Microsoft no devolvió un código de autorización válido.');
  }
  display(`Abrí https://microsoft.com/devicelogin e ingresá este código: ${device.user_code}`);
  display(`Iniciá sesión con ${config.user} y autorizá el envío de correo. No cierres esta terminal.`);
  const deadline = now() + Math.min(Number(device.expires_in), 900) * 1000;
  let interval = Math.max(5, Math.min(Number(device.interval) || 5, 30));
  while (now() < deadline) {
    await sleep(interval * 1000);
    if (now() >= deadline) break;
    try {
      return await microsoftRequest('token', {client_id:config.clientId,grant_type:'urn:ietf:params:oauth:grant-type:device_code',device_code:device.device_code}, fetchImpl);
    } catch (error) {
      if (error.code === 'authorization_pending') continue;
      if (error.code === 'slow_down') { interval = Math.min(interval + 5, 60); continue; }
      throw error;
    }
  }
  throw new Error('Venció el código. Ejecutá nuevamente la conexión con Microsoft.');
}

module.exports = { microsoftConfiguration, microsoftRequest, saveAuthorization, readAuthorization, createMicrosoftTokenProvider, authorizeMicrosoft };

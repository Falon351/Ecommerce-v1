const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const nodemailer = require('nodemailer');
const { microsoftConfiguration, authorizeMicrosoft, saveAuthorization } = require('../lib/microsoft-mail');

async function connectMicrosoftMail(clientId, user, tokenFile, { root = path.resolve(__dirname, '..'), authorize = authorizeMicrosoft, createTransport = nodemailer.createTransport } = {}) {
  const envFile = path.join(root, '.env');
  const previous = await fs.readFile(envFile, 'utf8');
  const existing = require('dotenv').parse(previous);
  const config = microsoftConfiguration({ ...existing, SMTP_USER:user, MICROSOFT_CLIENT_ID:clientId, MICROSOFT_TOKEN_FILE:tokenFile });
  const authorization = await authorize(config);
  if (typeof authorization.access_token !== 'string' || !authorization.access_token || typeof authorization.refresh_token !== 'string' || !authorization.refresh_token) {
    throw new Error('Microsoft no entregó una autorización completa para enviar y renovar el acceso.');
  }
  const transport = createTransport({
    host:'smtp-mail.outlook.com', port:587, secure:false, requireTLS:true,
    auth:{type:'OAuth2',user:config.user,accessToken:authorization.access_token},
    connectionTimeout:10000,greetingTimeout:10000,socketTimeout:30000
  });
  try { await transport.verify(); }
  catch { throw new Error('Microsoft no aceptó el acceso SMTP. Verificá la cuenta autorizada y el permiso SMTP.Send.'); }
  finally { transport.close(); }
  // SMTP verifies the selected mailbox; this check does not send any email.
  await saveAuthorization(config, authorization.refresh_token);
  const values = {
    SMTP_AUTH:'microsoft', SMTP_HOST:'smtp-mail.outlook.com', SMTP_PORT:'587', SMTP_SECURE:'false',
    SMTP_USER:config.user, SMTP_PASS:'', SMTP_FROM:`Pañales Ayacucho <${config.user}>`,
    MICROSOFT_CLIENT_ID:config.clientId, MICROSOFT_TOKEN_FILE:config.file.split(path.sep).join('/')
  };
  const pattern = new RegExp(`^[\\t ]*(?:export[\\t ]+)?(?:${Object.keys(values).join('|')})[\\t ]*=.*$`, 'gm');
  const next = previous.replace(pattern, '').trimEnd() + '\n' + Object.entries(values).map(([key,value]) => `${key}=${JSON.stringify(value)}`).join('\n') + '\n';
  const temporary = `${envFile}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, next, {flag:'wx',mode:0o600});
    await fs.rename(temporary, envFile);
  } finally {
    await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

if (require.main === module) {
  connectMicrosoftMail(process.argv[2], process.argv[3], process.argv[4])
    .then(() => console.log('Cuenta Microsoft conectada. Acceso SMTP verificado sin enviar correos. Reiniciá la aplicación si está ejecutándose.'))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { connectMicrosoftMail };

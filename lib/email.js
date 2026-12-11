const nodemailer = require('nodemailer');

function smtpConfigured() {
  if (process.env.SMTP_AUTH === 'microsoft') {
    return Boolean(process.env.SMTP_USER && process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_TOKEN_FILE);
  }
  return (!process.env.SMTP_AUTH || process.env.SMTP_AUTH === 'password') && Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

let cachedTransport;
function getTransport() {
  if (!smtpConfigured()) return null;
  if (cachedTransport) return cachedTransport;
  const microsoft = process.env.SMTP_AUTH === 'microsoft';
  let auth = { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS };
  if (microsoft) {
    const getToken = require('./microsoft-mail').createMicrosoftTokenProvider(process.env);
    auth = {
      type: 'OAuth2', user: process.env.SMTP_USER,
      provisionCallback(user, renew, callback) {
        if (user !== process.env.SMTP_USER) return callback(new Error('Cuenta de correo no autorizada.'));
        getToken(renew).then(token => callback(null, token.accessToken, token.expires - 60000), callback);
      }
    };
  }
  cachedTransport = nodemailer.createTransport({
    host: microsoft ? 'smtp-mail.outlook.com' : process.env.SMTP_HOST,
    port: microsoft ? 587 : Number(process.env.SMTP_PORT || 587),
    secure: microsoft ? false : String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
    ...(microsoft ? { requireTLS: true } : {}),
    auth,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 30000
  });
  return cachedTransport;
}

async function sendRecoveryCode({ to, name, code }) {
  const transport = getTransport();
  if (!transport) {
    if (process.env.NODE_ENV !== 'production') {
      console.log(`[DEV] Código de recuperación para ${to}: ${code}`);
      return { preview: code };
    }
    throw new Error('El correo SMTP no está configurado.');
  }

  await transport.sendMail({
    from: process.env.SMTP_AUTH === 'microsoft'
      ? { name: 'Pañales Ayacucho', address: process.env.SMTP_USER }
      : process.env.SMTP_FROM || 'Pañales Ayacucho <no-reply@localhost>',
    to,
    subject: 'Código para recuperar tu contraseña',
    text: `Hola ${name || ''}. Tu código de recuperación para Pañales Ayacucho es ${code}. Vence en 15 minutos. Si no lo pediste, ignorá este mensaje.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:24px"><h2>Pañales Ayacucho</h2><p>Hola ${escapeHtml(name || '')}.</p><p>Tu código de recuperación es:</p><div style="font-size:30px;font-weight:700;letter-spacing:8px;padding:18px;background:#f2f7fb;border-radius:14px;text-align:center">${code}</div><p>Vence en 15 minutos. Si no solicitaste este cambio, ignorá este correo.</p></div>`
  });
  return {};
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[c]));
}

module.exports = { smtpConfigured, sendRecoveryCode };

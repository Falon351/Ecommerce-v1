const nodemailer = require('nodemailer');

function smtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

let cachedTransport;
function getTransport() {
  if (!smtpConfigured()) return null;
  if (cachedTransport) return cachedTransport;
  cachedTransport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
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
    from: process.env.SMTP_FROM || 'Pañales Ayacucho <no-reply@localhost>',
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

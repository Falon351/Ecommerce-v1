const fs = require('node:fs');
const path = require('node:path');
const { normalizeWhatsapp } = require('../lib/store-contact');
const { storageConfiguration, checkStorageAccess } = require('../lib/image-storage');
const { microsoftConfiguration, readAuthorization } = require('../lib/microsoft-mail');

function configurationErrors(env) {
  const errors = [];
  if (env.NODE_ENV !== 'production') errors.push('NODE_ENV debe ser production en el hosting.');
  try {
    const url = new URL(env.DATABASE_URL);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) throw new Error();
  } catch { errors.push('DATABASE_URL debe ser una conexión PostgreSQL válida.'); }
  for (const key of ['SESSION_SECRET', 'RECOVERY_PEPPER']) {
    if (String(env[key] || '').length < 32) errors.push(`${key} debe tener al menos 32 caracteres aleatorios.`);
  }
  if (env.RECOVERY_PEPPER && env.RECOVERY_PEPPER === env.SESSION_SECRET) errors.push('Usá secretos diferentes para sesiones y recuperación.');
  if (!/^\d{10,15}$/.test(normalizeWhatsapp(env.STORE_WHATSAPP))) errors.push('STORE_WHATSAPP debe incluir país y área.');
  let storage;
  try { storage = storageConfiguration(env); } catch (error) { errors.push(error.message); }
  const smtpAuth = env.SMTP_AUTH || 'password';
  if (!['password', 'microsoft'].includes(smtpAuth)) errors.push('SMTP_AUTH debe ser password o microsoft.');
  if (smtpAuth === 'microsoft') {
    try { microsoftConfiguration(env); } catch (error) { errors.push(error.message); }
  }
  const required = smtpAuth === 'microsoft' ? [] : ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'];
  if (storage?.provider === 'cloudinary') required.push('CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET');
  for (const key of required) {
    if (!String(env[key] || '').trim()) errors.push(`Falta ${key}.`);
  }
  if (env.SMTP_FROM && (!env.SMTP_FROM.includes('@') || /localhost/i.test(env.SMTP_FROM))) errors.push('SMTP_FROM debe usar un remitente real autorizado por tu proveedor.');
  const port = Number(env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('SMTP_PORT no es válido.');
  return errors;
}

if (require.main === module) {
  require('dotenv').config();
  const errors = configurationErrors(process.env);
  if (!fs.existsSync(path.join(__dirname, '..', 'dist', 'manifest.json'))) errors.push('Falta compilar la web con npm run build.');
  if (errors.length) {
    console.error('Configuración pendiente de producción:\n- ' + errors.join('\n- '));
    process.exitCode = 1;
  } else {
    checkStorageAccess(process.env)
      .then(() => process.env.SMTP_AUTH === 'microsoft' ? readAuthorization(microsoftConfiguration(process.env)) : undefined)
      .then(() => console.log('Configuración de producción completa. Las credenciales se verifican al conectar los servicios.'))
      .catch(error => {
        console.error('No se pudo validar el almacenamiento o la autorización del correo. Revisá las rutas, permisos, espacio y conexión de la cuenta Microsoft.', error.code || '');
        process.exitCode = 1;
      });
  }
}

module.exports = { configurationErrors };

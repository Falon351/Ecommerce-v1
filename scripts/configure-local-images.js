const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { checkStorageAccess } = require('../lib/image-storage');

async function configureLocalImages(directory, file = path.join(__dirname, '..', '.env')) {
  if (!directory) throw new Error('Indicá una ruta absoluta y persistente para las fotos.');
  await checkStorageAccess({ NODE_ENV: 'production', IMAGE_STORAGE: 'local', UPLOAD_DIR: directory });
  const previous = await fs.readFile(file, 'utf8');
  // Preserve every existing credential byte-for-byte, including quoted values.
  const next = previous.replace(/^\s*(?:export\s+)?(?:IMAGE_STORAGE|UPLOAD_DIR)\s*=.*$/gm, '').trimEnd()
    + `\nIMAGE_STORAGE=local\nUPLOAD_DIR=${JSON.stringify(path.resolve(directory).split(path.sep).join('/'))}\n`;
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, next, { flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, file);
  } finally {
    await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

if (require.main === module) {
  configureLocalImages(process.argv[2])
    .then(() => console.log('Fotos configuradas en el servidor. Se conservaron las demás variables.'))
    .catch(error => {
      console.error('No se pudo configurar el almacenamiento local:', error.code || error.message);
      process.exitCode = 1;
    });
}

module.exports = { configureLocalImages };

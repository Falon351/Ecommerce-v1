const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');

const ROOT = path.resolve(__dirname, '..');
const FILE_NAME = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.webp$/;
const URL_PREFIX = '/uploads/products/';

function storageConfiguration(env = process.env) {
  const provider = env.IMAGE_STORAGE || 'local';
  if (!['local', 'cloudinary'].includes(provider)) throw new Error('IMAGE_STORAGE debe ser local o cloudinary.');
  if (provider === 'cloudinary') return { provider };
  const directory = env.UPLOAD_DIR || path.join(ROOT, 'uploads', 'products');
  if (!path.isAbsolute(directory)) throw new Error('UPLOAD_DIR debe ser una ruta absoluta.');
  const relative = path.relative(ROOT, path.resolve(directory));
  const insideProject = relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
  if (env.NODE_ENV === 'production' && (!env.UPLOAD_DIR || insideProject)) {
    throw new Error('En producción definí UPLOAD_DIR fuera de la carpeta del código, en almacenamiento persistente.');
  }
  return { provider, directory: path.resolve(directory) };
}

function createImageStorage(env = process.env) {
  const { provider, directory } = storageConfiguration(env);
  if (provider === 'cloudinary') return { ...require('./cloudinary'), install() {} };

  return {
    async uploadBuffer(buffer) {
      await fs.mkdir(directory, { recursive: true, mode: 0o750 });
      const filename = `${crypto.randomUUID()}.webp`;
      const file = path.join(directory, filename);
      const handle = await fs.open(file, 'wx', 0o640);
      try {
        await handle.writeFile(buffer);
        await handle.close();
      } catch (error) {
        await handle.close().catch(() => {});
        await fs.unlink(file).catch(() => {});
        throw error;
      }
      return { secure_url: URL_PREFIX + filename, public_id: `local/${filename}` };
    },
    async destroy(publicId) {
      // Never interpret database values as filesystem paths or delete old remote images.
      if (typeof publicId !== 'string' || !publicId.startsWith('local/')) return;
      const filename = publicId.slice(6);
      if (!FILE_NAME.test(filename)) return;
      try { await fs.unlink(path.join(directory, filename)); }
      catch (error) {
        if (error.code !== 'ENOENT') console.warn('No se pudo eliminar una foto de producto:', error.code);
      }
    },
    deliveryUrl(imageUrl) { return imageUrl; },
    install(app) {
      const serve = express.static(directory, { index: false, redirect: false, dotfiles: 'deny', maxAge: '1y', immutable: true, fallthrough: false });
      app.use('/uploads/products', (req, res, next) => {
        if (!['GET', 'HEAD'].includes(req.method)) return res.status(405).set('Allow', 'GET, HEAD').end();
        if (!FILE_NAME.test(req.path.slice(1))) return res.status(404).end();
        serve(req, res, next);
      });
    }
  };
}

// Fail before publishing if the application user cannot persist new images.
async function checkStorageAccess(env = process.env) {
  const { provider, directory } = storageConfiguration(env);
  if (provider !== 'local') return;
  await fs.mkdir(directory, { recursive: true, mode: 0o750 });
  const probe = path.join(directory, `.write-check-${crypto.randomUUID()}`);
  await fs.writeFile(probe, '', { flag: 'wx', mode: 0o600 });
  await fs.unlink(probe);
}

module.exports = { createImageStorage, storageConfiguration, checkStorageAccess };

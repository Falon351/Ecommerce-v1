const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

function webAssets(production, root = path.join(__dirname, '..')) {
  const directory = path.join(root, production ? 'dist' : 'public');
  let manifest = {};
  if (production) {
    const file = path.join(directory, 'manifest.json');
    if (!fs.existsSync(file)) throw new Error('Falta el build de producción. Ejecutá npm run build antes de iniciar.');
    manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  const url = value => manifest[value] || value;
  const compressed = new Map();
  if (production) {
    for (const asset of ['/index.html', ...new Set(Object.values(manifest))]) {
      if (!/\.(html|css|m?js|onnx|wasm)$/.test(asset)) continue;
      const file = path.join(directory, asset.slice(1));
      const variants = { identity: file };
      for (const [encoding, extension] of [['br', '.br'], ['gzip', '.gz']]) {
        if (fs.existsSync(file + extension)) variants[encoding] = file + extension;
      }
      compressed.set(asset, variants);
    }
  }
  function sendPrepared(req, res, next, asset) {
    const variants = compressed.get(asset);
    if (!variants || !['GET', 'HEAD'].includes(req.method)) return next();
    res.vary('Accept-Encoding');
    const supported = ['br', 'gzip', 'identity'].filter(encoding => variants[encoding]);
    const encoding = req.get('Accept-Encoding') ? req.acceptsEncodings(...supported) : 'identity';
    if (!encoding) return res.status(406).end();
    res.type(path.extname(asset));
    if (encoding !== 'identity') res.setHeader('Content-Encoding', encoding);
    const html = asset === '/index.html';
    if (html) res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(variants[encoding], { maxAge: html ? 0 : '1y', immutable: !html, acceptRanges: false }, error => {
      if (error) {
        if (!res.headersSent) res.removeHeader('Content-Encoding');
        next(error);
      }
    });
  }
  return {
    url,
    install(app) {
      // Only the isolated cutout worker may compile WebAssembly.
      app.get(url('/cutout/worker.js'), (_req, res, next) => {
        res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'");
        next();
      });
      if (production) {
        for (const name of ['ORT-LICENSE.txt', 'ORT-NOTICES.txt', 'U2NET-LICENSE.txt']) {
          app.get('/cutout/' + name, (_req, res) => res.sendFile(path.join(root, 'public', 'cutout', name)));
        }
        app.use('/assets', (req, res, next) => sendPrepared(req, res, next, `/assets${req.path}`));
        app.use('/assets', express.static(path.join(directory, 'assets'), { maxAge: '1y', immutable: true, fallthrough: false }));
        // Keep existing database image paths working without migrating product data.
        app.use('/img', (req, res, next) => {
          let decodedPath;
          try { decodedPath = decodeURIComponent(req.path); }
          catch { return res.status(400).type('text').send('Ruta de imagen inválida.'); }
          const optimized = manifest[`/img${decodedPath}`];
          if (optimized) return res.redirect(302, optimized);
          next();
        });
        app.use('/img', express.static(path.join(root, 'public', 'img'), { maxAge: '1h' }));
      } else {
        for (const name of ['ort.wasm.bundle.min.mjs', 'ort-wasm-simd-threaded.wasm']) {
          app.get('/cutout/' + name, (_req, res) => res.sendFile(path.join(root, 'node_modules', 'onnxruntime-web', 'dist', name)));
        }
        app.use(express.static(directory, { index: false, maxAge: 0 }));
      }
      app.get(['/', '/index.html'], (req, res, next) => {
        if (production) return sendPrepared(req, res, next, '/index.html');
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(directory, 'index.html'));
      });
    }
  };
}
module.exports = { webAssets };

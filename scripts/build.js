// Build once at deploy time; no image processing or minification on requests.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const esbuild = require('esbuild');
const sharp = require('sharp');
const { promisify } = require('node:util');
const zlib = require('node:zlib');
const gzip = promisify(zlib.gzip);
const brotli = promisify(zlib.brotliCompress);

async function writeText(file, data) {
  // Spend compression CPU once during build, not once per visitor.
  const [gz, br] = await Promise.all([
    gzip(data, { level: 9 }),
    brotli(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } })
  ]);
  await Promise.all([fs.writeFile(file, data), fs.writeFile(`${file}.gz`, gz), fs.writeFile(`${file}.br`, br)]);
  return { gzip: gz.length, brotli: br.length };
}

async function build() {
  const root = path.join(__dirname, '..');
  const source = path.join(root, 'public');
  const out = path.join(root, 'dist');
  await fs.mkdir(path.join(out, 'assets'), { recursive: true });
  const manifest = {};
  const sizes = [];
  const emittedImages = new Map();
  async function emit(original, data, extension, before) {
    const hash = crypto.createHash('sha256').update(data).digest('hex').slice(0, 12);
    const name = path.parse(original).name.replace(/[^a-z0-9-]/gi, '-');
    const imageKey = `${hash}.${extension}`;
    const url = extension === 'webp' && emittedImages.get(imageKey) || `/assets/${name}.${hash}.${extension}`;
    const file = path.join(out, url.slice(1));
    let compressed = {};
    if (extension === 'webp') {
      if (!emittedImages.has(imageKey)) await fs.writeFile(file, data);
      emittedImages.set(imageKey, url);
    } else if (extension === 'wasm' || extension === 'onnx') {
      // Avoid costly Brotli compression of the model and runtime on small VPSs.
      await fs.writeFile(file, data);
      const gz = await gzip(data);
      await fs.writeFile(file + '.gz', gz);
      compressed.gzip = gz.length;
    } else compressed = await writeText(file, data);
    manifest[original] = url;
    sizes.push({ file: original, before: before ?? (await fs.stat(path.join(source, original.slice(1)))).size, after: Buffer.byteLength(data), ...compressed });
  }
  for (const name of await fs.readdir(path.join(source, 'img'))) {
    if (!/\.(png|jpe?g)$/i.test(name)) continue;
    const size = name.startsWith('logo') ? 512 : ['bebe.jpeg', 'hero.png', 'adultos-mayores.jpg'].includes(name) ? 1200 : 640;
    const data = await sharp(path.join(source, 'img', name)).rotate()
      .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 85, effort: 5 }).toBuffer();
    await emit(`/img/${name}`, data, 'webp');
  }
  const runtime = path.join(root, 'node_modules', 'onnxruntime-web', 'dist');
  for (const name of ['ort.wasm.bundle.min.mjs', 'ort-wasm-simd-threaded.wasm']) {
    const data = await fs.readFile(path.join(runtime, name));
    await emit('/cutout/' + name, data, path.extname(name).slice(1), data.length);
  }
  const model = await fs.readFile(path.join(source, 'cutout', 'u2netp.onnx'));
  if (crypto.createHash('sha256').update(model).digest('hex') !== '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8') {
    throw new Error('El modelo de recorte no coincide con la versión verificada.');
  }
  await emit('/cutout/u2netp.onnx', model, 'onnx');
  const replaceAssets = text => Object.entries(manifest).reduce((value, [from, to]) => value.replaceAll(from, to), text);
  for (const [file, loader] of [['cutout/worker.js', 'js'], ['cutout/editor.js', 'js'], ['app.js', 'js'], ['styles.css', 'css']]) {
    const input = replaceAssets(await fs.readFile(path.join(source, file), 'utf8'));
    const result = await esbuild.transform(input, { loader, minify: true, target: 'es2020', legalComments: 'none' });
    await emit(`/${file}`, result.code, loader);
  }
  let html = await fs.readFile(path.join(source, 'index.html'), 'utf8');
  html = html.replaceAll('./img/', '/img/').replace('type="image/png"', 'type="image/webp"');
  html = replaceAssets(html).replace('href="styles.css"', `href="${manifest['/styles.css']}"`).replace('src="app.js"', `src="${manifest['/app.js']}"`);
  const compressedHtml = await writeText(path.join(out, 'index.html'), html);
  sizes.push({ file: '/index.html', before: (await fs.stat(path.join(source, 'index.html'))).size, after: Buffer.byteLength(html), ...compressedHtml });
  await fs.writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
  await fs.writeFile(path.join(out, 'sizes.json'), JSON.stringify(sizes, null, 2));
  console.table(sizes);
}
build().catch(error => { console.error(error); process.exitCode = 1; });

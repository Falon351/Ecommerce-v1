const byId = id => document.getElementById(id);
const dialog = byId('photoDialog');
const preview = byId('photoCanvas');
const status = byId('photoStatus');
const accept = byId('photoAccept');
const toggle = byId('photoMode');
const sizeLimit = 5 * 1024 * 1024;
const advice = 'Probá otra foto con más contraste o un PNG o WebP transparente.';

function canvas(width, height) {
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  return el;
}

// Flood only the background connected to the outer edge. Do not erase white
// lettering or highlights enclosed by the packaging.
function flatMask({ data, width: w, height: h }) {
  const n = w * h;
  const corners = [0, w - 1, n - w, n - 1];
  const bg = [0, 1, 2].map(c => corners.map(i => data[4*i+c]).sort((a,b)=>a-b)[1]);
  const difference = i => Math.max(Math.abs(data[4*i] - bg[0]), Math.abs(data[4*i+1] - bg[1]), Math.abs(data[4*i+2] - bg[2]));
  if (corners.filter(i => difference(i) <= 12).length < 3) return null;
  const queue = new Uint32Array(n);
  const alpha = new Uint8ClampedArray(n).fill(255);
  let tail = 0;
  function visit(i) {
    if (alpha[i] !== 255) return;
    const distance = difference(i);
    if (distance > 12) return;
    alpha[i] = (distance - 4) * 30;
    queue[tail++] = i;
  }
  for (let i=0; i<w; i++) { visit(i); visit(n-1-i); }
  for (let i=0; i<n; i+=w) { visit(i); visit(i+w-1); }
  for (let k=0; k<tail; k++) {
    const i = queue[k];
    if (i % w) visit(i-1);
    if (i % w !== w-1) visit(i+1);
    if (i >= w) visit(i-w);
    if (i < n-w) visit(i+w);
  }
  return tail > n * 0.01 && tail < n * 0.998 ? alpha : null;
}

// A rectangular pack on a plain background often contains large pale areas
// that a saliency model mistakes for the backdrop.
function looksLikePack(alpha, w, h) {
  let left = w, right = -1, top = h, bottom = -1, count = 0;
  for (let i=0; i<alpha.length; i++) {
    if (alpha[i] < 240) continue;
    const x = i % w, y = Math.floor(i / w);
    left = Math.min(left,x); right = Math.max(right,x);
    top = Math.min(top,y); bottom = Math.max(bottom,y);
    count++;
  }
  return count > (right-left+1)*(bottom-top+1)*0.88 && count < w*h*0.95;
}

function paint(source, mask, fullSize) {
  const ctx = preview.getContext('2d', { willReadFrequently: true });
  const { width, height } = source;
  preview.width = width;
  preview.height = height;
  ctx.putImageData(source, 0, 0);
  if (mask) {
    const layer = fullSize ? canvas(width,height) : canvas(320,320);
    const brush = layer.getContext('2d');
    const pixels = brush.createImageData(layer.width, layer.height);
    for (let i=0; i<mask.length; i++) pixels.data[4*i+3] = mask[i];
    brush.putImageData(pixels, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(layer, 0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  }
  const rgba = ctx.getImageData(0, 0, width, height).data;
  let clear = 0, visible = 0;
  for (let i=3; i<rgba.length; i+=4) {
    if (rgba[i] === 0) clear++;
    if (rgba[i] > 32) visible++;
  }
  preview.hidden = false;
  return clear > 0 && visible > 0 && (!mask || visible > width * height * 0.002);
}

export function editPhoto(file) {
  return new Promise(resolve => {
    let worker, timeout, source, ai, flat, original, closed = false;
    const stop = () => { clearTimeout(timeout); worker?.terminate(); worker = null; };
    function finish(result) {
      if (closed) return;
      closed = true;
      stop();
      dialog.oncancel = toggle.onclick = accept.onclick = byId('photoCancel').onclick = null;
      dialog.close();
      preview.width = preview.height = 1;
      resolve(result);
    }
    function fail(message) {
      stop();
      accept.disabled = true;
      status.textContent = message;
    }
    function show(mask) {
      const valid = paint(source, mask, mask === flat);
      accept.disabled = !valid;
      status.textContent = valid ? 'Revisá los bordes del producto antes de usar la foto.' : advice;
      if (mask && flat) {
        toggle.hidden = false;
        toggle.textContent = mask === ai ? 'Probar recorte para fondo liso' : 'Probar recorte con IA';
        toggle.onclick = () => {
          if (mask === flat && !ai) return startAI();
          show(mask === ai ? flat : ai);
        };
      }
    }
    function fallback() {
      if (closed) return;
      stop();
      if (flat) show(flat);
      toggle.hidden = true;
      if (flat && !accept.disabled) {
        status.textContent = 'Usamos el recorte para fondo liso. Revisá los bordes.';
      } else fail('No pudimos separar el producto. ' + advice);
    }
    function startAI() {
      toggle.hidden = accept.disabled = true;
      status.textContent = 'Preparando el recorte… La primera vez puede tardar un poco.';
      try {
        const image = canvas(source.width, source.height);
        image.getContext('2d').putImageData(source, 0, 0);
        const sample = canvas(320, 320).getContext('2d');
        sample.drawImage(image, 0, 0, 320, 320);
        const pixels = sample.getImageData(0, 0, 320, 320).data;
        worker = new Worker('/cutout/worker.js', { type: 'module' });
        timeout = setTimeout(fallback, 90000);
        worker.onerror = fallback;
        worker.onmessage = ({ data }) => {
          if (closed || !worker) return;
          if (data.ready) { status.textContent = 'Quitando el fondo…'; return; }
          if (!data.alpha) return fallback();
          stop();
          ai = data.alpha;
          show(ai);
          if (accept.disabled) fallback();
        };
        worker.postMessage(pixels, [pixels.buffer]);
      } catch { fallback(); }
    }
    async function prepare() {
      if (file.size > sizeLimit) return fail('La imagen supera los 5 MB. Elegí una más liviana.');
      if (!['image/png','image/jpeg','image/webp'].includes(file.type)) return fail('Elegí una foto JPG, PNG o WebP.');
      const photo = await createImageBitmap(file);
      try {
        if (closed) return;
        if (photo.width * photo.height > 25000000) return fail('Elegí una foto de hasta 25 megapíxeles.');
        const scale = Math.min(1, 1200 / Math.max(photo.width, photo.height));
        const image = canvas(Math.max(1, Math.round(photo.width * scale)), Math.max(1, Math.round(photo.height * scale)));
        const ctx = image.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(photo, 0, 0, image.width, image.height);
        source = ctx.getImageData(0, 0, image.width, image.height);
        for (let i=3; i<source.data.length; i+=4) {
          if (source.data[i] === 0) {
            original = file;
            show(null);
            return;
          }
        }
        flat = flatMask(source);
        if (flat && looksLikePack(flat, source.width, source.height)) show(flat);
        else startAI();
      } finally { photo.close(); }
    }
    dialog.oncancel = event => { event.preventDefault(); finish(); };
    byId('photoCancel').onclick = () => finish();
    accept.onclick = () => {
      if (original) return finish(original);
      accept.disabled = true;
      toggle.hidden = true;
      preview.toBlob(blob => {
        if (closed) return;
        if (!blob || blob.size > sizeLimit) return fail('No pudimos preparar la foto. Elegí otra más liviana.');
        finish(new File([blob], 'producto.png', { type: 'image/png' }));
      }, 'image/png');
    };
    toggle.hidden = preview.hidden = accept.disabled = true;
    status.textContent = 'Leyendo la foto…';
    dialog.showModal();
    prepare().catch(() => { if (!closed) fail('No pudimos leer la imagen. Elegí otra foto JPG, PNG o WebP.'); });
  });
}

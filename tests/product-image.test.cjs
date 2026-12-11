const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { normalizeProductImage } = require('../lib/product-image');

const clear = { r: 0, g: 0, b: 0, alpha: 0 };
async function fixture(width, height, format = 'png', orientation) {
  const product = await sharp({ create: { width, height, channels: 4, background: '#ffffff' } }).png().toBuffer();
  let image = sharp({ create: { width: 500, height: 400, channels: 4, background: clear } })
    .composite([{ input: product, left: 21, top: 37 }]);
  if (orientation) image = image.withMetadata({ orientation });
  return image.toFormat(format).toBuffer();
}

async function bounds(buffer) {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let left = info.width, top = info.height, right = -1, bottom = -1;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    if (data[(y * info.width + x) * 4 + 3] > 127) {
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
  }
  return { left, top, right, bottom, data, info };
}

test('product cutouts are centered, proportional and transparent for PNG, WebP and rotated images', async () => {
  for (const [width, height, format, orientation] of [[80,240,'png'], [300,100,'webp'], [170,170,'png'], [80,240,'png',6]]) {
    const source = await fixture(width, height, format, orientation);
    const output = await normalizeProductImage(source);
    const metadata = await sharp(output).metadata();
    assert.equal(metadata.format, 'webp');
    assert.equal(metadata.width, 800);
    assert.equal(metadata.height, 800);
    assert.equal(metadata.hasAlpha, true);
    assert.equal(metadata.orientation, undefined, 'Orientation must be baked into pixels');
    const b = await bounds(output);
    assert.ok(Math.abs((b.left + b.right) / 2 - 399.5) <= 1);
    assert.ok(Math.abs((b.top + b.bottom) / 2 - 399.5) <= 1);
    const expectedRatio = orientation === 6 ? height / width : width / height;
    assert.ok(Math.abs((b.right - b.left + 1) / (b.bottom - b.top + 1) - expectedRatio) < 0.02);
    assert.equal(Math.max(b.right - b.left + 1, b.bottom - b.top + 1), 720);
    assert.equal(b.data[3], 0, 'The canvas corner must remain transparent');
    const center = (400 * 800 + 400) * 4;
    assert.equal(b.data[center + 3], 255, 'A white product must not be erased');
    assert.ok(b.data[center] > 245 && b.data[center + 1] > 245 && b.data[center + 2] > 245);
  }
});

test('opaque files, empty images and non-image data are rejected before uploading', async () => {
  const opaque = sharp({ create: { width: 40, height: 30, channels: 4, background: '#ffffff' } });
  for (const input of [
    await opaque.clone().png().toBuffer(),
    await opaque.clone().webp().toBuffer(),
    await opaque.clone().jpeg().toBuffer(),
    await sharp({ create: { width: 40, height: 30, channels: 4, background: clear } }).png().toBuffer(),
    Buffer.from('not an image')
  ]) await assert.rejects(normalizeProductImage(input), { code: 'INVALID_PRODUCT_IMAGE', status: 400 });
});

test('soft alpha edges and a product touching the source border are preserved', async () => {
  const data = Buffer.alloc(120 * 100 * 4);
  for (let y = 0; y < 80; y++) for (let x = 0; x < 40; x++) {
    const at = (y * 120 + x) * 4;
    data[at] = 200; data[at + 1] = 50; data[at + 2] = 100;
    data[at + 3] = x === 0 ? 32 : 255;
  }
  const source = await sharp(data, { raw: { width: 120, height: 100, channels: 4 } }).png().toBuffer();
  const output = await normalizeProductImage(source);
  const { data: result, info } = await sharp(output).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let partialAlpha = false;
  for (let i = 3; i < result.length; i += info.channels) if (result[i] > 0 && result[i] < 255) partialAlpha = true;
  assert.equal(partialAlpha, true);
  const b = await bounds(output);
  assert.ok(b.top >= 39 && b.bottom <= 760, 'All visible content fits inside the margin');
});

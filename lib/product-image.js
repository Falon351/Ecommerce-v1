const sharp = require('sharp');

const IMAGE_SIZE = 800;
const IMAGE_MARGIN = 40;
const INPUT_OPTIONS = { limitInputPixels: 25000000, failOn: 'error' };
const transparent = { r: 0, g: 0, b: 0, alpha: 0 };

function productImageError(message) {
  return Object.assign(new Error(message), { code: 'INVALID_PRODUCT_IMAGE', status: 400 });
}

// Only runs when the owner uploads a photo, never while serving the catalog.
async function normalizeProductImage(buffer) {
  try {
    const input = sharp(buffer, INPUT_OPTIONS);
    const metadata = await input.metadata();
    if (!['png', 'webp'].includes(metadata.format)) {
      throw productImageError('Subí una imagen PNG o WebP con el fondo transparente.');
    }
    if ((metadata.pages || 1) > 1) {
      throw productImageError('Usá una imagen fija PNG o WebP, sin animación.');
    }
    if (!metadata.hasAlpha) {
      throw productImageError('La imagen tiene fondo opaco. Quitale el fondo y guardala como PNG o WebP con transparencia.');
    }

    // Inspect alpha only: white products, soft edges and shadows remain intact.
    // Keeping one channel bounds the JS buffer to 25 MB even for large uploads.
    const { data, info } = await input.rotate().extractChannel('alpha').raw().toBuffer({ resolveWithObject: true });
    let left = info.width, top = info.height, right = -1, bottom = -1;
    let hasTransparentPixels = false;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        if (data[y * info.width + x] === 0) {
          hasTransparentPixels = true;
          continue;
        }
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
    if (right < left) throw productImageError('La imagen está vacía. Elegí una foto donde se vea el producto.');
    if (!hasTransparentPixels) {
      throw productImageError('La imagen no tiene fondo transparente. Quitale el fondo antes de subirla.');
    }

    return await sharp(buffer, INPUT_OPTIONS).rotate()
      .extract({ left, top, width: right - left + 1, height: bottom - top + 1 })
      .resize(IMAGE_SIZE - IMAGE_MARGIN * 2, IMAGE_SIZE - IMAGE_MARGIN * 2, {
        fit: 'contain', position: 'centre', background: transparent
      })
      .extend({ top: IMAGE_MARGIN, bottom: IMAGE_MARGIN, left: IMAGE_MARGIN, right: IMAGE_MARGIN, background: transparent })
      .webp({ quality: 85, alphaQuality: 100, effort: 4 })
      .toBuffer();
  } catch (error) {
    if (error.code === 'INVALID_PRODUCT_IMAGE') throw error;
    throw productImageError('No pudimos leer la imagen. Usá un PNG o WebP válido de hasta 25 megapíxeles.');
  }
}

module.exports = { normalizeProductImage, productImageError };

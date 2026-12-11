const { v2: cloudinary } = require('cloudinary');

function isConfigured() {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
  );
}

if (isConfigured()) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true
  });
}

function uploadBuffer(buffer, { publicId } = {}) {
  if (!isConfigured()) {
    const error = new Error('Cloudinary no está configurado.');
    error.code = 'CLOUDINARY_NOT_CONFIGURED';
    throw error;
  }
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      folder: process.env.CLOUDINARY_FOLDER || 'panales-ayacucho',
      public_id: publicId,
      overwrite: true,
      resource_type: 'image',
      // The upload is already centered, compressed and transparent.
      format: 'webp'
    }, (error, result) => {
      if (error) reject(error);
      else resolve(result);
    });
    stream.end(buffer);
  });
}

async function destroy(publicId) {
  if (!publicId || !isConfigured()) return;
  try { await cloudinary.uploader.destroy(publicId); } catch (error) {
    console.warn('No se pudo eliminar la imagen anterior de Cloudinary:', error.message);
  }
}

// Delivery variants are generated/cached by Cloudinary, not by the web server.
function deliveryUrl(imageUrl, publicId) {
  if (!publicId || !isConfigured()) return imageUrl;
  const version = String(imageUrl || '').match(/\/v(\d+)\//)?.[1];
  return cloudinary.url(publicId, {
    secure: true,
    ...(version ? { version } : {}),
    transformation: [
      { width: 640, height: 640, crop: 'limit' },
      { quality: 'auto:good', fetch_format: 'auto' }
    ]
  });
}

module.exports = { isConfigured, uploadBuffer, destroy, deliveryUrl };

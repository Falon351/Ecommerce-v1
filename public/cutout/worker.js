// U²-Net small, RGB CHW, 320 × 320. No original photo leaves the browser.
import * as ort from '/cutout/ort.wasm.bundle.min.mjs';

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { wasm: new URL('/cutout/ort-wasm-simd-threaded.wasm', self.location.href).href };

const side = 320;
const plane = side * side;
function inputTensor(pixels) {
  const data = new Float32Array(3 * plane);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < plane; i++) {
      data[c * plane + i] = (pixels[4 * i + c] / 255 - mean[c]) / std[c];
    }
  }
  return new ort.Tensor('float32', data, [1, 3, side, side]);
}

self.onmessage = async ({ data }) => {
  try {
    const session = await ort.InferenceSession.create('/cutout/u2netp.onnx', {
      executionProviders: ['wasm'], graphOptimizationLevel: 'all'
    });
    self.postMessage({ ready: true });
    const output = session.outputNames[0];
    const result = await session.run({ [session.inputNames[0]]: inputTensor(data) }, [output]);
    const mask = result[output].data;
    let min = 1, max = 0;
    for (const v of mask) { min = Math.min(min, v); max = Math.max(max, v); }
    if (!(max - min > 0.1)) throw new Error('Máscara sin contraste');
    const alpha = new Uint8ClampedArray(plane);
    for (let i = 0; i < plane; i++) {
      // Keep soft edges, but eliminate faint background noise before trimming.
      const v = (mask[i] - min) / (max - min);
      alpha[i] = 255 * (v - 0.14) / 0.68;
    }
    self.postMessage({ alpha }, [alpha.buffer]);
  } catch (error) {
    console.warn('No se pudo generar la máscara del producto.', error);
    self.postMessage({ failed: true });
  }
};

// Puts a plain colour behind the person in a photo. Everything happens on this device.
import { readModel, resize, runModel } from './person.js';

let model = null;
export function loadModel() {
  model ??= fetch(new URL('../vendor/person.bin', import.meta.url)).then(async (res) => {
    if (!res.ok) throw new Error('no model');
    return readModel(await res.arrayBuffer());
  }).catch((err) => { model = null; throw err; }); // try again next time
  return model;
}

// The average of the square around each pixel, 2 * reach + 1 wide.
function blur(values, width, height, reach) {
  const line = (from, to, count, length, next, step) => {
    for (let i = 0; i < count; i += 1) {
      const start = i * next;
      let sum = 0;
      for (let k = 0; k < Math.min(reach, length); k += 1) sum += from[start + k * step];
      for (let k = 0; k < length; k += 1) {
        if (k + reach < length) sum += from[start + (k + reach) * step];
        if (k - reach > 0) sum -= from[start + (k - reach - 1) * step];
        to[start + k * step] = sum / (Math.min(length - 1, k + reach) - Math.max(0, k - reach) + 1);
      }
    }
  };
  const half = new Float32Array(values.length);
  const out = new Float32Array(values.length);
  line(values, half, height, width, width, 1);
  line(half, out, width, height, 1, width);
  return out;
}
const mix = (a, b, change) => a.map((v, i) => change(v, b[i]));
const times = (a, b) => mix(a, b, (x, y) => x * y);

// The network sees only 256 x 256 pixels. This lays its soft edge along the real edge of
// hair and clothes in the photo ("guided filter").
function followEdges(mask, grey, width, height) {
  const reach = 4;
  const near = (v) => blur(v, width, height, reach);
  const greyMean = near(grey);
  const maskMean = near(mask);
  const both = near(times(grey, mask));
  const square = near(times(grey, grey));
  const slope = both.map((v, i) => (v - greyMean[i] * maskMean[i]) / (square[i] - greyMean[i] ** 2 + 0.05));
  const base = maskMean.map((v, i) => v - slope[i] * greyMean[i]);
  const slopeMean = near(slope);
  const baseMean = near(base);
  return grey.map((v, i) => {
    const sure = Math.min(1, Math.max(0, (slopeMean[i] * v + baseMean[i] - 0.35) / 0.5));
    return sure * sure * (3 - 2 * sure);
  });
}

// canvas: the cropped photo. colour: [red, green, blue], 0 to 255. Changes the canvas.
export async function setBackground(canvas, colour) {
  const network = await loadModel();
  const { width, height } = canvas;
  const { size } = network;
  const small = document.createElement('canvas');
  small.width = size;
  small.height = size;
  const smallPen = small.getContext('2d', { willReadFrequently: true });
  smallPen.drawImage(canvas, 0, 0, size, size);
  const seen = smallPen.getImageData(0, 0, size, size).data;
  const pixels = Float32Array.from({ length: size * size * 3 }, (_, i) => seen[Math.floor(i / 3) * 4 + (i % 3)] / 255);
  const mask = new Float32Array(width * height);
  resize({ shape: [size, size, 1], values: runModel(network, pixels) }, { shape: [height, width], values: mask });

  const pen = canvas.getContext('2d');
  const image = pen.getImageData(0, 0, width, height);
  const { data } = image;
  const channel = (c) => Float32Array.from(mask, (_, i) => data[i * 4 + c] / 255);
  const colours = [0, 1, 2].map(channel);
  const grey = colours[0].map((r, i) => 0.3 * r + 0.59 * colours[1][i] + 0.11 * colours[2][i]);
  const person = followEdges(mask, grey, width, height);

  // At the edge a pixel holds some of the old background: take that colour out first.
  const behind = person.map((p) => 1 - p);
  const behindNear = blur(behind, width, height, 12);
  colours.forEach((values, c) => {
    const old = blur(times(values, behind), width, height, 12);
    values.forEach((v, i) => {
      const p = person[i];
      const own = p > 0.02 && p < 0.98 ? Math.min(1, Math.max(0, (v - (1 - p) * (old[i] / behindNear[i])) / p)) : v;
      data[i * 4 + c] = Math.round(own * 255 * p + colour[c] * (1 - p));
    });
  });
  pen.putImageData(image, 0, 0);
}

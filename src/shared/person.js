// Finds the person in a photo, on this device: the photo is not sent anywhere.
// Runs the small network of src/vendor/person.bin (see scripts/build-person-model.mjs).
// Values are kept as [row][column][channel] in one long array.

// --- Reading the file ------------------------------------------------------------
function halfToNumber(h) {
  const sign = h & 0x8000 ? -1 : 1;
  const power = (h >> 10) & 31;
  const rest = h & 1023;
  return power ? sign * 2 ** (power - 15) * (1 + rest / 1024) : sign * 2 ** -24 * rest;
}
export function readModel(buffer) {
  const length = new DataView(buffer).getUint32(0, true);
  const model = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)));
  const halves = new Uint16Array(buffer, 4 + length);
  for (const w of Object.values(model.weights)) {
    w.values = Float32Array.from(halves.subarray(w.at, w.at + w.shape.reduce((a, b) => a * b, 1)), halfToNumber);
  }
  return model;
}

// --- The kinds of steps ----------------------------------------------------------
// input and output: { shape: [height, width, channels], values }
const before = (size, out, kernel, stride) => Math.max(0, (out - 1) * stride + kernel - size) >> 1;

function conv(input, output, [weight, bias], stride) {
  const [height, width, depth] = input.shape;
  const [outHeight, outWidth, outDepth] = output.shape;
  const [, kernel] = weight.shape;
  const top = before(height, outHeight, kernel, stride);
  const left = before(width, outWidth, kernel, stride);
  let to = 0;
  for (let y = 0; y < outHeight; y += 1) {
    for (let x = 0; x < outWidth; x += 1) {
      for (let c = 0; c < outDepth; c += 1) {
        output.values[to] = bias.values[c] + convAt(input.values, weight.values, c * kernel * kernel * depth, y * stride - top, x * stride - left);
        to += 1;
      }
    }
  }
  function convAt(values, w, start, firstRow, firstColumn) {
    let sum = 0;
    for (let ky = 0; ky < kernel; ky += 1) {
      const row = firstRow + ky;
      if (row < 0 || row >= height) continue;
      for (let kx = 0; kx < kernel; kx += 1) {
        const column = firstColumn + kx;
        if (column < 0 || column >= width) continue;
        const from = (row * width + column) * depth;
        const k = start + (ky * kernel + kx) * depth;
        for (let d = 0; d < depth; d += 1) sum += values[from + d] * w[k + d];
      }
    }
    return sum;
  }
}

// Each channel by itself.
function depthConv(input, output, [weight, bias], stride) {
  const [height, width, depth] = input.shape;
  const [outHeight, outWidth] = output.shape;
  const [, kernel] = weight.shape;
  const top = before(height, outHeight, kernel, stride);
  const left = before(width, outWidth, kernel, stride);
  for (let y = 0; y < outHeight; y += 1) {
    for (let x = 0; x < outWidth; x += 1) {
      const to = (y * outWidth + x) * depth;
      for (let d = 0; d < depth; d += 1) output.values[to + d] = bias.values[d];
      for (let k = 0; k < kernel * kernel; k += 1) {
        const row = y * stride - top + Math.floor(k / kernel);
        const column = x * stride - left + (k % kernel);
        if (row < 0 || row >= height || column < 0 || column >= width) continue;
        const from = (row * width + column) * depth;
        for (let d = 0; d < depth; d += 1) output.values[to + d] += input.values[from + d] * weight.values[k * depth + d];
      }
    }
  }
}

// Twice as high and wide, each value spread over 2 x 2.
function double(input, output, [weight, bias]) {
  const [height, width, depth] = input.shape;
  for (let y = 0; y < height * 2; y += 1) {
    for (let x = 0; x < width * 2; x += 1) {
      const from = ((y >> 1) * width + (x >> 1)) * depth;
      const k = ((y & 1) * 2 + (x & 1)) * depth;
      let sum = bias.values[0];
      for (let d = 0; d < depth; d += 1) sum += input.values[from + d] * weight.values[k + d];
      output.values[y * width * 2 + x] = sum;
    }
  }
}

// Makes one channel (or several) larger, smoothly.
export function resize(input, output) {
  const [height, width, depth] = input.shape;
  const [outHeight, outWidth] = output.shape;
  const place = (i, size, out) => {
    const at = Math.min(size - 1, Math.max(0, (i + 0.5) * (size / out) - 0.5));
    const low = Math.floor(at);
    return [low, Math.min(size - 1, low + 1), at - low];
  };
  const columns = Array.from({ length: outWidth }, (_, x) => place(x, width, outWidth));
  for (let y = 0; y < outHeight; y += 1) {
    const [up, down, v] = place(y, height, outHeight);
    for (let x = 0; x < outWidth; x += 1) {
      const [near, far, h] = columns[x];
      for (let d = 0; d < depth; d += 1) {
        const at = (row, column) => input.values[(row * width + column) * depth + d];
        output.values[(y * outWidth + x) * depth + d] = (at(up, near) * (1 - h) + at(up, far) * h) * (1 - v) + (at(down, near) * (1 - h) + at(down, far) * h) * v;
      }
    }
  }
}

function mean(input, output) {
  const depth = output.values.length;
  output.values.fill(0);
  input.values.forEach((v, i) => { output.values[i % depth] += v; });
  for (let d = 0; d < depth; d += 1) output.values[d] /= input.values.length / depth;
}

const each = (change) => (input, output) => { for (let i = 0; i < output.values.length; i += 1) output.values[i] = change(input.values[i]); };
const SIMPLE = {
  relu: each((v) => (v > 0 ? v : 0)),
  hardswish: each((v) => (v * Math.min(6, Math.max(0, v + 3))) / 6),
  sigmoid: each((v) => 1 / (1 + Math.exp(-v))),
  resize,
  mean,
};
const WEIGHTED = { conv, depth: depthConv, double };
// The second one may have a single value for each channel.
const PAIRS = {
  add: (a, b, output) => { for (let i = 0; i < output.length; i += 1) output[i] = a[i] + b[i % b.length]; },
  multiply: (a, b, output) => { for (let i = 0; i < output.length; i += 1) output[i] = a[i] * b[i % b.length]; },
};

// pixels: red, green, blue from 0 to 1, size x size. Returns how sure it is of a person,
// 0 to 1 for each pixel.
export function runModel(model, pixels) {
  const made = new Map([[model.input, { shape: [model.size, model.size, 3], values: pixels }]]);
  for (const step of model.steps) {
    const output = { shape: step.shape, values: new Float32Array(step.shape.reduce((a, b) => a * b, 1)) };
    const [input, second] = step.from.map((id) => made.get(id));
    if (PAIRS[step.kind]) PAIRS[step.kind](input.values, second.values, output.values);
    else if (WEIGHTED[step.kind]) WEIGHTED[step.kind](input, output, step.weights.map((id) => model.weights[id]), step.stride);
    else SIMPLE[step.kind](input, output);
    made.set(step.to, output);
  }
  return made.get(model.output).values;
}

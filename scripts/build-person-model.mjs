// Makes src/vendor/person.bin: the network that tells a person from the background.
// Source: "Selfie Segmentation" by Google MediaPipe, Apache License 2.0. Download the file
//   https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite
// then run: node scripts/build-person-model.mjs path/to/selfie_segmenter.tflite
// src/shared/person.js runs the result. Only the parts this one network needs are read.
import { readFileSync, writeFileSync } from 'node:fs';

const file = readFileSync(process.argv[2]);
const u16 = (p) => file.readUInt16LE(p);
const u32 = (p) => file.readUInt32LE(p);
const i32 = (p) => file.readInt32LE(p);

// --- A TFLite file is a FlatBuffer: tables of numbered fields ---
const follow = (p) => p + u32(p);
function field(table, index) {
  const names = table - i32(table);
  const at = 4 + 2 * index;
  const offset = at < u16(names) ? u16(names + at) : 0;
  return offset && table + offset;
}
const child = (table, index) => { const p = field(table, index); return p && follow(p); };
const list = (table, index) => { const p = child(table, index); return p ? { length: u32(p), at: p + 4 } : { length: 0, at: 0 }; };
const tables = (table, index) => { const l = list(table, index); return Array.from({ length: l.length }, (_, i) => follow(l.at + 4 * i)); };
const numbers = (table, index) => { const l = list(table, index); return Array.from({ length: l.length }, (_, i) => i32(l.at + 4 * i)); };
const int = (table, index) => { const p = field(table, index); return p ? i32(p) : 0; };
const byte = (table, index) => { const p = field(table, index); return p ? file.readInt8(p) : 0; };
const word = (table, index) => { const l = list(table, index); return file.toString('utf8', l.at, l.at + l.length); };

const KINDS = { 0: 'add', 1: 'mean', 3: 'conv', 4: 'depth', 6: 'copy', 14: 'sigmoid', 18: 'multiply', 19: 'relu', 23: 'resize', 117: 'hardswish', Convolution2DTransposeBias: 'double' };
const WITH_STRIDE = ['conv', 'depth'];

const model = follow(0);
const graph = tables(model, 2)[0];
const buffers = tables(model, 4);
const codes = tables(model, 1).map((c) => word(c, 1) || Math.max(byte(c, 0), int(c, 3)));
const tensors = tables(graph, 0).map((t) => ({ shape: numbers(t, 0), type: byte(t, 1), data: list(buffers[int(t, 2)], 0) }));

const sources = new Map(); // a weight after "copy" (float16 to float32) -> the stored weight
const weights = {};
const parts = [];
let length = 0;
function weight(id) {
  if (weights[id]) return;
  const { shape, type, data } = tensors[sources.get(id)];
  if (type !== 1) throw new Error(`weight ${id} is not float16`);
  weights[id] = { shape, at: length / 2 };
  parts.push(file.subarray(data.at, data.at + data.length));
  length += data.length;
}
const steps = [];
for (const op of tables(graph, 3)) {
  const kind = KINDS[codes[int(op, 0)]];
  if (!kind) throw new Error(`unknown part: ${codes[int(op, 0)]}`);
  const from = numbers(op, 1);
  const [to] = numbers(op, 2);
  if (kind === 'copy') { sources.set(to, from[0]); continue; }
  const options = child(op, 4);
  if (WITH_STRIDE.includes(kind) && byte(options, kind === 'conv' ? 3 : 4)) throw new Error('built-in activation is not supported');
  if (kind === 'resize' && (byte(options, 2) || !byte(options, 3))) throw new Error('unknown kind of resize');
  const step = { kind, to, from: [from[0]], shape: tensors[to].shape.slice(1) };
  if (['conv', 'depth', 'double'].includes(kind)) {
    step.weights = from.slice(1);
    step.weights.forEach(weight);
  } else if (['add', 'multiply'].includes(kind)) step.from = from;
  if (WITH_STRIDE.includes(kind)) step.stride = int(options, 1) || 1;
  steps.push(step);
}
const head = JSON.stringify({ about: 'Selfie Segmentation by Google MediaPipe, Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0. Converted by scripts/build-person-model.mjs.',
  input: numbers(graph, 1)[0], output: numbers(graph, 2)[0], size: tensors[numbers(graph, 1)[0]].shape[1], steps, weights });
const text = Buffer.from(head + ' '.repeat((4 - (Buffer.byteLength(head) % 4)) % 4));
const start = Buffer.alloc(4);
start.writeUInt32LE(text.length);
writeFileSync(new URL('../src/vendor/person.bin', import.meta.url), Buffer.concat([start, text, ...parts]));
console.log(`src/vendor/person.bin: ${steps.length} steps, ${length / 2} weights`);

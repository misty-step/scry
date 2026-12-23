import { readGrains, seedOf, type GrainSet, GRAIN_BYTES, hash } from './set';

const S = 256;
/** Step `d` along a curve that visits every pixel and never jumps. Walking it leaves no rows or columns in the grains. */
function curve(d: number): [number, number] {
  let x = 0, y = 0;
  for (let s = 1, t = d; s < S; s *= 2, t >>= 2) { const rx = 1 & (t >> 1), ry = 1 & (t ^ rx); if (!ry) { if (rx) { x = s - 1 - x; y = s - 1 - y; } [x, y] = [y, x]; } x += s * rx; y += s * ry; }
  return [x, y];
}
let path: Uint32Array | undefined;
const walk = () => (path ??= Uint32Array.from({ length: S * S }, (_, d) => { const [x, y] = curve(d); return y * S + x; }));

/** Move each grain to the middle of the ink nearest to it, so they sit evenly the way an engraver would set them. */
function settle(at: Float32Array, n: number, weight: Float32Array, spacing: number) {
  const cell = Math.max(2, Math.ceil(spacing * 1.5)), wide = Math.ceil(S / cell), heads = new Int32Array(wide * wide).fill(-1), next = new Int32Array(n), sum = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const c = Math.min(wide - 1, (at[i * 2 + 1]! / cell) | 0) * wide + Math.min(wide - 1, (at[i * 2]! / cell) | 0); next[i] = heads[c]!; heads[c] = i; }
  for (let p = 0; p < S * S; p++) {
    const v = weight[p]!; if (!v) continue; const x = (p % S) + 0.5, y = ((p / S) | 0) + 0.5, cx = (x / cell) | 0, cy = (y / cell) | 0; let best = -1, near = Infinity;
    for (let j = Math.max(0, cy - 1); j <= Math.min(wide - 1, cy + 1); j++) for (let i = Math.max(0, cx - 1); i <= Math.min(wide - 1, cx + 1); i++) for (let g = heads[j * wide + i]!; g >= 0; g = next[g]!) { const d = (at[g * 2]! - x) ** 2 + (at[g * 2 + 1]! - y) ** 2; if (d < near) { near = d; best = g; } }
    if (best >= 0) { sum[best * 3] = sum[best * 3]! + x * v; sum[best * 3 + 1] = sum[best * 3 + 1]! + y * v; sum[best * 3 + 2] = sum[best * 3 + 2]! + v; }
  }
  for (let i = 0; i < n; i++) { const v = sum[i * 3 + 2]!; if (v) { at[i * 2] = sum[i * 3]! / v; at[i * 2 + 1] = sum[i * 3 + 1]! / v; } }
}

const made = new Map<string, GrainSet>();
/** A picture for an idea that has none yet: a letter, number, date or short word, drawn in grains. Instant and free. */
export function glyphGrains(text: string, n = 2600, family = 'Redaction'): GrainSet {
  return engrave(text + family, n, (c, size) => {
    const tall = size * 0.86; c.font = `700 ${tall}px ${family}, serif`;
    const px = Math.min(tall, (tall * size * 0.9) / Math.max(c.measureText(text).width, 1)); c.font = `700 ${px}px ${family}, serif`;
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, size / 2, size / 2 + px * 0.04);
  }, { seed: text });
}
/** Turn anything drawn in black on a square into grains; what is drawn in red takes the topic's colour. `even` sets a thin shape as lightly as a broad one; without it, thin means dark. */
export function engrave(name: string, n: number, draw: (c: CanvasRenderingContext2D, size: number) => void, { seed = name, even = false } = {}): GrainSet {
  const key = name + n, seen = made.get(key);
  if (seen) return seen;
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = S;
  const c = canvas.getContext('2d', { willReadFrequently: true })!; draw(c, S);
  const px = c.getImageData(0, 0, S, S).data, weight = new Float32Array(S * S); let total = 0, inked = 0;
  // Light from the upper left, as in the pictures: thinner there, darker below.
  for (let i = 0; i < S * S; i++) { const x = (i % S) / S, y = Math.floor(i / S) / S; total += weight[i] = (px[i * 4 + 3]! / 255) * (0.3 + 0.7 * Math.min(1, x * 0.5 + y * 0.8)); if (px[i * 4 + 3]!) inked++; }
  // The shader draws a grain 0.62 to 1.55 times the average size.
  const small = even ? Math.min(1, Math.sqrt(inked / (S * S) / 0.42)) : 1, size = (v: number) => Math.max(0, Math.min(255, small === 1 ? v : ((0.62 + (0.93 * v) / 255) * small - 0.62) / 0.93 * 255));
  const at = new Float32Array(n * 2), step = total / n; let acc = step * 0.5, count = 0;
  for (const p of walk()) { acc += weight[p]!; while (acc >= step && count < n) { acc -= step; at[count * 2] = (p % S) + hash(count + 1); at[count * 2 + 1] = Math.floor(p / S) + hash(count + 501); count++; } }
  settle(at, count, weight, Math.sqrt((total * 1.6) / n)); settle(at, count, weight, Math.sqrt((total * 1.6) / n));
  // Any prefix must cover the whole letter evenly: order them along the curve, then visit that order in halves, quarters, eighths.
  const spread = (v: number) => { v = (v | (v << 8)) & 0xff00ff; v = (v | (v << 4)) & 0xf0f0f0f; v = (v | (v << 2)) & 0x33333333; return (v | (v << 1)) & 0x55555555; };
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => (spread((at[a * 2]! * 4) | 0) | (spread((at[a * 2 + 1]! * 4) | 0) << 1)) - (spread((at[b * 2]! * 4) | 0) | (spread((at[b * 2 + 1]! * 4) | 0) << 1)));
  const bits = Math.ceil(Math.log2(count || 1)), out = new DataView(new ArrayBuffer(count * GRAIN_BYTES)); let w = 0;
  for (let i = 0; i < 1 << bits; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); const g = order[r]; if (g === undefined) continue; const x = at[g * 2]!, y = at[g * 2 + 1]!; out.setUint16(w, (x / S) * 65535, true); out.setUint16(w + 2, (y / S) * 65535, true); out.setUint8(w + 4, size(96 + 140 * weight[(y | 0) * S + (x | 0)]!)); out.setUint8(w + 5, px[((y | 0) * S + (x | 0)) * 4]! > 127 ? 255 : 0); w += GRAIN_BYTES; }
  const set = readGrains(out.buffer as ArrayBuffer, Infinity, seedOf(seed)); made.set(key, set); return set;
}

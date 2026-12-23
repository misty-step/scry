import type { Pixels } from './png.ts';

/** How many grains a full picture has. Small ones on screen are simply the first thousand or so. */
export const GRAINS = 11_000;

const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * An engraving as grains: weighted Voronoi stippling, then ordered so that any prefix covers the whole picture evenly.
 * `ink` draws the darks for a white page. `glow` draws the lights for a black one. Six bytes a grain; src/web/grains/set.ts reads them.
 */
export function stipple({ width: S, data }: Pixels, mode: 'ink' | 'glow', count = GRAINS, seed = 1): Uint8Array {
  const n = S * S, d = new Float32Array(n), spot = new Float32Array(n), rand = random(seed); let sum = 0;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const o = (y * S + x) * 4, a = data[o + 3]! / 255, r = data[o]! / 255, g = data[o + 1]! / 255, b = data[o + 2]! / 255;
    const light = 0.3 * r + 0.59 * g + 0.11 * b, s = Math.min(1, (Math.max(r, g, b) - Math.min(r, g, b)) * 1.6);
    const v = mode === 'ink' ? Math.max(Math.pow(1 - light, 1.35), s * 0.62) : Math.max(Math.pow(light, 1.9) * 0.85, s * 0.8);
    // Whatever runs into the edge of its square breaks up into loose grains instead of ending in a straight line.
    const edge = Math.min(x, y, S - 1 - x, S - 1 - y) / S, ragged = 0.5 + 0.5 * Math.sin(x * 0.11 + Math.sin(y * 0.07) * 2) * Math.sin(y * 0.13 + Math.sin(x * 0.05) * 2);
    const w = a * v * smooth(0.005, 0.05 + ragged * 0.07, edge);
    d[y * S + x] = w < 0.035 ? 0 : w; spot[y * S + x] = s; sum += d[y * S + x]!;
  }
  if (sum < 1) return new Uint8Array();
  const P = new Float32Array(count * 2), step = sum / count; let acc = rand() * step, k = 0;
  for (let i = 0; i < n && k < count; i++) { acc += d[i]!; while (acc >= step && k < count) { acc -= step; P[k * 2] = (i % S) + rand(); P[k * 2 + 1] = Math.floor(i / S) + rand(); k++; } }
  const N = k, G = Math.max(1, Math.round(S / 3)), size = S / G, cell = new Int32Array(G * G), next = new Int32Array(N), sx = new Float64Array(N), sy = new Float64Array(N), sw = new Float64Array(N);
  for (let round = 0; round < 14; round++) {
    cell.fill(-1);
    for (let i = 0; i < N; i++) { const c = Math.min(G - 1, (P[i * 2 + 1]! / size) | 0) * G + Math.min(G - 1, (P[i * 2]! / size) | 0); next[i] = cell[c]!; cell[c] = i; }
    sx.fill(0); sy.fill(0); sw.fill(0);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const w = d[y * S + x]!; if (!w) continue;
      const cx = (x / size) | 0, cy = (y / size) | 0; let best = -1, near = 1e9;
      for (let r = 1; r < 8 && best < 0; r++) for (let j = Math.max(0, cy - r); j <= Math.min(G - 1, cy + r); j++) for (let i = Math.max(0, cx - r); i <= Math.min(G - 1, cx + r); i++) for (let q = cell[j * G + i]!; q >= 0; q = next[q]!) { const dx = P[q * 2]! - x - 0.5, dy = P[q * 2 + 1]! - y - 0.5, dd = dx * dx + dy * dy; if (dd < near) { near = dd; best = q; } }
      if (best >= 0) { sx[best]! += (x + 0.5) * w; sy[best]! += (y + 0.5) * w; sw[best]! += w; }
    }
    for (let i = 0; i < N; i++) if (sw[i]) { P[i * 2] = sx[i]! / sw[i]!; P[i * 2 + 1] = sy[i]! / sw[i]!; }
  }
  // Along a space-filling curve, read in bit-reversed order.
  const spread = (v: number) => { v = (v | (v << 8)) & 0xff00ff; v = (v | (v << 4)) & 0xf0f0f0f; v = (v | (v << 2)) & 0x33333333; return (v | (v << 1)) & 0x55555555; };
  const code = Array.from({ length: N }, (_, i): [number, number] => [(spread(((P[i * 2]! / S) * 1023) | 0) | (spread(((P[i * 2 + 1]! / S) * 1023) | 0) << 1)) >>> 0, i]).sort((a, b) => a[0] - b[0]);
  const bits = Math.ceil(Math.log2(Math.max(2, N))), out = new DataView(new ArrayBuffer(N * 6)); let w = 0;
  for (let i = 0; i < 1 << bits; i++) {
    let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    if (r >= N) continue;
    const q = code[r]![1], x = P[q * 2]!, y = P[q * 2 + 1]!, o = Math.min(S - 1, y | 0) * S + Math.min(S - 1, x | 0);
    out.setUint16(w, (x / S) * 65535, true); out.setUint16(w + 2, (y / S) * 65535, true); out.setUint8(w + 4, Math.min(255, 90 + 165 * Math.sqrt(d[o]!))); out.setUint8(w + 5, Math.min(255, spot[o]! * 255)); w += 6;
  }
  return new Uint8Array(out.buffer);
}

/**
 * A picture made of grains. Six bytes a grain, little-endian: x and y (0..65535 across the square), size, spot.
 * Grains are ordered so that any prefix is spread evenly over the picture: a thumbnail is simply the first few hundred.
 */
export const GRAIN_BYTES = 6;

export interface GrainSet {
  count: number;
  /** x, y in 0..1 */
  at: Float32Array;
  /** size 0..1, spot 0..1 */
  look: Float32Array;
  /** 0..1, uniform. A grain is in place while `hold` is above its value, so the share in place is exactly `hold`. */
  letsGo: Float32Array;
}

const fract = (n: number) => n - Math.floor(n);
export const hash = (n: number) => fract(Math.sin(n * 12.9898 + 78.233) * 43758.5453);

function noise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const g = (i: number, j: number) => hash(i * 57.31 + j * 131.7);
  return (g(xi, yi) * (1 - u) + g(xi + 1, yi) * u) * (1 - v) + (g(xi, yi + 1) * (1 - u) + g(xi + 1, yi + 1) * u) * v;
}

/** Which grains let go first: a ragged front that eats the picture from the lee side, like sand in wind. */
function rank(at: Float32Array, count: number, seed: number): Float32Array {
  const front = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const x = at[i * 2]! * 2 - 1, y = at[i * 2 + 1]! * 2 - 1;
    front[i] = x * 0.62 + y * -0.34 + noise(x * 2.1 + seed, y * 2.1 + 9) * 1.25 + noise(x * 6.3 + 4, y * 6.3 + seed) * 0.42 + hash(i + seed) * 0.34;
  }
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => front[b]! - front[a]!);
  const out = new Float32Array(count);
  order.forEach((grain, place) => { out[grain] = 1 - (place + 0.5) / count; });
  return out;
}

export function readGrains(buffer: ArrayBuffer, limit = Infinity, seed = 1): GrainSet {
  const count = Math.min(Math.floor(buffer.byteLength / GRAIN_BYTES), limit);
  const view = new DataView(buffer), at = new Float32Array(count * 2), look = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const o = i * GRAIN_BYTES;
    at[i * 2] = view.getUint16(o, true) / 65535;
    at[i * 2 + 1] = view.getUint16(o + 2, true) / 65535;
    look[i * 2] = view.getUint8(o + 4) / 255;
    look[i * 2 + 1] = view.getUint8(o + 5) / 255;
  }
  return { count, at, look, letsGo: rank(at, count, seed) };
}

/** The first `n` grains, with the letting-go order recomputed so the share in place stays exact. */
export function prefix(set: GrainSet, n: number, seed = 1): GrainSet {
  if (n >= set.count) return set;
  const at = set.at.slice(0, n * 2);
  return { count: n, at, look: set.look.slice(0, n * 2), letsGo: rank(at, n, seed) };
}

export const seedOf = (id: string) => { let h = 7; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 9973; return h; };

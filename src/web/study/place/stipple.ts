/**
 * The map as grains, at any depth. Each level puts one grain in every cell of a grid twice as fine as the last and keeps all the grains
 * it already had, so coming closer only ever adds: nothing jumps, and the land is always the same grey.
 * Along a coast the grains stand on the line itself, heavier on the side away from the light, as an engraver would draw it.
 */
import type { GrainSet } from '../../grains/set';
import type { Box, View } from '../../map/camera';
import { countryAt, isCut, land, type Outline } from './outline';

/** Cells across one square: for land, and twice as many for lines. Level n has 2^n squares a side. */
const CELLS = 64, FINE = CELLS * 2, SAMPLES = CELLS * 4;
/** Pixels between grains of land, and how deep the levels go. */
const APART = 4.4, DEEPEST = 7;
/** How deep to go at so many pixels to the world. A fraction means the last level is still coming in. */
export const depth = (scale: number) => Math.min(DEEPEST, Math.max(0, Math.log2(scale / (CELLS * APART))));
/** Of the grains a level adds, the share needed at a depth so that they stand as close together as at any other: on land, and along lines. */
export const share = (level: number, deep: number): [land: number, line: number] => { const in_ = level ? Math.min(1, Math.max(0, deep - level + 1)) : 1; return [(4 ** in_ - 1) / 3, 2 ** in_ - 1]; };
/** Grains of land come first, in the order they are needed; then coasts; then borders. */
export interface Dots extends GrainSet { land: number; coast: number }

const chance = (n: number, x: number, y: number, k: number) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(n * 4 + k + 1, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); h = Math.imul(h ^ (h >>> 16), 1540483477); return ((h ^ (h >>> 14)) >>> 0) / 4294967296; };
/** The grain of one cell, the level at which it first appeared, and when during that level: the cell across from the old grain fills first, then the two beside it. */
function grain(level: number, x: number, y: number): [x: number, y: number, born: number, when: number] {
  const cells = CELLS * 2 ** level; let when = 0;
  if (level) {
    const was = grain(level - 1, x >> 1, y >> 1), ox = Math.floor(was[0] * cells), oy = Math.floor(was[1] * cells); if (ox === x && oy === y) return was;
    when = ((ox !== x && oy !== y ? 0 : (ox !== x) === chance(level, x >> 1, y >> 1, 3) < 0.5 ? 1 : 2) + chance(level, x, y, 2)) / 3;
  }
  return [(x + 0.5 + (chance(level, x, y, 0) - 0.5) * 0.7) / cells, (y + 0.5 + (chance(level, x, y, 1) - 0.5) * 0.7) / cells, level, when];
}
const zeros = (k: number) => (k ? 31 - Math.clz32(k & -k) : 31);

/** The grains that first appear in square i, j of a level. With `only`, every grain of that one country instead, new or not, with its whole outline. */
export function dots(o: Outline, level: number, i: number, j: number, only?: number): Dots {
  const side = 2 ** -level, x0 = i * side, y0 = j * side, ground = land(o, x0, y0, side, SAMPLES), one = only !== undefined, spot = one ? 1 : 0, at: number[] = [], look: number[] = [];
  const over = (x: number, y: number) => ground[Math.min(SAMPLES - 1, Math.max(0, Math.floor(((y - y0) / side) * SAMPLES))) * SAMPLES + Math.min(SAMPLES - 1, Math.max(0, Math.floor(((x - x0) / side) * SAMPLES)))]!, put = (x: number, y: number, size: number) => { at.push(x, y); look.push(size, spot); };
  const fresh: [when: number, x: number, y: number, size: number][] = [];
  for (let cy = 0; cy < CELLS; cy++) for (let cx = 0; cx < CELLS; cx++) {
    // Nothing near this cell: spare it the search for its grain.
    const c = cy * 4 * SAMPLES + cx * 4; if (!ground[c] && !ground[c + 3] && !ground[c + 3 * SAMPLES] && !ground[c + 3 * SAMPLES + 3] && !ground[c + SAMPLES + 1]) continue;
    const [x, y, born, when] = grain(level, i * CELLS + cx, j * CELLS + cy); if (!one && born !== level) continue;
    if (one ? over(x, y) === only + 1 : over(x, y)) fresh.push([when, x, y, 0.04 + 0.34 * chance(level, cx + i * CELLS, cy + j * CELLS, 1)]);
  }
  for (const [, x, y, size] of fresh.sort((a, b) => a[0] - b[0])) put(x, y, size);
  const inland = fresh.length, reach = (side / CELLS) * 0.9;
  if (one) { const mine = new Set(o.countries[only]!.lines); walk(o, level, x0, y0, side, (l) => mine.has(l), false, (x, y) => put(x, y, 0.5)); }
  else walk(o, level, x0, y0, side, (l) => !o.border[l], true, (x, y) => { const above = over(x - reach, y - reach) > 0, below = over(x + reach, y + reach) > 0; put(x, y, above === below ? 0.4 : above ? 0.8 : 0.16); });
  const shore = at.length / 2 - inland; if (!one) walk(o, level, x0, y0, side, (l) => !!o.border[l], true, (x, y) => put(x, y, 0.1));
  const count = at.length / 2, letsGo = new Float32Array(count); for (let k = 0; k < count; k++) letsGo[k] = one ? chance(level, k, i * 977 + j, 3) : 0.04 + 0.92 * (0.62 * (1 - at[k * 2]!) + 0.38 * chance(level, k, i, 3));
  return { count, land: inland, coast: shore, at: Float32Array.from(at), look: Float32Array.from(look), letsGo };
}

/** Points at even steps along every line that is wanted: those a coarser level shares first, and never two in one cell. With `fresh`, only those no coarser level has. */
function walk(o: Outline, level: number, x0: number, y0: number, side: number, wants: (line: number) => boolean, fresh: boolean, put: (x: number, y: number) => void) {
  const step = side / FINE, best = new Int32Array(FINE * FINE).fill(-1), before = new Int32Array(CELLS * CELLS).fill(-1), xs: number[] = [], ys: number[] = [], rank: number[] = [];
  for (let l = 0; l < o.border.length; l++) {
    const b = o.box[l]!; if (b[0] > x0 + side || b[2] < x0 || b[1] > y0 + side || b[3] < y0 || !wants(l)) continue;
    for (let p = o.from[l]!; p < o.from[l + 1]! - 1; p++) {
      const ax = o.at[p * 2]!, ay = o.at[p * 2 + 1]!, bx = o.at[p * 2 + 2]!, by = o.at[p * 2 + 3]!; if ((ax < x0 && bx < x0) || (ay < y0 && by < y0) || (ax > x0 + side && bx > x0 + side) || (ay > y0 + side && by > y0 + side) || isCut(ax, ay, bx, by)) continue;
      const s0 = o.run[p]!, s1 = o.run[p + 1]!, last = p === o.from[l + 1]! - 2;
      for (let k = Math.ceil(s0 / step - 1e-9); last ? k * step <= s1 : k * step < s1; k++) {
        const t = (k * step - s0) / (s1 - s0 || 1), x = ax + (bx - ax) * t, y = ay + (by - ay) * t, cx = Math.floor((x - x0) / step), cy = Math.floor((y - y0) / step); if (cx < 0 || cy < 0 || cx >= FINE || cy >= FINE) continue;
        const n = xs.length, z = zeros(k), c = cy * FINE + cx, d = (cy >> 1) * CELLS + (cx >> 1); xs.push(x); ys.push(y); rank.push(z);
        if (best[c]! < 0 || rank[best[c]!]! < z) best[c] = n; if (z > 0 && (before[d]! < 0 || rank[before[d]!]! < z)) before[d] = n;
      }
    }
  }
  for (let cy = 0; cy < FINE; cy++) for (let cx = 0; cx < FINE; cx++) { const n = best[cy * FINE + cx]!; if (n >= 0 && (!fresh || !level || before[(cy >> 1) * CELLS + (cx >> 1)] !== n)) put(xs[n]!, ys[n]!); }
}

/** Every grain that a view shows of the country a point lies in. A point just off a coast, or in a lake, belongs to the country beside it, unless `name` says otherwise. Null at sea. */
export function country(o: Outline, name: string, [x, y]: [number, number], view: View, box: Box): GrainSet | null {
  let id: number | undefined = o.countries.findIndex((c) => c.name === name); if (id < 0) id = countryAt(o, x, y);
  for (let r = 0.0006; id === undefined && r < 0.003; r += 0.0006) for (let a = 0; a < 8 && id === undefined; a++) id = countryAt(o, x + r * Math.cos((a * Math.PI) / 4), y + r * Math.sin((a * Math.PI) / 4));
  if (id === undefined) return null;
  const level = Math.ceil(depth(view.scale)), n = 2 ** level, [x0, y0, x1, y1] = o.countries[id]!.box, mid = view.x - Math.floor(view.x), w = box.w / 2 / view.scale, h = box.h / 2 / view.scale, all: Dots[] = [], span = (a: number, z: number): [number, number] => [Math.max(0, Math.floor(a * n)), Math.min(n - 1, Math.floor(z * n))];
  const [i0, i1] = span(Math.max(x0, mid - w), Math.min(x1, mid + w)), [j0, j1] = span(Math.max(y0, view.y - h), Math.min(y1, view.y + h));
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) all.push(dots(o, level, i, j, id));
  const join = (of: (d: Dots) => Float32Array) => { const out = new Float32Array(all.reduce((k, d) => k + of(d).length, 0)); let k = 0; for (const d of all) { out.set(of(d), k); k += of(d).length; } return out; };
  return { count: all.reduce((k, d) => k + d.count, 0), at: join((d) => d.at), look: join((d) => d.look), letsGo: join((d) => d.letsGo) };
}

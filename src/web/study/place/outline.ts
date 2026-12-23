/**
 * The outlines of the world, and what can be read from them: which country a point is in, and which parts of a square are land.
 * Everything is on a square Mercator map: x and y run from 0 to 1, or from 0 to SIDE in the file. world.mjs makes the file.
 */
const SIDE = 65535;
export interface Country { name: string; lines: Int32Array; box: Box }
type Box = [x0: number, y0: number, x1: number, y1: number];
export interface Outline {
  /** x and y of every point of every line, 0..1. Line n runs from from[n] to from[n + 1]. */ at: Float32Array; from: Uint32Array;
  /** How far along its line each point is. */ run: Float32Array;
  /** Where each line is, and whether two countries share it. */ box: Box[]; border: Uint8Array;
  countries: Country[];
}

export const project = ([lon, lat]: readonly [number, number]): [number, number] => { const f = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180; return [lon / 360 + 0.5, 0.5 - Math.log(Math.tan(Math.PI / 4 + f / 2)) / (2 * Math.PI)]; };
export const unproject = ([x, y]: readonly [number, number]): [number, number] => [(x - Math.floor(x) - 0.5) * 360, (Math.atan(Math.sinh((0.5 - y) * 2 * Math.PI)) * 180) / Math.PI];
/** How much of the map's width a distance takes at a height on it. Mercator stretches towards the poles. */
export const widthOf = (km: number, y: number) => (km / 40_030) * Math.cosh((0.5 - y) * 2 * Math.PI);

const nowhere = (): Box => [Infinity, Infinity, -Infinity, -Infinity], grow = (b: Box, x: number, y: number) => { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; };
export function readOutline(buffer: ArrayBuffer): Outline {
  const bytes = new Uint8Array(buffer); let p = 0;
  const num = () => { let n = 0, k = 1, b; do { b = bytes[p++]!; n += (b & 127) * k; k *= 128; } while (b > 127); return n; }, both = () => { const n = num(); return n % 2 ? -(n + 1) / 2 : n / 2; };
  const lines = num(), from = new Uint32Array(lines + 1), at: number[] = [], run: number[] = [], box: Box[] = [];
  for (let l = 0; l < lines; l++) { let x = 0, y = 0, far = 0; const n = num(), b = nowhere(); for (let i = 0; i < n; i++) { const dx = both(), dy = both(); x += dx; y += dy; if (i) far += Math.hypot(dx, dy); at.push(x / SIDE, y / SIDE); run.push(far / SIDE); grow(b, x / SIDE, y / SIDE); } from[l + 1] = from[l]! + n; box.push(b); }
  const used = new Uint8Array(lines), countries: Country[] = [], read = new TextDecoder();
  for (let c = num(); c > 0; c--) {
    const long = num(), name = read.decode(bytes.subarray(p, (p += long))), all: number[] = [], b = nowhere();
    for (let r = num(); r > 0; r--) for (let k = num(); k > 0; k--) { const n = both(), l = n < 0 ? -1 - n : n; all.push(l); used[l]!++; const [x0, y0, x1, y1] = box[l]!; grow(b, x0, y0); grow(b, x1, y1); }
    countries.push({ name, lines: Int32Array.from(all), box: b });
  }
  return { at: Float32Array.from(at), from, run: Float32Array.from(run), box, border: used.map((n) => Number(n > 1)), countries };
}

/** The map is cut open at 180° and closed along the bottom. Those edges are not coasts. */
const CUT = 1e-6, FLOOR = 0.9975;
export const isCut = (x0: number, y0: number, x1: number, y1: number) => (x0 < CUT && x1 < CUT) || (x0 > 1 - CUT && x1 > 1 - CUT) || (y0 > FLOOR && y1 > FLOOR);

/** Which country each of n × n points of a square lies in, counted from 1, and 0 for the sea. Row by row, counting how often each outline is crossed. */
export function land(o: Outline, x0: number, y0: number, side: number, n: number): Uint8Array {
  const out = new Uint8Array(n * n), step = side / n, rows: number[][] = Array.from({ length: n }, () => []);
  o.countries.forEach((c, id) => {
    if (c.box[0] > x0 + side || c.box[2] < x0 || c.box[1] > y0 + side || c.box[3] < y0) return;
    for (const l of c.lines) {
      const b = o.box[l]!; if (b[1] > y0 + side || b[3] < y0) continue;
      for (let i = o.from[l]!; i < o.from[l + 1]! - 1; i++) {
        const ax = o.at[i * 2]!, ay = o.at[i * 2 + 1]!, bx = o.at[i * 2 + 2]!, by = o.at[i * 2 + 3]!; if (ay === by) continue;
        const up = ay < by, top = up ? ay : by, low = up ? by : ay, first = Math.max(0, Math.ceil((top - y0) / step - 0.5)), last = Math.min(n - 1, Math.ceil((low - y0) / step - 0.5) - 1);
        for (let r = first; r <= last; r++) rows[r]!.push(ax + ((bx - ax) * (y0 + (r + 0.5) * step - ay)) / (by - ay));
      }
    }
    for (let r = 0; r < n; r++) { const row = rows[r]!; if (!row.length) continue; row.sort((a, b) => a - b); for (let k = 0; k + 1 < row.length; k += 2) { const a = Math.max(0, Math.ceil((row[k]! - x0) / step - 0.5)), b = Math.min(n - 1, Math.ceil((row[k + 1]! - x0) / step - 0.5) - 1); if (b >= a) out.fill(id + 1, r * n + a, r * n + b + 1); } row.length = 0; }
  });
  return out;
}

/** The country at a point, or undefined at sea. */
export function countryAt(o: Outline, x: number, y: number): number | undefined { const at = land(o, x - 1e-6, y - 1e-6, 2e-6, 1)[0]!; return at ? at - 1 : undefined; }

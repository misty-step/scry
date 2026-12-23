import { at } from '../lib/mount';
import { engrave } from './glyph';
import type { GrainSet } from './set';

/** An SVG path in a 1000-unit square, then what puts a point on the globe into it: the middle in degrees, units a km, and the middle of the square in km. */
type Outline = [path: string, lon: number, lat: number, scale: number, x: number, y: number];
/** Outlines of countries and US states, made by scripts/land.mjs. One file, fetched the first time a place needs a picture. */
interface Land { also: Record<string, string>; land: Record<string, Outline> }
let file: Promise<Land> | undefined;
const open = () => (file ??= fetch(at('land.json')).then((r) => (r.ok ? (r.json() as Promise<Land>) : Promise.reject(new Error('land ' + r.status)))).catch((e) => { file = undefined; throw e; }));
const plain = (name: string) => name.trim().toLowerCase().replace(/’/g, "'").replace(/^the /, '');

const RAD = Math.PI / 180, KM = 6371;
/** The same equal-area projection the outlines were drawn with. */
function put([, lon0, lat0, scale, x0, y0]: Outline, [lon, lat]: [number, number]): [number, number] {
  const s = Math.sin(lat * RAD), c = Math.cos(lat * RAD), s0 = Math.sin(lat0 * RAD), c0 = Math.cos(lat0 * RAD), l = (lon - lon0) * RAD, k = KM * Math.sqrt(2 / Math.max(1e-6, 1 + s0 * s + c0 * c * Math.cos(l)));
  return [(k * c * Math.sin(l) - x0) * scale + 500, (-k * (c0 * s - s0 * c * Math.cos(l)) - y0) * scale + 500];
}

/**
 * A place, engraved: a country or state as land with a firm coast; anywhere else as the country it lies in, with a dot where it is.
 * Null when the map has neither.
 */
export async function landGrains(name: string, n: number, where?: { in: string; at: [number, number] }): Promise<GrainSet | null> {
  const all = await open().catch(() => null), find = (it: string) => { const key = plain(it); return all?.land[all.also[key] ?? key]; }, own = find(name), land = own ?? (where && find(where.in)); if (!land) return null;
  const dot = own || !where ? null : put(land, where.at); if (dot && Math.max(...dot.map((v) => Math.abs(v - 500))) > 520) return null;      // an island too far off to be on the drawing
  return engrave(`land:${own ? plain(name) : `${plain(where!.in)}:${where!.at}`}`, n, (c, size) => {
    const shape = new Path2D(land[0]); c.translate(size * 0.06, size * 0.06); c.scale((size * 0.88) / 1000, (size * 0.88) / 1000);
    c.fillStyle = 'rgb(0 0 0 / .5)'; c.fill(shape, 'evenodd'); c.lineJoin = 'round'; c.lineWidth = 15; c.strokeStyle = '#000'; c.stroke(shape);
    if (!dot) return;
    const round = (r: number) => { c.beginPath(); c.arc(dot[0], dot[1], r, 0, 7); c.fill(); };
    c.globalCompositeOperation = 'destination-out'; c.fillStyle = '#000'; round(76); c.globalCompositeOperation = 'source-over'; c.fillStyle = '#f00'; round(44);
  }, { even: true });
}

/** Something to point at: the world, or an engraving. Drawn in dots, with a cross that moves over it. */
import { readFileSync } from 'node:fs';
import { countryAt, land, project, readOutline, unproject, widthOf, type Outline } from '../../web/study/place/outline.ts';
import type { Key } from '../keys.ts';
import type { Dots, GrainSet } from '../picture.ts';
import { engraved } from '../picture.ts';

let world: Outline | undefined;
/** The same map as in the app. */
export const outline = () => (world ??= ((b) => readOutline(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer))(readFileSync(new URL('../../web/study/place/world.bin', import.meta.url))));

type Point = [x: number, y: number];
/** What part is shown: its middle, and how much of the ground its width covers. */
export interface View { x: number; y: number; span: number }
export interface Ground { /** Everything there is to see */ x0: number; y0: number; x1: number; y1: number; most: number; draw(v: View, w: number, h: number): Dots; to(at: Point): Point; from(p: Point): Point; says(p: Point): string; reach(within: number, at: Point): number }

const degrees = (n: number, plus: string, minus: string) => `${Math.abs(n).toFixed(1)}° ${n < 0 ? minus : plus}`;
export function theWorld(): Ground {
  const o = outline();
  return {
    x0: 0, x1: 1, y0: 0.1, y1: 0.72, most: 40, to: project, from: unproject, reach: (km, at) => widthOf(km, at[1]),
    says(p) { const [lon, lat] = unproject(p), c = countryAt(o, p[0], p[1]); return `${degrees(lat, 'N', 'S')}, ${degrees(lon, 'E', 'W')}${c === undefined ? '' : `, ${o.countries[c]!.name}`}`; },
    draw(v, w, h) {
      const at = new Uint8Array(w * h), id = land(o, v.x - v.span / 2, v.y - (v.span * h) / w / 2, v.span, w), close = v.span < 0.42;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, here = id[i]!; if (!here) continue; const sides = [x ? id[i - 1]! : here, x < w - 1 ? id[i + 1]! : here, y ? id[i - w]! : here, y < h - 1 ? id[i + w]! : here];
        at[i] = sides.includes(0) ? 1 : close && sides[1] !== here && y % 2 ? 3 : close && sides[3] !== here && x % 2 ? 3 : !close && (x + y * 2) % 4 === 0 ? 3 : 0;
      }
      return { w, h, at };
    },
  };
}
export function thePicture(g: GrainSet): Ground {
  return { x0: 0, y0: 0, x1: 1, y1: 1, most: 1, to: (p) => p, from: (p) => p, reach: (within) => within, says: (p) => `${Math.round(p[0] * 100)}% across, ${Math.round(p[1] * 100)}% down`, draw: (_, w, h) => engraved(g, w, h, true) };
}

const clamp = (n: number, a: number, b: number) => (a > b ? (a + b) / 2 : Math.max(a, Math.min(b, n)));
export class Board {
  readonly ground: Ground; w: number; h: number; view: View; at: Point; private mark: { theirs: Point | null; right: Point; reach: number } | null = null;
  constructor(ground: Ground, w: number, h: number) { this.ground = ground; this.w = w; this.h = h; const g = ground; this.at = [(g.x0 + g.x1) / 2, (g.y0 + g.y1) / 2]; this.view = this.fit({ x: this.at[0], y: this.at[1], span: this.whole() }); }
  /** As wide a view as shows everything. */
  private whole() { const g = this.ground; return Math.max(g.x1 - g.x0, ((g.y1 - g.y0) * this.w) / this.h); }
  private fit(v: View): View { const g = this.ground, span = clamp(v.span, this.whole() / g.most, this.whole()), tall = (span * this.h) / this.w; return { span, x: clamp(v.x, g.x0 + span / 2, g.x1 - span / 2), y: clamp(v.y, g.y0 + tall / 2, g.y1 - tall / 2) }; }
  size(w: number, h: number) { this.w = w; this.h = h; this.view = this.fit(this.view); }
  private dot(p: Point): Point { const s = this.w / this.view.span; return [Math.round((p[0] - this.view.x) * s + this.w / 2), Math.round((p[1] - this.view.y) * s + this.h / 2)]; }
  /** Moves the cross, or comes closer. Says whether the key meant anything here. */
  key(k: Key): boolean {
    const g = this.ground, step = (k.shift || k.ctrl || k.alt ? 12 : 2) * (this.view.span / this.w), way = ({ left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] } as Record<string, Point>)[k.name];
    if (way) { this.at = [clamp(this.at[0] + way[0] * step, g.x0, g.x1), clamp(this.at[1] + way[1] * step, g.y0, g.y1)]; const { x, y, span } = this.view, tall = (span * this.h) / this.w; this.view = this.fit({ span, x: clamp(x, this.at[0] - span * 0.4, this.at[0] + span * 0.4), y: clamp(y, this.at[1] - tall * 0.36, this.at[1] + tall * 0.36) }); return true; }
    if ('+=-_'.includes(k.text || ' ')) { this.view = this.fit({ x: this.at[0], y: this.at[1], span: this.view.span * (k.text === '+' || k.text === '=' ? 0.5 : 2) }); return true; }
    return false;
  }
  /** Where it really is, and where they pointed, both in sight. */
  reveal(right: Point, theirs: Point | null, within: number) {
    const a = this.ground.to(right), b = theirs && this.ground.to(theirs), reach = this.ground.reach(within, a), all = b ? [a, b] : [a], x = all.map((p) => p[0]), y = all.map((p) => p[1]), wide = Math.max(Math.max(...x) - Math.min(...x), ((Math.max(...y) - Math.min(...y)) * this.w) / this.h);
    this.mark = { right: a, theirs: b, reach }; this.view = this.fit({ x: (Math.max(...x) + Math.min(...x)) / 2, y: (Math.max(...y) + Math.min(...y)) / 2, span: Math.max(wide * 1.7, reach * 7, this.whole() / 7) });
  }
  dots(): Dots {
    const d = this.ground.draw(this.view, this.w, this.h), { w, h, at } = d, set = (x: number, y: number, v: number) => { if (x >= 0 && y >= 0 && x < w && y < h) at[y * w + x] = v; };
    const clear = ([cx, cy]: Point, r: number) => { for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + 1) set(cx + x, cy + y, 0); };
    if (!this.mark) { const p = this.dot(this.at); clear(p, 4); for (let k = 2; k <= 5; k++) for (const [x, y] of [[k, 0], [-k, 0], [0, k], [0, -k]] as const) set(p[0] + x, p[1] + y, 2); return d; }
    const { right, theirs } = this.mark, a = this.dot(right), b = theirs && this.dot(theirs);
    if (b) { clear(b, 3); for (const [x, y] of [[-1, -2], [0, -2], [1, -2], [2, -1], [2, 0], [2, 1], [1, 2], [0, 2], [-1, 2], [-2, 1], [-2, 0], [-2, -1]] as const) set(b[0] + x, b[1] + y, 1); }
    clear(a, 4); for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) if (x * x + y * y <= 5) set(a[0] + x, a[1] + y, 2); return d;
  }
  says() { return this.ground.says(this.at); }
  answer(): Point { return this.ground.from(this.at); }
}

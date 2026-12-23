/** Pictures in a terminal: braille, whose every character has room for two dots across and four down. */
import type { Ink } from '../shared/ink.ts';
import { hash, readGrains, seedOf, type GrainSet } from '../web/grains/set.ts';
import { letters } from './letters.ts';
import type { Terminal } from './terminal.ts';

/** Row by row: 0 nothing, 1 ink, 2 the topic's colour, 3 faint. */
export interface Dots { w: number; h: number; at: Uint8Array }

// ── From grains to dots ──────────────────────────────────────────────────────

/** The part of the square that has something in it. A few stray grains do not count. */
function frameOf(g: GrainSet) {
  const side = (k: 0 | 1) => { const all = Float32Array.from({ length: g.count }, (_, i) => g.at[i * 2 + k]!).sort(), few = Math.floor(g.count * 0.004); return [all[few] ?? 0, all[g.count - 1 - few] ?? 1] as const; };
  const [x0, x1] = side(0), [y0, y1] = side(1); return { x: x0, y: y0, w: Math.max(0.05, x1 - x0), h: Math.max(0.05, y1 - y0) };
}
/** An engraving of eleven thousand grains, set in the few thousand dots there are here. Its empty edges are left out, unless the `whole` square is asked for. */
export function engraved(g: GrainSet, w: number, h: number, whole = false): Dots {
  const dark = new Float32Array(w * h), spot = new Float32Array(w * h), f = whole ? { x: 0, y: 0, w: 1, h: 1 } : frameOf(g), scale = Math.min((w - 1) / f.w, (h - 1) / f.h), left = (w - 1 - f.w * scale) / 2, top = (h - 1 - f.h * scale) / 2;
  for (let i = 0; i < g.count; i++) {
    const x = left + (g.at[i * 2]! - f.x) * scale, y = top + (g.at[i * 2 + 1]! - f.y) * scale, x0 = Math.floor(x), y0 = Math.floor(y), size = (0.62 + 0.93 * g.look[i * 2]!) ** 2;
    for (let k = 0; k < 4; k++) {
      const a = k & 1, b = k >> 1, cx = x0 + a, cy = y0 + b; if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;
      const share = size * (a ? x - x0 : 1 - x + x0) * (b ? y - y0 : 1 - y + y0), c = cy * w + cx; dark[c]! += share; spot[c]! += share * g.look[i * 2 + 1]!;
    }
  }
  // The darkest places are full. Below that the tones are pulled apart, because there is room for so few of them.
  const some = dark.filter((v) => v > 0.05).sort(), pick = (q: number) => some[Math.min(some.length - 1, Math.floor(some.length * q))] ?? 1, lo = pick(0.12), room = pick(0.9) - lo || 1;
  return dithered(dark.map((v) => (v <= 0.05 ? 0 : Math.min(1.02, 0.12 + 0.88 * Math.max(0, (v - lo) / room) ** 1.15))), w, h, (i) => (spot[i]! > dark[i]! * 0.4 ? 2 : 1));
}
/** A letter, number or short word, lit from the upper left like the engravings. */
export function lettered(text: string, w: number, h: number): Dots | null {
  const ink = letters(text, w, h); return ink && dithered(ink.map((v, i) => (v < 0.45 ? 0 : 0.5 + 0.52 * Math.min(1, ((i % w) / w) * 0.45 + (Math.floor(i / w) / h) * 0.75))), w, h, () => 2);
}
/** Tones as dots: what one dot is too dark or too light by is passed on to those after it. Nothing is ever set outside the drawing. */
function dithered(tone: Float32Array, w: number, h: number, kind: (i: number) => number): Dots {
  const left = Float32Array.from(tone), at = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let k = 0; k < w; k++) {
    const way = y % 2 ? -1 : 1, x = way < 0 ? w - 1 - k : k, i = y * w + x; if (!tone[i]) continue; const lit = left[i]! > 0.5, off = left[i]! - (lit ? 1 : 0); if (lit) at[i] = kind(i);
    for (const [dx, dy, part] of [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]] as const) { const px = x + dx * way, py = y + dy, j = py * w + px; if (px >= 0 && px < w && py < h && tone[j]) left[j]! += off * part; }
  }
  return { w, h, at };
}

// ── Dust ─────────────────────────────────────────────────────────────────────

const smooth = (t: number) => t * t * (3 - 2 * t), clamp = (t: number) => Math.max(0, Math.min(1, t));
/** Slowly changing noise, 0 to 1. */
function noise(x: number, y: number): number { const i = Math.floor(x), j = Math.floor(y), u = smooth(x - i), v = smooth(y - j), g = (a: number, b: number) => hash(a * 57.31 + b * 131.7); return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v; }

export interface Moment { /** Moves the dust a little */ drift?: number; /** 0 to 1: how far the dust has turned and drawn in while an answer is judged */ turn?: number; /** 0 to 1: how far the dots are on their way home */ home?: number; /** The share of dots that stay in place: the chance of recalling it */ hold?: number }
/** One picture, and the dust it comes out of. */
export class Scene {
  readonly cols: number; readonly rows: number; readonly w: number; readonly h: number; readonly name: string;
  private x: Float32Array = new Float32Array(); private y = this.x; private kind = new Uint8Array(); private last = this.x; private seed: number; private count = 0;
  constructor(cols: number, rows: number, name: string) { this.name = name; this.cols = cols; this.rows = rows; this.w = cols * 2; this.h = rows * 4; this.seed = seedOf(name); }
  /** What the dust will become. */
  become(dots: Dots) {
    const all: number[] = []; dots.at.forEach((v, i) => { if (v) all.push(i); }); const n = (this.count = all.length);
    this.x = Float32Array.from(all, (i) => i % dots.w); this.y = Float32Array.from(all, (i) => Math.floor(i / dots.w)); this.kind = Uint8Array.from(all, (i) => dots.at[i]!);
    // Which dots let go first as it is forgotten: a ragged front that eats the picture from the lee side, like sand in wind.
    const front = Float32Array.from(all, (_, i) => { const x = (this.x[i]! / this.w) * 2 - 1, y = (this.y[i]! / this.h) * 2 - 1; return x * 0.62 - y * 0.34 + noise(x * 2.1 + this.seed, y * 2.1 + 9) * 1.25 + noise(x * 6.3 + 4, y * 6.3 + this.seed) * 0.42 + hash(i + this.seed) * 0.34; });
    this.last = new Float32Array(n); Array.from({ length: n }, (_, i) => i).sort((a, b) => front[b]! - front[a]!).forEach((i, place) => { this.last[i] = 1 - (place + 0.5) / n; });
    return this;
  }
  /** Soft-edged, denser in the middle, and never still for long. */
  private dust(i: number, drift: number, turn: number): [number, number] {
    const s = this.seed, a = hash(i + s) * 6.2832, r = Math.sqrt(-Math.log(1 - hash(i + s + 0.7) * 0.985)) * 0.52, sway = drift * 0.22 + hash(i + 3.1) * 6.28;
    let x = Math.cos(a) * r + Math.sin(sway) * 0.05, y = Math.sin(a) * r + Math.cos(sway * 0.8) * 0.05;
    if (turn) { const far = Math.hypot(x, y) + 0.05, spin = turn * (1.5 / (0.35 + far)), c = Math.cos(spin), k = Math.sin(spin), near = 1 - 0.38 * smooth(clamp(turn / 3)); [x, y] = [(x * c - y * k) * near, (x * k + y * c) * near]; }
    return [(x * 0.5 + 0.5) * (this.w - 1), (y * 0.5 + 0.5) * (this.h - 1)];
  }
  at({ drift = 0, turn = 0, home = 0, hold = 1 }: Moment): Dots {
    const { w, h } = this, at = new Uint8Array(w * h), put = (x: number, y: number, v: number) => { const cx = Math.round(x), cy = Math.round(y), i = cy * w + cx; if (cx >= 0 && cy >= 0 && cx < w && cy < h && (!at[i] || at[i] === 3)) at[i] = v; };
    if (home < 1) { const n = Math.round(w * h * 0.021 * (1 - home)); for (let i = 0; i < n; i++) { const [x, y] = this.dust(i, drift, turn); put(x, y, i % 3 ? 3 : 2); } }
    if (home <= 0) return { w, h, at };
    for (let i = 0; i < this.count; i++) {
      const [hx, hy, kind, last] = [this.x[i]!, this.y[i]!, this.kind[i]!, this.last[i]!], begins = hash(i + 0.31) * 0.42, t = clamp((home - begins) / 0.58); if (t <= 0) continue;
      let x = hx, y = hy;
      if (last >= hold) {                                                                                             // let go: carried off, and fewer the further they get
        const far = 0.06 + 0.5 * hash(i + 7.7) ** 2 * (1.25 - hold); if (hash(i + 5.5) > 0.2 + 0.45 * hold) continue; x += (0.62 + (hash(i + 1.9) - 0.5) * 0.9) * far * w; y += (0.3 + (hash(i + 2.9) - 0.5) * 0.9) * far * h;
      }
      if (t < 1) { const [dx, dy] = this.dust(i + 400, drift, turn), ease = 1 - (1 - t) ** 3, bend = (1 - ease) * 0.7, ox = dx - x, oy = dy - y, c = Math.cos(bend), k = Math.sin(bend); x += (ox * c - oy * k) * (1 - ease); y += (ox * k + oy * c) * (1 - ease); }
      put(x, y, last >= hold ? 3 : kind);
    }
    return { w, h, at };
  }
}

// ── From dots to characters ──────────────────────────────────────────────────

const BIT = [0x01, 0x08, 0x02, 0x10, 0x04, 0x20, 0x40, 0x80];
/** Lines of text, the meaningful part of the picture in the topic's colour. */
export function painted({ w, h, at }: Dots, t: Terminal, ink: Ink | undefined): string[] {
  return Array.from({ length: Math.ceil(h / 4) }, (_, row) => {
    let out = '', run = '', was = 0; const paint = () => { out += was === 2 ? t.tint(ink, run) : was === 3 ? t.dim(run) : run; run = ''; };
    for (let col = 0; col < Math.ceil(w / 2); col++) {
      let bits = 0; const n = [0, 0, 0, 0];
      for (let k = 0; k < 8; k++) { const x = col * 2 + (k & 1), y = row * 4 + (k >> 1), v = x < w && y < h ? at[y * w + x]! : 0; if (v) { bits |= BIT[k]!; n[v]!++; } }
      const is = !bits ? was : n[2]! >= n[1]! && n[2]! >= n[3]! ? 2 : n[1]! >= n[3]! ? 1 : 3; if (is !== was) { paint(); was = is; } run += bits ? String.fromCharCode(0x2800 + bits) : ' ';
    }
    paint(); return out;
  });
}
export { readGrains, seedOf, type GrainSet };

/** Draws the ground a question is answered on, in the same grains as every picture: the world at any depth, or one engraving. No fingers here. */
import type { View } from '../../map/camera';
import { rgba, type Inks } from '../../grains/field';
import type { GrainSet } from '../../grains/set';
import { compile, load, unload, type Loaded, type Program } from '../../grains/shader';
import { depth, dots, share } from './stipple';
import type { Outline } from './outline';

/** How many squares are kept, and how many milliseconds of a frame may go into making more. */
const KEPT = 220, BUDGET = 5;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const inOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), part = (from: number, now: number, ms: number) => Math.min(1, Math.max(0, (now - from) / ms)), smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Grains that gather on top, how large, what share of them comes home, and on which turn of the world. `rim`: an edge in the colour of the page, so that they are seen on any photograph. */
export interface Light { set: GrainSet; size: number; share: number; turn?: number; rim?: boolean }
export class Chart {
  view: View = { x: 0.5, y: 0.5, scale: 300 }; box = { w: 1, h: 1 };
  private program: Program | null = null; private squares = new Map<string, Loaded & { land: number; coast: number }>(); private outline: Outline | null = null; private picture: { set: GrainSet; loaded: Loaded | null } | null = null; private rows: [top: number, bottom: number] = [0, 1];
  private marks: { sets: (Light & { loaded: Loaded | null })[]; from: number; ms: number } | null = null;
  private inks: Inks = { ink: '#101012', spot: '#d9330f' }; private page = ''; private frame = 0; private last = 0; private clock = 0; private came = 0; private watch: ResizeObserver;
  /** `step` moves the camera before a frame and says whether it is still moving. `after` puts what lies on top where it belongs. */
  constructor(private canvas: HTMLCanvasElement, private step: (ms: number) => boolean, private after: () => void, private resized: () => void) {
    this.start(); canvas.addEventListener('webglcontextlost', this.lost); canvas.addEventListener('webglcontextrestored', this.start);
    this.watch = new ResizeObserver(this.measure); this.watch.observe(canvas); this.measure(); document.addEventListener('visibilitychange', this.wake);
  }
  /** When the room changes, what is on the map stays where it was on the screen. */
  measure = () => {
    const c = this.canvas, r = Math.min(3, devicePixelRatio || 1), was = this.box, now = { w: c.clientWidth || 1, h: c.clientHeight || 1 }, v = this.view; if (now.w === was.w && now.h === was.h) return;
    c.width = Math.round(now.w * r); c.height = Math.round(now.h * r); this.box = now; this.view = { ...v, x: v.x + (now.w - was.w) / 2 / v.scale, y: v.y + (now.h - was.h) / 2 / v.scale }; this.resized();
    // A canvas that changes size is emptied, so draw now rather than show nothing for a frame.
    cancelAnimationFrame(this.frame); this.draw(performance.now());
  };
  private lost = (e: Event) => { e.preventDefault(); this.program = null; };
  private start = () => { const gl = this.canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true }); if (!gl) return; this.program = compile(gl); this.squares.clear(); if (this.picture) this.picture.loaded = null; this.marks?.sets.forEach((m) => (m.loaded = null)); this.wake(); };
  /** Giving the canvas back waits for the graphics card, so it happens once the next question is there. */
  stop() { cancelAnimationFrame(this.frame); this.frame = -1; this.watch.disconnect(); document.removeEventListener('visibilitychange', this.wake); this.canvas.removeEventListener('webglcontextlost', this.lost); this.canvas.removeEventListener('webglcontextrestored', this.start); const gl = this.program?.gl; this.program = null; if (gl) setTimeout(() => gl.getExtension('WEBGL_lose_context')?.loseContext(), 600); }

  /** The ground gathers out of dust. */
  show(what: { outline?: Outline; picture?: GrainSet; extent: { y0: number; y1: number } }) { this.rows = [what.extent.y0, what.extent.y1]; this.outline = what.outline ?? null; this.picture = what.picture ? { set: what.picture, loaded: null } : null; this.came = this.clock; this.wake(); }
  /** What answers the question, in the topic's colour. It gathers in step with the sound. */
  light(sets: Light[], ms: number) { this.marks = { sets: sets.map((m) => ({ ...m, loaded: null })), from: this.clock, ms: calm() ? 1 : ms }; this.wake(); }
  /** The canvas itself carries the colour of the page. */
  colour(inks: Inks) { this.inks = inks; this.page = getComputedStyle(this.canvas).color; this.wake(); }
  look(v: View) { this.view = v; this.wake(); }
  /** Asking while a frame is being drawn changes nothing: that frame already shows it, and decides at its end whether there is another. */
  wake = () => { if (!this.frame) { this.last = 0; this.frame = requestAnimationFrame(this.draw); } };

  private draw = (t: number) => { const more = this.paint(t); this.frame = more ? requestAnimationFrame(this.draw) : 0; };
  /** One frame. True while something still moves. */
  private paint(t: number): boolean {
    const ms = this.last ? Math.min(50, Math.max(0, t - this.last)) : 16; this.last = t; this.clock += ms; let more = this.step(ms); this.after();
    const p = this.program; if (!p) return false; const { gl, use } = p, { w, h } = this.box, v = this.view, dpr = this.canvas.width / w, started = performance.now();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    const ink = rgba(this.inks.ink), spot = rgba(this.inks.spot), page = rgba(this.page), hold = calm() ? 1 : inOut(part(this.came, this.clock, 900)), quiet = this.marks ? 1 - 0.45 * part(this.marks.from, this.clock, 300) : 1; if (hold < 1 || quiet > 0.55 && this.marks) more = true;
    gl.uniform1f(use.u_soft, 0.1); gl.uniform1f(use.u_time, this.clock / 1000); gl.uniform1f(use.u_swirl, 0); gl.uniform1f(use.u_seed, 5); gl.uniform1f(use.u_air, 1); gl.uniform2f(use.u_scale, v.scale / w, v.scale / h); gl.uniform2f(use.u_shift, 0, 0); gl.uniform2f(use.u_room, Math.min(1, 420 / w), Math.min(0.9, 360 / h)); gl.uniform3f(use.u_touch, 0, 0, 0);
    const lay = (it: Loaded, from: number, count: number, size: number, share: number, alpha: number, turn = 0, [a, b] = [ink, spot]) => {
      if (count <= 0 || alpha < 0.01) return; gl.uniform1f(use.u_hold, share); gl.uniform1f(use.u_dot, size * dpr); gl.uniform3f(use.u_view, v.x - turn, v.y, 1);
      gl.uniform4f(use.u_ink, a[0], a[1], a[2], a[3] * alpha); gl.uniform4f(use.u_spot, b[0], b[1], b[2], b[3] * alpha); gl.bindVertexArray(it.vao); gl.drawArrays(gl.POINTS, from, count);
    };
    if (this.outline) {
      const deep = depth(v.scale), x0 = v.x - w / 2 / v.scale, x1 = v.x + w / 2 / v.scale, y0 = Math.max(this.rows[0], v.y - h / 2 / v.scale), y1 = Math.min(this.rows[1], v.y + h / 2 / v.scale), low = (this.rows[1] - v.y) * v.scale + h / 2;
      // The far south would be a slab as large as everything else together, so the map ends in the open sea above it.
      if (hold >= 1 && low < h) { gl.enable(gl.SCISSOR_TEST); gl.scissor(0, Math.round((h - low) * dpr), this.canvas.width, this.canvas.height); }
      for (let level = 0; level <= Math.ceil(deep); level++) {
        const n = 2 ** level, [land, line] = share(level, deep);
        for (let j = Math.floor(y0 * n); j <= Math.min(n - 1, Math.floor(y1 * n)); j++) for (let i = Math.floor(x0 * n); i <= Math.floor(x1 * n); i++) {
          const turn = Math.floor(i / n), key = `${level}/${i - turn * n}/${j}`; let it = this.squares.get(key);
          if (it) { this.squares.delete(key); this.squares.set(key, it); } else if (level < 2 || performance.now() - started < BUDGET) { const d = dots(this.outline, level, i - turn * n, j); it = { ...load(gl, d), land: d.land, coast: d.coast }; this.squares.set(key, it); } else { more = true; continue; }
          const inland = Math.round(it.land * land), shore = it.land + it.coast;
          lay(it, 0, inland, 2.1, hold, quiet, turn); lay(it, it.land, it.coast, 2.1 * (0.6 + 0.4 * line), hold, line * quiet, turn); lay(it, shore, it.count - shore, 2.1, hold, line * quiet * 0.6 * smooth(420, 900, v.scale), turn);
        }
      }
      for (const [key, it] of this.squares) { if (this.squares.size <= KEPT) break; unload(gl, it); this.squares.delete(key); }
      gl.disable(gl.SCISSOR_TEST);
    }
    if (this.picture) { const { set } = this.picture, it = (this.picture.loaded ??= load(gl, set)); lay(it, 0, it.count, (v.scale / Math.sqrt(it.count)) * 0.56, hold, quiet); }
    if (this.marks) {
      const k = inOut(part(this.marks.from, this.clock, this.marks.ms)); if (k < 1) more = true;
      gl.uniform2f(use.u_room, Math.min(0.7, 200 / w), Math.min(0.6, 200 / h));
      for (const m of this.marks.sets) if (m.set.count) { const it = (m.loaded ??= load(gl, m.set)), seen = part(this.marks.from, this.clock, 200); if (m.rim) lay(it, 0, it.count, m.size + 2.4, k * m.share, seen, m.turn, [page, page]); lay(it, 0, it.count, m.size, k * m.share, seen, m.turn); if (m.share < 1 && !calm()) more = true; }
    }
    return more;
  }
}

/** A few grains in a row or a ring, in map units. */
export function line(points: [number, number][], look: [size: number, spot: number]): GrainSet {
  const n = points.length; return { count: n, at: Float32Array.from(points.flat()), look: Float32Array.from(points.flatMap(() => look)), letsGo: Float32Array.from(points, (_, i) => 0.05 + (0.9 * i) / Math.max(1, n)) };
}

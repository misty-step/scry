import { compile, load, unload, type Loaded, type Program } from './shader';
import { seedOf, type GrainSet } from './set';

export interface Inks { ink: string; spot: string }
export interface Focus { x: number; y: number; zoom: number }
/** Where the picture sits on its canvas, in CSS pixels: its centre, its side, and the room its dust may fill. */
export interface Spot { x: number; y: number; side: number; w: number; h: number }
const CENTRE: Focus = { x: 0.5, y: 0.5, zoom: 1 };

export const rgba = (css: string): [number, number, number, number] => {
  const m = /^#(..)(..)(..)$/.exec(css.trim().replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3'));       // a build shortens #ffffff to #fff
  if (m) return [parseInt(m[1]!, 16) / 255, parseInt(m[2]!, 16) / 255, parseInt(m[3]!, 16) / 255, 1];
  const n = css.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0];
  return [n[0]! / 255, n[1]! / 255, n[2]! / 255, n[3] ?? 1];
};

interface Glide { from: number; to: number; start: number; ms: number }
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Dust drifts so slowly that thirty pictures a second look like sixty, for half the battery. */
const SLOW = 33 - 8;
/** With nobody there it comes to rest, slowing down over this long, and any touch or key sets it going again. */
const ALONE = 45_000, SETTLES = 4000;
const alive = new Set<GrainField>();
for (const k of ['pointerdown', 'pointermove', 'touchmove', 'wheel', 'scroll', 'keydown']) globalThis.addEventListener?.(k, () => { for (const f of alive) f.stir(); }, { passive: true, capture: true });

/**
 * One large, living picture on its own canvas.
 *   hold(0)      dust: nothing is recalled yet
 *   hold(p)      the share p of the grains is in place
 *   judging(on)  the dust turns while an answer is being read
 * It draws only while something moves, somebody is there, and it can be seen.
 */
export class GrainField {
  private program: Program | null = null;
  private now: Loaded | null = null;
  private was: { loaded: Loaded; seed: number; start: number } | null = null;
  private set: GrainSet | null = null;
  private seed = 1;
  private grip: Glide = { from: 0, to: 0, start: 0, ms: 1 };
  private spin: Glide = { from: 0, to: 0, start: 0, ms: 1 };
  private look: { from: Focus; to: Focus; start: number; ms: number } = { from: CENTRE, to: CENTRE, start: 0, ms: 1 };
  private sit: { from: Spot; to: Spot; start: number; ms: number } | null = null;
  private touch = { x: 0, y: 0, now: 0, want: 0 };
  private voice: { current: number } | null = null;
  private loud = 0;
  private inks: Inks = { ink: '#101012', spot: '#e0361a' };
  private frame = 0;
  private nap = 0;
  private last = 0;
  private clock = 0;
  /** The wind has a clock of its own, which stops when it comes to rest. */
  private wind = 0;
  private stirred = 0;
  private seen = true;
  private readonly sight: IntersectionObserver;
  private size = { w: 0, h: 0, dpr: 1 };
  private readonly watch: ResizeObserver;
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');
  constructor(private canvas: HTMLCanvasElement, private fit = 0.94) {
    this.start();
    canvas.addEventListener('webglcontextlost', this.lost);
    canvas.addEventListener('webglcontextrestored', this.start);
    this.watch = new ResizeObserver(() => { this.measure(); this.wake(); });
    this.watch.observe(canvas);
    this.sight = new IntersectionObserver((all) => { this.seen = all.at(-1)!.isIntersecting; if (this.seen) this.wake(); }); this.sight.observe(canvas);
    alive.add(this); document.addEventListener('visibilitychange', this.wake);
    this.measure();
  }

  private lost = (e: Event) => { e.preventDefault(); this.program = null; this.now = null; this.was = null; };
  private start = () => {
    const gl = this.canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'low-power' });
    if (!gl) return;
    this.program = compile(gl);
    if (this.set) this.now = load(gl, this.set);
    this.wake();
  };
  private measure() {
    const dpr = Math.min(devicePixelRatio || 1, 3), w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.size = { w, h, dpr };
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
  }

  /** Swap the picture. The old grains blow away as the new ones arrive. */
  show(set: GrainSet | null, id = '') {
    if (set === this.set) return;
    const gl = this.program?.gl;
    if (gl && this.was) { unload(gl, this.was.loaded); this.was = null; }
    if (gl && this.now) this.was = { loaded: this.now, seed: this.seed, start: this.clock };
    this.set = set; this.seed = seedOf(id) % 97; this.now = gl && set ? load(gl, set) : null;
    this.look = { from: CENTRE, to: CENTRE, start: 0, ms: 1 };
    this.wake();
  }
  hold(share: number, ms = 900) { this.grip = { from: this.value(this.grip, easeInOut), to: share, start: this.clock, ms: this.calm.matches ? 1 : ms }; this.wake(); }
  judging(on: boolean) { this.spin = { from: this.value(this.spin, easeOut), to: on && !this.calm.matches ? 1 : 0, start: this.clock, ms: on ? 900 : 260 }; this.wake(); }
  focus(to: Focus | null, ms = 700) { this.look = { from: this.view(), to: to ?? CENTRE, start: this.clock, ms: this.calm.matches ? 1 : ms }; this.wake(); }
  colour(inks: Inks) { this.inks = inks; this.wake(); }
  /** Move the picture to another part of its canvas. The dust around it comes along. */
  place(to: Spot, ms = 480) {
    const from = this.sit ? this.seat() : to;
    this.sit = { from, to, start: this.clock, ms: this.calm.matches || !this.set ? 1 : ms }; this.wake();
  }
  /** Pointer in client coordinates; the grains part around it. */
  poke(x: number, y: number) { const r = this.canvas.getBoundingClientRect(); this.touch.x = ((x - r.left) / r.width) * 2 - 1; this.touch.y = 1 - ((y - r.top) / r.height) * 2; this.touch.want = this.calm.matches ? 0 : 1; this.wake(); }
  unpoke() { this.touch.want = 0; this.wake(); }
  /** While something is speaking or being spoken to, the dust swells with how loud it is. */
  listen(level: { current: number } | null) { this.voice = level; this.wake(); }
  stop() { alive.delete(this); cancelAnimationFrame(this.frame); clearTimeout(this.nap); this.watch.disconnect(); this.sight.disconnect(); document.removeEventListener('visibilitychange', this.wake); this.canvas.removeEventListener('webglcontextlost', this.lost); this.canvas.removeEventListener('webglcontextrestored', this.start); this.program?.gl.getExtension('WEBGL_lose_context')?.loseContext(); this.program = null; }

  private value(g: Glide, ease: (t: number) => number) { const t = Math.min(1, Math.max(0, (this.clock - g.start) / g.ms)); return g.from + (g.to - g.from) * ease(t); }
  private seat(): Spot { if (!this.sit) return { x: this.size.w / 2, y: this.size.h / 2, side: Math.min(this.size.w, this.size.h) * this.fit, w: this.size.w, h: this.size.h }; const { from, to, start, ms } = this.sit, t = easeOut(Math.min(1, Math.max(0, (this.clock - start) / ms))); return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, side: from.side + (to.side - from.side) * t, w: from.w + (to.w - from.w) * t, h: from.h + (to.h - from.h) * t }; }
  private view(): Focus { const { from, to, start, ms } = this.look, t = easeInOut(Math.min(1, Math.max(0, (this.clock - start) / ms))); return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, zoom: from.zoom * Math.pow(to.zoom / from.zoom, t) }; }

  /** Somebody is there. */
  stir() { const rested = performance.now() - this.stirred > ALONE; this.stirred = performance.now(); if (rested) this.wake(); }
  private wake = () => { this.stirred = performance.now(); clearTimeout(this.nap); this.nap = 0; if (!this.frame && !document.hidden && this.program) { this.last = 0; this.frame = requestAnimationFrame(this.draw); } };
  /** At rest it still notices a voice. */
  private hark = () => { this.nap = 0; if ((this.voice?.current ?? 0) > 0.02) this.wake(); else if (this.voice) this.nap = window.setTimeout(this.hark, 200); };
  private draw = (t: number) => {
    this.frame = 0;
    const program = this.program;
    if (!program || document.hidden || !this.seen) return;
    const step = this.last ? Math.min(50, t - this.last) : 16; this.last = t; this.clock += step;
    const { gl, use } = program, { w, h, dpr } = this.size;
    this.touch.now += (this.touch.want - this.touch.now) * Math.min(1, step / 110);
    const heard = this.calm.matches ? 0 : Math.min(1, this.voice?.current ?? 0); this.loud += (heard - this.loud) * Math.min(1, step / (heard > this.loud ? 45 : 180)); const swell = 1 + this.loud * 0.3;
    if (heard > 0.02) this.stirred = performance.now(); const left = Math.min(1, Math.max(0, (ALONE + SETTLES - (performance.now() - this.stirred)) / SETTLES)); this.wind += step * left;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    const { x: cx, y: cy, side, w: rw, h: rh } = this.seat(), hold = this.value(this.grip, easeInOut), swirl = this.value(this.spin, easeOut), view = this.view();
    const paint = (loaded: Loaded, seed: number, share: number, fade: number) => {
      const [r, g, b, a] = rgba(this.inks.ink), [sr, sg, sb, sa] = rgba(this.inks.spot);
      gl.uniform1f(use.u_hold, share); gl.uniform1f(use.u_soft, 0.1); gl.uniform1f(use.u_time, this.calm.matches ? 0 : this.wind / 1000);
      gl.uniform1f(use.u_swirl, swirl); gl.uniform1f(use.u_seed, seed); gl.uniform1f(use.u_air, 1);
      gl.uniform1f(use.u_dot, (side / Math.sqrt(loaded.count)) * 0.56 * dpr);
      gl.uniform2f(use.u_scale, side / w, side / h); gl.uniform2f(use.u_shift, (cx / w) * 2 - 1, 1 - (cy / h) * 2);
      gl.uniform2f(use.u_room, (Math.min(rw < w * 0.9 ? rw * 0.8 : rw, side * 1.3) / w) * swell, (Math.min(rh, side * 1.1) / h) * swell);      // with words beside it, the dust keeps clear of them
      gl.uniform3f(use.u_touch, this.touch.x, this.touch.y, this.touch.now); gl.uniform3f(use.u_view, view.x, view.y, view.zoom);
      gl.uniform4f(use.u_ink, r, g, b, a * fade); gl.uniform4f(use.u_spot, sr, sg, sb, sa * fade);
      gl.bindVertexArray(loaded.vao); gl.drawArrays(gl.POINTS, 0, loaded.count);
    };
    if (this.was) { const gone = Math.min(1, (this.clock - this.was.start) / 520); if (gone >= 1) { unload(gl, this.was.loaded); this.was = null; } else paint(this.was.loaded, this.was.seed, 0, 1 - gone); }
    if (this.now) paint(this.now, this.seed, hold, 1);
    const moving = this.was || this.loud > 0.004 || Math.abs(this.touch.want - this.touch.now) > 0.004 || swirl > 0.001 || this.clock < this.grip.start + this.grip.ms || this.clock < this.look.start + this.look.ms || (this.sit && this.clock < this.sit.start + this.sit.ms);
    const drifting = !this.calm.matches && left > 0 && (this.voice || (this.now && hold < 0.995));
    if (moving) this.frame = requestAnimationFrame(this.draw); else if (drifting) this.nap = window.setTimeout(() => { this.nap = 0; this.frame = requestAnimationFrame(this.draw); }, SLOW); else this.hark();
  };
}

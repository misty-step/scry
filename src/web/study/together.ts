/**
 * Many small pictures that gather out of one dust, in the same grains as every other picture: what was kept today,
 * and the ideas of a topic as they are made. Costs nothing once everything stands.
 */
import { rgba, type Inks } from '../grains/field';
import { seedOf, type GrainSet } from '../grains/set';
import { compile, load, unload, type Loaded, type Program } from '../grains/shader';

/** Its centre and side on the canvas, in CSS pixels. */
export interface Seat { x: number; y: number; side: number }
export interface Small { id: string; set: GrainSet; seat: Seat; /** The share of its grains that stand. */ hold: number; inks: Inks }
interface Standing extends Small { from: Seat; moved: number; came: number; begins: number; seed: number; /** Smaller while a finger is on it. */ size: number }

/** How long one takes to come home, the longest wait between two, and how long the last of them may wait. */
const HOME = 1150, APART = 90, WAIT = 900, GLIDE = 420, SETTLE = 260, PRESS = 120;
const part = (t: number) => Math.min(1, Math.max(0, t)), inOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), out = (t: number) => 1 - (1 - t) ** 3, mix = (a: number, b: number, t: number) => a + (b - a) * t;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The largest squares that fit `n` of them into a room, in rows as even as they can be with the longest in the middle. */
export function seats(n: number, w: number, h: number, { gap = 10, most = n === 1 ? 420 : 260 } = {}): Seat[] {
  if (n < 1 || w <= 0 || h <= 0) return [];
  let side = 0, down = 1;
  for (let rows = 1; rows <= n; rows++) { const s = Math.min((w - gap * (Math.ceil(n / rows) - 1)) / Math.ceil(n / rows), (h - gap * (rows - 1)) / rows, most); if (s > side) { side = s; down = rows; } }
  const few = Math.floor(n / down), extra = n % down, from = Math.floor((down - extra) / 2), top = (h - down * side - (down - 1) * gap) / 2;
  return Array.from({ length: down }, (_, r) => { const across = few + (r >= from && r < from + extra ? 1 : 0), left = (w - across * side - (across - 1) * gap) / 2; return Array.from({ length: across }, (_, i) => ({ x: left + side / 2 + i * (side + gap), y: top + side / 2 + r * (side + gap), side })); }).flat();
}

export class Together {
  private program: Program | null = null; private loaded = new Map<GrainSet, Loaded>(); private list = new Map<string, Standing>();
  private cloud: { set: GrainSet; inks: Inks; from: number; until: number } | null = null; private middle: Seat = { x: 0, y: 0, side: 300 };
  private frame = 0; private last = 0; private clock = 0; private readonly watch: ResizeObserver;
  constructor(private canvas: HTMLCanvasElement) {
    this.start(); canvas.addEventListener('webglcontextlost', this.lost); canvas.addEventListener('webglcontextrestored', this.start);
    this.watch = new ResizeObserver(() => { this.measure(); this.wake(); }); this.watch.observe(canvas); this.measure(); document.addEventListener('visibilitychange', this.wake);
  }
  private lost = (e: Event) => { e.preventDefault(); this.program = null; this.loaded.clear(); };
  private start = () => { const gl = this.canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true }); if (gl) this.program = compile(gl); this.wake(); };
  private measure() { const c = this.canvas, r = Math.min(3, devicePixelRatio || 1); c.width = Math.max(1, Math.round(c.clientWidth * r)); c.height = Math.max(1, Math.round(c.clientHeight * r)); }
  stop() { cancelAnimationFrame(this.frame); this.frame = -1; this.watch.disconnect(); document.removeEventListener('visibilitychange', this.wake); this.canvas.removeEventListener('webglcontextlost', this.lost); this.canvas.removeEventListener('webglcontextrestored', this.start); this.program?.gl.getExtension('WEBGL_lose_context')?.loseContext(); this.program = null; }

  /** What stands here. New ones gather out of the dust, one after another; the others make room. `middle` is where the dust is. */
  show(list: Small[], middle: Seat) {
    const still = calm() || (middle.x !== this.middle.x || middle.y !== this.middle.y), fresh = list.filter((s) => !this.list.has(s.id)), apart = Math.min(APART, WAIT / Math.max(1, fresh.length)); this.middle = middle;
    for (const [id, s] of this.list) if (!list.some((x) => x.id === id && x.set === s.set)) { const l = this.loaded.get(s.set); if (l && this.program) unload(this.program.gl, l); this.loaded.delete(s.set); if (!list.some((x) => x.id === id)) this.list.delete(id); }
    for (const s of list) {
      const was = this.list.get(s.id), begins = calm() ? -HOME : this.clock + SETTLE + fresh.indexOf(s) * apart;
      this.list.set(s.id, was ? { ...was, ...s, from: still ? s.seat : this.seat(was), moved: this.clock } : { ...s, from: s.seat, moved: -GLIDE, came: calm() ? -HOME : this.clock, begins, seed: seedOf(s.id) % 97, size: 1 });
    }
    this.wake();
  }
  /** One gives way under a finger. */
  press(id: string | null) { for (const s of this.list.values()) { const size = s.id === id ? 0.95 : 1; if (size !== s.size) { s.from = this.seat(s); s.size = size; s.moved = this.clock - GLIDE + PRESS; } } this.wake(); }
  /** Dust that keeps turning while something is being made. */
  turning(cloud: { set: GrainSet; inks: Inks } | null) {
    if (cloud && !calm()) { if (this.cloud?.set === cloud.set && this.cloud.until === Infinity) { this.cloud.inks = cloud.inks; } else this.cloud = { ...cloud, from: this.clock, until: Infinity }; } else if (this.cloud) this.cloud.until = Math.min(this.cloud.until, this.clock);
    this.wake();
  }
  /** How long until everything stands, in milliseconds. */
  get rest() { return Math.max(0, ...[...this.list.values()].map((s) => s.begins + HOME - this.clock)); }

  private seat(s: Standing): Seat { const t = out(part((this.clock - s.moved) / GLIDE)); return { x: mix(s.from.x, s.seat.x, t), y: mix(s.from.y, s.seat.y, t), side: mix(s.from.side, s.seat.side * s.size, t) }; }
  private wake = () => { if (!this.frame && !document.hidden) { this.last = 0; this.frame = requestAnimationFrame(this.draw); } };
  private draw = (t: number) => {
    this.frame = 0; const p = this.program; if (!p || document.hidden) return; this.clock += this.last ? Math.min(50, t - this.last) : 16; this.last = t;
    const { gl, use } = p, w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1, dpr = this.canvas.width / w, m = this.middle, sx = (m.x / w) * 2 - 1, sy = 1 - (m.y / h) * 2; let moving = false;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(use.u_soft, 0.1); gl.uniform1f(use.u_time, this.clock / 1000); gl.uniform1f(use.u_air, 1); gl.uniform3f(use.u_touch, 0, 0, 0); gl.uniform2f(use.u_shift, sx, sy); gl.uniform2f(use.u_room, Math.min(0.96, (m.side * 1.15) / w), Math.min(0.96, (m.side * 1.05) / h));
    const paint = (set: GrainSet, at: Seat, hold: number, swirl: number, seed: number, inks: Inks, alpha: number) => {
      let l = this.loaded.get(set); if (!l) this.loaded.set(set, (l = load(gl, set))); const [r, g, b, a] = rgba(inks.ink), [sr, sg, sb, sa] = rgba(inks.spot), x = at.side / w, y = at.side / h;
      // The dust is one cloud in the middle. Where a picture stands is told through what is looked at, so that all of them leave from there.
      gl.uniform3f(use.u_view, 0.5 - ((at.x / w) * 2 - 1 - sx) / (2 * x), 0.5 + (1 - (at.y / h) * 2 - sy) / (2 * y), 1); gl.uniform2f(use.u_scale, x, y); gl.uniform1f(use.u_dot, (at.side / Math.sqrt(set.count)) * 0.6 * dpr);
      gl.uniform1f(use.u_hold, hold); gl.uniform1f(use.u_swirl, swirl); gl.uniform1f(use.u_seed, seed); gl.uniform4f(use.u_ink, r, g, b, a * alpha); gl.uniform4f(use.u_spot, sr, sg, sb, sa * alpha); gl.bindVertexArray(l.vao); gl.drawArrays(gl.POINTS, 0, l.count);
    };
    if (this.cloud) { const c = this.cloud, gone = part((this.clock - c.until) / 600); if (gone >= 1) this.cloud = null; else { moving = true; paint(c.set, { ...m, side: Math.min(m.side, 380) }, 0, 0.8 * part((this.clock - c.from) / 900), 41, c.inks, part((this.clock - c.from) / 500) * (1 - gone)); } }
    for (const s of this.list.values()) {
      const home = part((this.clock - s.begins) / HOME), loose = 1 - part(home / 0.6); moving ||= home < 1 || this.clock < s.moved + GLIDE;
      paint(s.set, this.seat(s), inOut(home) * s.hold, 0.7 * loose * loose, s.seed, s.inks, part((this.clock - s.came) / 300));
    }
    if (moving) this.frame = requestAnimationFrame(this.draw);
  };
}

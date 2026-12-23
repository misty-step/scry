import { INKS, type Ink } from '../../shared/ink';
import type { IdeaCard } from '../../shared/types';
import { rgba } from '../grains/field';
import { setOf } from '../grains/Picture';
import { hash, seedOf } from '../grains/set';
import { build, compile, load, unload, type Loaded, type Program } from '../grains/shader';
import { flight, zoomAt, type Box, type View } from './camera';

export interface Star { id: string; x: number; y: number; ink: Ink; picture: string | null; glyph: string; kind: IdeaCard['kind']; title: string; where?: IdeaCard['where']; /** Not learned yet: whole, but faint. */ pale: boolean; hold: number }
export interface Line { a: string; b: string; how: 'needs' | 'like' }

/** Seen from afar an idea is a pinch of grains. All of them are drawn in one go. */
const PINCH = 16;
const FAR = /* glsl */ `#version 300 es
precision highp float;
layout(location=0) in vec3 a_grain;
layout(location=1) in vec2 a_at;
layout(location=2) in vec4 a_is;
uniform vec4 u_view; uniform float u_px; uniform float u_alpha; uniform vec4 u_inks[7];
out vec4 v_color;
void main(){
  float hold=a_is.x, loose=smoothstep(hold-.04,hold+.10,a_grain.z)*step(hold,.995), r=fract(sin(float(gl_VertexID)*12.9898+a_is.w)*43758.5453), turn=a_is.w;
  vec2 g=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*a_grain.xy;
  g+=loose*vec2(.35+.9*r,-.15-.5*fract(r*7.3))*(.4+1.1*(1.-hold));
  vec2 at=(a_at+g-u_view.xy)*u_view.zw;
  gl_Position=vec4(at.x,-at.y,0.,1.);
  gl_PointSize=max(1.,u_px*.15*(.75+.6*r)*(1.-.3*loose));
  vec4 c=mix(u_inks[0],u_inks[int(a_is.y)],step(.72,fract(r*3.7)));
  v_color=vec4(c.rgb,c.a*u_alpha*a_is.z*mix(1.,.45,loose));
}`;
/** What rests on what: a trail of grains from one picture to the next. */
const TRAIL = /* glsl */ `#version 300 es
precision highp float;
layout(location=0) in vec3 a_dot;
uniform vec4 u_view; uniform float u_px; uniform vec4 u_color; uniform float u_time;
out vec4 v_color;
void main(){ vec2 at=(a_dot.xy-u_view.xy)*u_view.zw; gl_Position=vec4(at.x,-at.y,0.,1.);
  float wave=u_time<0.?1.:.3+.7*smoothstep(.2,1.,sin(a_dot.z*3.6-u_time*2.4));
  gl_PointSize=max(1.,u_px); v_color=vec4(u_color.rgb,u_color.a*wave); }`;
const DOT = /* glsl */ `#version 300 es
precision mediump float;
in vec4 v_color; out vec4 color;
void main(){ float d=length(gl_PointCoord-.5); float a=v_color.a*smoothstep(.5,.34,d); if(a<.01) discard; color=vec4(v_color.rgb*a,a); }`;

interface Plain { program: WebGLProgram; use: Record<string, WebGLUniformLocation | null> }
interface Close { loaded: Loaded | null; tier: number; asked: number; since: number; used: number }
interface Trail { vao: WebGLVertexArrayObject; buffer: WebGLBuffer; count: number }

/** How many grains a picture is drawn with at this size: fine enough to look engraved, never finer than the screen can show. */
const fineness = (px: number, dpr: number) => ((px * 0.58) / Math.max(1.1 / dpr, Math.min(1.3, px * 0.02))) ** 2;
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const inout = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** Pictures are fetched as finely as they will be seen, and no finer. */
const TIERS = [300, 1400, 2600, 11_000];
/** More than this many on screen and they stay pinches of grains. */
const MOST = 900;

/** The whole map on one canvas. It draws only while something moves. */
export class Sky {
  view: View = { x: 0, y: 0, scale: 40 };
  box: Box = { w: 0, h: 0 };
  private dpr = 1;
  private gl: WebGL2RenderingContext | null = null;
  private pictures: Program | null = null;
  private far: Plain | null = null;
  private trail: Plain | null = null;
  private field: { vao: WebGLVertexArrayObject; at: WebGLBuffer; is: WebGLBuffer } | null = null;
  private threads: Trail | null = null;
  private chosen: Trail | null = null;
  private stars: Star[] = [];
  private byId = new Map<string, Star>();
  private lines: Line[] = [];
  private close = new Map<string, Close>();
  private mode: 'ink' | 'glow' = 'ink';
  private inks: [number, number, number, number][] = [];
  private lit: Set<string> | null = null;
  private dim = 0;
  private nearness = 0;
  private frame = 0;
  private last = 0;
  private clock = 0;
  private opened = 0;
  private trip: { path: ReturnType<typeof flight>; start: number; ms: number } | null = null;
  private fling: { x: number; y: number } | null = null;
  private busy = 0;
  private readonly watch: ResizeObserver;
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');

  /** `moved` is called on every frame that is drawn, so that words can follow the pictures. */
  constructor(private canvas: HTMLCanvasElement, private moved: () => void) {
    canvas.addEventListener('webglcontextlost', this.lost); canvas.addEventListener('webglcontextrestored', this.start);
    this.watch = new ResizeObserver(() => { this.measure(); this.wake(); }); this.watch.observe(canvas);
    document.addEventListener('visibilitychange', this.wake);
    this.measure(); this.start();
  }
  stop() {
    cancelAnimationFrame(this.frame); this.frame = -1; this.watch.disconnect(); document.removeEventListener('visibilitychange', this.wake);
    this.canvas.removeEventListener('webglcontextlost', this.lost); this.canvas.removeEventListener('webglcontextrestored', this.start);
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext(); this.gl = null;
  }
  private measure() { const w = this.canvas.clientWidth, h = this.canvas.clientHeight; this.dpr = Math.min(devicePixelRatio || 1, 3); this.box = { w, h }; this.canvas.width = Math.round(w * this.dpr); this.canvas.height = Math.round(h * this.dpr); }
  private lost = (e: Event) => { e.preventDefault(); this.gl = null; this.close.clear(); this.field = this.threads = this.chosen = null; };
  private start = () => {
    const gl = this.canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true }); if (!gl) return;
    const plain = (vertex: string, names: string[]): Plain => { const program = build(gl, vertex, DOT); return { program, use: Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)])) }; };
    this.pictures = compile(gl); this.far = plain(FAR, ['u_view', 'u_px', 'u_alpha', 'u_inks']); this.trail = plain(TRAIL, ['u_view', 'u_px', 'u_color', 'u_time']);
    this.gl = gl; this.sow(); this.thread(); this.wake();
  };

  /** Everything on the map. Call again whenever something changed. */
  show(stars: Star[], lines: Line[]) { this.stars = stars; this.byId = new Map(stars.map((s) => [s.id, s])); this.lines = lines; for (const id of this.close.keys()) if (!this.byId.has(id)) this.drop(id); this.sow(); this.thread(); this.wake(); }
  /** How strong each idea is at the moment being looked at. */
  strengths(hold: (id: string) => number) { for (const s of this.stars) if (!s.pale) s.hold = hold(s.id); this.dye(); this.wake(); }
  colour(mode: 'ink' | 'glow') {
    const s = getComputedStyle(document.documentElement); this.inks = ['ink', ...INKS].map((n) => rgba(s.getPropertyValue('--' + n)));
    if (mode !== this.mode) { this.mode = mode; for (const id of [...this.close.keys()]) this.drop(id); }
    this.wake();
  }
  /** Bring one idea and its neighbours forward. The rest steps back. */
  choose(id: string | null) {
    if (this.chosen && this.gl) { this.gl.deleteVertexArray(this.chosen.vao); this.gl.deleteBuffer(this.chosen.buffer); } this.chosen = null;
    const own = id ? this.lines.filter((l) => l.a === id || l.b === id) : [];
    this.lit = id ? new Set([id, ...own.flatMap((l) => [l.a, l.b])]) : null;
    if (own.length) this.chosen = this.dots(own, 0.09);
    this.wake();
  }
  look(view: View) { this.trip = this.fling = this.pull = null; this.view = this.within(view); this.wake(); }
  /** The middle of the screen never leaves the map, so nobody can get lost beside it. */
  private within(v: View): View { const e = this.edge; return e ? { ...v, x: Math.min(e.x1, Math.max(e.x0, v.x)), y: Math.min(e.y1, Math.max(e.y0, v.y)) } : v; }
  edge: { x0: number; y0: number; x1: number; y1: number } | null = null;
  fly(to: View, ms?: number) {
    this.fling = null; if (this.calm.matches || !this.box.w) { this.view = to; this.wake(); return; }
    const path = flight(this.view, to, Math.max(this.box.w, this.box.h)); this.trip = { path, start: this.clock, ms: ms ?? Math.min(1500, 320 + path.long * 330) }; this.wake();
  }
  throw(x: number, y: number) { this.fling = this.calm.matches || Math.hypot(x, y) < 0.05 ? null : { x, y }; this.wake(); }
  hold() { this.trip = this.fling = this.pull = null; }
  /** Ease towards a scale around one point of the screen, for a wheel that turns in steps. */
  step(x: number, y: number, by: (scale: number) => number) { const scale = by(this.pull?.scale ?? this.view.scale); this.trip = this.fling = null; if (this.calm.matches) return this.look(zoomAt(this.view, this.box, x, y, scale)); this.pull = { x, y, scale }; this.wake(); }
  private pull: { x: number; y: number; scale: number } | null = null;
  get flying() { return !!this.trip; }

  private drop(id: string) { const c = this.close.get(id); if (c?.loaded && this.gl) unload(this.gl, c.loaded); this.close.delete(id); }
  /** One pinch a star: where it is, and what it is. */
  private sow() {
    const gl = this.gl; if (!gl) return;
    if (!this.field) {
      const vao = gl.createVertexArray()!, grain = gl.createBuffer()!, at = gl.createBuffer()!, is = gl.createBuffer()!, shape = new Float32Array(PINCH * 3); gl.bindVertexArray(vao);
      for (let i = 0; i < PINCH; i++) { const a = i * 2.39996, r = 0.44 * Math.sqrt((i + 0.5) / PINCH); shape.set([Math.cos(a) * r, Math.sin(a) * r, 0], i * 3); }
      [...Array(PINCH).keys()].sort((a, b) => shape[a * 3]! * 0.62 - shape[a * 3 + 1]! * 0.34 + hash(a) * 0.3 - (shape[b * 3]! * 0.62 - shape[b * 3 + 1]! * 0.34 + hash(b) * 0.3)).forEach((g, k) => { shape[g * 3 + 2] = 1 - (k + 0.5) / PINCH; });
      gl.bindBuffer(gl.ARRAY_BUFFER, grain); gl.bufferData(gl.ARRAY_BUFFER, shape, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, at); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(1, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, is); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(2, 1);
      this.field = { vao, at, is };
    }
    const at = new Float32Array(this.stars.length * 2); this.stars.forEach((s, i) => at.set([s.x, s.y], i * 2));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.field.at); gl.bufferData(gl.ARRAY_BUFFER, at, gl.STATIC_DRAW); this.dye();
  }
  private dye() {
    const gl = this.gl; if (!gl || !this.field) return;
    const is = new Float32Array(this.stars.length * 4); this.stars.forEach((s, i) => is.set([s.pale ? 1 : s.hold, 1 + INKS.indexOf(s.ink), s.pale ? 0.34 : 1, (seedOf(s.id) % 628) / 100], i * 4));
    gl.bindBuffer(gl.ARRAY_BUFFER, this.field.is); gl.bufferData(gl.ARRAY_BUFFER, is, gl.DYNAMIC_DRAW);
  }
  /** Trails between neighbours inside a topic. Long ones across the map only show for a chosen idea. */
  private thread() { const gl = this.gl; if (!gl) return; if (this.threads) { gl.deleteVertexArray(this.threads.vao); gl.deleteBuffer(this.threads.buffer); } this.threads = this.dots(this.lines.filter((l) => { const a = this.byId.get(l.a), b = this.byId.get(l.b); return l.how === 'needs' && a && b && Math.hypot(a.x - b.x, a.y - b.y) < 3.4; }), 0.1); }
  private dots(lines: Line[], step: number): Trail | null {
    const gl = this.gl; if (!gl || !lines.length) return null; const out: number[] = [], cells = new Map<string, Star[]>(), cell = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;
    for (const s of this.stars) { const c = cell(s.x, s.y); cells.set(c, [...(cells.get(c) ?? []), s]); }
    /** A trail goes behind whatever stands in its way, and leaves room for the name below it. */
    const clear = (x: number, y: number) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const s of cells.get(cell(x + i, y + j)) ?? []) if (Math.hypot(s.x - x, (s.y - y) * (y > s.y ? 0.66 : 1)) < 0.54) return false; return true; };
    for (const l of lines) {
      const from = this.byId.get(l.b), to = this.byId.get(l.a); if (!from || !to) continue;                  // from what it rests on, to what rests on it
      const dx = to.x - from.x, dy = to.y - from.y, d = Math.hypot(dx, dy), bend = Math.min(1.6, d * 0.16), mx = (from.x + to.x) / 2 - (dy / d) * bend, my = (from.y + to.y) / 2 + (dx / d) * bend, n = Math.min(900, Math.ceil(d / step));
      for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t, x = u * u * from.x + 2 * u * t * mx + t * t * to.x, y = u * u * from.y + 2 * u * t * my + t * t * to.y; if (clear(x, y)) out.push(x, y, t * d); }
    }
    if (!out.length) return null;
    const vao = gl.createVertexArray()!, buffer = gl.createBuffer()!; gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    return { vao, buffer, count: out.length / 3 };
  }

  /** Fetch or draw a star's picture, at most a few at a time: a letter takes the computer two milliseconds. */
  private want(s: Star, need: number) {
    const tier = TIERS.find((t) => t >= need) ?? 11_000, had = this.close.get(s.id); if (had) had.used = this.clock;
    if ((had && (had.asked >= tier || (!s.picture && had.asked >= 1400 && tier < 11_000))) || this.busy >= (s.picture ? 80 : 4)) return;
    const c: Close = had ?? { loaded: null, tier: 0, asked: 0, since: -1, used: this.clock }, mode = this.mode; c.asked = s.picture ? tier : Math.max(1400, tier); this.close.set(s.id, c); this.busy++;
    void setOf(s, mode, c.asked).then((set) => {
      this.busy--; const gl = this.gl; if (!gl || this.close.get(s.id) !== c || mode !== this.mode || set.count < c.tier) return;                  // a coarser one that arrives late is of no use
      if (c.loaded) unload(gl, c.loaded); else c.since = this.clock;
      c.loaded = load(gl, set); c.tier = set.count; this.wake();
    }, () => { this.busy--; c.asked = 0; });
  }

  private wake = () => { if (this.frame === 0 && this.gl && !document.hidden) { this.last = 0; this.frame = requestAnimationFrame(this.draw); } };
  private draw = (t: number) => {
    if (this.frame < 0) return; this.frame = 0;
    const { gl, pictures, far, trail, field, box: { w, h }, dpr } = this; if (!gl || !pictures || !far || !trail || !field || !w || !this.inks.length) return;
    const step = this.last ? Math.min(50, t - this.last) : 16; this.last = t; this.clock += step; this.opened ||= this.clock;
    if (this.trip) { const p = Math.min(1, (this.clock - this.trip.start) / this.trip.ms); this.view = this.trip.path.at(inout(p)); if (p >= 1) this.trip = null; }
    if (this.pull) { const g = this.pull, near = 1 - Math.exp(-step / 55), scale = this.view.scale * Math.pow(g.scale / this.view.scale, near); this.view = this.within(zoomAt(this.view, this.box, g.x, g.y, scale)); if (Math.abs(Math.log(g.scale / this.view.scale)) < 0.002) this.pull = null; }
    if (this.fling) { this.view = this.within({ ...this.view, x: this.view.x - (this.fling.x * step) / this.view.scale, y: this.view.y - (this.fling.y * step) / this.view.scale }); const k = Math.exp(-step / 260); this.fling.x *= k; this.fling.y *= k; if (Math.hypot(this.fling.x, this.fling.y) < 0.012) this.fling = null; }
    const { x: vx, y: vy, scale } = this.view, mx = w / 2 / scale + 1, my = h / 2 / scale + 1, seen = this.stars.filter((s) => Math.abs(s.x - vx) < mx && Math.abs(s.y - vy) < my);
    const want = seen.length > MOST ? 0 : smooth(5.5, 8.5, scale), ease = Math.min(1, step / 90); this.nearness += (want - this.nearness) * ease; if (Math.abs(want - this.nearness) < 0.01) this.nearness = want;
    const dim = this.lit ? 1 : 0; this.dim += (dim - this.dim) * ease; if (Math.abs(dim - this.dim) < 0.01) this.dim = dim;
    const view = [vx, vy, (2 * scale) / w, (2 * scale) / h] as const, open = smooth(0, 700, this.clock - this.opened);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);

    if (this.nearness < 1 && this.stars.length) {
      gl.useProgram(far.program); gl.uniform4f(far.use.u_view!, ...view); gl.uniform1f(far.use.u_px!, scale * dpr); gl.uniform1f(far.use.u_alpha!, (1 - this.nearness) * (1 - 0.7 * this.dim) * open); gl.uniform4fv(far.use.u_inks!, this.inks.flat());
      gl.bindVertexArray(field.vao); gl.drawArraysInstanced(gl.POINTS, 0, PINCH, this.stars.length);
    }
    const draw = (l: Trail | null, alpha: number, px: number, ink: number, flow: boolean) => { if (!l || alpha <= 0.01) return; const [r, g, b] = this.inks[ink]!; gl.useProgram(trail.program); gl.uniform4f(trail.use.u_view!, ...view); gl.uniform1f(trail.use.u_px!, px * dpr); gl.uniform4f(trail.use.u_color!, r, g, b, alpha); gl.uniform1f(trail.use.u_time!, flow && !this.calm.matches ? this.clock / 1000 : -1); gl.bindVertexArray(l.vao); gl.drawArrays(gl.POINTS, 0, l.count); };
    draw(this.threads, 0.8 * smooth(18, 40, scale) * (1 - 0.85 * this.dim), Math.max(1.7, scale * 0.03), 0, false);
    draw(this.chosen, this.dim, Math.max(2.2, scale * 0.036), 0, true);

    let arriving = false;
    if (want > 0) for (const s of seen) this.want(s, fineness(scale, dpr));
    if (this.nearness > 0) {
      const { use } = pictures; gl.useProgram(pictures.program); gl.uniform1f(use.u_soft, 0.05); gl.uniform1f(use.u_swirl, 0); gl.uniform1f(use.u_air, 1.05); gl.uniform1f(use.u_time, this.clock / 1000); gl.uniform3f(use.u_touch, 0, 0, 0); gl.uniform3f(use.u_view, 0.5, 0.5, 1);
      gl.uniform2f(use.u_scale, scale / w, scale / h); gl.uniform2f(use.u_room, (scale * 0.95) / w, (scale * 0.95) / h); const [r, g, b, a] = this.inks[0]!;
      const lamp = this.mode === 'glow' ? 0.42 : 1;                                   // light is built up from many faint grains, or its shading burns out
      for (const s of seen) {
        const c = this.close.get(s.id); if (!c?.loaded) continue;
        const age = this.calm.matches ? 1 : Math.min(1, (this.clock - c.since) / 720); if (age < 1) arriving = true;
        const back = this.lit && !this.lit.has(s.id) ? 1 - 0.8 * this.dim : 1, alpha = this.nearness * (s.pale ? 0.3 : 1) * back * Math.min(1, age * 2.5) * lamp, n = Math.min(c.loaded.count, Math.max(48, Math.round(fineness(scale, dpr)))), [sr, sg, sb, sa] = this.inks[1 + INKS.indexOf(s.ink)]!;
        gl.uniform1f(use.u_hold, (s.pale ? 1 : s.hold) * inout(age)); gl.uniform1f(use.u_seed, seedOf(s.id) % 97); gl.uniform1f(use.u_dot, ((scale * dpr) / Math.sqrt(n)) * (this.mode === 'glow' ? 0.5 : 0.58));
        gl.uniform2f(use.u_shift, (s.x - vx) * view[2], -(s.y - vy) * view[3]); gl.uniform4f(use.u_ink, r, g, b, a * alpha); gl.uniform4f(use.u_spot, sr, sg, sb, sa * alpha);
        gl.bindVertexArray(c.loaded.vao); gl.drawArrays(gl.POINTS, 0, n);
      }
    }
    if (this.close.size > MOST * 1.4) [...this.close].sort((x, y) => x[1].used - y[1].used).slice(0, this.close.size - MOST).forEach(([id]) => this.drop(id));

    this.moved();
    const waiting = want > 0 && seen.some((s) => !this.close.has(s.id));
    if (this.trip || this.fling || this.pull || arriving || waiting || open < 1 || this.nearness !== want || this.dim !== dim || (this.chosen && !this.calm.matches)) { if (!document.hidden) this.frame = requestAnimationFrame(this.draw); }
  };
}

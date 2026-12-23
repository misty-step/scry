/** One sheet over the page for the moments when many pictures move at once. Off their own small canvases, grains can cross from one picture to the next. */
import type { GrainSet } from '../grains/set';
import { compile, load, unload, type Loaded, type Program } from '../grains/shader';

export type Paint = [number, number, number, number];
export interface Blown {
  set: GrainSet; /** Top left and side on the sheet, in device pixels. */ x: number; y: number; px: number;
  hold: number; seed: number; ink: Paint; spot: Paint;
  /** How hard the wind blows, 0 to 1. At 0 a picture looks exactly as it does on its own canvas. */ gust: number;
  /** Seconds, for dust that keeps turning. */ clock: number; swirl: number;
  /** The share of its grains worth drawing at this size. */ some?: number;
}

export class Wind {
  readonly sheet = document.createElement('canvas');
  private program: Program | null = null;
  private loaded = new Map<GrainSet, Loaded>();
  /** Share of each picture's grains drawn. Any prefix covers the whole picture, so a slow device draws fewer, larger ones while things move. */
  private share = 1;

  private constructor() {
    this.sheet.style.cssText = 'position:absolute;z-index:2;top:0;left:0;pointer-events:none;visibility:hidden'; this.sheet.setAttribute('aria-hidden', 'true');
    this.sheet.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.program = null; this.lost = true; this.loaded.clear(); });
    this.sheet.addEventListener('webglcontextrestored', this.begin); this.begin();
  }
  private begin = () => { this.lost = false; const gl = this.sheet.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true }); this.program = gl ? compile(gl) : null; };
  get able() { return !!this.program; }
  /** The browser took it back. */
  lost = false;

  private static only: Wind | null = null;
  /** One sheet goes from page to page with whoever uses the app, because a browser allows only a few. If it took this one back, there is a new one. */
  static over(page: HTMLElement) {
    if (!Wind.only || Wind.only.lost) { const fresh = new Wind(); if (!Wind.only || fresh.able) { Wind.only?.sheet.remove(); Wind.only = fresh; } }
    page.appendChild(Wind.only.sheet); return Wind.only;
  }
  /** The page is closing. The next one may have the sheet already. */
  leave(page: HTMLElement) { if (this.sheet.parentNode !== page) return; this.show(false); this.sheet.remove(); this.sheet.width = this.sheet.height = 1; for (const set of [...this.loaded.keys()]) this.forget(set); }

  /** Lay the sheet over what can be seen. */
  seat(x: number, y: number, w: number, h: number, dpr: number) {
    const c = this.sheet, wide = Math.round(w * dpr), tall = Math.round(h * dpr);
    if (c.width !== wide || c.height !== tall) { c.width = wide; c.height = tall; c.style.width = `${w}px`; c.style.height = `${h}px`; }
    c.style.transform = `translate(${x}px, ${y}px)`;
  }
  /** Have a picture's grains ready before the first frame needs them. */
  ready(set: GrainSet) { const p = this.program; if (p && !this.loaded.has(set)) this.loaded.set(set, load(p.gl, set)); }
  forget(set: GrainSet) { const l = this.loaded.get(set); if (l && this.program) unload(this.program.gl, l); this.loaded.delete(set); }
  /** How the last frame went. Slow ones draw fewer grains next time. At rest there is time for all of them. */
  pace(ms: number, resting: boolean) { this.share = resting ? 1 : ms > 21 ? Math.max(0.35, this.share * 0.86) : Math.min(1, this.share * 1.015); }

  draw(list: Blown[]) {
    const p = this.program; if (!p) return;
    const { gl, use } = p, tall = this.sheet.height; let air = '', size = '', colour = '';
    gl.viewport(0, 0, this.sheet.width, tall); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(use.u_soft, 0.04); gl.uniform2f(use.u_shift, 0, 0); gl.uniform3f(use.u_touch, 0, 0, 0); gl.uniform3f(use.u_view, 0.5, 0.5, 1);
    for (const b of list) {
      this.ready(b.set); const l = this.loaded.get(b.set)!, n = Math.ceil(l.count * (b.some ?? 1) * this.share);
      const room = 1 + 2.2 * Math.max(b.gust, b.swirl), side = Math.round(b.px * room), off = Math.round((side - b.px) / 2);                       // the wind needs somewhere to blow to
      gl.viewport(b.x - off, tall - b.y - b.px - off, side, side); gl.uniform1f(use.u_hold, b.hold); gl.uniform1f(use.u_seed, b.seed);
      // Most pictures share the rest with the one before.
      const a = `${b.gust} ${b.swirl} ${b.clock}`, z = `${b.px} ${side} ${n}`, c = `${b.ink} ${b.spot}`;
      if (a !== air) { air = a; gl.uniform1f(use.u_swirl, b.swirl); gl.uniform1f(use.u_time, b.clock); gl.uniform1f(use.u_air, 0.9 + 2.4 * b.gust); }
      if (z !== size) { size = z; const s = b.px / side; gl.uniform1f(use.u_dot, (b.px / Math.sqrt(n)) * 0.62); gl.uniform2f(use.u_scale, 0.94 * s, 0.94 * s); gl.uniform2f(use.u_room, 0.9 * s, 0.9 * s); }
      if (c !== colour) { colour = c; gl.uniform4f(use.u_ink, ...b.ink); gl.uniform4f(use.u_spot, ...b.spot); }
      gl.bindVertexArray(l.vao); gl.drawArrays(gl.POINTS, 0, n);
    }
  }
  show(on: boolean) { this.sheet.style.visibility = on ? 'visible' : 'hidden'; }
}

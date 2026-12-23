/** Fingers, wheel and keys on something larger than the screen: drag it, throw it, pinch it, tap a spot on it. Knows nothing of what is drawn. */
import { flight, toMap, zoomAt, type Box, type View } from '../../map/camera';
import { keepTouches } from '../touch';

/** How far the ground reaches, in its own units. One that goes round has no left or right edge. */
export interface Extent { x0: number; y0: number; x1: number; y1: number; round?: boolean; /** The most a unit may be enlarged past the whole view. */ most: number }
/** Pixels to keep clear at the top, right, bottom and left. */
export type Edges = readonly [number, number, number, number];
const NONE: Edges = [0, 0, 0, 0];
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
interface Point { x: number; y: number }

export class Board {
  private on = new Map<number, Point>(); /** Where the fingers would have it, if there were no edges. */ private want: View = { x: 0, y: 0, scale: 1 }; private moved = 0; private pinch: { d: number; scale: number } | null = null; private trail: (Point & { t: number })[] = [];
  private speed: Point | null = null; private trip: { at(t: number): View; from: number; ms: number; now: number } | null = null; private wheeled = { last: 0, mouse: false }; private off: () => void;
  constructor(private el: HTMLElement, public extent: Extent, private need: { view(): View; box(): Box; look(v: View): void; tap(x: number, y: number): void; clear?(): Edges }) {
    const on = <K extends keyof HTMLElementEventMap>(k: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => { el.addEventListener(k, f as EventListener, o); return () => el.removeEventListener(k, f as EventListener, o); };
    const offs = [on('pointerdown', this.down), on('pointermove', this.move), on('pointerup', this.up), on('pointercancel', this.up), on('wheel', this.wheel, { passive: false }), keepTouches(el)]; this.off = () => offs.forEach((f) => f());
  }
  stop() { this.off(); }

  /** The ground, and what is kept clear around it. */
  private around(scale: number): [x0: number, y0: number, x1: number, y1: number] { const { x0, y0, x1, y1 } = this.extent, [top, right, bottom, left] = this.need.clear?.() ?? NONE; return [x0 - left / scale, y0 - top / scale, x1 + right / scale, y1 + bottom / scale]; }
  /** Everything at once, as large as it goes. */
  whole(): View { const { x0, y0, x1, y1 } = this.extent, b = this.need.box(), [top, right, bottom, left] = this.need.clear?.() ?? NONE, scale = Math.min((b.w - left - right) / (x1 - x0), (b.h - top - bottom) / (y1 - y0)), a = this.around(scale); return { x: (a[0] + a[2]) / 2, y: (a[1] + a[3]) / 2, scale }; }
  /** The same view, moved back to where there is something to see. */
  within(v: View): View {
    const e = this.extent, b = this.need.box(), whole = this.whole().scale, scale = Math.min(whole * e.most, Math.max(whole, v.scale)), a = this.around(scale), hold = (at: number, low: number, high: number, room: number) => { const half = room / 2 / scale; return high - low <= half * 2 ? (low + high) / 2 : Math.min(high - half, Math.max(low + half, at)); };
    return { scale, x: e.round ? v.x : hold(v.x, a[0], a[2], b.w), y: hold(v.y, a[1], a[3], b.h) };
  }
  zoom(by: number, at?: Point) { const b = this.need.box(), v = this.need.view(), scale = this.within({ ...v, scale: v.scale * by }).scale; this.fly(zoomAt(v, b, at?.x ?? b.w / 2, at?.y ?? b.h / 2, scale), 240); }
  fly(to: View, ms?: number) { this.speed = null; const end = this.within(to), v = this.need.view(); if (calm()) { this.trip = null; this.need.look(end); return; } const f = flight(v, end, this.need.box().w); this.trip = { at: (t) => (t >= 1 ? end : f.at(t)), from: 0, now: 0, ms: ms ?? Math.min(900, 280 + f.long * 260) }; this.need.look(v); }
  get moving() { return this.on.size > 0; }

  /** Called before every frame. True while it still moves by itself. */
  step(ms: number): boolean {
    if (this.trip) { const t = (this.trip.now += ms) / this.trip.ms; const v = this.trip.at(Math.min(1, 1 - (1 - Math.min(1, t)) ** 3)); if (t >= 1) this.trip = null; this.need.look(v); return !!this.trip; }
    if (this.speed) {
      // It glides on, slower and slower. Whatever is past an edge is drawn back meanwhile.
      const v = this.need.view(), go = { ...v, x: v.x - (this.speed.x * ms) / v.scale, y: v.y - (this.speed.y * ms) / v.scale }, held = this.within(go), back = Math.exp(-ms / 90), out = { x: (go.x - held.x) * back, y: (go.y - held.y) * back, scale: (go.scale / held.scale) ** back }, slow = (past: number) => Math.exp(-ms / (Math.abs(past) * v.scale > 0.5 ? 60 : 300));
      const on = Math.hypot(this.speed.x, this.speed.y) > 0.02 || Math.max(Math.abs(out.x), Math.abs(out.y)) * v.scale > 0.3 || Math.abs(out.scale - 1) > 0.001;
      this.speed = on ? { x: this.speed.x * slow(out.x), y: this.speed.y * slow(out.y) } : null; this.need.look(on ? { x: held.x + out.x, y: held.y + out.y, scale: held.scale * out.scale } : held); return on;
    }
    return false;
  }
  private local(e: PointerEvent | WheelEvent): Point { const r = this.el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  /** A finger on something that lies on top, like the pin, moves that and not the ground. */
  private down = (e: PointerEvent) => { if (e.button || (e.target as Element).closest('button')) return; this.el.setPointerCapture(e.pointerId); this.speed = this.trip = null; this.on.set(e.pointerId, this.local(e)); if (this.on.size === 1) { this.moved = 0; this.trail = []; this.want = this.resist(this.need.view(), true); } else if (this.on.size === 2) { const [a, b] = [...this.on.values()]; this.pinch = { d: Math.hypot(a!.x - b!.x, a!.y - b!.y) || 1, scale: this.want.scale }; this.moved = 99; } };
  private move = (e: PointerEvent) => {
    const was = this.on.get(e.pointerId); if (!was) return; const p = this.local(e), v = this.want;
    if (this.on.size === 1) { this.moved += Math.hypot(p.x - was.x, p.y - was.y); if (this.moved > (e.pointerType === 'mouse' ? 4 : 9)) { this.follow({ ...v, x: v.x - (p.x - was.x) / v.scale, y: v.y - (p.y - was.y) / v.scale }); this.trail.push({ ...p, t: e.timeStamp }); if (this.trail.length > 6) this.trail.shift(); } this.on.set(e.pointerId, p); return; }
    const mid = () => { const [a, c] = [...this.on.values()]; return { x: (a!.x + c!.x) / 2, y: (a!.y + c!.y) / 2, d: Math.hypot(a!.x - c!.x, a!.y - c!.y) }; }, m0 = mid(); this.on.set(e.pointerId, p); const m1 = mid();
    if (this.pinch) this.follow(zoomAt({ ...v, x: v.x - (m1.x - m0.x) / v.scale, y: v.y - (m1.y - m0.y) / v.scale }, this.need.box(), m1.x, m1.y, (this.pinch.scale * m1.d) / this.pinch.d));
  };
  private up = (e: PointerEvent) => {
    if (!this.on.delete(e.pointerId)) return; if (this.on.size) { this.pinch = null; this.trail = []; return; } this.pinch = null; const v = this.need.view(), p = this.local(e);
    if (this.moved <= (e.pointerType === 'mouse' ? 4 : 9)) { if (e.type === 'pointerup') this.need.tap(...toMap(v, this.need.box(), p.x, p.y)); return; }
    if (calm()) { this.need.look(this.within(v)); return; }
    const a = this.trail[0], b = this.trail.at(-1), quick = a && b && b.t > a.t && e.timeStamp - b.t < 60 ? Math.min(1, 5 / Math.hypot((b.x - a.x) / (b.t - a.t), (b.y - a.y) / (b.t - a.t))) / (b.t - a.t) : 0;
    this.speed = { x: quick && (b!.x - a!.x) * quick, y: quick && (b!.y - a!.y) * quick }; this.need.look(v);
  };
  private follow(to: View) { this.want = to; this.need.look(this.resist(to)); }
  /** Past an edge it follows more and more slowly. With `back`: what was wanted, from what is seen, so that it can be caught again on its way home. */
  private resist(v: View, back = false): View {
    const held = this.within(v), b = this.need.box(), soft = (at: number, edge: number, room: number) => { const px = (at - edge) * held.scale, far = Math.abs(px), seen = Math.min(far, room * 0.9); return edge + (Math.sign(px) * (back ? (seen * room) / (0.55 * (room - seen)) : (0.55 * far * room) / (room + 0.55 * far))) / held.scale; };
    return { scale: held.scale * (v.scale / held.scale) ** (back ? 2.5 : 0.4), x: soft(v.x, held.x, b.w), y: soft(v.y, held.y, b.h) };
  }
  /** A mouse wheel zooms, two fingers on a trackpad move, a pinch zooms. The first event decides for the whole gesture. */
  private wheel = (e: WheelEvent) => {
    e.preventDefault(); this.speed = this.trip = null; const v = this.need.view(), b = this.need.box(), p = this.local(e), notch = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY ?? 0;
    if (e.timeStamp - this.wheeled.last > 160) this.wheeled.mouse = e.deltaMode !== 0 || (!e.deltaX && notch !== 0 && Math.abs(Math.abs(notch) - Math.abs(e.deltaY) * 3) > 2); this.wheeled.last = e.timeStamp;
    const to = (scale: number) => this.need.look(this.within(zoomAt(v, b, p.x, p.y, this.within({ ...v, scale }).scale)));
    if (e.ctrlKey) to(v.scale * Math.exp(-e.deltaY * 0.011)); else if (this.wheeled.mouse) to(v.scale * Math.exp(-Math.sign(e.deltaY) * 0.22)); else this.need.look(this.within({ ...v, x: v.x + e.deltaX / v.scale, y: v.y + e.deltaY / v.scale }));
  };
}

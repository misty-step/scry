/**
 * Every picture on a page, and the time they are shown at. A still wall costs nothing: each picture sits on its own small canvas.
 * While time moves, or ideas form out of dust, whatever can be seen is drawn together on one sheet, sixty times a second, without React.
 */
import { standing } from '../../shared/memory';
import type { Ink, Memory } from '../../shared/types';
import { rgba } from '../grains/field';
import { glyphGrains } from '../grains/glyph';
import { setOf, type Drawn } from '../grains/Picture';
import { seedOf, type GrainSet } from '../grains/set';
import { forget, paint, release } from '../grains/tiles';
import { now } from '../lib/api';
import { inksOf } from '../lib/look';
import { pick_up, type Place } from './grow';
import { whenAt } from './time';
import { Wind, type Blown, type Paint } from './wind';

export interface Hanging {
  /** null: dust that keeps turning, where the next idea will form. */ of: Drawn | null;
  memory: Memory | null; ink: Ink; mode: 'ink' | 'glow'; /** Side in CSS pixels. */ side: number;
  /** Not learned yet: whole but pale. */ pale: boolean;
  /** Form out of dust the first time it is seen. */ forms: boolean;
}
interface Hung extends Hanging {
  el: HTMLCanvasElement; /** The row it belongs to, or itself. */ place: Element; key: string; near: boolean; set: GrainSet | null; seed: number; inks: { ink: string; spot: string }; colour: Paint; spot: Paint;
  /** What its own canvas shows now. */ shown: string; hidden: boolean;
  /** Out of dust, or from its letter through dust to its picture. */ change: { from: GrainSet | null; start: number; ms: number } | null;
  /** On its way home from a page of its own, with the grains it had there. */ home: { from: Place; full: GrainSet; start: number } | null;
  /** On the page. */ x: number; y: number;
}
/** A row, or anything else that pictures come and go with. Marked `data-room`; a picture outside one is a room by itself. */
interface Room { near: boolean; hung: Set<Hung>; hears: Set<(near: boolean) => void> }

export const PALE = 0.28;
/** How far past the window pictures are kept ready. And how far the sheet reaches, so that a quick scroll does not outrun it. */
const NEAR = 320, PAST = 72;
/** The seed all forming dust shares, so one cloud can become any picture. */
const DUST = 41, HOME = 440;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const between = (t: number) => Math.min(1, Math.max(0, t)), mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** Pale on the sheet is a paler colour, not a thinner one: see-through grains would darken where they lie on each other. */
const thin = (c: Paint, paper: Paint): Paint => [mix(paper[0], c[0], PALE), mix(paper[1], c[1], PALE), mix(paper[2], c[2], PALE), c[3]];
const seen = (el: Element) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
/** Ideas that have formed already, so coming back to the library does not play it again. */
const formed = new Set<string>();

export class Wall {
  /** Where the slider is: 0 now, 1 next year. */
  x = 0;
  private hung = new Map<HTMLCanvasElement, Hung>();
  private rooms = new Map<Element, Room>();
  private followers = new Set<(x: number) => void>();
  private page: HTMLElement | null = null;
  private wind: Wind | null = null;
  private glide: { from: number; to: number; start: number; ms: number } | null = null;
  private frame = 0; private last = 0; private clock = 0;
  private was = 0; private gust = 0; private passing = false; private flying = false; private turned = 0;
  private queued = 0; private stale = false; private sorting = 0;
  private colours = new Map<string, { inks: { ink: string; spot: string }; full: [Paint, Paint]; pale: [Paint, Paint] }>();
  private readonly eyes = new IntersectionObserver((seen) => {
    for (const e of seen) { const r = this.rooms.get(e.target); if (!r || r.near === e.isIntersecting) continue; r.near = e.isIntersecting; for (const f of [...r.hears]) f(r.near); if (r.near) this.sort(); else for (const h of r.hung) this.look(h, false); }
  }, { rootMargin: `${NEAR}px 0px` });

  /** Begin, on the element the pictures scroll with, which is as wide as the window. Returns how to stop. */
  attach(page: HTMLElement) {
    this.page = page; if (this.hung.size) this.sort();
    const moved = (e: Event) => { if (e.target !== document) this.sort(); }, soon = setTimeout(() => this.warm(), 600), grown = new ResizeObserver(() => { this.stale = true; });
    addEventListener('scroll', moved, { passive: true, capture: true }); addEventListener('resize', moved); grown.observe(page);
    return () => { removeEventListener('scroll', moved, { capture: true }); removeEventListener('resize', moved); grown.disconnect(); clearTimeout(soon); cancelAnimationFrame(this.frame); cancelAnimationFrame(this.sorting); this.frame = this.sorting = 0; this.wind?.leave(page); this.wind = null; this.page = null; this.flying = this.passing = false; };
  }
  /** Have the sheet and its grains ready, so that a drag moves on its first frame. */
  warm() { if (!this.page) return; if (!this.wind || this.wind.lost) this.wind = Wind.over(this.page); for (const h of this.hung.values()) if (h.near && h.set) this.wind.ready(h.set); }

  // ── Time ───────────────────────────────────────────────────────────────────

  get when() { return whenAt(now(), this.x); }
  /** Where the slider is on its way to. */
  get bound() { return this.glide?.to ?? this.x; }
  /** Told on every frame while time passes, and once more when it stands still. */
  follow(f: (x: number) => void) { this.followers.add(f); return () => { this.followers.delete(f); }; }
  get resting() { return !this.passing; }
  /** One of its followers may do something slow in this frame. The others wait for the next. */
  spare() { if (this.passing && this.turned === this.clock) return false; this.turned = this.clock; return true; }
  /** Follow the finger exactly. */
  drag(x: number) { this.glide = null; this.x = between(x); this.wake(); }
  /** Go there by itself: everything lets go, or comes home. */
  go(to: number, ms = 520 + 620 * Math.abs(to - this.x)) {
    if (calm.matches || Math.abs(to - this.x) < 0.0005) { this.drag(to); return; }
    this.glide = { from: this.x, to, start: this.clock, ms }; this.wake();
  }

  // ── Pictures ───────────────────────────────────────────────────────────────

  private room(el: Element): Room {
    let r = this.rooms.get(el); if (r) return r;
    const at = el.getBoundingClientRect(); this.rooms.set(el, (r = { near: at.bottom > -NEAR && at.top < innerHeight + NEAR, hung: new Set(), hears: new Set() })); this.eyes.observe(el); return r;
  }
  private leave(el: Element, r: Room) { if (r.hung.size || r.hears.size) return; this.rooms.delete(el); this.eyes.unobserve(el); }
  /** Told when a row comes near the window or leaves it, so only what is near is kept up to date. */
  watch(el: Element, f: (near: boolean) => void) { const r = this.room(el); r.hears.add(f); if (r.near) f(true); return () => { r.hears.delete(f); this.leave(el, r); }; }

  hang(el: HTMLCanvasElement, spec: Hanging) {
    const { inks, full, pale } = this.colour(spec), [colour, spot] = spec.pale ? pale : full;
    const key = `${spec.of?.id} ${spec.of?.picture} ${spec.of?.glyph} ${spec.of?.where?.at} ${spec.mode} ${spec.side}`, more = { ...spec, key, inks, colour, spot, seed: spec.of ? seedOf(spec.of.id) % 97 : DUST }, had = this.hung.get(el);
    if (!had) {
      const place = el.closest('[data-room]') ?? el, h: Hung = { el, place, near: false, set: null, shown: '', hidden: false, change: null, home: null, x: 0, y: 0, ...more }, left = spec.of && pick_up(spec.of.id), from = left && seen(el) ? left : null;
      this.hung.set(el, h); this.room(place).hung.add(h); if (from) { h.near = true; this.fetch(h, null, from); } else this.sort();
      return;
    }
    const fresh = had.key !== key, letter = had.mode === spec.mode && had.of?.id === spec.of?.id && !had.of?.picture ? had.set : null;
    Object.assign(had, more); if (fresh) { if (had.near) this.fetch(had, letter); else had.set = null; } else this.still(had);
  }
  take(el: HTMLCanvasElement) { const h = this.hung.get(el); if (!h) return; this.look(h, false); this.hung.delete(el); const r = this.rooms.get(h.place); if (r) { r.hung.delete(h); this.leave(h.place, r); } this.sort(); }

  private colour({ mode, ink }: Hanging) {
    const had = this.colours.get(mode + ink); if (had) return had;
    const inks = inksOf(ink), paper = rgba(getComputedStyle(document.documentElement).backgroundColor), a = rgba(inks.ink), b = rgba(inks.spot), made = { inks, full: [a, b] as [Paint, Paint], pale: [thin(a, paper), thin(b, paper)] as [Paint, Paint] };
    this.colours.set(mode + ink, made); return made;
  }

  /** Work out, once before the next frame, which pictures are near enough to be drawn. */
  private sort() { this.stale = true; if (this.page) this.sorting ||= requestAnimationFrame(() => { this.sorting = 0; if (this.stale) this.measure(); }); }
  private measure() {
    this.stale = false; const down = scrollY, right = innerWidth + NEAR, near: Hung[] = [], far: Hung[] = [];
    for (const r of this.rooms.values()) if (r.near) for (const h of r.hung) { const at = h.el.getBoundingClientRect(); h.x = at.left; h.y = at.top + down; (h.home || (at.left < right && at.left + h.side > -NEAR) ? near : far).push(h); }
    for (const h of near) this.look(h, true); for (const h of far) this.look(h, false);
  }
  private look(h: Hung, near: boolean) {
    if (h.near === near) return; h.near = near;
    if (!near) this.free(h); else if (h.set) this.still(h); else this.fetch(h, null);
  }
  /** Off screen a picture keeps no pixels: a phone runs out of them long before a library runs out of ideas. */
  private free(h: Hung) { forget(h.el); h.el.width = h.el.height = 0; h.shown = ''; h.change = h.home = null; this.reveal(h); if (h.set) { release(h.set); this.wind?.forget(h.set); } }

  /** `letter`: what it showed until its picture came. `from`: where the page before left it. */
  private fetch(h: Hung, letter: GrainSet | null, from: Place | null = null) {
    const { of, key } = h, n = h.side > 100 ? 2400 : 1400, small = of ? setOf(of, h.mode, n) : document.fonts.load('700 40px Redaction').then(() => glyphGrains('O', n));
    const full = from && of ? Promise.race([setOf(of, h.mode, 11_000), new Promise<null>((r) => setTimeout(r, 120, null))]) : null;
    void Promise.all([small, full]).then(([set, whole]) => {
      if (this.hung.get(h.el) !== h || h.key !== key) return;
      h.set = set; if (!h.near) return;
      if (from && whole) { formed.add(of!.id); h.shown = ''; h.home = { from, full: whole, start: this.clock }; this.wake(); return; }
      const forms = h.forms && !!of && !formed.has(of.id), drawn = !!letter && !!of?.picture; if (of) formed.add(of.id);
      if ((!of || forms || drawn) && !calm.matches) {
        this.queued = Math.max(this.queued + 90, this.clock);                             // one after another, not all at once
        h.shown = ''; if (of) h.change = { from: drawn ? letter : null, start: this.queued, ms: drawn ? 1500 : 1150 };
        this.wake();
      } else this.still(h);
    });
  }
  private holdOf(h: Hung, when = this.when) { return h.of ? (h.memory ? standing(h.memory, when) : 1) : 0; }
  /** Draw it once on its own canvas, unless it shows this already. */
  private still(h: Hung) {
    if (!h.set || !h.near || h.change || h.home || !(h.of || calm.matches)) return;
    const hold = this.holdOf(h), as = `${hold.toFixed(3)} ${h.inks.ink} ${h.inks.spot} ${h.key}`; if (as === h.shown) return;
    h.shown = as; paint({ canvas: h.el, set: h.set, hold, inks: h.inks, seed: h.seed });
  }
  private reveal(h: Hung) { if (h.hidden) { h.hidden = false; h.el.style.visibility = ''; } }

  // ── Frames ─────────────────────────────────────────────────────────────────

  private wake() { if (!this.frame && this.page) { this.last = 0; this.stale = true; this.frame = requestAnimationFrame(this.tick); } }
  private tick = (t: number) => {
    this.frame = 0; const { page } = this; if (!page) return;
    // Asked before anything on the page changes. Afterwards the browser would have to lay it out twice.
    const top = scrollY, wide = innerWidth, tall = innerHeight;
    const real = this.last ? t - this.last : 16, ms = Math.min(50, real); this.last = t; this.clock += ms;
    if (this.glide) { const g = this.glide, p = between((this.clock - g.start) / g.ms); this.x = p < 1 ? g.from + (g.to - g.from) * inOut(p) : g.to; if (p >= 1) this.glide = null; }
    // The wind rises with how fast time passes and dies down when it stops.
    const moved = this.x !== this.was, want = calm.matches ? 0 : Math.min(1, (Math.abs(this.x - this.was) / ms) * 900); this.was = this.x;
    this.gust += (want - this.gust) * (1 - Math.exp(-ms / (want > this.gust ? 60 : 380))); if (this.gust < 0.01 && !want) this.gust = 0;
    const passing = moved || !!this.glide || this.gust > 0, settling = this.passing && !passing; this.passing = passing;
    if (passing || settling) for (const f of this.followers) f(this.x);

    if (!this.wind) this.warm(); if (this.stale) this.measure();
    const sheet = this.wind?.able ? this.wind : null, when = this.when, dpr = Math.min(devicePixelRatio || 1, 3), above = top - PAST, live: Blown[] = [];
    sheet?.pace(this.flying ? real : 0, !passing);
    for (const h of this.hung.values()) {
      if (h.home && this.clock >= h.home.start + HOME) { sheet?.forget(h.home.full); h.home = null; }
      if (h.change && this.clock >= h.change.start + h.change.ms) h.change = null;
      if (!h.set || !h.near) continue;
      const alive = !!(h.change || h.home) || (!h.of && !calm.matches);
      // What comes to rest is drawn on its own canvas first. The sheet lets go of it a frame later, so nothing changes on screen.
      if (!alive && !passing) { if (h.hidden && h.shown) this.reveal(h); if (h.hidden || settling) this.still(h); if (!h.hidden && !settling) continue; }
      if (!h.home && (h.y + h.side < above || h.y > top + tall + PAST || h.x + h.side < 0 || h.x > wide)) continue;
      const gust = h.memory ? this.gust : 0, b: Blown = { set: h.set, x: Math.round(h.x * dpr), y: Math.round((h.y - above) * dpr), px: Math.max(1, Math.round(h.side * dpr)), hold: this.holdOf(h, when), seed: h.seed, ink: h.colour, spot: h.spot, gust, clock: 6 * gust, swirl: 0 };
      if (!h.of) { b.swirl = 1; b.clock = this.clock / 1000; }
      if (h.change) this.form(b, h.change);
      if (h.home) this.fly(b, h.home, h, top, dpr);
      live.push(b);
      if (!sheet) paint({ canvas: h.el, set: b.set, hold: b.hold, inks: h.inks, seed: b.seed }); else if (alive && !h.hidden) { h.hidden = true; h.el.style.visibility = 'hidden'; }
    }
    if (sheet && live.length) { sheet.seat(0, above, wide, tall + 2 * PAST, dpr); sheet.draw(live); }
    // While time passes everything is on the sheet, and the browser has nothing else to repaint.
    sheet?.show(live.length > 0); if (page.hasAttribute('data-passing') !== (!!sheet && (passing || settling))) page.toggleAttribute('data-passing');
    this.flying = live.length > 0 || passing; if (this.flying) this.frame = requestAnimationFrame(this.tick);
  };
  /** Turning dust gathers into a letter; or a letter falls to dust, and that dust gathers into a picture. */
  private form(b: Blown, c: { from: GrainSet | null; start: number; ms: number }) {
    const p = between((this.clock - c.start) / c.ms), out = c.from ? 0.38 : 0, home = between((p - out) / (1 - out)), dust = 1 - between(home / 0.6);
    b.seed = DUST; b.clock = this.clock / 1000; b.swirl = c.from ? 0.75 * Math.sin(Math.PI * between(p / 0.72)) : dust * dust;
    if (p < out) { b.set = c.from!; b.hold *= 1 - inOut(p / out); } else b.hold *= inOut(home);
  }
  /** Back from its own page, shrinking to its place among the others. It sheds grains as it goes: a small picture is the first of the same ones. */
  private fly(b: Blown, home: NonNullable<Hung['home']>, h: Hung, top: number, dpr: number) {
    const p = 1 - Math.pow(1 - between((this.clock - home.start) / HOME), 3), side = mix(home.from.side, h.side, p), few = h.set!.count / home.full.count;
    b.x = Math.round(mix(home.from.x, h.x, p) * dpr); b.y = Math.round((mix(home.from.y, h.y - top, p) + PAST) * dpr); b.px = Math.max(1, Math.round(side * dpr)); b.set = home.full;
    b.some = Math.min(1, Math.max(few, Math.pow(side / Math.max(home.from.side, h.side), 2))); b.gust = Math.max(b.gust, 0.22 * Math.sin(Math.PI * p));
  }
}

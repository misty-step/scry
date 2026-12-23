import { cubicBezier } from 'motion';
import { box, pen, transformOf, type Motion, type Part } from '../../shared/lesson';
import { lead, meet, pose, turnsOf, type Pose } from './glide';

const NS = 'http://www.w3.org/2000/svg';
/** Milliseconds. What goes is nearly out before much moves; what is new comes once the rest has nearly arrived. */
const MOVE = 520, GO = 150, COME = 240, DRAW = 540, HEAD = 70, ARRIVING = 0.86;
/** The same curve as --inout, the one for things that move, and a gentler one for a line being drawn. */
const inout = cubicBezier(0.77, 0, 0.175, 1), out = cubicBezier(0.23, 1, 0.32, 1), stroke = cubicBezier(0.5, 0, 0.2, 1);
const clamp = (n: number) => Math.max(0, Math.min(1, n));

/** One way a part looks. While its paint changes a part has two: the new one comes in over the old. */
interface Skin { el: SVGElement; look: string; d: string; seen: number; going: boolean; /** How much of its line is drawn, or null when it is not a line being drawn. */ drawn: number | null }
interface Track {
  part: Part; g: SVGGElement; skins: Skin[]; said: string;
  /** The move under way: from one row of numbers to another, how fast each was already changing, and where they stand. `exact` is the true pose at the end. */
  how: string; ops: string; from: number[]; to: number[]; push: number[] | null; at: number[]; exact: Pose; moves: boolean; stiff: boolean;
  /** `had` is how visible it was when this move began. */
  going: boolean; coming: boolean; wait: number; seen: number; had: number; small: boolean;
  motion: Motion | null; beat: number; gain: number;
}

/**
 * Keeps an SVG showing a drawing and carries it to the next. One number, `u`, runs from the last drawing (0) to the next (1). After a tap the clock moves it;
 * while a finger drags, the finger does. A drawing asked for on the way starts from where everything is, at the speed it was going.
 */
export class Stage {
  private tracks = new Map<string, Track>(); private ghosts: Track[] = [];
  private toward: Part[] | null = null; private glides = false;
  private u = 1; private speed = 0; private by: 'clock' | 'finger' | 'spring' = 'clock'; private since = 0; private wait = 0;
  private frame = 0; private last = 0; private painted = 0;
  constructor(private svg: SVGSVGElement, public calm: boolean) {}

  /** `draw` is for the first drawing of a lesson: its lines are drawn one after another. `cut` just puts it there. */
  show(next: Part[], how: 'glide' | 'draw' | 'cut' = 'glide', speed = 0) {
    const held = this.by === 'finger'; if (next === this.toward) { if (!held) return; } else this.plan(next, how === 'cut');
    // What a finger let go of settles like a thing with weight, whichever way it goes. After a tap the clock carries it.
    this.by = held ? 'spring' : 'clock'; if (held) this.speed = speed;
    if (this.calm) this.u = 1;
    this.wake();
  }
  /** A finger has carried the scene this far, 0 to 1, towards another drawing. */
  lean(next: Part[], u: number) { if (next !== this.toward) this.plan(next, false); this.by = 'finger'; this.u = this.calm ? 0 : clamp(u); this.wake(); }
  stop() { cancelAnimationFrame(this.frame); this.frame = 0; for (const t of [...this.tracks.values(), ...this.ghosts]) t.g.remove(); this.tracks.clear(); this.ghosts = []; this.toward = null; }

  private plan(next: Part[], cut: boolean) {
    const rate = this.u < 1 && this.by !== 'finger' ? this.speed : 0, keep = new Set(next.map((p) => p.key)), first = !this.tracks.size;
    this.toward = next; this.speed = 0; this.since = performance.now(); this.glides = false; let goes = false, fresh = 0;
    for (const [key, t] of this.tracks) if (!keep.has(key)) { this.leave(t, rate); goes = true; }
    for (const part of next) {
      const goal = pose(part); let t = this.tracks.get(part.key);
      if (t) {
        const way = meet({ how: t.how, ops: t.ops, n: t.at }, goal), stays = way && alike(way.from, way.to);
        // What cannot become its next shape fades across in place. So does everything that would move, for someone who asked for less motion.
        if (!way || (this.calm && !stays)) { this.leave(t, 0); this.ghosts.push(t); this.tracks.delete(part.key); goes = true; t = undefined; }
        else {
          const push = way.from.length === t.at.length ? pace(t, rate) : null, skip = lead(way.how) + 2;
          Object.assign(t, { part, how: way.how, ops: way.ops, from: way.from, to: way.to, at: way.from, exact: goal, push, moves: !stays || !!push, stiff: !push && alike(way.from.slice(skip), way.to.slice(skip)), going: false, coming: t.seen < 1, had: t.seen, wait: t.seen > 0 ? 0 : t.wait });
          this.glides ||= t.moves; this.wear(t, part);
        }
      }
      if (!t) {
        const b = box(part), g = document.createElementNS(NS, 'g'); fresh++;
        t = { part, g, skins: [], said: '', how: goal.how, ops: goal.ops, from: goal.n, to: goal.n, push: null, at: goal.n, exact: goal, moves: false, stiff: true, going: false, coming: !cut, wait: cut ? 0 : Math.min(fresh * 32, first ? 560 : 260), seen: cut ? 1 : 0, had: 0, small: part.ops !== 'T' && Math.max(b.r - b.l, b.b - b.t) < 170, motion: part.motion, beat: part.beat, gain: 0 };
        this.tracks.set(part.key, t);
        // A line is drawn from its first point, so an arrow grows towards what it points at. In the first drawing a filled shape is drawn too, and then toned.
        const drawn = !cut && !this.calm && part.paint.line !== 'none' && !part.paint.dash && part.motion !== 'flow' && Math.hypot(b.r - b.l, b.b - b.t) > 44;
        if (drawn && first && part.paint.fill !== 'none') this.wear(t, { ...part, paint: { ...part.paint, fill: 'none' } }, true);
        this.wear(t, part, drawn && !t.skins.length);
      }
    }
    this.u = cut || (!goes && !this.glides) ? 1 : 0; this.wait = goes && this.glides ? HEAD : 0; this.order(next);
  }
  private leave(t: Track, rate: number) { const push = pace(t, rate); Object.assign(t, { going: true, coming: false, had: t.seen, push, moves: !!push, from: t.at, to: t.at }); }

  /** Dresses a track in a part's paint, over what it wore before. */
  private wear(t: Track, part: Part, drawn = false) {
    const { fill, line, thin, dash } = part.paint, text = part.ops === 'T', flow = part.motion === 'flow' && !text;
    const look = [text ? `${part.anchor} ${part.words}` : '', fill, line, thin, dash, flow].join(), worn = t.skins.at(-1); if (worn?.look === look) return;
    const el = document.createElementNS(NS, text ? 'text' : 'path');
    for (const [k, on] of Object.entries({ fill, line: text ? '' : line, thin, dash: dash && !flow, flow, word: part.big, label: text && !part.big })) if (on) el.setAttribute(`data-${k}`, on === true ? '' : on);
    if (text) { el.textContent = part.words; el.setAttribute('text-anchor', part.anchor); }
    if (drawn && fill === 'none') el.setAttribute('pathLength', '1');
    for (const s of t.skins) s.going = true;
    t.skins.push({ el, look, d: '', seen: worn ? 0 : 1, going: false, drawn: drawn && fill === 'none' ? 0 : null }); t.g.appendChild(el);
  }

  /** Later parts lie over earlier ones. What is leaving keeps its place among them. */
  private order(next: Part[]) {
    const want: Element[] = next.map((p) => this.tracks.get(p.key)!.g), staying = new Set(want), old = [...this.svg.children].filter((c) => c.tagName === 'g');
    old.forEach((g, i) => { if (!staying.has(g)) want.splice(i ? want.indexOf(old[i - 1]!) + 1 : 0, 0, g); });
    let ref: Element | null = old[0] ?? null;
    for (const g of want) if (g === ref) ref = ref.nextElementSibling; else this.svg.insertBefore(g, ref);
  }

  private wake() { if (!this.frame) { this.last = performance.now(); this.frame = requestAnimationFrame(this.tick); } }
  private tick = (now: number) => {
    const dt = Math.max(0, Math.min(120, now - this.last)); this.last = now; this.frame = 0;
    if (this.by !== 'finger' && this.u < 1) this.advance(now, dt);
    // Slow swaying alone needs no more than thirty frames a second, which leaves a phone cool.
    const all = [...this.tracks.values(), ...this.ghosts], due = now - this.painted > 30; let busy = this.by !== 'finger' && this.u < 1, sways = false;
    for (const t of all) { const b = this.step(t, now, dt); if (b || due || this.u < 1) this.paint(t, now); busy ||= b; sways ||= !!t.motion && !this.calm; }
    if (due) this.painted = now;
    if (busy || sways) this.frame = requestAnimationFrame(this.tick);
  };
  private advance(now: number, dt: number) {
    const before = this.u, t = now - this.since - this.wait;
    if (this.by === 'spring') { const w = 0.0155; for (let left = dt; left > 0; left -= 4) { const h = Math.min(4, left); this.speed += (w * w * (1 - this.u) - 2 * w * this.speed) * h; this.u += this.speed * h; } if (1 - this.u < 0.002) this.u = 1; }
    else if (!this.glides) { if (t > GO * 0.7) this.u = 1; }
    else { this.u = t >= MOVE ? 1 : inout(clamp(t / MOVE)); this.speed = (this.u - before) / Math.max(1, dt); }
  }

  /** Moves one part on. True while it has further to go. */
  private step(t: Track, now: number, dt: number): boolean {
    const u = this.u, finger = this.by === 'finger'; let busy = false;
    if (finger && t.going) t.seen = t.had * (1 - clamp(u / 0.35));
    else if (finger && t.coming) t.seen = Math.max(t.had, clamp((u - 0.65) / 0.35));
    else if (t.going) { t.seen = Math.max(0, t.seen - dt / GO); busy = t.seen > 0; if (!busy) { this.drop(t); return false; } }
    else if (t.coming) { busy = true; if (t.had > 0 || u >= ARRIVING) { t.wait -= dt; if (t.wait <= 0) t.seen = Math.min(1, t.seen + dt / COME); } if (t.seen === 1) t.coming = false; }
    if (t.moves) {
      const k = t.push ? clamp((now - this.since) / MOVE) : 1, coast = MOVE * k * (1 - k) ** 2; busy ||= !finger;
      if (u >= 1 && k >= 1) { t.moves = false; t.push = null; if (!t.going) { t.how = t.exact.how; t.ops = t.exact.ops; t.at = t.exact.n; t.stiff = false; } }
      else t.at = t.from.map((a, i) => a + (t.to[i]! - a) * u + (t.push ? t.push[i]! * coast : 0));
    }
    const top = t.skins.at(-1)!, text = t.ops === 'T', ready = u > 0.3 && t.skins.every((s) => (s.drawn ?? 1) > 0.6);
    for (const s of t.skins) {
      if (s.drawn !== null && t.seen > 0) { s.drawn += dt / DRAW; busy = true; }
      // Words fade out and then in, since two words over each other are unreadable; paint comes in over paint, so nothing shows through.
      if (s.going) { busy = true; if (text || top.seen === 1) s.seen = Math.max(0, s.seen - dt / GO); }
      else if (s.seen < 1) { busy = true; if (text ? t.skins.length === 1 : ready) s.seen = Math.min(1, s.seen + dt / COME); }
    }
    if (t.skins.length > 1) t.skins = t.skins.filter((s) => { if (!s.going || s.seen > 0) return true; s.el.remove(); return false; });
    // Its slow movement dies away before it changes and swells when it begins, so nothing jumps.
    if (t.going || t.motion !== t.part.motion || t.beat !== t.part.beat) { t.gain -= dt / 180; if (t.gain <= 0) { t.gain = 0; t.motion = t.part.motion; t.beat = t.part.beat; } } else if (t.motion && u >= 1) t.gain = Math.min(1, t.gain + dt / 700);
    return busy;
  }
  private drop(t: Track) { t.g.remove(); if (this.tracks.get(t.part.key) === t) this.tracks.delete(t.part.key); else this.ghosts = this.ghosts.filter((g) => g !== t); }

  private paint(t: Track, now: number) {
    const i = lead(t.how), sway = swaying(this.calm ? null : t.motion, now / 1000 + t.beat * 7.3, t.gain), k = sway.k * (t.small && t.coming && !this.calm ? 0.92 + 0.08 * out(t.seen) : 1);
    const said = `${sway.x || sway.y ? `translate(${tidy(sway.x)} ${tidy(sway.y)})` : ''}${i ? transformOf(turnsOf({ how: t.how, ops: t.ops, n: t.at })) : ''}translate(${tidy(t.at[i]!)} ${tidy(t.at[i + 1]!)})${k === 1 ? '' : `scale(${k.toFixed(3)})`}`;
    if (said !== t.said) { t.g.setAttribute('transform', said); t.said = said; }
    fade(t.g, t.going ? t.seen : out(t.seen));
    for (const s of t.skins) {
      if (t.ops !== 'T' && !(t.stiff && s.d)) { const d = pen(t.ops, t.at.slice(i + 2)); if (d !== s.d) { s.el.setAttribute('d', d); s.d = d; } }
      fade(s.el, s.seen);
      if (s.drawn !== null) { if (s.drawn >= 1) { s.drawn = null; s.el.removeAttribute('pathLength'); s.el.removeAttribute('style'); } else { s.el.style.strokeDasharray = '1 2'; s.el.style.strokeDashoffset = String(1 - stroke(s.drawn)); } }
      if (t.part.motion === 'flow' && !this.calm) s.el.style.strokeDashoffset = tidy(-((now * 0.024) % 1000));
    }
  }
}

const tidy = (n: number) => String(Math.round(n * 100) / 100);
const fade = (el: SVGElement, seen: number) => { const o = seen >= 1 ? '' : tidy(seen); if (el.style.opacity !== o) el.style.opacity = o; };
const alike = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < 0.05);
/** How fast each number was changing, in units a millisecond, or null when it was as good as still. */
function pace(t: Track, rate: number): number[] | null { if (!rate || !t.moves) return null; const v = t.to.map((b, i) => (b - t.from[i]!) * rate); return v.some((x) => Math.abs(x) > 0.004) ? v : null; }

/** Slow and small: enough to say which way something tends to go, never enough to pull the eye from the sentence. */
function swaying(m: Motion | null, s: number, gain: number): { x: number; y: number; k: number } {
  const wave = ((1 - Math.cos((s * 2 * Math.PI) / 3.4)) / 2) * gain;
  if (m === 'rise') return { x: 0, y: -6 * wave, k: 1 };
  if (m === 'sink') return { x: 0, y: 6 * wave, k: 1 };
  if (m === 'pulse') return { x: 0, y: 0, k: 1 + 0.055 * wave };
  if (m === 'jitter') return { x: (Math.sin(s * 7.1) + Math.sin(s * 4.3)) * 0.8 * gain, y: (Math.cos(s * 6.3) + Math.sin(s * 5.2)) * 0.8 * gain, k: 1 };
  return { x: 0, y: 0, k: 1 };
}

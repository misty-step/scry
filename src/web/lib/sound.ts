/**
 * Sound and touch for the few moments that have them: grains rustling as they gather, two wooden notes when the picture
 * clicks together, one when a part is missing, one low note for a miss. Made here from nothing, so no two are the same.
 */
import type { Me } from '../../shared/types';

export type Moment = 'gather' | 'right' | 'close' | 'miss';
type Chance = () => number;

// ── Making it. Pure but for chance. ──────────────────────────────────────────

/**
 * Adds a tone that dies away, starting at sample `from`. Each sample follows from the two before it, without a sine or an
 * exponential, so a whole moment is made in under a millisecond, on the frame that needs it.
 */
function ring(outs: readonly Float32Array[], loud: readonly number[], from: number, rate: number, hz: number, fall: number, turn: number, long: number, rise: number) {
  const w = (2 * Math.PI * hz) / rate, d = Math.exp(-1 / (fall * rate)), a = 2 * d * Math.cos(w), b = d * d, end = Math.min(long, outs[0]!.length - from); let two = Math.sin(turn - 2 * w) / b, one = Math.sin(turn - w) / d;
  for (let i = 0; i < end; i++) { const v = a * one - b * two; two = one; one = v; const soft = i < rise ? v * (0.5 - 0.5 * Math.cos((Math.PI * i) / rise)) : v; for (let k = 0; k < outs.length; k++) outs[k]![from + i]! += soft * loud[k]!; }
}
/** A struck bar of wood: a tone that rings, two higher ones that die at once, and the knock of the mallet. */
function bar(out: Float32Array, rate: number, at: number, hz: number, loud: number, rings: number, chance: Chance) {
  const from = Math.round(at * rate), rise = 0.0035 * rate; let last = 0;
  for (const [step, size, dies] of [[1, 1, rings], [3.93, 0.2, rings * 0.22], [9.3, 0.05, rings * 0.07]] as const) ring([out], [size * loud], from, rate, hz * step, dies / 4.6, chance() * 0.4, Math.ceil(dies * 2.2 * rate), rise);
  for (let i = 0, end = Math.min(0.02 * rate, out.length - from); i < end; i++) { last += (chance() * 2 - 1 - last) * 0.16; out[from + i]! += last * 0.5 * loud * Math.exp((-420 * i) / rate) * (i < rise ? 0.5 - 0.5 * Math.cos((Math.PI * i) / rise) : 1); }
}
/** Hundreds of dry grains, sparse at first and thickest just before they land, wide apart and then together. */
function rustle(left: Float32Array, right: Float32Array, rate: number, seconds: number, chance: Chance) {
  let t = 0.004;
  while (t < seconds) {
    const x = t / seconds, thick = Math.pow(x, 1.5) * (1 - Math.pow(x, 9)); t += -Math.log(1 - chance() * 0.999) / (90 + 760 * thick);
    const from = Math.round(t * rate), hz = 1900 + 5200 * chance() * chance(), fall = 0.0007 + 0.0022 * chance(), loud = 0.055 * (0.25 + thick) * (0.3 + chance() * chance()), pan = 0.5 + (chance() - 0.5) * (1 - 0.75 * x);
    if (from < left.length) ring([left, right], [loud * Math.cos((pan * Math.PI) / 2), loud * Math.sin((pan * Math.PI) / 2)], from, rate, hz, fall, 0, Math.round(fall * 6 * rate), 6);
  }
}
const PAIRS = [[392, 523.3], [440, 587.3], [349.2, 523.3], [392, 587.3], [370, 493.9]] as const, LOW = [174.6, 185, 196] as const;
/** One moment as samples, left and right. `ms` is how long the grains take to come home. */
export function make(moment: Moment, rate = 44_100, chance: Chance = Math.random, ms = 660): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const seconds = moment === 'gather' ? ms / 1000 + 0.02 : 0.62, left = new Float32Array(Math.ceil(seconds * rate)), right = new Float32Array(left.length), bend = () => Math.pow(2, (chance() - 0.5) * 0.024), firm = () => 0.86 + chance() * 0.28;
  if (moment === 'gather') rustle(left, right, rate, ms / 1000, chance);
  else {
    const [one, two] = PAIRS[Math.floor(chance() * PAIRS.length)]!;
    if (moment === 'miss') bar(left, rate, 0, LOW[Math.floor(chance() * LOW.length)]! * bend(), 0.17 * firm(), 0.42, chance);
    else { bar(left, rate, 0, one * bend(), 0.125 * firm(), 0.26, chance); if (moment === 'right') bar(left, rate, 0.074 + chance() * 0.016, two * bend(), 0.15 * firm(), 0.34, chance); }
    right.set(left);
  }
  // It ends in silence, not in a click.
  const tail = Math.round(0.03 * rate); for (const side of [left, right]) for (let i = 0; i < tail; i++) side[side.length - 1 - i]! *= i / tail;
  return [left, right];
}

// ── Playing it ───────────────────────────────────────────────────────────────

const prefs = () => { try { return (JSON.parse(localStorage.getItem('scry.me') ?? 'null') as Me | null)?.prefs; } catch { return undefined; } };
let ctx: AudioContext | undefined;
/** Browsers stay silent until a finger or a key has done something, and again after a call or another app. */
const wake = () => { if (prefs()?.sound === false) return; ctx ??= new AudioContext({ latencyHint: 'interactive' }); if (ctx.state !== 'running') void ctx.resume().catch(() => {}); };
if (typeof document !== 'undefined') {
  for (const e of ['pointerdown', 'pointerup', 'keydown'] as const) addEventListener(e, wake, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) void ctx?.suspend().catch(() => {}); });
}
function play(moment: Moment, ms?: number) {
  if (ctx?.state !== 'running') return;
  const made = make(moment, ctx.sampleRate, Math.random, ms), buffer = ctx.createBuffer(2, made[0].length, ctx.sampleRate), source = ctx.createBufferSource();
  made.forEach((side, i) => buffer.copyToChannel(side, i)); source.buffer = buffer; source.connect(ctx.destination); source.start();
}

const TAPS: Record<Moment, number[]> = { gather: [], right: [9, 72, 14], close: [12], miss: [26] };
/** An iPhone has no vibration for web pages, but until iOS 26.5 its own switch ticks when it is turned, even one nobody sees. */
let ticker: HTMLLabelElement | undefined;
function tick() {
  if (!ticker) { const box = document.createElement('input'); box.type = 'checkbox'; box.setAttribute('switch', ''); box.tabIndex = -1; ticker = document.createElement('label'); ticker.ariaHidden = 'true'; ticker.style.display = 'none'; ticker.appendChild(box); document.body.appendChild(ticker); }
  ticker.click();
}
function touch(moment: Moment) {
  const taps = TAPS[moment]; if (!taps.length) return;
  if ('vibrate' in navigator) { navigator.vibrate(taps); return; }
  if ('switch' in HTMLInputElement.prototype) { tick(); if (taps[1]) setTimeout(tick, taps[1]); }
}

/** Sound and touch for one moment, now. Nothing happens for whichever is switched off, and a silenced phone stays silent. */
export function feel(moment: Moment, /** For grains: how long they take to come home. */ ms?: number): void {
  const p = prefs();
  if (p?.sound !== false) play(moment, ms);
  if (p?.touch !== false) touch(moment);
}

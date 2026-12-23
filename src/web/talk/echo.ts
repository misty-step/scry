/**
 * Knows Scry's own voice when it comes back out of a loudspeaker and through a room, by comparing what is heard with what was playing.
 * The browser takes most of it away. What slips through can be as loud as a person, so loudness cannot tell the two apart, but its shape can.
 */
import { RATE } from './voice';

/** Everything here works on 8,000 samples a second, 20 ms at a time. */
export const SLOW = 8000;
const STEP = 160, WINDOW = 256, EDGES = [200, 300, 430, 600, 800, 1050, 1350, 1750, 2250, 2900, 3800], BANDS = EDGES.length - 1, EACH = 4, QUIET = -35;

let waves: Float32Array[] | undefined;
/** One wave and its quarter turn for four pitches in each band, already shaped to fade in and out. */
const table = () => (waves ??= Array.from({ length: BANDS * EACH * 2 }, (_, i) => {
  const n = i >> 1, band = Math.floor(n / EACH), low = EDGES[band]!, hz = low + ((EDGES[band + 1]! - low) * ((n % EACH) + 0.5)) / EACH, turn = i & 1 ? Math.sin : Math.cos;
  return Float32Array.from({ length: WINDOW }, (_, t) => turn((2 * Math.PI * hz * t) / SLOW) * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / WINDOW)));
}));
/** How strong each band of a voice is in the 32 ms that end here, in decibels. */
function shape(sound: Float32Array, end: number): Float32Array {
  const out = new Float32Array(BANDS), all = table();
  for (let b = 0; b < BANDS; b++) {
    let power = 0;
    for (let i = b * EACH * 2; i < (b + 1) * EACH * 2; i++) { const wave = all[i]!; let sum = 0; for (let t = Math.max(0, WINDOW - end); t < WINDOW; t++) sum += sound[end - WINDOW + t]! * wave[t]!; power += sum * sum; }
    out[b] = Math.max(QUIET, 10 * Math.log10(power / EACH + 1e-6));
  }
  return out;
}
/** The shape of a whole recording, fifty times a second. */
export const shapes = (sound: Float32Array): Float32Array[] => Array.from({ length: Math.floor(sound.length / STEP) }, (_, i) => shape(sound, (i + 1) * STEP));

/** How far back an echo is looked for, and over how much sound two shapes are compared, in steps. */
const FAR = 45, SPAN = 24;
/** How much alike they must be to be one voice, and how much more it takes at a delay nothing else speaks for. */
const LIKE = 0.42, ODD = 0.55;
/** How fast the evidence for a delay grows old, and how much of it means anything. */
const AGE = 0.995, SOME = 0.1, LOUDEST = 8;
class Fit { n = 0; xx = new Float32Array(FAR + 1); yy = new Float32Array(FAR + 1); xy = new Float32Array(FAR + 1); }

export class Echo {
  private heard: Float32Array[] = []; private played: (Float32Array | null)[] = []; private rest = new Float32Array(0); private tail = new Float32Array(WINDOW);
  /** What is usual, for each band, in what is heard and in what is played. */
  private hum = new Float32Array(BANDS).fill(QUIET); private tone = new Float32Array(BANDS);
  /** For each delay, how well everything so far fits it, and what has yet to be told from a person. */
  private sure = new Fit(); private open = new Fit(); private now: number | null = null;

  /** `playing`: the shape of what is coming out of the loudspeaker now, null when nothing is. `whose`: this may be a person, so it says nothing about the delay until `settle`. */
  hear(samples: Float32Array, playing: Float32Array | null, whose = false): void {
    const all = new Float32Array(this.rest.length + samples.length), n = (STEP * RATE) / SLOW; all.set(this.rest); all.set(samples, this.rest.length); let i = 0;
    for (; i + n <= all.length; i += n) {
      this.tail.copyWithin(0, STEP); for (let t = 0; t < STEP; t++) this.tail[WINDOW - STEP + t] = (all[i + 2 * t]! + all[i + 2 * t + 1]!) / 2;
      this.heard.push(shape(this.tail, WINDOW)); this.played.push(playing); if (this.heard.length > SPAN) this.heard.shift(); if (this.played.length > SPAN + FAR) this.played.shift(); this.weigh(whose ? this.open : this.sure);
    }
    this.rest = all.slice(i); this.now = null;
  }
  private weigh(fit: Fit): void {
    const { hum, tone, played } = this, x = this.heard.at(-1)!, last = played.at(-1); for (let b = 0; b < BANDS; b++) { hum[b]! += (x[b]! - hum[b]!) / 50; if (last) tone[b]! += (last[b]! - tone[b]!) / 50; }
    fit.n++;
    for (let lag = 0; lag <= FAR; lag++) {
      const y = played[played.length - 1 - lag]; if (!y) continue; let xx = 0, yy = 0, xy = 0;
      for (let b = 0; b < BANDS; b++) { const u = Math.max(-LOUDEST, Math.min(LOUDEST, x[b]! - hum[b]!)), v = y[b]! - tone[b]!; xx += u * u; yy += v * v; xy += u * v; }
      fit.xx[lag] = fit.xx[lag]! * AGE + xx; fit.yy[lag] = fit.yy[lag]! * AGE + yy; fit.xy[lag] = fit.xy[lag]! * AGE + xy;
    }
  }
  /** What sounded since the last time was Scry, and tells more about the delay, or it was a person, and does not. */
  settle(own: boolean): void { const { sure, open } = this, old = AGE ** open.n; if (own) for (let i = 0; i <= FAR; i++) { sure.xx[i] = sure.xx[i]! * old + open.xx[i]!; sure.yy[i] = sure.yy[i]! * old + open.yy[i]!; sure.xy[i] = sure.xy[i]! * old + open.xy[i]!; } this.open = new Fit(); }
  /** How well each delay fits everything so far. */
  get delays(): number[] { return Array.from(this.sure.xy, (v, i) => v / Math.sqrt(this.sure.xx[i]! * this.sure.yy[i]! + 1e-6)); }
  /** Milliseconds between playing and hearing, once it is known. */
  get late(): number | null { const all = this.delays, best = Math.max(...all); return best > SOME ? all.indexOf(best) * 20 : null; }

  /** How sure it is, 0 to 1, that the last half second was Scry's own voice coming back. */
  get mine(): number {
    if (this.now !== null) return this.now; const { heard, played, delays } = this, n = heard.length, mean = new Float32Array(BANDS), best = Math.max(...delays); for (const h of heard) for (let b = 0; b < BANDS; b++) mean[b]! += h[b]! / n;
    let most = 0;
    for (let lag = 0; lag <= FAR; lag++) {
      const from = played.length - n - lag, own = new Float32Array(BANDS); if (n < SPAN / 2 || from < 0) break; let xx = 0, yy = 0, xy = 0;
      const at = (t: number, b: number) => played[from + t]?.[b] ?? QUIET; for (let t = 0; t < n; t++) for (let b = 0; b < BANDS; b++) own[b]! += at(t, b) / n;
      for (let t = 0; t < n; t++) for (let b = 0; b < BANDS; b++) { const x = heard[t]![b]! - mean[b]!, y = at(t, b) - own[b]!; xx += x * x; yy += y * y; xy += x * y; }
      const known = best > SOME && Math.max(...delays.slice(Math.max(0, lag - 2), lag + 3)) > best * 0.6; most = Math.max(most, xx > 1 && yy > 1 ? (xy / Math.sqrt(xx * yy)) * (known ? 1 : ODD) : 0);
    }
    return (this.now = most);
  }
  /** What was just heard is Scry, not a person. */
  get own(): boolean { return this.mine > LIKE; }
}

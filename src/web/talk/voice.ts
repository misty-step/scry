/**
 * Tells a person speaking from everything else a microphone hears: road, wind, footsteps, a fan.
 * From the sound alone, on the device, in a few thousandths of a second. Pure: the same samples always give the same answer.
 */
export const RATE = 16_000;
/** 20 ms. */
const FRAME = 320;
/** The pitch of a voice, 75 to 400 Hz, as steps back in time at half the rate. */
const DEEP = 107, HIGH = 20;

/** Lets through what is above `hz`. */
function above(hz: number, q: number) {
  const w = (2 * Math.PI * hz) / RATE, a = Math.sin(w) / (2 * q), c = Math.cos(w), b0 = (1 + c) / 2 / (1 + a), a1 = (-2 * c) / (1 + a), a2 = (1 - a) / (1 + a);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x: number) => { const y = b0 * (x - 2 * x1 + x2) - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
}
/** Takes out one note and leaves everything else. */
function without(hz: number) {
  const w = (2 * Math.PI * hz) / RATE, a = Math.sin(w) / 5, c = -2 * Math.cos(w); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x: number) => { const y = (x + c * x1 + x2 - c * y1 - (1 - a) * y2) / (1 + a); x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
}
const count = (list: boolean[]) => { let n = 0; for (const it of list) if (it) n++; return n; };

export class Voice {
  /** Samples heard so far. */
  at = 0;
  /** Where speech began (a little before the first sound that counted), and where it last sounded. -1: nobody has spoken. */
  from = -1; last = -1;
  /** Milliseconds of actual speech. */
  spoken = 0;
  /** How loud the voice is right now, 0 to 1. For showing, not for deciding. */
  level = 0;
  /** How far this moment stands out from the background, in decibels. */
  over = 0;
  /** How far it must stand out to be a voice, in decibels. Raised where Scry might hear itself. */
  need: number;

  private readonly whisper: boolean;
  // Wheels, wind and footsteps live below a voice: they are taken away before anything is measured.
  private readonly one = above(180, 0.5412); private readonly two = above(180, 1.3066);
  private rest = new Float32Array(0);
  private tail = new Float32Array(DEEP * 2 + FRAME / 2);
  private past: number[] = []; private voiced: boolean[] = []; private loud: boolean[] = [];
  private floor = -55; private top = 0; private notes: ((x: number) => number)[] = []; private until = 0;

  /** `whisper`: breath without a pitch counts too, for when someone has just asked to be heard. `room`: one that knows this room already. */
  constructor(o: { need?: number; whisper?: boolean; room?: Voice } = {}) { this.need = o.need ?? 9; this.whisper = o.whisper ?? false; if (o.room?.past.length) { this.past = [...o.room.past]; this.floor = o.room.floor; } }

  /** Milliseconds since they last spoke. 0 before they have. */
  get quiet() { return this.last < 0 ? 0 : Math.max(0, ((this.at - this.last) / RATE) * 1000); }
  /** Scry is about to play these notes. They are taken out of what is heard, and whoever talks over them is still noticed. */
  ignore(hz: readonly number[], ms: number) { this.notes = hz.map(without); this.until = this.at + (ms / 1000) * RATE; }
  /** Start waiting for someone to speak again, keeping what is known about the room. */
  again() { this.from = this.last = -1; this.spoken = 0; this.voiced = []; this.loud = []; }

  hear(samples: Float32Array): void {
    const all = new Float32Array(this.rest.length + samples.length); all.set(this.rest); all.set(samples, this.rest.length);
    let i = 0; for (; i + FRAME <= all.length; i += FRAME) this.frame(all, i);
    this.rest = all.slice(i);
  }

  private frame(sound: Float32Array, start: number) {
    const half = FRAME / 2, t = this.tail; t.copyWithin(0, half); let power = 0; if (this.at > this.until) this.notes = [];
    const clean = (x: number) => { for (const f of this.notes) x = f(x); return this.two(this.one(x)); };
    for (let n = 0; n < FRAME; n += 2) {
      const a = clean(sound[start + n]!), b = clean(sound[start + n + 1]!);
      power += a * a + b * b; t[t.length - half + (n >> 1)] = (a + b) / 2;
    }
    const loud = 10 * Math.log10(power / FRAME + 1e-10);
    // The background is what the quietest tenth of the last three seconds sounded like.
    this.past.push(loud); if (this.past.length > 150) this.past.shift();
    const known = this.past.length >= 40;
    if (this.past.length >= 10 && (this.at / FRAME) % 5 === 0) { const low = [...this.past].sort((a, b) => a - b)[Math.floor(this.past.length * 0.1)]!, to = Math.max(-78, Math.min(-22, low)); this.floor += (to - this.floor) * (to < this.floor ? 0.5 : known ? 0.12 : 0.35); }
    this.over = loud - this.floor;
    // Shown against the loudest of the last moments, so a quiet voice on a distant microphone moves things as much as a loud one.
    this.top = Math.max(24, this.over, this.top - 0.06);
    this.level = Math.max(0, Math.min(1, (this.over - 6) / (this.top - 6))) ** 1.5;
    this.at += FRAME;
    this.voiced.push(this.over > this.need && this.pitched() > 0.6); if (this.voiced.length > 12) this.voiced.shift();
    this.loud.push(this.over > this.need + (this.whisper && !known ? 6 : 0)); if (this.loud.length > 25) this.loud.shift();

    // A knock is one frame. A word is several with a pitch, close together; a whisper is a longer stretch without one.
    const pitch = count(this.voiced), word = pitch >= 3 && count(this.loud.slice(-12)) >= 4, breath = this.whisper && known && count(this.loud) >= 14;
    if (this.last < 0) {
      if (!word && !breath) return;
      const back = word ? this.voiced.length - this.voiced.indexOf(true) : this.loud.length - this.loud.indexOf(true);
      this.from = Math.max(0, this.at - (back * FRAME + RATE * 0.32)); this.last = this.at; this.spoken = back * 20; return;
    }
    // Once someone is speaking, the hiss of an "s" and the end of a breath are theirs for as long as a voice was just there.
    if (this.loud.at(-1) && (word || breath)) { this.last = this.at; this.spoken += 20; }
  }

  /** How much the last moments repeat themselves at the pitch of a voice, 0 to 1. */
  private pitched(): number {
    const t = this.tail, n = t.length - DEEP; let best = 0, own = 0;
    for (let i = DEEP; i < t.length; i++) own += t[i]! * t[i]!;
    if (own < 1e-9) return 0;
    for (let lag = HIGH; lag <= DEEP; lag++) {
      let both = 0, other = 0;
      for (let i = DEEP; i < DEEP + n; i++) { const a = t[i]!, b = t[i - lag]!; both += a * b; other += b * b; }
      const r = both / Math.sqrt(own * other + 1e-12); if (r > best) best = r;
    }
    return best;
  }
}

/** Brings the microphone's own rate down to 16,000 samples a second, a block at a time, without gaps between blocks. */
export function downTo16k(rate: number): (block: Float32Array) => Float32Array {
  if (rate === RATE) return (b) => b;
  const step = rate / RATE, half = Math.ceil(7 * Math.max(1, step)), cut = 0.92 / Math.max(1, step), PHASES = 32;
  const table = Array.from({ length: PHASES }, (_, p) => {
    const k = Float32Array.from({ length: half * 2 }, (_, j) => { const x = j - half + 1 - p / PHASES, a = Math.PI * x * cut; return (x === 0 ? 1 : Math.sin(a) / a) * (0.5 + 0.5 * Math.cos((Math.PI * x) / (half + 1))); });
    const sum = k.reduce((s, v) => s + v, 0); return k.map((v) => v / sum);
  });
  let kept = new Float32Array(half - 1), at = half - 1;
  return (block) => {
    const all = new Float32Array(kept.length + block.length); all.set(kept); all.set(block, kept.length);
    const out = new Float32Array(Math.max(0, Math.ceil((all.length - half - at) / step))); let n = 0;
    for (; at + half < all.length && n < out.length; at += step) {
      const c = Math.floor(at), k = table[Math.min(PHASES - 1, Math.floor((at - c) * PHASES))]!; let sum = 0;
      for (let j = 0; j < k.length; j++) sum += all[c - half + 1 + j]! * k[j]!;
      out[n++] = sum;
    }
    const drop = Math.max(0, Math.floor(at) - half + 1); kept = all.slice(drop); at -= drop;
    return out.subarray(0, n);
  };
}

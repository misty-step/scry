/** What the app makes of sound, before anything is sent: who is speaking, when they are done, and whether it is only Scry coming back out of the loudspeaker. */
import { describe, expect, it, vi } from 'vitest';
import { Echo, shapes, SLOW } from '../src/web/talk/echo';
import { downTo16k, RATE, Voice } from '../src/web/talk/voice';

// The parts below talk to a server only through `read`, which every test gives itself.
vi.stubGlobal('document', { querySelector: () => null }); vi.stubGlobal('location', { origin: 'http://localhost' });
const { listen, unfinished } = await import('../src/web/talk/listen');

/** The same noise every time. */
function dice(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2147483648 - 1; }; }
const at = (db: number) => 10 ** (db / 20);
const level = (x: Float32Array, db: number) => { let sum = 0; for (const v of x) sum += v * v; const k = at(db) / Math.sqrt(sum / x.length || 1); return x.map((v) => v * k); };
const hiss = (seconds: number, db: number, seed = 1) => { const r = dice(seed); return level(Float32Array.from({ length: seconds * RATE }, r), db); };
/** Wheels on a road: deep, loud, uneven. */
const road = (seconds: number, db: number, seed = 2) => { const r = dice(seed); let low = 0; return level(Float32Array.from({ length: seconds * RATE }, (_, i) => { low += (r() - low) * 0.012; return low + 0.02 * Math.sin((2 * Math.PI * 47 * i) / RATE); }), db); };
const steps = (seconds: number, db: number) => { const r = dice(3), out = new Float32Array(seconds * RATE); for (let k = 0; k < out.length; k += RATE * 0.55) for (let i = 0; i < RATE * 0.05 && k + i < out.length; i++) out[Math.round(k) + i] = Math.exp(-i / 160) * (0.6 * Math.sin((2 * Math.PI * 95 * i) / RATE) + 0.4 * r()); return out.map((v) => v * at(db)); };
/** Someone talking: a pitch, two resonances that wander from syllable to syllable, and gaps. No two seeds say the same thing. */
function talk(seconds: number, db: number, { pitch = 140, seed = 7 } = {}) {
  const r = dice(seed), out = new Float32Array(Math.round(seconds * RATE)); let i = 0, phase = 0;
  while (i < out.length) {
    const long = Math.round(RATE * (0.13 + 0.09 * Math.abs(r()))), f1 = 420 + 260 * r(), f2 = 1500 + 700 * r(), up = pitch * (1 + 0.12 * r()), strong = 0.5 + 0.5 * Math.abs(r());
    for (let n = 0; n < long && i < out.length; n++, i++) { phase += up / RATE; let v = 0; for (let h = 1; h * up < 3600; h++) { const hz = h * up; v += Math.sin(2 * Math.PI * h * phase) * (Math.exp(-(((hz - f1) / 190) ** 2)) + 0.55 * Math.exp(-(((hz - f2) / 260) ** 2)) + 0.03); } out[i] = v * strong * Math.sin((Math.PI * n) / long) ** 0.6; }
    i += Math.round(RATE * 0.045 * Math.abs(r()));
  }
  return level(out, db);
}
const mix = (...all: Float32Array[]) => { const out = new Float32Array(Math.max(...all.map((a) => a.length))); for (const a of all) for (let i = 0; i < a.length; i++) out[i] = out[i]! + a[i]!; return out; };
const later = (sound: Float32Array, seconds: number) => { const out = new Float32Array(sound.length + Math.round(seconds * RATE)); out.set(sound, out.length - sound.length); return out; };
const each = function* (sound: Float32Array, size = 256) { for (let i = 0; i < sound.length; i += size) yield sound.subarray(i, i + size); };
/** When it noticed a voice, in seconds, and when it last heard it. */
const notice = (v: Voice, sound: Float32Array) => { let first = -1; for (const b of each(sound)) { v.hear(b); if (first < 0 && v.last >= 0) first = v.at / RATE; } return first; };

describe('a voice', () => {
  it.each([['a quiet room', hiss(25, -62)], ['a loud fan', hiss(25, -34)], ['a car on a motorway', road(25, -20)], ['footsteps', mix(hiss(25, -58), steps(25, -16))], ['a car, footsteps and hiss', mix(road(25, -24), steps(25, -18), hiss(25, -46))]])('is not heard in %s', (_, sound) => {
    expect(notice(new Voice({ whisper: true }), sound)).toBe(-1);
  });
  it.each([['a quiet room', hiss(7, -62), -26], ['a room with a fan', hiss(7, -44), -24], ['a car', mix(road(7, -26), hiss(7, -50)), -22]])('is heard at once in %s, from before its first sound, until its last', (_, room, db) => {
    const v = new Voice(), first = notice(v, mix(room, later(talk(2, db), 3)));
    expect(first).toBeGreaterThan(3); expect(first).toBeLessThan(3.35);
    expect(v.from / RATE).toBeGreaterThan(2.4); expect(v.from / RATE).toBeLessThanOrEqual(3.05);
    expect(v.last / RATE).toBeGreaterThan(4.6); expect(v.last / RATE).toBeLessThan(5.25); expect(v.quiet).toBeGreaterThan(1700); expect(v.spoken).toBeGreaterThan(900);
  });
  it('is told from the note that says "your turn", and is heard over it', () => {
    const ring = Float32Array.from({ length: RATE }, (_, i) => { const t = i / RATE, on = (long: number) => (t < long ? 0.0001 ** (t / long) : 0); return 0.3 * Math.sin(2 * Math.PI * 660 * t) * on(0.22) + 0.08 * Math.sin(2 * Math.PI * 1320 * t) * on(0.12); });
    const wait = new Voice({ whisper: true }); wait.hear(hiss(2, -60)); wait.ignore([660, 1320], 700); expect(notice(wait, mix(hiss(1.5, -60, 9), ring))).toBe(-1);
    const early = new Voice({ whisper: true }); early.hear(hiss(2, -60)); early.ignore([660, 1320], 700); expect(notice(early, mix(hiss(2, -60, 9), ring, later(talk(1.2, -24), 0.1)))).toBeLessThan(2.6);
  });
  it('shows how loud it is without deciding anything by it', () => {
    const v = new Voice(); let most = 0; v.hear(hiss(2, -60)); expect(v.level).toBeLessThan(0.05); for (const b of each(talk(1.5, -26))) { v.hear(b); most = Math.max(most, v.level); } expect(most).toBeGreaterThan(0.7); expect(most).toBeLessThanOrEqual(1);
  });
});

describe('the microphone’s own rate', () => {
  it.each([48_000, 44_100, 24_000])('%i a second becomes 16,000, whatever the size of the blocks', (rate) => {
    const sound = Float32Array.from({ length: rate }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 1000 * i) / rate)), whole = downTo16k(rate)(sound), make = downTo16k(rate), parts: number[] = [];
    for (let i = 0; i < sound.length; i += 128) parts.push(...make(sound.subarray(i, i + 128)));
    expect(Math.abs(parts.length - RATE)).toBeLessThan(40); let worst = 0; for (let i = 100; i < Math.min(parts.length, whole.length) - 100; i++) worst = Math.max(worst, Math.abs(parts[i]! - whole[i]!)); expect(worst).toBeLessThan(0.004);
    const top = Math.max(...parts.slice(200, 8000)); expect(top).toBeGreaterThan(0.47); expect(top).toBeLessThan(0.53);
  });
  it('lets nothing through that would come back as another sound', () => { const make = downTo16k(48_000), out = make(Float32Array.from({ length: 48_000 }, (_, i) => Math.sin((2 * Math.PI * 11_000 * i) / 48_000))); expect(Math.max(...out.slice(200, -200))).toBeLessThan(0.03); });
});

describe('its own voice', () => {
  /** Scry reads for a while in a room that gives its voice back; then `over` joins in. How much of that second was taken for Scry. */
  const hear = (late: number, back: number, over?: Float32Array) => {
    const long = 9, own = talk(long, -22, { pitch: 205, seed: 11 }), slow = Float32Array.from({ length: own.length / 2 }, (_, i) => (own[2 * i]! + own[2 * i + 1]!) / 2), playing = shapes(slow), e = new Echo();
    const room = mix(hiss(long, -58), later(own.map((v) => v * at(back)), late).subarray(0, long * RATE), over ? later(over, 7) : new Float32Array(1)); let mine = 0, all = 0;
    for (let i = 0; i + 320 <= long * RATE; i += 320) { e.hear(room.subarray(i, i + 320), playing[i / 320] ?? null, i > 6.5 * RATE); if (i > 7.4 * RATE && i < 8.4 * RATE) { all++; if (e.own) mine++; } }
    return { share: mine / all, late: e.late };
  };
  it('has a shape fifty times a second', () => { expect(shapes(new Float32Array(SLOW * 2))).toHaveLength(100); });
  it.each([[0.06, -14], [0.12, -8], [0.26, -10], [0.5, -4]])('is known when it comes back %s s late at %i dB, and so is the delay', (late, back) => {
    const it = hear(late, back); expect(it.share).toBeGreaterThan(0.9); expect(it.late! / 1000).toBeGreaterThan(late - 0.05); expect(it.late! / 1000).toBeLessThan(late + 0.05);
  });
  it.each([[0.06, -14], [0.12, -8], [0.26, -10]])('is not mistaken for somebody talking over it (%s s, %i dB)', (late, back) => { expect(hear(late, back, talk(1.8, -20, { pitch: 118, seed: 23 })).share).toBeLessThan(0.35); });
});

describe('a turn', () => {
  /** An ear that hears `sound`, as fast as it can be given. `read` is what a listener would write down for what it was given. */
  function ear() { const all = new Set<(s: Float32Array) => void>(); return { on: (f: (s: Float32Array) => void) => { all.add(f); return () => { all.delete(f); }; }, async hears(sound: Float32Array) { let n = 0; for (const b of each(sound, 1600)) { for (const f of [...all]) f(b); if (++n % 2 === 0) await Promise.resolve(); await new Promise((r) => setImmediate(r)); } }, get listening() { return all.size > 0; } }; }
  const quiet = (s: number, seed = 5) => hiss(s, -60, seed), speech = (s: number, seed = 7) => mix(hiss(s, -60, seed + 50), talk(s, -24, { seed })), length = (x: Float32Array) => x.length / RATE;

  it('is over a little after they stop, and gives their words', async () => {
    const e = ear(), given: number[] = [], states: string[] = [], turn = listen(e, { read: async (s) => { given.push(length(s)); return 'the tilt of the axis'; }, onState: (s) => states.push(s) }); let done = false; void turn.words.then(() => { done = true; });
    await e.hears(quiet(1.5)); expect(turn.begun).toBe(false); await e.hears(speech(2)); expect(turn.begun).toBe(true); await e.hears(quiet(0.9)); expect(done).toBe(false);
    await e.hears(quiet(0.8, 6)); expect(await turn.words).toBe('the tilt of the axis'); expect(e.listening).toBe(false);
    // Read once, while it still waited, with a little air on both sides and none of the silence before it.
    expect(given).toHaveLength(1); expect(given[0]).toBeGreaterThan(2); expect(given[0]).toBeLessThan(2.9);
  });
  it('does not cut off someone in the middle of a thought', async () => {
    expect(['Because the', 'It is called…', 'Well, um', 'the sun, and', 'It’s'].every(unfinished)).toBe(true); expect(['The axis is tilted.', 'Charlemagne', 'and that is it'].some(unfinished)).toBe(false);
    const e = ear(), read = vi.fn(async (s: Float32Array) => (length(s) < 2.6 ? 'Because the' : 'Because the axis is tilted')), turn = listen(e, { read }); let done = false; void turn.words.then(() => { done = true; });
    await e.hears(quiet(1)); await e.hears(speech(1.2)); await e.hears(quiet(2.4)); expect(done).toBe(false); await e.hears(speech(1.4, 8)); await e.hears(quiet(1.6)); expect(await turn.words).toBe('Because the axis is tilted');
  });
  it('forgets a cough, and "let me think", and goes on waiting', async () => {
    const e = ear(), said = ['', 'Let me think.', 'Sleet'], turn = listen(e, { read: async () => said.shift()!, aside: (s) => /think/.test(s), wait: 6000 });
    await e.hears(quiet(1)); await e.hears(speech(0.4)); await e.hears(quiet(2)); expect(turn.begun).toBe(false); await e.hears(speech(0.8, 9)); await e.hears(quiet(4.5)); expect(turn.begun).toBe(false); await e.hears(speech(0.7, 10)); await e.hears(quiet(1.6)); expect(await turn.words).toBe('Sleet');
  });
  it('says so when nobody spoke, and never sends silence', async () => { const e = ear(), read = vi.fn(async () => 'x'), turn = listen(e, { read, wait: 3000 }); await e.hears(quiet(3.2)); expect(await turn.words).toBe(''); expect(read).not.toHaveBeenCalled(); });
  it('stops on a tap, and forgets on Escape', async () => {
    const a = ear(), read = async () => 'two words', done = listen(a, { read }); await a.hears(quiet(1)); await a.hears(speech(1)); done.done(); expect(await done.words).toBe('two words');
    const b = ear(), drop = listen(b, { read }); await b.hears(quiet(1)); await b.hears(speech(1)); drop.drop(); expect(await drop.words).toBeNull(); const c = ear(), none = listen(c, { read }); none.done(); expect(await none.words).toBe('');
  });
  it('keeps the words in sight for a moment, and lets them go on', async () => {
    const parts: [string, boolean][] = [], e = ear(), turn = listen(e, { linger: 1300, read: async (s) => (length(s) < 2 ? 'Teach me' : 'Teach me the tides'), onPart: (t, settled) => { parts.push([t, settled]); } }); let done = false; void turn.words.then(() => { done = true; });
    await e.hears(quiet(1)); await e.hears(speech(1)); await e.hears(quiet(2)); expect(parts.at(-1)).toEqual(['Teach me', true]); expect(done).toBe(false);
    await e.hears(speech(1, 12)); expect(parts.at(-1)).toEqual(['Teach me', false]); await e.hears(quiet(3)); expect(parts.at(-1)).toEqual(['Teach me the tides', true]); expect(await turn.words).toBe('Teach me the tides');
  });
  it('settles the beginning of a long speech, and puts it together in order', async () => {
    const e = ear(); let n = 0; const turn = listen(e, { read: async () => `part ${++n}.`, wait: 5000 }); await e.hears(quiet(1)); await e.hears(speech(10)); await e.hears(quiet(0.9)); await e.hears(speech(3, 13)); await e.hears(quiet(1.8)); expect(await turn.words).toBe('part 1. part 2.');
  });
  it('ends after a minute and a half, whatever happens', async () => { const e = ear(), turn = listen(e, { read: async () => 'all of it', most: 4000 }); await e.hears(speech(5)); expect(await turn.words).toBe('all of it'); });
  it('says what is wrong with a microphone that gives nothing at all', async () => { const e = ear(), turn = listen(e, { read: async () => 'x' }); await e.hears(new Float32Array(RATE * 3)); await expect(turn.words).rejects.toMatchObject({ code: 'microphone' }); });
  it('passes on what went wrong when the words could not be read', async () => { const e = ear(), turn = listen(e, { read: async () => { throw new Error('no line'); } }); await e.hears(quiet(1)); await e.hears(speech(1)); await e.hears(quiet(1.6)); await expect(turn.words).rejects.toThrow('no line'); });
});

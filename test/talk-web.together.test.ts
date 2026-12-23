/** Scry's voice and the microphone at the same time: who may interrupt it, what it goes on after, and that it does not listen to itself. Sound and time are made here, a fiftieth of a second at a time. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shapes, SLOW } from '../src/web/talk/echo';
import { RATE } from '../src/web/talk/voice';

vi.stubGlobal('document', { querySelector: () => null }); vi.stubGlobal('location', { origin: 'http://localhost' }); vi.stubGlobal('localStorage', { getItem: () => null });

const BLOCK = RATE / 50;
function dice(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2147483648 - 1; }; }
const level = (x: Float32Array, db: number) => { let sum = 0; for (const v of x) sum += v * v; const k = 10 ** (db / 20) / Math.sqrt(sum / x.length || 1); return x.map((v) => v * k); };
/** Someone talking: a pitch and two resonances that wander. No two seeds say the same thing. */
function talk(seconds: number, db: number, seed: number, pitch = 140) {
  const r = dice(seed), out = new Float32Array(Math.round(seconds * RATE)); let i = 0, phase = 0;
  while (i < out.length) {
    const long = Math.round(RATE * (0.13 + 0.09 * Math.abs(r()))), f1 = 420 + 260 * r(), f2 = 1500 + 700 * r(), up = pitch * (1 + 0.12 * r()), strong = 0.5 + 0.5 * Math.abs(r());
    for (let n = 0; n < long && i < out.length; n++, i++) { phase += up / RATE; let v = 0; for (let h = 1; h * up < 3600; h++) { const hz = h * up; v += Math.sin(2 * Math.PI * h * phase) * (Math.exp(-(((hz - f1) / 190) ** 2)) + 0.55 * Math.exp(-(((hz - f2) / 260) ** 2)) + 0.03); } out[i] = v * strong * Math.sin((Math.PI * n) / long) ** 0.6; }
    i += Math.round(RATE * 0.045 * Math.abs(r()));
  }
  return level(out, db);
}

// ── A voice that plays in made-up time ───────────────────────────────────────

/** Every sentence takes three seconds and sounds like nothing else. */
const LONG = 3, sounding = (text: string) => talk(LONG, -20, [...text].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7), 210);
let now: { text: string; sound: Float32Array; shapes: Float32Array[]; at: number; over(): void } | null = null, held = false, stopped = false, mute = false, did: string[] = [], echoes = 0; const wake: (() => void)[] = [];
vi.mock('../src/web/talk/speaker', () => ({
  refusal: () => null, noVoice: () => new Error('no voice'), speakerLevel: { current: 0 }, onTaken: () => {}, prepare: async () => {}, reading: () => now?.text ?? null, through: () => (now ? now.at / LONG : 1), sounds: () => (now && !held ? (now.shapes[Math.floor(now.at * 50)] ?? null) : null),
  hush: () => { did.push('hush'); stopped = true; now?.over(); now = null; }, hold: () => { did.push('hold'); held = true; }, goOn: (again: boolean) => { if (!held) return; did.push(again ? 'again' : 'on'); held = false; if (now && again) now.at = 0; }, lower: (on: boolean) => did.push(on ? 'lower' : 'raise'),
  say: async (pieces: AsyncIterable<unknown>) => {
    stopped = held = false; if (mute) return 'silent';
    for await (const text of pieces) { if (stopped) return 'stopped'; if (typeof text !== 'string') continue; did.push(text); const sound = sounding(text), slow = Float32Array.from({ length: (sound.length * SLOW) / RATE }, (_, i) => (sound[2 * i]! + sound[2 * i + 1]!) / 2); await new Promise<void>((over) => { now = { text, sound, shapes: shapes(slow), at: 0, over }; }); if (stopped) return 'stopped'; }
    return 'heard';
  },
}));
let ears: ((s: Float32Array) => void)[] = [], open = 0, lose = () => {};
vi.mock('../src/web/talk/ear', () => ({ openEar: async ({ lost }: { lost(): void }) => { open++; lose = () => { open--; ears = []; lost(); }; let on = true; const part = () => new Proxy({}, { get: (_, k) => (k === 'connect' ? () => part() : typeof k === 'string' && /start|stop|Value|Ramp/.test(k) ? () => {} : part()), set: () => true }); return { context: { currentTime: 0, destination: {}, createOscillator: part, createGain: part }, on(f: (s: Float32Array) => void) { ears.push(f); return () => { ears = ears.filter((x) => x !== f); }; }, close() { if (on) { on = false; open--; ears = []; } } }; } }));
/** What the server makes of each thing it is sent, in turn. */
let words: (string | Promise<string>)[] = [], sent = 0;
vi.stubGlobal('fetch', async () => { sent++; return new Response(JSON.stringify({ text: await (words.shift() ?? '') }), { headers: { 'content-type': 'application/json' } }); });
vi.stubGlobal('navigator', { onLine: true });
const { Together } = await import('../src/web/talk/together');

const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
/** Let so many seconds go by in a quiet room, with whatever is said in it, and with Scry's own voice coming back at `echoes`. */
async function pass(seconds: number, ...said: { at: number; sound: Float32Array }[]) {
  const quiet = dice(5), back: number[] = [];
  for (let t = 0; t < seconds * 50; t++) {
    const block = Float32Array.from({ length: BLOCK }, () => quiet() * 0.0012); for (const { at, sound } of said) for (let i = 0; i < BLOCK; i++) block[i]! += sound[t * BLOCK + i - Math.round(at * RATE)] ?? 0;
    // The loudspeaker is heard a twelfth of a second later.
    for (let i = 0; i < BLOCK; i++) back.push(now && !held ? (now.sound[Math.round(now.at * RATE) + i] ?? 0) * echoes : 0); if (back.length > BLOCK * 5) for (let i = 0; i < BLOCK; i++) block[i]! += back.shift()!;
    for (const f of [...ears]) f(block); if (now && !held) { now.at += 0.02; if (now.at >= LONG) { const { over } = now; now = null; over(); } } await settle();
  }
}
const A = 'Warm air streams up into a thundercloud and it carries small crystals of ice.', B = 'Heavy pellets of soft hail are falling down past them the whole time.';
let doing: string[] = [], taken = 0, it_: InstanceType<typeof Together>;
beforeEach(async () => { now = null; held = stopped = false; did = []; echoes = 0; ears = []; open = 0; words = []; sent = 0; doing = []; taken = 0; wake.length = 0; it_ = new Together({ doing: (d) => doing.push(d), taken: () => { taken++; } }); await it_.open(); });
/** What came of reading these out, once it is known. */
const told = (takes: Parameters<InstanceType<typeof Together>['tell']>[1], ...lines: string[]) => { const out: { is?: string | null } = {}; void it_.tell(lines, takes).then((s) => { out.is = s; }); return out; };
const only = (want: string) => (said: string) => said === want;

describe('reading out', () => {
  it('goes from one sentence to the next, and ends', async () => { const out = told(() => true, A, B); await pass(6.4); expect(out.is).toBeNull(); expect(did).toEqual([A, B]); expect(doing).toEqual(['speaking', 'idle']); expect(sent).toBe(0); });
  it('stops at once for someone who wants something, and gives back what they said', async () => {
    words = ['Stop.']; const out = told(only('Stop.'), A, B); await settle(); await pass(5.5, { at: 3.5, sound: talk(0.7, -20, 41) });
    expect(out.is).toBe('Stop.'); expect(did.indexOf('lower')).toBeGreaterThan(-1); expect(did.at(-1)).toBe('hush'); expect(it_.interrupted).toBe(B); expect(it_.doing).toBe('idle');
  });
  it('waits while they talk, and goes on from the start of the sentence when it was not for Scry', async () => {
    words = ['Good morning, Peter, how are you?']; const heard: string[] = [], out = told((s) => { heard.push(s); return false; }, A, B); await pass(5, { at: 3.4, sound: talk(2.2, -20, 42) });
    expect(did).toContain('hold'); expect(out.is).toBeUndefined(); expect(it_.doing).toBe('listening'); await pass(7, { at: -1.6, sound: talk(2.2, -20, 42) }); expect(heard).toEqual(['Good morning, Peter, how are you?']); expect(did).toContain('again'); expect(out.is).toBeNull();
  });
  it('says that there is no voice, instead of going on in silence', async () => { mute = true; const out = it_.tell([A], () => true).finally(() => { mute = false; }); await expect(out).rejects.toThrow('no voice'); expect(it_.doing).toBe('idle'); });
  it('does not listen to itself', async () => {
    echoes = 0.16; words = Array(9).fill('and it carries'); const asked: string[] = [], out = told((s, how) => { if (how.knew || !how.brief) asked.push(s); return false; }, A, B, A.replace('Warm', 'Cold'), B.replace('Heavy', 'Large')); await pass(14);
    expect(out.is).toBeNull(); expect(asked).toEqual([]); expect(did.filter((d) => d === 'hold')).toEqual([]);
  });
  it('hears someone over its own voice', async () => {
    echoes = 0.12; words = ['Say that again.', 'Say that again.', 'Say that again.']; const out = told((s) => s === 'Say that again.', A, B, A.replace('Warm', 'Cold')); await pass(9, { at: 6.6, sound: talk(1.1, -19, 43) }); expect(out.is).toBe('Say that again.');
  });
  it('goes on without words that do not come', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try { words = [new Promise<string>(() => {})]; const out = told(() => true, A, B); await pass(6.4, { at: 3.4, sound: talk(1.8, -20, 44) }); expect(held).toBe(true); await vi.advanceTimersByTimeAsync(5100); await pass(4); expect(did).toContain('again'); expect(out.is).toBeNull(); } finally { vi.useRealTimers(); }
  });
  it('takes a button on a headset for the same words said out loud', async () => { const out = told(only('skip'), A, B); await pass(1); it_.hears('skip'); await settle(); expect(out.is).toBe('skip'); expect(sent).toBe(0); it_.hears('repeat'); const next = told(only('repeat'), A); await settle(); expect(next.is).toBe('repeat'); });
});

describe('a pause', () => {
  it('lets the microphone go, and goes on from the start of the sentence', async () => {
    const out = told(() => true, A, B); await pass(4); void it_.pause(); await settle(); expect([held, open, it_.doing]).toEqual([true, 0, 'paused']); await it_.resume(); expect([held, open, it_.doing]).toEqual([false, 1, 'speaking']); expect(did.at(-1)).toBe('again'); await pass(3.4); expect(out.is).toBeNull();
  });
  it('ends listening without an answer, so that it is asked again', async () => { let said: string | null | undefined; void it_.hear({ wait: 14_000 }).then((s) => { said = s; }); await pass(1); void it_.pause(); await settle(); expect(said).toBeNull(); expect(open).toBe(0); });
  it('is asked for when something takes the microphone', async () => { told(() => true, A); await pass(1); lose(); expect(taken).toBe(1); });
});

describe('listening', () => {
  const hear = (o: Partial<Parameters<InstanceType<typeof Together>['hear']>[0]> = {}) => { const out: { is?: string | null } = {}; void it_.hear({ wait: 5000, ...o }).then((s) => { out.is = s; }); return out; };
  it('gives what they said', async () => { words = ['Air heated by lightning.']; const out = hear(); await pass(5, { at: 1, sound: talk(1.6, -22, 45) }); expect(out.is).toBe('Air heated by lightning.'); expect(doing).toContain('listening'); });
  it('gives nothing when nobody speaks', async () => { const out = hear(); await pass(4.8); expect(out.is).toBeUndefined(); await pass(0.6); expect(out.is).toBe(''); expect(sent).toBe(0); });
  it('ends as soon as nothing they could add would change it', async () => { words = ['Kilo.']; const out = hear({ enough: (s) => s === 'Kilo.' }); await pass(2.3, { at: 1, sound: talk(0.6, -22, 46) }); expect(out.is).toBe('Kilo.'); });
  it('forgets a word on the way to a thought', async () => { words = ['Let me think.', 'The hail.']; const out = hear({ wait: 9000, aside: (s) => s === 'Let me think.' }); await pass(8, { at: 0.8, sound: talk(0.8, -22, 47) }, { at: 4.6, sound: talk(0.8, -22, 48) }); expect(out.is).toBe('The hail.'); });
  it('is over once the walk is over', async () => { it_.close(); expect(await it_.hear({ wait: 1000 })).toBeNull(); expect(await it_.tell([A], () => true)).toBeNull(); expect(open).toBe(0); });
});

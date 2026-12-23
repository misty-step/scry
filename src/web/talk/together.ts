/**
 * Scry's voice and the microphone at the same time, for as long as a walk lasts. Whoever talks over the voice is heard from their
 * first word, and Scry does not mistake its own voice for someone else's.
 */
import { plain } from '../../shared/judge';
import type { Line } from './by-ear';
import { openEar, type Ear } from './ear';
import { Echo } from './echo';
import { listen, type Turn } from './listen';
import { sentences } from './sentences';
import { goOn, hold, hush, lower, noVoice, onTaken, prepare, reading, refusal, say, sounds, speakerLevel, through, type Piece } from './speaker';
import { RATE, Voice } from './voice';

export type Doing = 'idle' | 'speaking' | 'listening' | 'reading' | 'paused';
export type Lines = Iterable<Line | { rest: number }> | AsyncIterable<Line | { rest: number }>;
export interface Heeding {
  /** Words likely to come up. */ about?: string;
  /** Nothing they could add would change it, so there is no need to wait and see whether they do. */ enough?(said: string): boolean;
}
/** Whether these words, said while Scry was talking, are for Scry. `knew`: they had heard nearly all of it, and meant to talk. `brief`: it was over in a moment, so it may have been misheard. */
export type Takes = (said: string, how: { knew: boolean; brief: boolean }) => boolean;
export interface Listening extends Heeding { /** Milliseconds to wait for a first word. */ wait: number; /** Quiet that means they are done. */ pause?: number; /** Words that are not an answer yet. */ aside?(said: string): boolean }

/** How far a sound must stand out to be someone talking over Scry, in decibels. */
const OVER = 14, MOST = 22;
/** Someone who has talked for this many milliseconds means it: the voice waits altogether instead of murmuring on. Less than the other is a scrap. */
const MEANT = 440, BRIEF = 220;
/** Where its own voice comes back, this much must be someone else's before the voice gives way. After this much quiet it speaks up again, while it finds out what was said. */
const SURE = 120, AGAIN = 320;
/** For its first words, nobody knows yet how much comes back: the browser is still learning to take it away, and Scry how long it takes. */
const FIRST = 2500, SURER = 600;
/** How long the words of someone who talked over Scry may take to come, in milliseconds, before it goes on without them. */
const STUCK = 5000;
/** "Your turn": one soft note, like a glass touched with a fingernail. How high, how loud, how long. It is known exactly, so it can be told from a voice, however loud it comes back. */
const NOTE = [[660, 0.07, 0.22], [1320, 0.018, 0.12]] as const, RINGS = 700;
/** What is heard this soon after Scry's last word may be that word, still on its way through a car's loudspeaker. */
const TAIL = 0.45;

export class Together {
  doing: Doing = 'idle';
  private ear: Ear | null = null; private closed = false;
  /** Listens for a person while Scry speaks. It keeps what it knows of the street from one sentence to the next. */
  private guard = new Voice({ need: OVER }); private echo = new Echo(); private recent: Float32Array[] = [];
  /** What talks over Scry now: how many milliseconds of it are not its own voice, whether it speaks more quietly or waits because of it, and whether it began among its first words. */
  private theirs = 0; private low = false; private meant = false; private telling = false; private first = FIRST; private young = false; private slow?: ReturnType<typeof setTimeout>;
  private turn: Turn | null = null; private seen: ((turn: Turn) => void) | null = null; private put: ((said: string) => void) | null = null;
  private running: Promise<void> = Promise.resolve(); private go: () => void = () => {}; private paused = false; private early = ''; private heeding: Heeding = {};
  /** What has just been read out, to know its own words by, and whether there is more to come. */
  private spoken: string[] = []; private more = false;
  /** The sentence they talked over: what "why is that?" is about. */
  interrupted = '';
  constructor(private tell_: { doing(d: Doing): void; /** Something took the microphone or the sound: a call, a headset, another app. */ taken(): void }) {}
  private is(d: Doing) { if (this.paused && d !== 'paused') return; if (d !== this.doing) { this.doing = d; this.tell_.doing(d); } }

  /** Open the microphone. From a tap the first time. */
  async open(): Promise<void> {
    const ear = await openEar({ beside: true, lost: () => { if (this.ear === ear) { this.ear = null; this.tell_.taken(); } } });
    if (this.closed) return ear.close(); this.ear = ear; this.first = FIRST; onTaken(() => { if (!this.paused && !this.closed) this.tell_.taken(); }); ear.on((samples) => this.heard(samples));
  }
  close() { this.closed = true; onTaken(null); hush(); this.turn?.drop(); this.put?.(''); this.ear?.close(); this.ear = null; this.go(); this.is('idle'); }

  /** Stop where it is, and let the microphone go. Resolves when they go on. */
  pause(): Promise<void> { if (!this.paused && !this.closed) this.halt(); return this.running; }
  private halt() { this.running = new Promise((r) => { this.go = r; }); this.is('paused'); this.paused = true; hold(); this.turn?.drop(); this.ear?.close(); this.ear = null; }
  /** Go on from the beginning of the sentence it stopped in, or by asking again. */
  async resume(): Promise<void> { if (!this.paused || this.closed) return; if (!this.ear) await this.open(); if (!this.paused || this.closed) return; this.paused = false; this.guard.again(); this.recent = []; this.is('speaking'); goOn(true); this.go(); }

  /** As if they had said it: a button on a headset, a key. Kept for a moment when nothing is being said or heard. */
  hears(said: string) { if (this.put) this.put(said); else this.early = said; }
  private get kept() { const said = this.early; this.early = ''; return said; }
  /** They say they are done answering. False when they had not begun. */
  done(): boolean { if (this.doing !== 'listening' || !this.turn?.begun) return false; this.turn.done(); return true; }

  /**
   * Read this out. If someone talks over it and `takes` what they said, it stops there and gives back their words; anything else, and it
   * goes on. null when it was heard to the end.
   */
  async tell(lines: Lines, takes: Takes, heeding: Heeding = {}): Promise<string | null> {
    await this.running; if (this.closed) return null; const early = this.kept; if (early && takes(early, { knew: true, brief: false })) return early;
    this.is('speaking'); this.telling = true; this.heeding = heeding; this.guard.again(); this.guard.need = Math.max(OVER, this.guard.need - 0.5); this.recent = [];
    let over = false; const asked = new Promise<string>((r) => { this.put = r; }), spoken = say(this.pieces(lines)).then((how) => { over = true; if (how === 'silent' && !this.closed) throw noVoice(); return null; }); spoken.catch(() => {});
    try {
      for (;;) {
        const it = await Promise.race([spoken, asked, new Promise<{ turn: Turn }>((r) => { this.seen = (turn) => r({ turn }); })]);
        if (it === null || typeof it === 'string') return it;
        const heard = await Promise.race([it.turn.words.catch(() => ''), asked.then((s) => ({ asked: s }))]); this.turn = null;
        if (heard && typeof heard === 'object') { it.turn.drop(); return heard.asked; }
        if (heard === null && (this.paused || this.closed)) { await this.running; if (this.closed) return null; continue; }
        const said = heard ?? '';
        // Words that are only its own count when a person said them, and when they cannot be anything but an answer.
        const brief = this.theirs < (this.young ? SURER : BRIEF), own = !!said && this.isOwn(said), knew = !brief && !own && (over || (!this.more && through() > 0.5));
        const words = said && !(own && (brief || this.young)) && [...new Set([over ? this.without(said) : said, this.without(said)])].find((s) => takes(s, { knew, brief })); this.echo.settle(!words && (!said || own || brief));
        if (words) return words; if (over) return null;
        // A voice that is not for Scry: let it be louder next time.
        if (said && !own && !brief) this.guard.need = Math.min(MOST, this.guard.need + 2);
        this.guard.again(); this.recent = []; if (this.meant) { this.is('speaking'); goOn(true); } lower(false);
      }
    } finally { clearTimeout(this.slow); this.telling = false; this.seen = null; this.put = null; this.turn = null; if (!over) hush(); this.is('idle'); }
  }
  private async *pieces(lines: Lines): AsyncGenerator<Piece> {
    this.spoken = []; this.more = true;
    for await (const line of lines) if (typeof line === 'string') for (const s of sentences(line)) { this.spoken = [...this.spoken.slice(-2), s]; yield s; } else yield line;
    this.more = false;
  }
  /** Its own words, or a scrap of them. */
  private isOwn(said: string) { const words = plain(this.spoken.join(' ')).split(' '), theirs = plain(said).split(' '); return theirs.every((w) => words.some((x) => x === w || (w.length > 3 && x.startsWith(w)))); }

  /** Scry's own words at the beginning are not theirs. */
  private without(said: string) { const parts = said.split(/(?<=[.,!?…])\s+/); while (parts.length > 1 && this.isOwn(parts[0]!)) parts.shift(); return parts.join(' '); }

  private heard(samples: Float32Array) {
    const { guard, echo } = this, now = sounds(), ms = (samples.length / RATE) * 1000; echo.hear(samples, now, !!this.turn && this.first <= 0); if (now) this.first -= ms;
    if (!this.turn) {
      if (!this.seen) return;
      this.recent.push(samples); for (let n = this.recent.reduce((sum, b) => sum + b.length, 0); n > RATE * 1.6; n -= this.recent.shift()!.length);
      guard.hear(samples); if (guard.last < 0) return;
      const before = new Float32Array(this.recent.reduce((n, b) => n + b.length, 0)); let at = 0; for (const b of this.recent) { before.set(b, at); at += b.length; }
      const seen = this.seen; this.seen = null; this.interrupted = reading() ?? this.spoken.at(-1) ?? ''; this.theirs = 0; this.low = this.meant = false; this.young = this.first > 0;
      const { about, enough } = this.heeding, turn = (this.turn = listen(this.ear!, { voice: guard, before, wait: 0, pause: 1000, about, onPart: (text) => { if (enough?.(text) || enough?.(this.without(text))) turn.done(); },
        // While its words are looked for, Scry may be standing there in silence. That cannot last.
        onState: (s) => { clearTimeout(this.slow); if (s === 'reading') this.slow = setTimeout(() => turn.drop(), STUCK); } })); seen(turn);
    }
    if (!this.telling || !this.put || this.paused) return;
    if (this.meant) { speakerLevel.current = guard.level; return; }
    const talking = guard.quiet < 60 && !echo.own; if (talking) this.theirs += ms;
    if (talking && !this.low && this.theirs >= (this.young ? SURER : echo.late === null ? 0 : SURE)) { this.low = true; lower(true); } else if (this.low && guard.quiet > AGAIN) { this.low = false; lower(false); }
    if (this.low && this.theirs > MEANT) { this.meant = true; hold(); this.is('listening'); }
  }

  /** A soft tone, then listen. '' when nobody spoke. null when it was paused, so whatever was asked has to be asked again. */
  async hear(o: Listening): Promise<string | null> {
    await this.running; if (this.closed) return null; const early = this.kept; if (early) return early; if (!this.ear) { this.tell_.taken(); await this.running; return null; }
    const voice = new Voice({ whisper: true, room: this.guard }), ear = this.ear, late = Math.max(TAIL, (this.echo.late ?? 0) / 1000 + 0.25) * RATE;
    voice.ignore(NOTE.map(([hz]) => hz), RINGS); ring(ear.context); this.is('listening');
    const theirs = (said: string) => (voice.from < late ? this.without(said) : said), asked = new Promise<string>((r) => { this.put = r; });
    const turn = (this.turn = listen(ear, { ...o, voice, aside: (s) => !!o.aside?.(theirs(s)) || (voice.last < late && this.isOwn(s)), level: speakerLevel, onState: (s) => this.is(s), onPart: (text) => { if (o.enough?.(theirs(text))) turn.done(); } }));
    try { const said = await Promise.race([turn.words, asked]); return said && theirs(said); } finally { turn.drop(); this.turn = null; this.put = null; this.is('idle'); }
  }
  /** Have these ready to be read out. */
  ready(...lines: Line[]) { return prepare(...lines.filter((l) => typeof l === 'string')); }
  refused = refusal;
}

function ring(on: AudioContext) {
  const at = on.currentTime + 0.01;
  for (const [hz, loud, long] of NOTE) {
    const note = on.createOscillator(), size = on.createGain(); note.frequency.value = hz; note.connect(size).connect(on.destination);
    size.gain.setValueAtTime(0, at); size.gain.linearRampToValueAtTime(loud, at + 0.012); size.gain.exponentialRampToValueAtTime(0.0001, at + long); note.start(at); note.stop(at + long + 0.02);
  }
}

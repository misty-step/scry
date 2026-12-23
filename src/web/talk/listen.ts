/**
 * One turn of listening: from the first word to the last, turned into text.
 * It reads what was said while it is still waiting to see whether more is coming, so the words are there almost as soon as they stop.
 */
import type { RefObject } from 'react';
import { call, Problem } from '../lib/api';
import { clip } from './clip';
import type { Ear } from './ear';
import { RATE, Voice } from './voice';

export interface Turn {
  /** What they said. '' when they said nothing, null when it was thrown away. Fails with a Problem when it could not be read. */
  words: Promise<string | null>;
  /** They have begun to speak. */
  readonly begun: boolean;
  /** They are finished: do not wait for quiet. */
  done(): void;
  /** Forget it. */
  drop(): void;
}
export interface TurnOptions {
  /** Names and terms likely to come up. */ about?: string;
  level?: RefObject<number>;
  onState?(state: 'listening' | 'reading'): void;
  /** What has been understood so far. `settled`: they seem to be done, and are heard out for `linger` more. */ onPart?(text: string, settled: boolean): void;
  /** How long to wait for a first word, in ms. */ wait?: number;
  /** How much quiet after speech means they are done. Longer where people pause between words. */ pause?: number;
  /** Once the words are known, how much longer to listen, in ms, in case they go on. */ linger?: number;
  /** Said on the way to a thought, like "um" or "let me see": forgotten, and they have not begun. */ aside?(said: string): boolean;
  /** The longest turn. */ most?: number;
  /** What was heard of it before this turn began, and the ear that heard it. */ before?: Float32Array; voice?: Voice;
  /** Turns sound into words. */ read?(samples: Float32Array, about: string): Promise<string>;
}

/** Ends in the middle of a thought: they are still looking for the next word. */
export const unfinished = (said: string) => /(?:^|[\s,.…-])(?:an?|the|and|or|but|so|because|which|if|than|as|of|into|between|called|every|very|my|your|their|its|it[’']s|that[’']s|there[’']s|they[’']re|he[’']s|she[’']s|we[’']re|u[mh]+|er+m?|hm+|let me think|let me see|hold on|hang on)[\s.,…-]*$/i.test(said) || /(?:…|\.\.\.|[-–—,])\s*$/.test(said);

/** A dropped or a stuck connection is worth one more try before anyone is troubled. */
async function read(samples: Float32Array, about: string): Promise<string> {
  const packed = await clip(samples);
  for (let n = 0; ; n++) {
    const limit = AbortSignal.timeout(Math.round(5000 + (samples.length / RATE) * 250));
    try { return (await call('hear', { ...packed, about: about.slice(0, 500) }, { signal: limit })).text.trim(); } catch (e) {
      if (!navigator.onLine || (e instanceof Problem && ['plan', 'signed_out', 'bad_input'].includes(e.code))) throw e;
      if (n) throw limit.aborted ? new Problem('slow', 'The connection is too slow.', 'Try again.') : e; await new Promise((r) => setTimeout(r, 350));
    }
  }
}

/** Quiet after which it starts reading, and how much longer to wait for someone in the middle of a thought. */
const EARLY = 500, PATIENCE = 2600;
/** A first part this long is settled at the next pause, so a long speech is not read again and again. */
const LONG = 9 * RATE;
const samplesIn = (ms: number) => (ms / 1000) * RATE;

export function listen(ear: Pick<Ear, 'on'>, o: TurnOptions = {}): Turn {
  const { about = '', wait = 15_000, pause = 1300, linger = 0, most = 90_000, level, read: turn = read } = o, voice = o.voice ?? new Voice({ whisper: true });
  const begun = voice.at - (o.before?.length ?? 0), blocks: Float32Array[] = o.before ? [o.before] : [], settled: Promise<string>[] = [], parts: string[] = [];
  let over = false, closing = false, state: 'listening' | 'reading' = 'listening', waiting = voice.at, flat = 0, from = -1;
  /** What has been read so far of what is still being said, and up to where. */
  let guess: { upTo: number; words: Promise<string>; text?: string; bad?: unknown; since?: number } | null = null;
  let resolve!: (s: string | null) => void, reject!: (e: unknown) => void;
  const words = new Promise<string | null>((yes, no) => { resolve = yes; reject = no; }); words.catch(() => {});

  const tell = (s: 'listening' | 'reading') => { if (s !== state) { state = s; o.onState?.(s); } };
  const end = (f: () => void) => { if (over) return; over = true; stop(); if (level) level.current = 0; f(); };
  const cut = (a: number, b: number) => {
    const first = Math.max(0, Math.round(a - begun)), last = Math.max(first, Math.round(b - begun)), out = new Float32Array(last - first); let at = 0;
    for (const s of blocks) { const x = Math.max(first, at), y = Math.min(last, at + s.length); if (y > x) out.set(s.subarray(x - at, y - at), x - first); at += s.length; }
    return out;
  };
  const start = () => (from < 0 ? voice.from : from), tellPart = (text = '', settled = false) => { if (text && !over) o.onPart?.([...parts, text].join(' '), settled); };
  const begin = () => {
    const it: NonNullable<typeof guess> = { upTo: voice.last, words: turn(cut(start(), voice.last + samplesIn(350)), about) }; guess = it;
    void it.words.then((t) => { it.text = t; tellPart(t); }, (e) => { it.bad = e; }).then(() => { if (guess === it) weigh(); });
  };
  /** The words are known: are they done, or in the middle of something? */
  const weigh = () => {
    const it = guess; if (over || !it) return;
    if (it.text === undefined && it.bad === undefined) { if (closing || voice.quiet >= pause) tell('reading'); return; }
    // A cough, a door, a chair: nothing was said, so go on waiting for a first word.
    if (it.text !== undefined && !settled.length && (!it.text || o.aside?.(it.text))) { if (closing) return end(() => resolve('')); guess = null; from = -1; voice.again(); waiting = voice.at; tell('listening'); return; }
    if (!closing && voice.quiet < pause + (it.text && unfinished(it.text) ? PATIENCE : 0)) return tell('listening');
    if (it.bad !== undefined) return end(() => reject(it.bad));
    if (!closing && linger) { if (it.since === undefined) { it.since = voice.at; tell('listening'); tellPart(it.text, true); } if (voice.at - it.since < samplesIn(linger)) return; }
    void Promise.all(settled).then((first) => { if (guess === it) end(() => resolve([...first, it.text].filter(Boolean).join(' '))); }, (e) => end(() => reject(e)));
  };

  const stop = ear.on((samples) => {
    if (over || closing) return;
    blocks.push(samples); voice.hear(samples); if (level) level.current = voice.level;
    if (voice.at - begun >= samplesIn(most)) return done();
    if (voice.last < 0) {
      // A switched-off microphone sends perfect silence, which no room has.
      flat = samples.some((v) => v !== 0) ? 0 : flat + samples.length;
      if (flat > samplesIn(2500)) return end(() => reject(new Problem('microphone', 'The microphone is switched off or muted.', 'Switch it on and try again.')));
      if (voice.at - waiting >= samplesIn(wait)) end(() => resolve(''));
      return;
    }
    if (guess && voice.last > guess.upTo) {
      // They went on. A long first part is settled; a short one is read again as a whole, because words are clearer in company.
      const it = guess; guess = null; tell('listening'); if (it.since !== undefined) tellPart(it.text);
      if (it.upTo - start() > LONG && it.bad === undefined) { settled.push(it.words); void it.words.then((t) => { parts.push(t); }, () => {}); from = it.upTo + samplesIn(200); }
    }
    if (!guess && voice.quiet >= EARLY) begin(); else if (voice.quiet >= pause) weigh();
  });
  function done() {
    if (over || closing) return;
    if (voice.last < 0) return end(() => resolve(''));
    closing = true; tell('reading'); if (level) level.current = 0;
    if (guess && guess.upTo >= voice.last) weigh(); else begin();
  }
  return { words, get begun() { return voice.last >= 0; }, done, drop: () => end(() => resolve(null)) };
}

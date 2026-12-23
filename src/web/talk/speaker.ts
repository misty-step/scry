/** Scry's voice. There is one for the whole app: whoever speaks last is heard, and what was being said stops. */
import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import type { Me } from '../../shared/types';
import { VOICES } from '../../shared/voices';
import { call, Problem } from '../lib/api';
import { client } from '../lib/data';
import { isTouch } from '../lib/look';
import { at } from '../lib/mount';
import { mediaUrl } from '../lib/offline';
import { shapes, SLOW } from './echo';
import { canSpeak, ownVoice, prime } from './own-voice';
import { sentences } from './sentences';

export interface Speaker {
  /** The sentence being read, exactly as it stands in the text, for whoever wants to mark it. */
  now: string | null;
  /** Read this aloud. Resolves when it is over, whether it finished or was stopped. */
  say(text: string, o?: SayOptions): Promise<void>;
  stop(): void;
  /** Kept at how loud the voice is, 0 to 1, many times a second. For a Picture. */
  level: RefObject<number>;
}
/** Words to read, a recording to play as it is, or a rest in milliseconds. */
export type Piece = string | { sound: string } | { rest: number };
export interface SayOptions { /** One of VOICES, to hear what it is like. Otherwise the one they chose. */ voice?: string }

interface Passage { live: boolean; stop(): void; over: Promise<void>; /** Waits while it is held. */ held: Promise<void> | null; go?(): void; /** Its sound is in the player. */ playing?: boolean }
interface Recording { url: string; /** The same on the server, for a phone that will not play from memory. */ from: string; /** How loud it is, 0 to 255, and what it sounds like, fifty times a second. */ loud: Uint8Array | null; shapes: Float32Array[] }

let passage: Passage | null = null, sounding: Recording | null = null, sentence: string | null = null, taken: (() => void) | null = null;
const level: RefObject<number> = { current: 0 }, watchers = new Set<() => void>();
const tell = (s: string | null) => { if (s !== sentence) { sentence = s; for (const f of watchers) f(); } };
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const prefs = () => client.getQueryData<Me>(['me', {}])?.prefs;

// ── The one player ───────────────────────────────────────────────────────────

let audio: HTMLAudioElement | undefined, volume = 1, fading = 0;
const player = () => (audio ??= Object.assign(new Audio(), { preload: 'auto' }));
const SILENCE = 'data:audio/wav;base64,UklGRkQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';
/** An iPhone plays sound only through something that a tap once started. The first tap anywhere starts this, muted, so nobody's music stops. */
if (typeof window !== 'undefined') window.addEventListener('click', () => { const a = player(); if (passage) return; a.muted = true; a.src = SILENCE; a.play().then(() => { if (a.src === SILENCE) a.pause(); }, () => {}); }, { capture: true, once: true });
/** Volume cannot be changed on an iPhone. There a voice is held instead of lowered. */
let quietens: boolean | undefined;
const canLower = () => { const a = player(); if (quietens === undefined) { a.volume = 0.5; quietens = a.volume === 0.5; a.volume = 1; } return quietens; };
function fade(to: number, ms: number): Promise<void> {
  const a = player(), from = a.volume, began = performance.now(), n = ++fading; volume = to;
  if (!canLower() || a.paused) { a.volume = to; return Promise.resolve(); }
  return new Promise((done) => { const step = () => { if (n !== fading) return done(); const p = Math.min(1, (performance.now() - began) / ms); a.volume = from + (to - from) * p; if (p < 1) setTimeout(step, 12); else done(); }; step(); });
}

// ── Recordings ───────────────────────────────────────────────────────────────

const kept = new Map<string, Promise<Recording | null>>(); let downUntil = 0, wanted: Promise<unknown> = Promise.resolve(), refused: Problem | null = null;
/** Set while the plan does not pay for Scry's voice. Trying again will not change that. */
export const refusal = () => refused;
/** What to tell someone who hears nothing. */
export const noVoice = () => refused ?? new Problem('voice', 'Scry can’t speak right now.', 'Try again in a moment.');
/** A recording of one sentence, or null when there cannot be one now. Made once, kept while the app is open. */
function record(text: string, voice = prefs()?.voice): Promise<Recording | null> {
  const known = VOICES.some((v) => v.id === voice) ? voice : undefined, key = `${known}\n${text}`, had = kept.get(key);
  if (had) { kept.delete(key); kept.set(key, had); return had; }
  const made = (async () => {
    if (!navigator.onLine || Date.now() < downUntil) return null;
    try {
      // With a voice of its own behind it, the device does not wait long. Without one, a late voice is better than none.
      const signal = AbortSignal.timeout(canSpeak() ? 7000 : 25_000), { url } = await call('say', { text, ...(known ? { voice: known } : {}) }, { signal }), r = await fetch(at(url), { signal });
      if (!r.ok) throw new Error('no recording');
      refused = null; return await recordingOf(r, new URL(at(url), location.origin).href);
    } catch (e) { refused = e instanceof Problem && e.code === 'plan' ? e : null; if (canSpeak()) downUntil = Date.now() + 15_000; return null; }
  })();
  kept.set(key, made); void made.then((it) => { if (!it) kept.delete(key); });
  if (kept.size > 90) { const [old, gone] = kept.entries().next().value!; kept.delete(old); void gone.then((it) => { if (it && player().src !== it.url) URL.revokeObjectURL(it.url); }); }
  return made;
}
async function recordingOf(r: Response, from: string): Promise<Recording> {
  const sound = await r.arrayBuffer(), it: Recording = { url: URL.createObjectURL(new Blob([sound], { type: r.headers.get('content-type') ?? 'audio/mpeg' })), from, loud: null, shapes: [] };
  void study(sound).then((known) => Object.assign(it, known), () => {}); return it;
}
/** A recording that belongs to a question. Without it there is only silence. */
const brought = async (src: string): Promise<Recording | null> => { try { const url = await mediaUrl(src), r = await fetch(url, { signal: AbortSignal.timeout(7000) }); return r.ok ? await recordingOf(r, url) : null; } catch { return null; } };
/** Have the beginning of each of these ready, one after another, so that they start at once. What is needed now comes first. */
export const prepare = async (...texts: string[]) => { for (const text of texts) { const [first] = sentences(text); if (!first) continue; await wait(30); await wanted; if (!(await record(first))) return; } };

async function study(sound: ArrayBuffer): Promise<Pick<Recording, 'loud' | 'shapes'>> {
  const heard = (await new OfflineAudioContext(1, 1, SLOW).decodeAudioData(sound)).getChannelData(0), n = SLOW / 50, loud = new Uint8Array(Math.ceil(heard.length / n));
  for (let i = 0; i < loud.length; i++) { let sum = 0; for (let j = i * n; j < Math.min(heard.length, (i + 1) * n); j++) sum += heard[j]! ** 2; loud[i] = 255 * Math.max(0, Math.min(1, (10 * Math.log10(sum / n + 1e-9) + 42) / 30)); }
  return { loud, shapes: shapes(heard) };
}

// ── Speaking ─────────────────────────────────────────────────────────────────

/** Read something aloud, stopping whatever was being read: a text, or sentences as they come. Resolves when it is over. 'silent': there is no voice to be had. */
export async function say(text: string | AsyncIterable<Piece>, o: SayOptions = {}): Promise<'heard' | 'stopped' | 'silent'> {
  hush(); prime();
  let stop!: () => void; const over = new Promise<void>((r) => { stop = r; }), it: Passage = { live: true, over, held: null, stop() { if (!it.live) return; it.live = false; it.go?.(); stop(); } };
  passage = it; volume = 1; const pieces = (typeof text === 'string' ? each(sentences(text)) : text)[Symbol.asyncIterator]() as AsyncIterator<Piece>, orStop = <T>(p: Promise<T>) => Promise.race([p, over.then(() => null)]);
  // The next sentence is recorded while this one is read, so there is no gap between them.
  let own = false, heard = false, spoken = false; const pull = () => pieces.next().then(({ done, value }) => { if (done) return null; const piece = value as Piece; return { piece, sound: typeof piece === 'string' ? (own ? null : record(piece, o.voice)) : 'sound' in piece ? brought(piece.sound) : null }; }); let coming = pull();
  while (it.live) {
    const next = await orStop(coming); if (!next) break;
    const { piece } = next, words = typeof piece === 'string' ? piece : null;
    if (typeof piece !== 'string' && 'rest' in piece) { coming = pull(); await orStop(wait(piece.rest)); continue; }
    const sound = words !== null && own ? null : await orStop((wanted = Promise.resolve(next.sound)) as Promise<Recording | null>);
    if (it.held) await it.held; if (!it.live) break;
    // A voice that changes halfway is worse than a plain one, so once it has failed the device reads the rest.
    if (!sound && words !== null) own = true; coming = pull(); if (heard) await orStop(wait(140)); if (words !== null) { spoken = true; tell(words); }
    const played = !!sound && ((await play(sound.url, sound, it)) || (it.live && (await play(sound.from, sound, it))));
    if (played) heard = true; else if (it.live && words !== null) { own = true; if (!(await speakOwn(words, it))) break; heard = true; }
  }
  void pieces.return?.(undefined);
  if (passage === it) { passage = null; tell(null); level.current = 0; }
  const how = !it.live ? 'stopped' : heard || !spoken ? 'heard' : 'silent'; it.live = false; stop(); return how;
}
async function* each(list: string[]) { yield* list; }

async function play(url: string, sound: Recording, it: Passage): Promise<boolean> {
  const a = player(); fading++; it.playing = true; sounding = sound;
  let end!: (ok: boolean) => void; const ended = new Promise<boolean>((done) => {
    let was = -1; end = (ok) => { clearInterval(watch); it.playing = false; a.onended = a.onerror = a.onpause = null; done(ok); };
    // Stuck for three seconds without anyone asking for it.
    const watch = setInterval(() => { if (!it.held && a.currentTime === was) end(false); was = a.currentTime; }, 3000);
    a.onended = () => end(true); a.onerror = () => end(false);
    // Something else took the sound: a call, or another app.
    a.onpause = () => { if (!a.ended && !it.held && it.live) { if (taken) taken(); else it.stop(); } };
    void it.over.then(() => end(true));
  });
  a.muted = false; a.src = url; a.volume = volume; a.defaultPlaybackRate = a.playbackRate = prefs()?.rate || 1; a.preservesPitch = true;
  try { await a.play(); } catch { if (it.live && !it.held) end(false); }
  const draw = () => { if (!it.live || a.src !== url) return; if (!it.held) level.current = a.paused ? 0 : ((sound.loud?.[Math.floor(a.currentTime * 50)] ?? 110) / 255) * Math.max(0.3, volume); requestAnimationFrame(draw); }; draw();
  return ended;
}
async function speakOwn(piece: string, it: Passage): Promise<boolean> {
  for (;;) {
    let cut!: () => void; const pause = new Promise<void>((r) => { cut = r; }), ended = ownVoice(piece, prefs()?.rate || 1, Promise.race([it.over, pause]), () => { level.current = 0.75; setTimeout(() => { level.current *= 0.4; }, 110); });
    ownPause = cut; const ok = await ended; ownPause = null;
    if (!it.held) return ok; await it.held; if (!it.live) return true;
  }
}
let ownPause: (() => void) | null = null;

/** Stop speaking. */
export function hush() {
  const it = passage; if (!it) return; passage = null; it.stop(); tell(null); level.current = 0;
  const a = player(), sound = a.src; if (!canLower()) a.pause(); else void fade(0, 110).then(() => { if (a.src === sound) a.pause(); });
}
/** Wait in the middle of what is being said, and go on later: from the same place, or from the start of the sentence. */
export function hold() { const it = passage; if (!it || it.held) return; it.held = new Promise((r) => { it.go = r; }); player().pause(); ownPause?.(); level.current = 0; }
export function goOn(again = false) { const it = passage; if (!it?.held) return; it.held = null; it.go?.(); if (!it.playing) return; const a = player(); if (again) a.currentTime = 0; void a.play().catch(() => it.stop()); }
/** Speak under someone who may have begun to talk, until it is clear whether they did. */
export function lower(on: boolean) { if (!passage) return; if (canLower() && !ownPause) void fade(on ? 0.16 : 1, on ? 60 : 220); else if (on) hold(); else goOn(); }
/** While hands-free runs, a call pauses it instead of ending what was being said. */
export const onTaken = (f: (() => void) | null) => { taken = f; };
/** How much of the sentence being read has been heard, 0 to 1. */
export const through = () => { const a = player(); return passage?.playing && a.duration > 0 ? a.currentTime / a.duration : 1; };
/** The sentence being read. */
export const reading = () => sentence;
/** What is coming out of the loudspeaker at this moment, to know it by when it comes back. null: nothing, or a voice that is the device's own. */
export const sounds = () => { const a = player(); return passage?.playing && !a.paused ? (sounding?.shapes[Math.floor(a.currentTime * 50)] ?? null) : null; };
export { level as speakerLevel };

if (typeof document !== 'undefined') {
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') hush(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && isTouch() && !taken) hush(); });
}

export function useSpeaker(): Speaker {
  const now = useSyncExternalStore((f) => { watchers.add(f); return () => { watchers.delete(f); }; }, () => sentence), mine = useRef<Passage>(null);
  const it = useRef<Omit<Speaker, 'now'>>(null); it.current ??= { say: async (text, o) => { const done = say(text, o); mine.current = passage; await done; }, stop: hush, level };
  // Nobody wants to be read to about a screen they have left.
  useEffect(() => () => { if (mine.current && mine.current === passage) hush(); }, []);
  return { now, ...it.current };
}

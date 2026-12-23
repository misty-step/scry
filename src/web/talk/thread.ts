/** A conversation with Scry: what was said, what it answers, what it changes. Nothing is drawn here. */
import { useSyncExternalStore } from 'react';
import type { Asked, Did, Me, Said } from '../../shared/types';
import { call, Problem, send } from '../lib/api';
import { client, tellProblem } from '../lib/data';
import { arriving } from './sentences';
import { hush, noVoice, say } from './speaker';

/** What a conversation is about. Scry sees the same thing the person does. */
export interface About { topic?: string; idea?: string; question?: string; answer?: string }
export type Shown = { kind: 'idea' | 'topic'; id: string };
export type Bit = { words: string } | { did: Did; undone?: boolean } | { show: Shown }
  | { /** The idea a different explanation is being made for. */ help: string; /** The lessons it had before. */ had: string[]; seen?: boolean };
/** One thing said, and everything that came back. */
export interface Exchange { key: number; message: Message; bits: Bit[]; /** What it is busy with, in plain words. */ doing: string; over: boolean; problem: string; /** Only a look at their plan helps, not trying again. */ spent?: boolean; /** Being read aloud. */ aloud: boolean }
export interface Message { say: string; /** IDs of what is attached, and what they are called. */ files?: string[]; names?: string[]; about?: About; /** They spoke, so it speaks back. */ spoken?: boolean; /** They want an answer, not something new to learn. */ talk?: boolean; /** What Scry has to know to understand it, and they did not say. */ aside?: string }

/** Something new will be learned: what they said, the topic it becomes, and how to take it back. */
export interface Added { say: string; topic: string; did: Did }

/** A connection that has been silent for this long is not coming back. */
const DEAD = 40_000;
/** What `ask` says, as it says it. */
async function* said(asked: Asked, signal: AbortSignal): AsyncGenerator<Said> {
  const line = new AbortController(), cut = () => line.abort(); let timer: ReturnType<typeof setTimeout> | undefined, rest = ''; const alive = () => { clearTimeout(timer); timer = setTimeout(cut, DEAD); };
  signal.addEventListener('abort', cut); alive();
  try {
    const r = await send('api/v2/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(asked), signal: line.signal }), reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { done, value } = await reader.read(), lines = (rest + (value ?? '')).split('\n'); alive(); rest = done ? '' : lines.pop()!;
      for (const l of lines) if (l.trim()) yield JSON.parse(l) as Said;
      if (done) return;
    }
  } finally { clearTimeout(timer); signal.removeEventListener('abort', cut); }
}

async function* only(words: string) { yield words; }
/** The plan does not pay for this any more. In the middle of a reply the server only says so in words. */
export const spent = (e: unknown) => e instanceof Problem && (e.code === 'plan' || (e.code === 'model' && /\b(?:allowance|plan)\b/.test(e.message)));
/** What went wrong, beside a button that says what to do about it. */
const wrong = (e: unknown): Pick<Exchange, 'problem' | 'spent'> => { const p = e instanceof Problem ? e : new Problem('broken', 'The connection was lost partway.'); return { problem: [p.message, p.fix].filter(Boolean).join(' ').replace(/\s*Try again\.$/, ''), spent: spent(p) }; };

/** After this long a new message begins a new conversation. Sooner, they may well be going on with it: they asked, walked to the station, and thought of the next question. */
const STALE = 3 * 3600_000;
let keys = 0;

export class Thread {
  list: Exchange[] = [];
  /** On screen. Closing it does not end the conversation: what is said next still follows on. */
  open = false;
  private id?: string; private last = 0; private going?: AbortController; private running: Promise<void> = Promise.resolve(); private version = 0; private watchers = new Set<() => void>();
  watch = (f: () => void) => { this.watchers.add(f); return () => { this.watchers.delete(f); }; };
  state = () => this.version;
  private tell() { this.version++; for (const f of this.watchers) f(); }

  /** Say something. Resolves as soon as it is clear what became of it: with the topic when something new will be learned, otherwise once a reply begins. Fails if nothing came of it. */
  send(m: Message, /** Reads the reply aloud when they spoke. */ speak: (reply: AsyncIterable<string>) => Promise<unknown> = say, now = false): Promise<{ added?: Added }> {
    this.stop(); this.wake(); this.last = Date.now();
    const it: Exchange = { key: ++keys, message: m, bits: [], doing: '', over: false, problem: '', aloud: false }, going = (this.going = new AbortController()), before: Did[] = [];
    let topic = '', shown = false, voice: ReturnType<typeof arriving> | null = null;
    return new Promise((settled, failed) => {
      const show = () => { if (shown) return; shown = true; it.bits.push(...before.map((did) => ({ did }))); this.list = [...this.list, it]; this.open = true; settled({}); };
      const aloud = (words: string) => { if (!m.spoken || going.signal.aborted) return; if (!voice) { voice = arriving(); it.aloud = true; void speak(voice).then(() => { it.aloud = false; this.tell(); }); } voice.add(words); };
      if (now) { it.doing = 'Thinking'; show(); this.tell(); }
      this.running = (async () => {
        try {
          for await (const s of said({ say: m.aside ? `${m.say}\n\n(${m.aside})` : m.say, files: m.files ?? [], thread: this.id, about: m.about ?? {}, ...(m.talk ? { talk: true } : {}) }, going.signal)) {
            if ('thread' in s) this.id = s.thread;
            else if ('doing' in s) { show(); it.doing = s.doing; }
            else if ('say' in s) {
              // "Done." is for ears: on screen the line above it has just said what was done.
              show(); it.doing = ''; const end = it.bits.at(-1); if (end && 'words' in end) end.words += s.say; else if (s.say !== 'Done.' || !end || !('did' in end)) it.bits.push({ words: s.say.trimStart() }); aloud(s.say);
            }
            else if ('did' in s) { it.doing = ''; if (shown) it.bits.push({ did: s.did }); else before.push(s.did); void client.invalidateQueries(); }
            else if ('show' in s) { if (!shown && s.show.kind === 'topic' && before.length) topic = s.show.id; else { show(); it.bits.push({ show: s.show }); } }
            else if ('problem' in s) { const p = new Problem('model', s.problem); if (!shown) throw p; Object.assign(it, wrong(p)); }
            this.last = Date.now(); this.tell();
          }
          // Something to learn was simply added: it takes shape in the library, and there is nothing to talk about.
          if (!shown && topic) { if (m.spoken) void speak(only(before[0]!.say)); settled({ added: { say: m.say, topic, did: before[0]! } }); return; }
          show();
        } catch (e) {
          if (going.signal.aborted) { settled({}); if (!shown) return; } else if (!shown) return failed(e); else Object.assign(it, wrong(e));
        } finally { voice?.end(); if (this.going === going) this.going = undefined; }
        it.doing = ''; it.over = true; this.tell();
      })();
    });
  }
  /** Ask what is plainly a question. It is on screen at once, and so is whatever goes wrong with it. */
  ask(m: Message) { void this.send(m, say, true); }
  /** The same thing again, in place of the exchange that failed. */
  again(it: Exchange) { this.list = this.list.filter((x) => x !== it); this.ask(it.message); }
  /** Show that something could not be said, with a way to try again. */
  failed(message: Message, e: unknown) { this.add({ message, bits: [], ...wrong(e) }); }
  async undo(bit: Extract<Bit, { did: Did }>) { bit.undone = true; this.tell(); try { await call('undo', { event: bit.did.event }); void client.invalidateQueries(); } catch (e) { bit.undone = false; this.tell(); tellProblem(e); } }
  async read(it: Exchange) { it.aloud = true; this.tell(); const how = await say(it.bits.flatMap((b) => ('words' in b ? [b.words] : [])).join('\n\n')); it.aloud = false; this.tell(); if (how === 'silent') tellProblem(noVoice()); }
  /** Resolves when nothing more is coming. */
  settled() { return this.running; }
  /** Forget a conversation that ended long ago. */
  wake() { if (this.last && Date.now() - this.last > STALE) { this.id = undefined; this.list = []; this.open = false; this.last = 0; this.tell(); } }
  /** Stop listening to a reply. A change that was begun is still finished. */
  stop() { this.going?.abort(); this.going = undefined; this.quiet(); }
  /** Stop reading it aloud. */
  quiet() { if (this.list.some((it) => it.aloud)) hush(); }
  close() { this.stop(); this.open = false; this.tell(); }
  /** Add an exchange that did not come from `ask`. */
  add(it: Pick<Exchange, 'message' | 'bits'> & Partial<Exchange>): Exchange { const added = { problem: '', ...it, key: ++keys, doing: '', over: true, aloud: false }; this.last = Date.now(); this.list = [...this.list, added]; this.open = true; this.tell(); return added; }
  /** What was promised in an exchange did not come about. */
  fail(it: Exchange, e: unknown) { it.bits = []; Object.assign(it, wrong(e)); this.tell(); }
}

const threads = new Map<string, Thread>();
/** One person's conversation about one thing. It outlives the screen it is on, so going away and coming back loses nothing. */
export function threadFor(about?: About): Thread {
  const of = (id = '') => `${client.getQueryData<Me>(['me', {}])?.email} ${id}`, key = of(about?.answer ?? about?.question ?? about?.idea ?? about?.topic); let t = threads.get(key);
  // An answer gets its ID a moment after it was given. What was asked about it meanwhile belongs to it.
  if (!t && about?.answer) { const early = threads.get(of(about.question)); if (early) { threads.delete(of(about.question)); t = early; } }
  if (threads.get(key) !== t || !t) threads.set(key, (t ??= new Thread())); return t;
}
export function useThread(about?: About): Thread { const t = threadFor(about); useSyncExternalStore(t.watch, t.state); return t; }

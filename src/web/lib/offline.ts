/**
 * Studying without a connection. Two things are kept on this device, for each person apart:
 * what was done here until the server has it, and what comes next with its pictures, enough for a session on a plane.
 */
import { useSyncExternalStore } from 'react';
import type { Step } from '../../shared/types';
import { grains } from '../grains/load';
import { filesOf } from '../lesson/files';
import { memoryShelf, Outbox, type Entry, type Errand } from '../study/outbox';
import type { Done, Pack } from '../study/plan';
import { call, now, who, type In } from './api';
import { at } from './mount';
import world from '../study/place/world.bin?url';

// ── A small shelf in the browser ─────────────────────────────────────────────

let opened: Promise<IDBDatabase> | undefined;
const db = () => (opened ??= new Promise((yes, no) => {
  const r = indexedDB.open('scry-study', 1); r.onupgradeneeded = () => { r.result.createObjectStore('outbox', { keyPath: 'key' }); r.result.createObjectStore('pack', { keyPath: 'who' }); };
  r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opened = undefined; }; yes(r.result); }; r.onerror = () => no(r.error ?? new Error('indexedDB'));
}));
async function on<T>(store: 'outbox' | 'pack', mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const t = (await db()).transaction(store, mode); let r: IDBRequest<T> | void; const done = new Promise<void>((yes, no) => { t.oncomplete = () => yes(); t.onerror = t.onabort = () => no(t.error); });
  r = work(t.objectStore(store)); await done; return r ? r.result : undefined;
}
/** A browser that refuses to keep anything still works: it only forgets when it is closed. */
const spare = memoryShelf(), quietly = async <T>(work: () => Promise<T>, otherwise: () => Promise<T>) => { try { return await work(); } catch { return otherwise(); } };
const shelf = {
  all: () => quietly<Entry[]>(async () => (await on<Entry[]>('outbox', 'readonly', (s) => s.getAll())) ?? [], spare.all),
  put: (e: Entry) => quietly<void>(async () => { await on('outbox', 'readwrite', (s) => s.put(e)); }, () => spare.put(e)),
  drop: (key: string) => quietly<void>(async () => { await on('outbox', 'readwrite', (s) => s.delete(key)); }, () => spare.drop(key)),
};

// ── What was done here ───────────────────────────────────────────────────────

/** Survives the page being closed the moment after answering. A drawing is too big for that and waits for the next visit. */
const send = (op: Errand, input: Record<string, unknown>, signal: AbortSignal) => call(op, input as In<Errand>, { signal, keepalive: JSON.stringify(input).length < 50_000 });
export const outbox = new Outbox({ shelf, now, who, send });
addEventListener('online', () => outbox.nudge()); document.addEventListener('visibilitychange', () => { if (!document.hidden) outbox.nudge(); });
/** Answers on this device that nobody has read yet. */
export const useWaiting = () => useSyncExternalStore(outbox.subscribe, outbox.waiting);
const watchLine = (f: () => void) => { addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f); }; };
export const useOnline = () => useSyncExternalStore(watchLine, () => navigator.onLine);

// ── What comes next ──────────────────────────────────────────────────────────

let latest: (Pack & { who: string }) | null = null, writing = 0;
const save = () => { clearTimeout(writing); writing = window.setTimeout(() => { if (latest) void quietly<unknown>(() => on('pack', 'readwrite', (s) => s.put(latest!)), async () => {}); }, 250); };
export const pack = {
  async read(): Promise<Pack | null> { const me = who(); if (latest?.who === me) return latest; return (latest = (await on<Pack & { who: string }>('pack', 'readonly', (s) => s.get(me)).catch(() => undefined)) ?? null); },
  keep(p: Pack) { latest = { ...p, who: who() }; save(); void gather(p.steps); },
  did(d: Done) { if (!latest || latest.who !== who()) return; latest = { ...latest, done: [...latest.done.filter((x) => x.key !== d.key), d] }; save(); },
};
/** Signing out leaves nothing of theirs behind. */
export const forgetStudy = () => { latest = null; void quietly<unknown>(() => Promise.all([on('pack', 'readwrite', (s) => s.clear()), on('outbox', 'readwrite', (s) => s.clear())]), async () => {}); };

const MEDIA = 'scry-study-media', idle = () => new Promise<void>((r) => ('requestIdleCallback' in window ? requestIdleCallback(() => r(), { timeout: 4000 }) : setTimeout(r, 300)));
/** The outlines that questions about places on Earth are drawn from. */
export const WORLD = new URL(world, import.meta.url).href;
const address = (src: string) => (/^(https?:|data:|blob:)/.test(src) ? src : at(src));
/** Photographs, recordings and maps that belong to a question, not to an idea. */
export const mediaOf = (s: Step): string[] => (s.do === 'ask' ? [s.question] : [s.guess, s.prove]).flatMap((q) => [q?.media && q.media.kind !== 'picture' && !q.media.src.startsWith('say:') ? q.media.src : '', q?.body.kind !== 'place' ? '' : q.body.on === 'world' ? WORLD : q.body.on.startsWith('f_') ? 'media/file/' + q.body.on : '']).filter(Boolean);
/** The engravings of a lesson that is coming up. The service worker keeps what passes through it, so asking for them is enough. */
const scenesOf = (s: Step, dark: boolean): string[] => (s.do === 'learn' && s.lesson?.body.kind === 'steps' ? s.lesson.body.steps.map(filesOf).map((f) => (dark && f.night) || f.day).filter(Boolean) : []);
const had = new Set<string>(); let gathering = false;
/** Fetch the pictures of everything coming up, one at a time, while nothing else is going on. */
async function gather(steps: Step[]) {
  if (gathering || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return; gathering = true;
  try {
    const mode = matchMedia('(prefers-color-scheme: dark)').matches ? 'glow' : 'ink';
    for (const s of steps) {
      const ids = [s.idea.picture, s.do === 'ask' && s.question.body.kind === 'place' && s.question.body.on.startsWith('p_') ? s.question.body.on : null].filter((x): x is string => !!x && !had.has(x + mode));
      for (const id of ids) { await idle(); const got = await grains(id, mode); if (!got && !navigator.onLine) return; had.add(id + mode); if (got) void grains(id, mode, 1400); }
      for (const src of mediaOf(s)) if (!had.has(src) && 'caches' in window) { await idle(); const c = await caches.open(MEDIA), url = address(src); if (!(await c.match(url))) { const r = await fetch(url); if (r.ok) await c.put(url, r); } had.add(src); }
      for (const src of scenesOf(s, mode === 'glow')) if (!had.has(src)) { await idle(); await (await fetch(address(src))).arrayBuffer(); had.add(src); }
    }
  } catch { /* no connection: what is here is here */ } finally { gathering = false; }
}
/** The address of a picture for a question: the copy on this device if there is one. */
export async function mediaUrl(src: string): Promise<string> {
  const url = address(src), r = 'caches' in window ? await caches.open(MEDIA).then((c) => c.match(url)).catch(() => undefined) : undefined;
  return r ? URL.createObjectURL(await r.blob()) : url;
}

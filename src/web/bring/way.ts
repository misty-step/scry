/** What is on its way from this device. Sending goes on while someone looks at another page, so it lives here and not in the page. */
import { useSyncExternalStore } from 'react';
import { nameOf } from '../../shared/bring';
import { navigate } from 'wouter/use-browser-location';
import { call, Problem } from '../lib/api';
import { client, tellProblem } from '../lib/data';
import { at } from '../lib/mount';
import { toast } from '../ui/Toast';
import { folded, picked, sent, sorted, type Given, type Say } from './files';
import { arrived } from './words';

export interface Way {
  /** What is being sent now, how much of it has gone, and how many come after it. */ going: { name: string; share: number; after: number; /** The connection is gone; it carries on when it is back. */ lost?: boolean } | null;
  /** All of it is there. `jobs` are coming in, `look` is a file to look at first, `topic` is being made of the rest. */ there: { jobs: string[]; look: string; topic: string } | null;
  /** What each import was called, before Scry has opened it. */ names: Record<string, string>;
  wrong: Problem | null;
}
let way: Way = { going: null, there: null, names: {}, wrong: null }, stop: AbortController | null = null, line: Promise<void> = Promise.resolve(), waiting = 0; const listeners = new Set<() => void>();
const set = (more: Partial<Way>) => { way = { ...way, ...more }; for (const f of listeners) f(); };
export const useWay = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => way);
/** The page is open, so it shows how things go. Returns what to do when someone leaves it. */
export function opened(): (going: string[]) => void { open = true; awaited.clear(); return (going) => { open = false; tellWhenIn(going); }; }
let open = false, asking = 0; const awaited = new Set<string>();
/** Someone who left while something was coming in is told when it is here. */
function tellWhenIn(jobs: string[]): void { for (const j of jobs) awaited.add(j); clearTimeout(asking); if (awaited.size) asking = window.setTimeout(ask, 2000); }
async function ask(): Promise<void> {
  const [job] = awaited, r = await call('receipt', { job: job! }).catch((e) => (e instanceof Problem && e.code === 'not_found' ? null : undefined)); if (!awaited.has(job!)) return;
  if (r === null) awaited.delete(job!);
  else if (r?.state === 'done' || r?.state === 'failed') { awaited.delete(job!); void client.invalidateQueries(); toast({ say: arrived(r), bad: r.state === 'failed', act: { label: 'See', run: () => navigate(at('bring?job=' + job)) } }); }
  if (awaited.size) asking = window.setTimeout(ask, 3000);
}
/** The page has shown it. */
export const seen = () => set({ there: null });
export const forgive = () => { if (way.wrong) set({ wrong: null }); };
export const halt = () => stop?.abort();

/** Take whatever someone gave, from anywhere in the app: the page at /bring shows how it goes. */
export function hand(given: Given[] | File[]): void {
  const list = given.map((g) => (g instanceof File ? picked([g])[0]! : g)); if (!list.length) return;
  waiting += 1; set({ wrong: null, going: way.going ? { ...way.going, after: way.going.after + 1 } : { name: nameOf(list[0]!.path.split('/')[0]!), share: 0, after: 0 } });
  line = line.then(() => go(list)).finally(() => { waiting -= 1; });
}

async function go(list: Given[]): Promise<void> {
  const { packs, notes, material, odd } = sorted(list), ours = (stop = new AbortController()), awake = await keepAwake(), there = way.there ?? { jobs: [], look: '', topic: '' };
  const steps = packs.length + (notes.length ? 1 : 0) + (material.length ? 1 : 0) + odd.length; let done = 0; const say = (name: string, of = (share: number) => share): Say => (share) => set({ going: { name, share: share === 'lost' ? way.going?.share ?? 0 : of(share), after: Math.max(0, steps - done - 1) + Math.max(0, waiting - 1), lost: share === 'lost' } });
  const into = async (file: string, name: string) => { const { job } = await call('import', { file }); there.jobs.push(job); set({ names: { ...way.names, [job]: name } }); done++; };
  const out = async (file: File, name = nameOf(file.name)) => { const tell = say(name); tell(0); return sent(file, tell, ours.signal); };
  addEventListener('beforeunload', hold);
  try {
    if (!steps) throw new Problem('bad_input', 'There is nothing in there that Scry can read.', 'Bring an Anki package, a spreadsheet, or notes.');
    // The first is on its way in while the second is still being sent.
    for (const file of packs) await into(await out(file), nameOf(file.name));
    if (notes.length === 1 && steps === 1) { there.look = await out(notes[0]!.file); done++; }
    else if (notes.length) { const top = notes[0]!.path.split('/')[0]!, name = notes.every((g) => g.path.startsWith(top + '/')) ? top : `${nameOf(notes[0]!.path)} and more`, tell = say(name, (s) => s * 0.2); tell(0); const zip = await folded(notes, name.replace(/[\\/:]/g, ' '), tell); await into(await sent(zip, say(name, (s) => 0.2 + s * 0.8), ours.signal), name); }
    if (material.length) {
      // One request takes twelve files. What is over goes to the same topic.
      const name = material.length === 1 ? nameOf(material[0]!.name) : `${material.length} files`, ids: string[] = []; say(name)(0);
      for (const [i, file] of material.entries()) ids.push(await sent(file, say(name, (s) => (i + s) / material.length), ours.signal));
      for (let i = 0; i < ids.length; i += 12) there.topic = (await call('add', { files: ids.slice(i, i + 12), ...(i ? { topic: there.topic } : {}) })).topic; done++;
    }
    for (const file of odd) { const id = await out(file); await call('preview', { file: id }); there.look = id; }
    set({ there });
  } catch (e) {
    if (there.jobs.length || there.look || there.topic) set({ there });
    if (!(e instanceof DOMException && e.name === 'AbortError')) set({ wrong: e instanceof Problem ? e : new Problem('broken', 'That did not go through.', 'Try again.') });
  } finally {
    removeEventListener('beforeunload', hold); awake(); if (waiting <= 1) set({ going: null });
    if (!open) { tellWhenIn(there.jobs); if (way.wrong) { tellProblem(way.wrong); forgive(); } else if (there.look || there.topic) toast({ say: there.look ? 'It is ready for you to look at' : 'Scry is making a topic of it', act: { label: 'See', run: () => navigate(at('bring')) } }); }
  }
}
const hold = (e: BeforeUnloadEvent) => e.preventDefault();
/** A phone that goes to sleep stops sending. */
async function keepAwake(): Promise<() => void> { try { const lock = await navigator.wakeLock.request('screen'); return () => void lock.release().catch(() => {}); } catch { return () => {}; } }

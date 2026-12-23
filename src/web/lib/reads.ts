/**
 * What was last read is kept on this device, for each person apart. A page opens with that at once and then with what is true now,
 * and without a connection it is still there. Signing out takes it away: `forgetHere` finds it by its name.
 */
import type { OpName } from '../../server/ops';
import type { TopicCard } from '../../shared/types';
import { Problem, send, who, type In, type Out } from './api';
import { at } from './mount';

const SHELF = 'scry-read', MOST = 400, KEEPS = new Set<OpName>(['library', 'topic', 'idea', 'map', 'forecast', 'calibration', 'highlights', 'lesson']);
/** The app's first script is named after everything in it, so what an older version kept is never read by a newer one. */
const version = () => document.querySelector<HTMLScriptElement>('script[type=module][src]')?.src.split('/').pop() ?? '';
const nameOf = (name: OpName, input: unknown) => (KEEPS.has(name) && 'caches' in window && who() ? at(`read/${version()}/${encodeURIComponent(who())}/${name}?${encodeURIComponent(JSON.stringify(input))}`) : '');
const open = () => caches.open(SHELF);

const waiting = new Map<string, string>(); let timer: ReturnType<typeof setTimeout> | undefined, swept = false;
/** Written a moment later and at most once in that moment: a topic that is being written is read every second. */
function keep(name: string, text: string) { waiting.set(name, text); timer ??= setTimeout(() => void write(), 1200); }
async function write() {
  clearTimeout(timer); timer = undefined; const all = [...waiting]; waiting.clear(); if (!all.length) return;
  try {
    const shelf = await open(); for (const [name, text] of all) if (name.includes(`/${encodeURIComponent(who() || '-')}/`)) await shelf.put(name, new Response(text, { headers: { 'content-type': 'application/json', 'x-at': String(Date.now()) } }));
    if (swept) return; swept = true; const old = await shelf.keys(), here = `/read/${version()}/`, mine = old.filter((r) => r.url.includes(here));
    for (const r of [...old.filter((r) => !r.url.includes(here)), ...mine.slice(0, Math.max(0, mine.length - MOST))]) await shelf.delete(r);
  } catch { /* A full or closed device: the pages still work while there is a connection. */ }
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) void write(); });
/** Nothing that was read is written down any more. */
export const forgetReads = () => { waiting.clear(); clearTimeout(timer); timer = undefined; };

/** Read something from the server. `before` is given what this device has, if that is quicker or all there is. `gone` is called when there is no such thing any more. */
export async function read<N extends OpName>(name: N, input: In<N>, { signal, before, gone }: { signal?: AbortSignal; before?(kept: Out<N>): void; gone?(): void } = {}): Promise<Out<N>> {
  const key = nameOf(name, input); let here = false;
  const kept = key ? open().then((c) => c.match(key)).then((r) => r?.json() as Promise<Out<N>> | undefined).catch(() => undefined) : Promise.resolve(undefined); void kept.then((had) => { if (had && !here && !signal?.aborted) before?.(had); });
  try {
    const text = await (await send('api/v2/' + name, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input), signal })).text(); here = true;
    if (key) keep(key, text); return JSON.parse(text) as Out<N>;
  } catch (e) {
    here = true; const why = e instanceof Problem ? e : null, had = why && (why.code === 'offline' || why.status >= 502) ? await kept : undefined; if (had) return had;
    if (why?.status === 404) { gone?.(); if (key) { waiting.delete(key); void open().then((c) => c.delete(key)).catch(() => {}); } } throw e;
  }
}

const DAY = 86_400_000, SOME = 12;
/** Once they have settled in: the library, and the topics they are learning, so that all of it can be read on a plane. */
export async function ahead(get: <N extends OpName>(name: N, input: In<N>) => Promise<Out<N>>): Promise<void> {
  if (!('caches' in window) || !navigator.onLine || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const { topics } = await get('library', { brief: true }) as { topics: TopicCard[] }, shelf = await open();
  for (const t of topics.filter((t) => t.state === 'learning' && !t.making).slice(0, SOME)) {
    const had = await shelf.match(nameOf('topic', { id: t.id })); if (had && Date.now() - Number(had.headers.get('x-at')) < DAY) continue;
    await new Promise<void>((r) => ('requestIdleCallback' in window ? requestIdleCallback(() => r(), { timeout: 4000 }) : setTimeout(r, 400))); if (!navigator.onLine || document.hidden) return; await get('topic', { id: t.id });
  }
}

/**
 * The library as this device last saw it, with the topics, ideas and lessons that were opened. So a page is there at once, and also on a plane.
 * Signing out takes everything whose name begins with `scry` along.
 */
import { useEffect, useState } from 'react';
import type { Me } from '../../shared/types';
import { call, Problem, type In, type Out } from '../lib/api';
import { client, useGet } from '../lib/data';
import { at } from '../lib/mount';

/** Every topic, without what only its own page needs. */
export const ALL = { brief: true } as const;
type Name = 'library' | 'topic' | 'idea' | 'lesson' | 'declaration';
const SHELF = 'scry-library', /** So many answers, the latest. */ MOST = 120;
const who = () => { try { return (JSON.parse(localStorage.getItem('scry.me') ?? 'null') as Me | null)?.email ?? ''; } catch { return ''; } };
const theirs = () => at(`kept/${encodeURIComponent(who())}/`), nameOf = (name: Name, input: unknown) => `${theirs()}${name}/${encodeURIComponent(JSON.stringify(input))}`;
/** A browser that keeps nothing only makes them wait. */
const shelf = () => ('caches' in window ? caches.open(SHELF).catch(() => null) : Promise.resolve(null));

const read = async <N extends Name>(name: N, input: In<N>) => { const r = await (await shelf())?.match(nameOf(name, input)).catch(() => undefined); return r ? (r.json() as Promise<Out<N>>).catch(() => undefined) : undefined; };
const drop = async (name: Name, input: unknown) => { await (await shelf())?.delete(nameOf(name, input)); };

const waiting = new Map<string, unknown>(); let pause = 0;
/** Written down once it stops changing, or when the app is put aside. Never for someone who signed out in the meantime. */
function keep(name: Name, input: unknown, out: unknown) { waiting.set(nameOf(name, input), out); clearTimeout(pause); pause = window.setTimeout(() => void write(), 2000); }
async function write() {
  const all = who() ? [...waiting].filter(([as]) => as.startsWith(theirs())) : []; waiting.clear(); const to = all.length ? await shelf() : null; if (!to) return;
  try { for (const [as, out] of all) await to.put(as, new Response(JSON.stringify(out))); const old = await to.keys(); for (const k of old.slice(0, Math.max(0, old.length - MOST))) await to.delete(k); } catch { /* no room: it is asked for again next time */ }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) void write(); });

/** Like `useGet`, but what was seen last time is there until the answer comes. `offline`: there is nothing to show until they are back. */
export function useKept<N extends Exclude<Name, 'lesson'>>(name: N, input: In<N>, more?: Parameters<typeof useGet<N>>[2]) {
  const { data, error, fetchStatus } = useGet(name, input, more), key = JSON.stringify(input), [looked, setLooked] = useState(false), gone = error instanceof Problem && error.status === 404;
  useEffect(() => {
    if (data !== undefined) return; let live = true;
    void read(name, input).then((was) => { if (!live) return; if (was && client.getQueryState([name, input])?.data === undefined) client.setQueryData<unknown>([name, input], was, { updatedAt: 1 }); setLooked(true); }); return () => { live = false; };
  }, [name, key]);
  useEffect(() => { if (data !== undefined && client.getQueryState([name, input])?.dataUpdatedAt !== 1) keep(name, input, data); }, [data]);
  useEffect(() => { if (gone) void drop(name, input); }, [gone]);
  return { data: gone ? undefined : data, error, offline: data === undefined && looked && fetchStatus === 'paused' };
}

/** The whole library, read again if anything has changed. */
export const library = () => client.fetchQuery({ queryKey: ['library', ALL], queryFn: () => call('library', ALL) }).then((out) => { keep('library', ALL, out); return out; });
/** What someone takes out goes from this device too, or it would be back for a moment when the app next opens. */
export const forget = (name: 'topic' | 'idea', id: string) => { void drop(name, { id }); void library().catch(() => {}); };

/** A lesson with its drawings, from here when it cannot be fetched. */
export const lessonOf = (id: string) => client.fetchQuery({ queryKey: ['lesson', { id }], staleTime: Infinity, networkMode: 'always', retry: false, queryFn: async () => { try { const out = await call('lesson', { id }); keep('lesson', { id }, out); return out; } catch (e) { const had = await read('lesson', { id }); if (had) return had; throw e; } } });

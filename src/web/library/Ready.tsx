import { useState, useSyncExternalStore } from 'react';
import { useLocation } from 'wouter';
import { useDo, useGet } from '../lib/data';
import { turn } from './grow';
import { Tile } from './Tile';
import s from './start.module.css';

const resized = (f: () => void) => { addEventListener('resize', f); return () => removeEventListener('resize', f); };
/** Finished topics this person does not have yet. */
export const useReady = (wanted = true) => useGet('starters', {}, { stale: Infinity, enabled: wanted }).data?.starters.filter((t) => !t.have) ?? [];

/** Finished topics as pictures. A tap on one begins it, and its first idea is there within a second. */
export function Ready({ list, large = false }: { list: ReturnType<typeof useReady>; /** One or two of them fill the page. */ large?: boolean }) {
  const [, go] = useLocation(), take = useDo('start_with', { quiet: true, done: (r) => turn(() => go(`/study/${r.topic}`)) }), few = large && list.length < 3;
  const side = useSyncExternalStore(resized, () => { const w = innerWidth < 900 ? innerWidth - 40 : 0; return Math.floor(w ? (few ? (w - 16) / 3 : (w - 16) / 2) : few ? 168 : 200); });
  return <ul className={s.some} data-few={few || undefined} data-large={large || undefined}>{list.map((t) => <li key={t.slug} data-ink={t.ink}>
    <button type="button" aria-label={`Start ${t.title}`} disabled={take.isPending} data-busy={(take.isPending && take.variables.slug === t.slug) || undefined} onClick={() => take.mutate({ slug: t.slug, start: true })}>
      <span className={s.drawn}>{t.pictures.slice(0, few ? 9 : 1).map((p) => <Tile key={p.id} of={{ ...p, id: `start ${p.id}` }} ink={t.ink} side={side} forms />)}</span><span className={s.title}>{t.title}</span>
    </button></li>)}</ul>;
}

/** The same at the end of a library that is still small, as one line that opens. `bare`: there is nothing else to look at, so it is open. */
export function More({ wanted, bare, line }: { wanted: boolean; bare: boolean; line: string }) {
  const [chosen, choose] = useState<boolean | null>(null), open = chosen ?? bare, list = useReady(wanted); if (!wanted || !list.length) return null;
  return <><button type="button" className={line} aria-expanded={open} onClick={() => choose(!open)}>{list.length} more ready to learn</button>{open && <Ready list={list} />}</>;
}

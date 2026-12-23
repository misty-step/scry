import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'wouter';
import type { Ink, TopicCard } from '../../shared/types';
import { Grains, type Drawn } from '../grains/Picture';
import { useGet } from '../lib/data';
import { fits, nameFor, wanted } from './script';
import s from './find.module.css';

interface Match { id: string; href: string; title: string; of: string; draw: Drawn | null; ink: Ink; pale: boolean }

/** What you have already that fits what is being typed, best nearest the box. Titles match at once; from the third letter on, meaning follows. */
export function useFind(text: string, topics: TopicCard[] | undefined) {
  const [asked, setAsked] = useState(''), looking = wanted(text), q = looking.join('');
  useEffect(() => { if (!looking.length || text.trim().length < 3) { setAsked(''); return; } const id = setTimeout(setAsked, 260, text.trim().slice(0, 300)); return () => clearTimeout(id); }, [q]);
  const { data } = useGet('search', { q: asked || 'x', limit: 6 }, { enabled: !!asked, stale: 60_000 });
  const all = useMemo(() => (topics ?? []).flatMap((t) => [{ id: t.id, name: nameFor(t.title), t, i: null }, ...t.ideas.map((i) => ({ id: i.id, name: nameFor(i.title), t, i }))]), [topics]);
  return useMemo((): Match[] => {
    if (!looking.length) return [];
    const by = new Map(all.map((a) => [a.id, a])), here = all.filter((a) => fits(a.name, looking)).sort((a, b) => a.name.length - b.name.length).slice(0, 5);
    const meant = asked && data ? data.found.filter((f) => f.score > 0.5 && by.has(f.id)).map((f) => by.get(f.id)!) : [];
    return [...new Set([...here, ...meant])].slice(0, 5).map(({ id, t, i }) => ({ id, href: i ? `/idea/${id}` : `/topic/${id}`, title: i?.title ?? t.title, of: i ? t.title : '', draw: i ?? t.ideas[0] ?? null, ink: t.ink, pale: i ? !i.memory : false }));
  }, [q, all, data, asked]);
}

/** The matches, on top of the page and just above the box. */
export function Find({ found }: { found: Match[] }) {
  const list = useRef<HTMLUListElement>(null);
  return <nav className={s.find} aria-label="In your library" data-open={found.length > 0 || undefined}>
    <p className="sr" role="status">{found.length ? `${found.length} in your library` : ''}</p>
    <ul ref={list}>{found.toReversed().map((m) => <li key={m.id} data-ink={m.ink}><Link href={m.href} className={s.match}>{m.draw ? <Grains of={m.draw} ink={m.ink} size={40} pale={m.pale} /> : <span />}<span className={s.words}><b>{m.title}</b>{m.of && <small>{m.of}</small>}</span></Link></li>)}</ul>
  </nav>;
}
/** Up from the box goes into the matches, down out of the last goes back to it. */
export function between(e: KeyboardEvent<HTMLElement>) {
  if (e.metaKey || e.ctrlKey || e.altKey || !['ArrowUp', 'ArrowDown', 'Escape'].includes(e.key)) return;
  const box = e.currentTarget.querySelector('textarea'), links = [...e.currentTarget.querySelectorAll<HTMLElement>('nav a')], at = links.indexOf(document.activeElement as HTMLElement);
  if (at < 0) { if (e.key === 'ArrowUp' && links.length && box === document.activeElement && !box?.value.slice(0, box.selectionStart).includes('\n')) { e.preventDefault(); links.at(-1)!.focus(); } return; }
  e.preventDefault(); e.stopPropagation(); (e.key === 'ArrowUp' ? links[Math.max(0, at - 1)]! : e.key === 'ArrowDown' ? (links[at + 1] ?? box) : box)?.focus();
}

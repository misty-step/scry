import { memo, useEffect, useMemo, useRef, useState, use, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import type { IdeaCard, TopicCard } from '../../shared/types';
import { preload } from '../grains/Picture';
import { useDo } from '../lib/data';
import { useMode } from '../lib/look';
import { Button } from '../ui/Button';
import { let_go, turn } from './grow';
import { placeOf, useTall } from './places';
import { isMade, some } from './row';
import { OnWall, Tile, useFading } from './Tile';
import s from './library.module.css';

interface RowProps {
  t: TopicCard; /** Side of a picture, how many there is room for, and how many make a line. 0: all of them. */ side: number; most: number; line: number;
  /** Likely on screen already, so its pictures are there from the start. */ soon?: boolean;
  /** Made while they watch: everything in it is shown, not one line of it. */ fresh?: boolean;
  /** In place of what its state would offer. */ act?: ReactNode;
}
/** One topic: its title, breaking up as it is forgotten, and its ideas as pictures. */
export const Row = memo(function Row({ t, side, most, line, soon = false, fresh = false, act }: RowProps) {
  const title = useRef<HTMLAnchorElement>(null), row = useRef<HTMLElement>(null), strip = useRef<HTMLUListElement>(null), wall = use(OnWall)!, [near, setNear] = useState(soon);
  const ideas = t.ideas, shown = useMemo(() => some(ideas, most), [ideas, most]), more = ideas.length - shown.length, lines = line ? Math.ceil((shown.length + (more ? 1 : 0)) / line) : 1, tall = useTall(row, 'library', t.id);
  useFading(title, ideas);
  // Sixty topics are a thousand pictures. Those far down the page come when they are wanted.
  useEffect(() => (near ? undefined : wall.watch(row.current!, (n) => { if (n) setNear(true); })), [near, wall]);
  // A row is found where it was left.
  useEffect(() => { const el = strip.current!, rows = placeOf('library').rows, at = rows.get(t.id); if (!near) return; if (at) el.scrollLeft = at; const keep = () => { rows.set(t.id, el.scrollLeft); }; el.addEventListener('scroll', keep, { passive: true }); return () => el.removeEventListener('scroll', keep); }, [near, t.id]);
  return <section ref={row} data-room="" className={s.topic} style={tall} data-ink={t.ink} data-state={t.state} data-fresh={fresh || undefined} aria-label={t.title}>
    <header className={s.about}>
      <h2><Link href={`/topic/${t.id}`} ref={title}>{t.title}</Link></h2>
      <State t={t} fresh={fresh} act={act} />
    </header>
    <ul ref={strip} className={s.strip} onKeyDown={walk} style={ideas.length ? { minHeight: lines * (side + 4) - 4 } : undefined}>
      {near && shown.map((i, n) => <li key={i.id}><Shown i={i} t={t} side={side} first={n === 0} bold={fresh} /></li>)}
      {isMade(t) && <li key="next"><Tile of={null} ink={t.ink} side={side} /></li>}
      {more > 0 && near && <li key="more"><Link href={`/topic/${t.id}`} className={s.more} tabIndex={-1} style={{ width: side, height: side }}>{more.toLocaleString()} more</Link></li>}
    </ul>
  </section>;
});

/** An idea in a row. Pressing it fetches its large picture, so that it is there by the time the page is. */
export function Shown({ i, t, side, first, bold = false }: { i: IdeaCard; t: Pick<TopicCard, 'ink' | 'making'>; side: number; first: boolean; /** Just made: in full ink until they look away. */ bold?: boolean }) {
  const [, go] = useLocation(), mode = useMode(), href = `/idea/${i.id}`;
  const open = (e: MouseEvent) => { e.preventDefault(); let_go(i.id, e.currentTarget); turn(() => go(href)); };
  return <Link href={href} aria-label={i.title} tabIndex={first ? 0 : -1} data-idea={i.title} onPointerDown={() => preload([i], mode)} onClick={open}><Tile of={i} memory={i.memory} ink={t.ink} side={side} pale={!i.memory && !bold} forms={bold} /></Link>;
}

/** What is happening to a topic, when something is, and the one thing to do about it. */
function State({ t, fresh, act }: { t: TopicCard; fresh: boolean; act?: ReactNode }) {
  const [, go] = useLocation(), begin = () => go(`/study/${t.id}`), set = useDo('set_topic', { done: begin }), again = useDo('retry', { quiet: true }), start = () => set.mutate({ id: t.id, state: 'learning' });
  const says = act ? '' : t.state === 'failed' ? t.note || 'It stopped before it was finished.' : (t.making?.doing ?? (t.note || (fresh ? t.about : '')));
  const does = act ?? (t.state === 'failed' ? <Button size="small" busy={again.isPending} onClick={() => again.mutate({ topic: t.id })}>Try again</Button>
    : t.state === 'queued' ? <Button size="small" busy={set.isPending} onClick={start}>Start now</Button> : t.state === 'paused' ? <Button size="small" busy={set.isPending} onClick={start}>Go on</Button>
    : fresh && t.state === 'learning' ? <Button size="small" onClick={begin}>Study</Button> : null);
  return <>{(says || fresh) && <p className={s.says} role={fresh ? 'status' : undefined}>{says}</p>}{does && <div className={s.does}>{does}</div>}</>;
}

/** A row of pictures is one stop for the Tab key. Arrows go from picture to picture. */
export function walk(e: KeyboardEvent<HTMLElement>) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('a,button')], here = all.indexOf(document.activeElement as HTMLElement); if (here < 0) return;
  const line = all.findIndex((a) => a.offsetTop !== all[0]!.offsetTop), wide = line < 0 ? all.length : line;
  const to = ({ ArrowRight: here + 1, ArrowLeft: here - 1, ArrowDown: here + wide, ArrowUp: here - wide, Home: 0, End: all.length - 1 } as Record<string, number>)[e.key], next = to === undefined ? undefined : all[to];
  if (!next) return;
  e.preventDefault(); e.stopPropagation(); all[here]!.tabIndex = -1; next.tabIndex = 0; next.focus();
}

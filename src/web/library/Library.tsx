import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { useSearch } from 'wouter';
import { DAY } from '../../shared/memory';
import type { TopicCard } from '../../shared/types';
import { useKeys } from '../study/keys';
import { Composer } from '../talk/Composer';
import { Nav } from '../ui/Nav';
import { Away } from './Away';
import { useCaption } from './Caption';
import { between, Find, useFind } from './Find';
import { Trouble } from './Frame';
import { expect } from './grow';
import { ALL, useKept } from './kept';
import { placeOf } from './places';
import { More } from './Ready';
import { isMade } from './row';
import { Scale } from './Scale';
import { Start } from './Start';
import { OnWall } from './Tile';
import { now } from '../lib/api';
import { ahead, counter, daysAt, memoriesOf } from './time';
import { Row } from './Topics';
import { Wall } from './wall';
import { Ways } from './Ways';
import f from './frame.module.css';
import s from './library.module.css';

/** Everything you want to know, as pictures at their present strength, and at any time from now to next year. */
export function Library() {
  const { data, error, offline } = useKept('library', ALL, { every: (d) => (d?.topics.some(isMade) ? 900 : false) }), topics = data?.topics;
  const [wall] = useState(() => new Wall()), page = useRef<HTMLElement>(null), adding = useSearch().includes('add'), [typed, setTyped] = useState(''), found = useFind(typed, topics), ready = !!topics?.length;
  useLayoutEffect(() => (page.current ? wall.attach(page.current) : undefined), [wall, ready]);
  // It is found the way it was left, for as long as the app is open.
  useLayoutEffect(() => { if (!ready) return; const at = placeOf('library'); scrollTo(0, at.top); const keep = () => { at.top = scrollY; }; addEventListener('scroll', keep, { passive: true }); return () => removeEventListener('scroll', keep); }, [ready]);
  useEffect(() => { for (const cut of [10, 35, 50, 70, 100]) void document.fonts.load(`400 25px "Redaction ${cut}"`).catch(() => {}); expect(); }, []);
  useKeys({ Escape: () => wall.go(0) });
  const caption = useCaption(page, wall);
  if (topics && !topics.length) return <Start />;
  return <OnWall value={wall}><main className={s.library} ref={page}>
    <div className={f.head}><Nav end={<Ways />} /></div>
    {(error || offline) && !topics && <div className={s.trouble}><Trouble error={error} /></div>}
    {topics && <><Head wall={wall} topics={topics} /><Topics topics={topics} /></>}
    {caption}
    <footer className={s.dock} onKeyDown={between}><Composer focus={adding} onType={setTyped} above={<Find found={found} />} onAdded={() => scrollTo({ top: 0 })} /></footer>
  </main></OnWall>;
}

/** One line saying what you know, which counts down as time goes on without you. */
function Head({ wall, topics }: { wall: Wall; topics: TopicCard[] }) {
  const line = useRef<HTMLHeadingElement>(null), all = useMemo(() => topics.reduce((n, t) => n + t.ideas.length, 0), [topics]), memories = useMemo(() => topics.flatMap((t) => memoriesOf(t.ideas)), [topics]), ideas = all === 1 ? 'idea' : 'ideas';
  const said = useMemo(() => {
    const count = counter(memories, now()), of = (n: number) => `${n.toLocaleString()} of ${all.toLocaleString()}`;
    return (x: number) => (!all ? '' : !memories.length ? `${all.toLocaleString()} ${ideas} to learn` : x > 0 ? `${of(count(wall.when))} ${ahead(daysAt(x))}` : `You know ${of(count(0))} ${ideas}`);
  }, [wall, all, memories, ideas]);
  // Written on the page directly, because while time is dragged it changes on every frame.
  useLayoutEffect(() => { const show = () => { const words = said(wall.x); if (line.current!.textContent !== words) line.current!.textContent = words; }; show(); return wall.follow(show); }, [wall, said]);
  // As large as the longest thing it will say allows, so it never wraps and never changes size.
  const longest = memories.length ? 2 * all.toLocaleString().length + 19 : said(0).length;
  return <header className={s.head} data-time={memories.length > 0 || undefined} style={{ '--fit': `${(100 / (longest * 0.452)).toFixed(2)}cqw` } as CSSProperties}><h1 ref={line} />{memories.length > 0 && <Scale time={wall} said={said} />}</header>;
}

const resized = (f: () => void) => { addEventListener('resize', f); return () => removeEventListener('resize', f); };
/** The side of a picture and how many of a topic there is room for: large while there is little to show, three lines of a large topic on a desktop, one that scrolls on a phone. */
function useFit(topics: number) {
  const [side, most, whole, line] = useSyncExternalStore(resized, () => {
    const w = innerWidth, third = Math.floor((w - 40) / 3); if (w < 900) return `${topics === 1 ? third : topics < 4 ? 108 : 92} 24 ${third} 0`;
    const side = topics === 1 ? 168 : topics < 4 ? 128 : 96, line = Math.max(4, Math.floor((w - 364) / (side + 4))); return `${side} ${line * 3} ${side} ${line}`;
  }).split(' ').map(Number) as [number, number, number, number];
  return { side, most, whole, line };
}

function Topics({ topics }: { topics: TopicCard[] }) {
  const { side, most, whole, line } = useFit(topics.length), rank = useRef(new Map<string, number>()), fresh = useRef(new Set<string>());
  // Being made first, then what is being learned, what waits, and what rests. One that failed long ago does not stand in the way. Nothing changes places while you look at it.
  for (const t of topics) { if (isMade(t)) { fresh.current.add(t.id); rank.current.set(t.id, 0); } else if (!rank.current.has(t.id)) rank.current.set(t.id, { making: 0, failed: t.createdAt > now() - DAY ? 0 : 1.5, learning: 1, queued: 2, paused: 3 }[t.state]); }
  const order = useMemo(() => [...topics].sort((a, b) => rank.current.get(a.id)! - rank.current.get(b.id)!), [topics]);
  return <div className={s.topics} data-one={topics.length === 1 || undefined}>
    {order.map((t, n) => { const made = fresh.current.has(t.id); return <Row key={t.id} t={t} side={made ? whole : side} most={most} line={line} soon={n < 9} fresh={made} />; })}
    <More wanted={topics.length < 4} bare={!topics.some((t) => t.ideas.length || isMade(t))} line={s.away!} />
    <Away topics={topics} side={side} most={most} line={line} />
  </div>;
}

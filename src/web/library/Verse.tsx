import { useMemo, useRef, type MouseEvent } from 'react';
import { Link, useLocation } from 'wouter';
import type { IdeaCard, TopicCard } from '../../shared/types';
import { preload } from '../grains/Picture';
import { useMode } from '../lib/look';
import { turn } from './grow';
import { useFading } from './Tile';
import s from './verse.module.css';

/** A text to know by heart, as the text itself. Each line is as whole as the memory of it; those not learned yet are only faint. */
export function Verse({ t, ideas }: { t: TopicCard; ideas: IdeaCard[] }) {
  const parts = useMemo(() => { const out: IdeaCard[][] = []; ideas.forEach((i, n) => { if (!n || i.section !== ideas[n - 1]!.section) out.push([]); out.at(-1)!.push(i); }); return out; }, [ideas]);
  return <div className={s.verse} dir="auto" data-long={ideas.some((i) => i.claim.length > 64) || undefined} aria-label={t.title}>{parts.map((lines) => <div key={lines[0]!.id} className={s.part}>{lines.map((i) => <Line key={i.id} i={i} />)}</div>)}</div>;
}

function Line({ i }: { i: IdeaCard }) {
  const line = useRef<HTMLAnchorElement>(null), one = useMemo(() => [i], [i]), [, go] = useLocation(), mode = useMode(), href = `/idea/${i.id}`; useFading(line, one);
  return <Link ref={line} href={href} className={s.line} data-new={!i.memory || undefined} data-room="" onPointerDown={() => preload([i], mode)} onClick={(e: MouseEvent) => { e.preventDefault(); turn(() => go(href)); }}>{i.claim || i.title}</Link>;
}

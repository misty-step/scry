import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useIsFetching } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import type { Ink } from '../../shared/types';
import { Problem } from '../lib/api';
import { client } from '../lib/data';
import { useKeys } from '../study/keys';
import { Button } from '../ui/Button';
import { Nav } from '../ui/Nav';
import { before, cameBack, expect, goBack } from './grow';
import { placeOf } from './places';
import { OnWall } from './Tile';
import { Wall } from './wall';
import s from './frame.module.css';

/** The frame of a page that is read from top to bottom: the way back, what else can be done, the box at the bottom. */
export function Frame({ home, end, box, ink, beside, wide, keys, ready = true, children }: { /** Where the arrow goes when there is no page before. */ home: string; end?: ReactNode; /** What sits at the bottom of the screen. */ box?: ReactNode; ink?: Ink; /** On a desktop: words at the right, and room at the left for one large thing. */ beside?: boolean; /** On a desktop: room at both sides of its words. */ wide?: boolean; /** What else the keyboard does here. */ keys?: Record<string, () => void>; /** Its content is there, so it can be scrolled to where it was left. */ ready?: boolean; children?: ReactNode }) {
  const [wall] = useState(() => new Wall()), page = useRef<HTMLElement>(null), [at, go] = useLocation(), [back] = useState(() => before() ?? home), leave = () => goBack(home, go);
  useLayoutEffect(() => wall.attach(page.current!), [wall]);
  useLayoutEffect(() => { if (!ready) return; const place = placeOf(at); scrollTo(0, cameBack() ? place.top : 0); const keep = () => { place.top = scrollY; }; addEventListener('scroll', keep, { passive: true }); return () => removeEventListener('scroll', keep); }, [ready, at]);
  useKeys({ Escape: leave, ...keys }); useEffect(expect, []);
  const arrow = (e: MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey || !(e.target as Element).closest('[aria-label=Back]')) return; e.preventDefault(); e.stopPropagation(); leave(); };
  return <OnWall value={wall}><main ref={page} className={s.page} data-ink={ink} data-beside={beside || undefined} data-wide={wide || undefined} data-box={!!box || undefined}>
    <div className={s.head} onClickCapture={arrow}><Nav back={back} end={end} /></div>
    {children}
    {box && <footer className={s.dock}>{box}</footer>}
  </main></OnWall>;
}

/** What happened, and the way on. No error means there is no connection: the page opens by itself once there is. */
export function Trouble({ error }: { error: unknown }) {
  const p = error instanceof Problem ? error : null, offline = !error || p?.code === 'offline', busy = useIsFetching() > 0;
  return <><h1 className={s.title}>{offline ? 'You are offline.' : (p?.message ?? 'Scry did not answer.')}</h1><p className={s.note}>{offline ? 'This opens when you are back.' : (p?.fix ?? 'Try again.')}</p>{!!error && <div className={s.does}><Button look="main" busy={busy} onClick={() => void client.refetchQueries({ type: 'active' })}>Try again</Button></div>}</>;
}
/** In place of a page that cannot be shown. */
export function Gone({ what, error }: { what: string; error: unknown }) {
  const [, go] = useLocation();
  return <Frame home="/library">{error instanceof Problem && error.status === 404 ? <><h1 className={s.title}>This {what} is not here any more.</h1><div className={s.does}><Button look="main" onClick={() => go('/library')}>Library</Button></div></> : <Trouble error={error} />}</Frame>;
}

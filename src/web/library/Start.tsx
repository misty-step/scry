import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { isTouch } from '../lib/look';
import { Composer } from '../talk/Composer';
import { turn } from './grow';
import { Ready, useReady } from './Ready';
import { OnWall } from './Tile';
import { Wall } from './wall';
import { Ways } from './Ways';
import s from './start.module.css';

/** What someone sees with nothing yet: one question, the box to answer it in, and finished topics that begin with a tap. */
export function Start() {
  const [, go] = useLocation(), [wall] = useState(() => new Wall()), page = useRef<HTMLElement>(null), list = useReady();
  useLayoutEffect(() => wall.attach(page.current!), [wall]);
  useEffect(() => { void import('../study/Study'); scrollTo(0, 0); }, []);
  return <OnWall value={wall}><main className={s.start} ref={page}>
    <nav className={s.ways}><Ways /></nav>
    <h1>What do you want to know?</h1>
    <Ready list={list} large />
    <Link href="/bring" className={s.bring}>Bring what you have already</Link>
    <footer className={s.dock}><Composer focus={!isTouch()} placeholder="Tides, Hangul, a poem" onAdded={() => turn(() => go('/library'))} /></footer>
  </main></OnWall>;
}

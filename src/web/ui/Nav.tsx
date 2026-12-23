import { Link, useLocation } from 'wouter';
import { IconButton } from './Button';
import s from './nav.module.css';

/** The places. On a desktop their names, top left; on a phone one icon that goes back, and in the library one to the map. `end` holds what a screen adds at the right. */
export function Nav({ end, back }: { end?: React.ReactNode; /** On a phone, where the arrow goes. Left out on Study, which shows the library icon instead. */ back?: string }) {
  const [at] = useLocation(), studying = at === '/' || at.startsWith('/study');
  return <nav className={s.nav}>
    <span className={s.small}>{studying ? <Link href="/library" asChild><IconButton icon="library" label="Library" /></Link> : <Link href={back ?? '/'} asChild><IconButton icon="back" label={back && back !== '/' ? 'Back' : 'Study'} /></Link>}</span>
    <span className={s.wide}><Link href="/" className={s.tab} aria-current={studying ? 'page' : undefined}>Study</Link><Link href="/library" className={s.tab} aria-current={!studying && !/^\/(settings|map)/.test(at) ? 'page' : undefined}>Library</Link><Link href="/map" className={s.tab} aria-current={at === '/map' ? 'page' : undefined}>Map</Link></span>
    <span className={s.end}>{at === '/library' && <span className={s.small}><Link href="/map" asChild><IconButton icon="map" label="Map" /></Link></span>}{end}</span>
  </nav>;
}

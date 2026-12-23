import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { standing } from '../../shared/memory';
import type { IdeaCard, Ink } from '../../shared/types';
import { Picture, setOf } from '../grains/Picture';
import { now } from '../lib/api';
import { useMode } from '../lib/look';
import { let_go, type Place } from './grow';
import s from './living.module.css';

/**
 * The idea's picture, large and alive, as strong as the idea is now. It grows out of the small one that was tapped,
 * and is left where the page after this one can pick it up. `drawing`: a new one is on its way, so this one has turned to dust.
 */
export function Living({ i, ink, came, drawing = false, whole = false }: { i: IdeaCard; ink: Ink; /** Where the small one was, if this is where it went. */ came: Place | null; drawing?: boolean; /** Shown as what it is, not as how well it is known: it opens a page to read. */ whole?: boolean }) {
  const slot = useRef<HTMLDivElement>(null), mode = useMode(), [from, setFrom] = useState(came), [held] = useState(now), hold = drawing ? 0 : !whole && i.memory ? standing(i.memory, held) : 1;
  // It sets off once its grains are there. Until then it stands where the small one stood.
  useEffect(() => { if (!from) return; let live = true; void setOf(i, mode, 11_000).then(() => requestAnimationFrame(() => { if (live) setFrom(null); })); return () => { live = false; }; }, []);
  useLayoutEffect(() => { const el = slot.current!; return () => let_go(i.id, el); }, [i.id]);
  return <>
    <div className={s.stage} data-pale={(!i.memory && !drawing && !whole) || undefined} data-whole={whole || undefined} aria-hidden><Picture of={i} ink={ink} hold={hold} judging={drawing} slot={slot} ms={came ? 1 : 900} /></div>
    <div className={s.room} data-whole={whole || undefined} role="img" aria-label={drawing ? 'A new picture is being drawn' : i.alt || i.title}><div ref={slot} className={s.slot} style={from ? { position: 'fixed', left: from.x, top: from.y, width: from.side, height: from.side } : undefined} /></div>
  </>;
}

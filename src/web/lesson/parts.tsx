import { createContext, use, useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { around } from '../../shared/rich';
import type { Ink } from '../../shared/types';
import { useKeys } from '../study/keys';
import { Button, IconButton } from '../ui/Button';
import { Pieces, Rich } from '../ui/Rich';
import type { useAloud } from './aloud';
import s from './lesson.module.css';

/** The page every lesson is laid out on: something to look at, words, and the dock with its one button. */
export function Sheet({ name, ink, show, words, dock, keys, long, ...rest }: { /** What is taught. */ name: string; ink: Ink; show: ReactNode; words: ReactNode; dock: ReactNode; keys: Record<string, () => void>; /** There is no room for anything but the words. */ long?: boolean } & Record<`on${string}`, unknown>) {
  const root = useRef<HTMLElement>(null); useKeys(keys);
  // Whoever opens a lesson can go on with the keys at once, and hears what it is. Otherwise a dialog would begin on the speaker, and Space would start it reading.
  useLayoutEffect(() => { root.current!.focus({ preventScroll: true }); }, []);
  // Held down, a key would race through a lesson nobody has read.
  useEffect(() => { const held = (e: globalThis.KeyboardEvent) => { if (e.repeat && keys[e.key] && !(e.target as Element).closest?.('input,textarea')) e.preventDefault(); }; addEventListener('keydown', held, true); return () => removeEventListener('keydown', held, true); });
  // Shown over a page, a lesson is a dialog, whose keys are its own.
  const within = (e: KeyboardEvent) => { const el = e.target as Element, act = keys[e.key]; if (!act || e.defaultPrevented || !el.closest('[role=dialog]') || ((e.key === 'Enter' || e.key === ' ') && el.closest('button,a'))) return; e.preventDefault(); act(); };
  return <div className={s.fill}><section ref={root} aria-label={name} className={s.lesson} data-ink={ink} data-long={long || undefined} tabIndex={-1} onKeyDown={within} {...rest}>{show}{words}{dock}</section></div>;
}

/** “I know this”, while a new idea is being taught. null: not on offer, but its place is kept, so that Next stands where it does under a question. Left out where a lesson is only looked at. */
export const Know = createContext<(() => void) | null | undefined>(undefined);
export function Dock({ aloud, children }: { aloud?: ReturnType<typeof useAloud>; children: ReactNode }) {
  const know = use(Know);
  return <footer className={s.dock}>
    <div className={s.row}>{aloud && <IconButton className={s.speaker} icon={aloud.speaking ? 'stop' : 'sound'} label={aloud.speaking ? 'Stop reading' : 'Read aloud'} onClick={aloud.press} />}{children}</div>
    {know !== undefined && <div className={s.quiet}>{know && <Button look="bare" size="small" onClick={know}>I know this</Button>}</div>}
  </footer>;
}
export const Next = ({ children, onClick, look = 'main' }: { children: ReactNode; onClick(): void; look?: 'main' | 'soft' }) => <Button look={look} wide onClick={onClick}>{children}</Button>;

/** Words being read aloud: the sentence that is heard stands out and the rest steps back. */
export function Spoken({ text, now }: { text: string; now: string | null }) {
  const cut = useMemo(() => (now ? around(text, now) : null), [text, now]); if (!cut) return <span><Rich text={text} /></span>;
  return cut.map((of, k) => <span key={k} data-waits={k === 1 ? undefined : ''}><Pieces of={of} /></span>);
}

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { tellDid } from '../lib/data';
import { Box } from './Box';
import s from './composer.module.css';
import { Conversation } from './Conversation';
import { useKeyboard, useThrow } from './hold-still';
import { useThread, type About } from './thread';

export type { About } from './thread';
export interface ComposerProps {
  placeholder?: string; about?: About; focus?: boolean;
  /** A topic was started from what they said. */ onAdded?(topic: string): void;
  /** Every change to the words in the box, for finding things as they type. */ onType?(text: string): void;
  /** Shown just above the box while no conversation is open there: matches for what is typed, for example. */ above?: ReactNode;
}

/** The one box: say what you want to know, ask anything, change anything, attach anything. Replies appear above it. */
export function Composer({ placeholder = 'What do you want to know?', about, focus, onAdded, onType, above }: ComposerProps) {
  const thread = useThread(about), rises = useRef<HTMLDivElement>(null), close = useCallback(() => thread.close(), [thread]), open = thread.open;
  useKeyboard(rises); useToastsAbove(rises);
  // Coming back a little later finds the conversation as it was; much later it is over. Leaving ends what is being read aloud.
  useEffect(() => { thread.wake(); return () => thread.quiet(); }, [thread]);
  // On the document: before the page hears it, and after a microphone that is listening, whose Escape it is first.
  useEffect(() => { if (!open) return; const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); } }; document.addEventListener('keydown', key, true); return () => document.removeEventListener('keydown', key, true); }, [open, close]);
  return <div className={s.composer}>
    {open && <button type="button" className={s.outside} aria-label="Close" tabIndex={-1} onClick={close} />}
    <div ref={rises} className={s.rises}>
      <Panel open={open} onClose={close}><Conversation thread={thread} /></Panel>
      {!open && above}
      <Box thread={thread} about={about} placeholder={placeholder} focus={focus} onType={onType} onAdded={({ topic, did }) => { thread.close(); tellDid(did); onAdded?.(topic); }} />
    </div>
  </div>;
}

/** Whatever Scry says in passing appears above the box, however tall the box has grown. */
function useToastsAbove(ref: RefObject<HTMLElement | null>) {
  useEffect(() => { const root = document.documentElement.style, watch = new ResizeObserver(([e]) => root.setProperty('--dock', `${Math.round(e!.contentRect.height) + 28}px`)); watch.observe(ref.current!); return () => { watch.disconnect(); root.removeProperty('--dock'); }; }, [ref]);
}

/** Replies, just above the box. It grows upward with what is said, and one swipe down puts it away. */
function Panel({ open, onClose, children }: { open: boolean; onClose(): void; children: ReactNode }) {
  const [here, setHere] = useState(open); if (open && !here) setHere(true);
  useEffect(() => { if (open || !here) return; const id = setTimeout(() => setHere(false), 160); return () => clearTimeout(id); }, [open, here]);
  return here ? <Open leaving={!open} onClose={onClose}>{children}</Open> : null;
}
function Open({ leaving, onClose, children }: { leaving: boolean; onClose(): void; children: ReactNode }) {
  const el = useRef<HTMLElement>(null); useThrow(el, onClose);
  return <section ref={el} className={s.panel} data-leaving={leaving || undefined} aria-label="Conversation"><div className={s.grip} aria-hidden /><div className={s.words}>{children}</div></section>;
}

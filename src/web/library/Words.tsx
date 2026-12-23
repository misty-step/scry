import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { isTouch } from '../lib/look';
import { Button } from '../ui/Button';
import s from './words.module.css';

/** Words that can be changed where they stand. Read or edited, they look the same and keep their place. */
export function Words({ as: As = 'p', value, draft, onChange, label, className = '', first, one, words }: {
  as?: 'h1' | 'h2' | 'p'; value: string; /** Present while they are being changed. */ draft?: string; onChange?(v: string): void; label: string; className?: string;
  /** Where the caret goes first. */ first?: boolean; /** One line: Enter saves instead of breaking it. */ one?: boolean; /** To the words themselves, while they are read. */ words?: Ref<HTMLHeadingElement & HTMLParagraphElement>;
}) {
  const box = useRef<HTMLTextAreaElement>(null), editing = draft !== undefined;
  useLayoutEffect(() => { const el = box.current; if (!el) return; el.style.height = '0'; el.style.height = `${el.scrollHeight}px`; }, [draft]);
  useEffect(() => {
    const el = box.current; if (!editing || !first || !el) return; el.focus({ preventScroll: true }); el.setSelectionRange(isTouch() ? el.value.length : 0, el.value.length);
    // Begun from the menu, further down the page.
    const { top, bottom } = el.getBoundingClientRect(); if (top < 60 || bottom > innerHeight - 100) scrollTo({ top: scrollY + top - 100 });
  }, [editing, first]);
  if (!editing) return value ? <As ref={words} className={className}>{value}</As> : null;
  return <textarea ref={box} rows={1} className={`${className} ${s.box}`} data-one={one || undefined} aria-label={label} placeholder={label} value={draft} onChange={(e) => onChange!(one ? e.target.value.replace(/\n/g, ' ') : e.target.value)} />;
}

/** Changing some words together. Nothing is lost to a stray key: only Cancel, or Escape before anything was changed, drops them. */
export function useDraft<T extends Record<string, string>>(now: T, save: (changed: Partial<T>, done: () => void) => void) {
  const [draft, setDraft] = useState<T | null>(null), changed = draft ? (Object.fromEntries(Object.entries(draft).filter(([k, v]) => v.trim() !== now[k]!.trim()).map(([k, v]) => [k, v.trim()])) as Partial<T>) : {}, any = Object.keys(changed).length > 0;
  const stop = () => setDraft(null), done = () => { if (any) save(changed, stop); else stop(); };
  return {
    on: !!draft, any, begin: () => setDraft(now), stop, done,
    of: (k: keyof T & string) => ({ value: now[k]!, draft: draft?.[k], onChange: (v: string) => setDraft((d) => d && { ...d, [k]: v }) }),
    keys: (e: KeyboardEvent) => { if (!draft || e.nativeEvent.isComposing) return; const one = (e.target as HTMLElement).dataset.one !== undefined; if (e.key === 'Escape') { e.stopPropagation(); if (!any) stop(); } else if (e.key === 'Enter' && (one || e.metaKey || e.ctrlKey)) { e.preventDefault(); done(); } },
  };
}
/** The two ways out of changing something. */
export const SaveOrNot = ({ busy, any = true, onSave, onStop }: { busy?: boolean; any?: boolean; onSave(): void; onStop(): void }) =>
  <div className={s.out}><Button size="small" onClick={onStop}>Cancel</Button><Button size="small" look="main" busy={busy} disabled={!any} onClick={onSave}>Save</Button></div>;

import { useImperativeHandle, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { Icon } from './Icon';
import s from './say.module.css';

export interface SayHandle { focus(): void; blur(): void }
/** The one input. In Study it is your answer, in the library it is what you want to know, after an answer it is a question about it. */
export function Say({ value, onChange, onSend, placeholder, label = placeholder, disabled, before, mic, ref, lines = 5 }: { value: string; onChange(v: string): void; onSend(): void; placeholder: string; label?: string; disabled?: boolean; before?: ReactNode; /** What sits at the end while nothing is typed. */ mic?: ReactNode; ref?: Ref<SayHandle>; lines?: number }) {
  const box = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => box.current?.focus({ preventScroll: true }), blur: () => box.current?.blur() }));
  useLayoutEffect(() => { const el = box.current!, cap = 24 * lines + 28; el.style.maxHeight = cap + 'px'; el.style.height = '0'; el.style.height = Math.min(el.scrollHeight, cap) + 'px'; }, [value, lines]);
  const key = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (value.trim()) onSend(); } };
  return <form className={s.say} onSubmit={(e) => { e.preventDefault(); if (value.trim()) onSend(); }} onClick={() => box.current?.focus()}>
    {before}
    <textarea ref={box} dir="auto" rows={1} value={value} disabled={disabled} placeholder={placeholder} aria-label={label} enterKeyHint="send" autoCapitalize="sentences" autoComplete="off" onChange={(e) => onChange(e.target.value)} onKeyDown={key} />
    {value.trim() || !mic ? <button type="submit" className={s.send} aria-label="Send" disabled={!value.trim() || disabled}><Icon name="send" /></button> : mic}
  </form>;
}

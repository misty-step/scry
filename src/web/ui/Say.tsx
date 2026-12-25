import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { Icon } from './Icon';
import s from './say.module.css';

/** Maximum box height: full requested lines on normal screens, trimmed on short phone-keyboard viewports so the question stays readable. */
function capFor(lines: number): number {
  const base = 24 * lines + 28, v = window.visualViewport, h = v ? v.height * v.scale : window.innerHeight;
  const top = document.querySelector('nav')?.getBoundingClientRect().height || 44;
  return Math.min(base, Math.max(44, Math.floor(Math.max(0, h - top - 76) * 0.48)));
}

export interface SayHandle { focus(): void; blur(): void }
/** The one input. In Study it is your answer, in the library it is what you want to know, after an answer it is a question about it. */
export function Say({ value, onChange, onSend, placeholder, label = placeholder, disabled, before, mic, ref, lines = 5 }: { value: string; onChange(v: string): void; onSend(): void; placeholder: string; label?: string; disabled?: boolean; before?: ReactNode; /** What sits at the end while nothing is typed. */ mic?: ReactNode; ref?: Ref<SayHandle>; lines?: number }) {
  const form = useRef<HTMLFormElement>(null), box = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => box.current?.focus({ preventScroll: true }), blur: () => box.current?.blur() }));
  const fit = () => {
    const el = box.current; if (!el) return;
    const cap = capFor(lines), top = el.scrollTop;
    el.dataset.cap = String(cap);
    el.style.height = '0'; el.style.height = Math.min(el.scrollHeight, cap) + 'px';
    el.scrollTop = top;
  };
  useLayoutEffect(fit, [value, lines]);
  useEffect(() => {
    const v = window.visualViewport;
    v?.addEventListener('resize', fit); addEventListener('resize', fit);
    return () => { v?.removeEventListener('resize', fit); removeEventListener('resize', fit); };
  }, [lines]);
  // On iPhone Safari, focusing an empty bottom box while momentarily far up the page keeps Safari from panning the viewport.
  useEffect(() => {
    const el = form.current; if (!el || !CSS.supports('-webkit-touch-callout', 'none')) return;
    let moved = false;
    const start = () => { moved = false; }, move = () => { moved = true; };
    const end = (e: TouchEvent) => {
      const ta = box.current;
      if (!ta || moved || ta.disabled || ta.value || ta === document.activeElement || (e.target as Element).closest?.('button')) return;
      e.preventDefault(); ta.style.transform = 'translateY(-2000px)'; ta.focus({ preventScroll: true }); requestAnimationFrame(() => { ta.style.transform = ''; });
    };
    el.addEventListener('touchstart', start, { passive: true }); el.addEventListener('touchmove', move, { passive: true }); el.addEventListener('touchend', end);
    return () => { el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move); el.removeEventListener('touchend', end); };
  }, []);
  const key = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (value.trim()) onSend(); } };
  return <form ref={form} className={s.say} onSubmit={(e) => { e.preventDefault(); if (value.trim()) onSend(); }} onClick={(e) => { if (!(e.target as Element).closest('button')) box.current?.focus({ preventScroll: true }); }}>
    {before}
    <textarea ref={box} data-cap={capFor(lines)} dir="auto" rows={1} value={value} disabled={disabled} placeholder={placeholder} aria-label={label} enterKeyHint="send" autoCapitalize="sentences" autoComplete="off" onChange={(e) => onChange(e.target.value)} onKeyDown={key} />
    {value.trim() || !mic ? <button type="submit" className={s.send} aria-label="Send" disabled={!value.trim() || disabled}><Icon name="send" /></button> : mic}
  </form>;
}

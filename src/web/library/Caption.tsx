import { useEffect, useRef, type RefObject } from 'react';
import type { Wall } from './wall';
import s from './library.module.css';

/** The name of the picture under the pointer, or reached with the keyboard. A finger opens it instead. */
export function useCaption(page: RefObject<HTMLElement | null>, wall: Wall) {
  const label = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = page.current, tag = label.current; if (!el || !tag) return;
    const hide = () => { delete tag.dataset.on; };
    const show = (a: HTMLElement | null) => {
      if (!a?.dataset.idea || wall.x > 0) { hide(); return; }
      const r = a.getBoundingClientRect(), p = el.getBoundingClientRect(); tag.textContent = a.dataset.idea;
      const half = Math.min(tag.offsetWidth, 280) / 2, x = Math.min(innerWidth - half - 12, Math.max(half + 12, r.left + r.width / 2));
      tag.style.transform = `translate(${Math.round(x - p.left - half)}px, ${Math.round(r.bottom - p.top)}px)`; tag.dataset.on = '';
    };
    const over = (e: PointerEvent) => { if (e.pointerType === 'mouse') show((e.target as Element).closest<HTMLElement>('a[data-idea]')); }, focus = (e: FocusEvent) => { const a = (e.target as Element).closest<HTMLElement>('a[data-idea]'); show(a?.matches(':focus-visible') ? a : null); };
    el.addEventListener('pointerover', over); el.addEventListener('pointerleave', hide); el.addEventListener('focusin', focus); el.addEventListener('focusout', hide); const off = wall.follow(hide);
    return () => { el.removeEventListener('pointerover', over); el.removeEventListener('pointerleave', hide); el.removeEventListener('focusin', focus); el.removeEventListener('focusout', hide); off(); };
  });
  return <span ref={label} className={s.caption} aria-hidden />;
}

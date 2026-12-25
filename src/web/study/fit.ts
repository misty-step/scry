import { useLayoutEffect, useRef, type RefObject } from 'react';
import { isStill } from './keys';

/** The least share of the height the picture keeps before the words step down a size. */
const ROOM = [0.3, 0.26, 0.22, 0.18, 0.14, 0.1, 0.045], TIGHT = [0.2, 0.17, 0.14, 0.12, 0.1, 0.07, 0.045];
/** The last step, where the words may scroll: a very large text size on a very small phone or a very long card. */
const LAST = ROOM.length;

/** The active growing answer box inside the study screen, if any. */
const answerBox = (el: HTMLElement) => el.querySelector<HTMLTextAreaElement>('textarea[data-cap]');

/** Vertical room a growing answer box may still claim while typing, so typing neither covers the question nor makes it jump. */
function reserve(el: HTMLElement): number {
  const box = answerBox(el);
  if (!box) return 0;
  return Math.max(0, (Number(box.dataset.cap) || 0) - box.clientHeight);
}

/** Collapsible space above the words: the flexible top track on desktop (past the 64 px nav), or the picture track on a phone. */
function headroom(el: HTMLElement, slot: HTMLElement | null): number {
  const rows = getComputedStyle(el).gridTemplateRows.trim().split(/\s+/).map(parseFloat).filter(Number.isFinite);
  if (rows.length === 6) return Math.max(0, rows[0]! - 64);
  if (rows.length >= 7) return Math.max(0, rows[1]!);
  return slot?.clientHeight ?? 0;
}

/**
 * One screen, no scrolling. The picture gives way first, then the words step down in size until everything fits.
 * Measured rather than guessed, so it holds for any language, text size and phone. Writes `data-fit` before anything is painted.
 * `same`: these words were already here at some size, so they keep it if they can.
 */
export function useFit(el: HTMLElement, slot: RefObject<HTMLElement | null>, what: string, same: boolean) {
  const at = useRef(0), size = useRef({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const room = same ? TIGHT : ROOM;
    const fits = (n: number, keep = true) => {
      el.dataset.fit = String(n);
      if (n === LAST) return true;
      if (el.scrollHeight > el.clientHeight + 1) return false;
      if ((slot.current?.clientHeight ?? 0) < room[n]! * el.clientHeight) return false;
      return !keep || headroom(el, slot.current) + 1 >= reserve(el);
    };
    const settle = (from: number, keep = true) => { let n = from; while (!fits(n, keep)) n++; at.current = n; };
    settle(same ? at.current : 0); size.current = { w: el.clientWidth, h: el.clientHeight };

    // When content changes without a viewport resize (a hint, a web font loading, or typing):
    // while empty, keep the full growth reserve so typing never jumps; while typing, only step down if overflowing.
    const recheck = () => {
      if (at.current >= LAST) return;
      if (!answerBox(el)?.value) { if (!fits(at.current, true)) settle(at.current + 1, true); }
      else if (el.scrollHeight > el.clientHeight + 1) settle(at.current + 1, false);
    };
    // The keyboard opening takes height away. Words that still fit stay the size they are.
    // Width changes or growing viewports re-settle from 0 so the question can reclaim room cleanly.
    const watch = new ResizeObserver(() => {
      if (el.clientHeight === size.current.h && el.clientWidth === size.current.w) { recheck(); return; }
      const less = el.clientHeight < size.current.h && el.clientWidth === size.current.w;
      size.current = { w: el.clientWidth, h: el.clientHeight };
      settle(less ? at.current : 0);
    });
    watch.observe(el); if (slot.current) watch.observe(slot.current);
    for (const child of el.children) if (child !== slot.current && child.tagName !== 'NAV') watch.observe(child);

    let alive = true;
    const fonts = document.fonts;
    const onFont = () => { if (alive) recheck(); };
    fonts?.addEventListener?.('loadingdone', onFont);
    if (fonts && fonts.status !== 'loaded') void fonts.ready.then(onFont);

    return () => { alive = false; watch.disconnect(); fonts?.removeEventListener?.('loadingdone', onFont); };
  }, [el, slot, what, same]);
}

/** How much larger than usual someone wants text to be: 2 at 200%. */
export const textSize = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1;

/** When something has moved, let it slide from where it was seen, even if it was still on its way. Only transforms, and never for the keyboard. */
export function useSlide(ref: RefObject<HTMLElement | null>, what: string) {
  // While this runs the page still shows what was there before, whatever has moved it since: a font, a keyboard, a line that was typed.
  const last = useRef(what), going = useRef<Animation | null>(null), seen = last.current === what ? undefined : ref.current?.getBoundingClientRect().top;
  useLayoutEffect(() => {
    last.current = what; const el = ref.current; if (!el || seen === undefined) return;
    going.current?.cancel(); const by = seen - el.getBoundingClientRect().top;
    going.current = Math.abs(by) > 1 && !isStill() ? el.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.23, 1, .32, 1)' }) : null;
  }, [ref, what]);
}

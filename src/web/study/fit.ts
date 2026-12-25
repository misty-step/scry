import { useLayoutEffect, useRef, type RefObject } from 'react';
import { isStill } from './keys';

/** The least share of the height the picture keeps before the words step down a size. */
const ROOM = [0.3, 0.26, 0.22, 0.18, 0.14, 0.1, 0.045], TIGHT = [0.2, 0.17, 0.14, 0.12, 0.1, 0.07, 0.045];
/** The last step, where the words may scroll: a very large text size on a very small phone or a very long card. */
const LAST = ROOM.length;

/** Vertical room a growing answer box may still claim while typing, so typing neither covers the question nor makes it jump. */
function reserve(el: HTMLElement): number {
  const box = el.querySelector<HTMLTextAreaElement>('textarea[data-cap]');
  if (!box) return 0;
  return Math.max(0, (Number(box.dataset.cap) || 0) - box.clientHeight);
}

/** Collapsible space above the words: the flexible top track on desktop (past the 64 px nav), or the picture track on a phone. */
function headroom(el: HTMLElement, slot: HTMLElement | null): number {
  const rows = getComputedStyle(el).gridTemplateRows.split(' ').map(parseFloat);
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
  const at = useRef(0), height = useRef(0);
  useLayoutEffect(() => {
    const room = same ? TIGHT : ROOM;
    const fits = (n: number) => {
      el.dataset.fit = String(n);
      if (n === LAST) return true;
      return el.scrollHeight <= el.clientHeight + 1 && (slot.current?.clientHeight ?? 0) >= room[n]! * el.clientHeight && headroom(el, slot.current) + 1 >= reserve(el);
    };
    const settle = (from: number) => { let n = from; while (!fits(n)) n++; at.current = n; };
    settle(same ? at.current : 0); height.current = el.clientHeight;
    // The keyboard opening takes height away. Words that still fit stay the size they are.
    // What is typed may take more lines than its boxes did, or fewer: then the words step down one size, and never back up under the hand.
    const watch = new ResizeObserver(() => {
      if (el.clientHeight === height.current) { if (el.scrollHeight > el.clientHeight + 1 && at.current < LAST) settle(at.current + 1); return; }
      const less = el.clientHeight < height.current; height.current = el.clientHeight; settle(less ? at.current : 0);
    });
    watch.observe(el); if (slot.current) watch.observe(slot.current);
    for (const child of el.children) if (child !== slot.current && child.tagName !== 'NAV') watch.observe(child);
    return () => watch.disconnect();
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

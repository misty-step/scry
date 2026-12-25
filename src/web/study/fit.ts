import { useLayoutEffect, useRef, type RefObject } from 'react';
import { isStill } from './keys';
import s from './study.module.css';

/** The least share of the height the picture keeps before the words step down a size. */
const ROOM = [0.3, 0.26, 0.22, 0.18, 0.14, 0.1, 0.045], TIGHT = [0.2, 0.17, 0.14, 0.12, 0.1, 0.07, 0.045];
/** The last step, where the words may scroll: a very large text size on a very small phone. */
const LAST = ROOM.length;
/** From here on text is already at its smallest size; reserving room for more typed lines would only force scrolling too soon. */
const SMALLEST = 5;

/**
 * One screen, no scrolling. The picture gives way first, then the words step down in size until everything fits.
 * Measured rather than guessed, so it holds for any language, text size and phone. Writes `data-fit` before anything is painted.
 * `same`: these words were already here at some size, so they keep it if they can.
 */
export function useFit(el: HTMLElement, slot: RefObject<HTMLElement | null>, what: string, same: boolean) {
  const at = useRef(0), size = useRef({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const room = same ? TIGHT : ROOM, wide = () => matchMedia('(min-width: 900px)').matches;
    const part = (name: string | undefined) => (name ? el.querySelector<HTMLElement>(`.${name}`) : null);
    const box = () => el.querySelector<HTMLTextAreaElement>('textarea');
    const grow = () => { const b = box(); return b ? Math.max(0, (parseFloat(b.style.maxHeight) || 0) - b.offsetHeight) : 0; };
    const tight = () => {
      if (el.scrollHeight > el.clientHeight + 1) return true;
      const frame = el.getBoundingClientRect(), main = part(s.main), form = main?.querySelector<HTMLElement>('form') ?? main;
      if (form && form.getBoundingClientRect().bottom > frame.bottom + 1) return true;
      const above = [part(s.words), part(s.part)].filter((x): x is HTMLElement => !!x && x.offsetHeight > 0);
      return !!(form && above.length && form.getBoundingClientRect().top < Math.max(...above.map((x) => x.getBoundingClientRect().bottom)) - 1);
    };
    const spare = () => {
      if (!wide()) return slot.current?.clientHeight ?? 0;
      const frame = el.getBoundingClientRect(), first = part(s.words), last = part(s.rest) ?? part(s.main);
      if (!first || !last) return el.clientHeight;
      return Math.max(0, first.getBoundingClientRect().top - frame.top - 64) + Math.max(0, frame.bottom - last.getBoundingClientRect().bottom - 20);
    };
    const fits = (n: number, reserve: boolean) => {
      el.dataset.fit = String(n);
      if (n === LAST) return true;
      if (tight()) return false;
      if (!wide() && (slot.current?.clientHeight ?? 0) < room[n]! * el.clientHeight) return false;
      return !reserve || n >= SMALLEST || spare() >= grow();
    };
    const settle = (from: number, reserve: boolean) => { let n = from; while (!fits(n, reserve)) n++; at.current = n; };
    settle(same ? at.current : 0, true); size.current = { w: el.clientWidth, h: el.clientHeight };
    // The keyboard opening takes height away. Words that still fit stay the size they are.
    // What is typed may take more lines than its boxes did, or fewer: then the words step down one size, and never back up under the hand.
    const watch = new ResizeObserver(() => {
      if (el.clientHeight === size.current.h && el.clientWidth === size.current.w) {
        const empty = !box()?.value;
        if (empty) { if (!fits(at.current, true) && at.current < LAST) settle(at.current + 1, true); }
        else if (tight() && at.current < LAST) settle(at.current + 1, false);
        return;
      }
      const less = el.clientHeight < size.current.h && el.clientWidth === size.current.w;
      size.current = { w: el.clientWidth, h: el.clientHeight };
      settle(less ? at.current : 0, true);
    });
    watch.observe(el); if (slot.current) watch.observe(slot.current);
    for (const child of el.children) if (child !== slot.current && !(s.stage && child.classList.contains(s.stage))) watch.observe(child);
    const fonts = document.fonts, onFont = () => { if (!box()?.value) settle(same ? at.current : 0, true); else if (tight() && at.current < LAST) settle(at.current + 1, false); };
    fonts?.addEventListener?.('loadingdone', onFont);
    return () => { watch.disconnect(); fonts?.removeEventListener?.('loadingdone', onFont); };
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

import { isTouch } from '../lib/look';

/**
 * A surface that is dragged keeps its touches to itself. Otherwise Chrome takes a quick drag for a scroll that is still rolling
 * and swallows the next tap, which is the one on Done.
 */
export function keepTouches(el: HTMLElement) {
  const mine = (e: TouchEvent) => { if (e.cancelable) e.preventDefault(); };
  el.addEventListener('touchmove', mine, { passive: false }); return () => el.removeEventListener('touchmove', mine);
}

/** Focus goes where a screen reader or a key should find it. Under a thumb it needs no ring; coming back to it with Tab shows one. */
export function rest(el: HTMLElement | null) {
  if (!el) return; if (isTouch()) { el.dataset.quiet = ''; el.addEventListener('blur', () => { delete el.dataset.quiet; }, { once: true }); }
  el.focus({ preventScroll: true });
}

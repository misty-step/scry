/**
 * Going from page to page in the library. A picture that is tapped grows into its page and goes back to its place afterwards:
 * one page lets go of it, the next picks it up where it was.
 */
import { flushSync } from 'react-dom';
import { isStill } from '../study/keys';

// ── The picture that goes along ──────────────────────────────────────────────

/** Top left and side, in the window. */
export interface Place { x: number; y: number; side: number }
const loose = new Map<string, { at: Place; when: number }>();

/** Leave a picture where it is, for the next page. */
export function let_go(idea: string, el: Element) { const r = el.getBoundingClientRect(), side = Math.min(r.width, r.height); if (side && r.bottom > 0 && r.top < innerHeight) loose.set(idea, { at: { x: r.left + (r.width - side) / 2, y: r.top + (r.height - side) / 2, side }, when: performance.now() }); }
/** Where the page before left this picture, if that was just now. */
export function pick_up(idea: string): Place | null { const l = loose.get(idea); if (!l) return null; loose.delete(idea); return performance.now() - l.when < 1200 && !isStill() ? l.at : null; }

// ── The way here ─────────────────────────────────────────────────────────────

/** Every page of this visit, and which of them this is. The browser keeps the same list, but does not tell. */
let trail = [location.pathname], here = 0, returning = false;
addEventListener('pushState', () => { returning = false; if (location.pathname !== trail[here]) { trail = [...trail.slice(0, here + 1), location.pathname]; here++; } });
addEventListener('replaceState', () => { trail[here] = location.pathname; });
addEventListener('popstate', (e: PopStateEvent & { hasUAVisualTransition?: boolean }) => {
  const to = location.pathname; returning = true;
  if (trail[here - 1] === to) here--; else if (trail[here + 1] === to) here++; else { trail = [to]; here = 0; }
  // A phone that slid the old page in under a thumb has shown the way back already.
  if (e.hasUAVisualTransition) loose.clear();
}, { capture: true });
/** The page before this one, as a link. */
export const before = () => (here > 0 ? '~' + trail[here - 1]! : null);

/** A page that is loaded by itself is not there at once. Nothing fades until it is. */
async function arrived(was: Element | null) { for (let n = 0; n < 60 && [null, was].includes(document.querySelector('main')); n++) await new Promise((r) => setTimeout(r, 4)); }
/** Go to another page while this one fades. Where the browser cannot, or the keyboard asked, it simply changes. */
export function turn(go: () => void | Promise<void>) {
  if (!document.startViewTransition || isStill()) { void go(); return; }
  const was = document.querySelector('main'), t = document.startViewTransition(async () => { let wait: void | Promise<void> = undefined; flushSync(() => { wait = go(); }); await wait; await arrived(was); await new Promise((r) => setTimeout(r)); }), fade = (part: string, from: number, to: number) => document.documentElement.animate({ opacity: [from, to] }, { duration: 180, easing: 'cubic-bezier(.23, 1, .32, 1)', fill: 'both', pseudoElement: `::view-transition-${part}(root)` });
  t.ready.then(() => { fade('old', 1, 0); fade('new', 0, 1); }).catch(() => {});
}
/** Have the pages one goes to from here ready, so that they open at once. */
export const expect = () => { void import('./IdeaPage'); void import('./TopicPage'); void import('./ReadPage'); };
/** Back to the page before. When there is none, to where this page belongs. */
export function goBack(home: string, go: (to: string) => void) {
  if (here > 0) turn(() => new Promise<void>((done) => { addEventListener('popstate', () => setTimeout(done), { once: true }); history.back(); })); else turn(() => go(home));
}
/** Whether this page was gone back to, not opened. */
export const cameBack = () => returning;

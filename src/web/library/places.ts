/** Where someone was on each page, for as long as the app is open: a page that is gone back to is found as it was left. */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { cameBack } from './grow';

interface Place { /** How far down. */ top: number; /** How far along each row. */ rows: Map<string, number>; /** How tall things turned out to be. */ tall: Map<string, number>; /** How much of a long list was there. */ many: number }
const left = new Map<string, Place>();
export const placeOf = (page: string) => { let p = left.get(page); if (!p) left.set(page, (p = { top: 0, rows: new Map(), tall: new Map(), many: 0 })); return p; };

/** What is far off the screen is not laid out, so the browser guesses how tall it is. Whoever comes back finds each thing as tall as it was, and so everything in its place. */
export function useTall(el: RefObject<HTMLElement | null>, page: string, id: string) {
  useLayoutEffect(() => { const it = el.current!; return () => { const s = getComputedStyle(it); placeOf(page).tall.set(id, it.offsetHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom)); }; }, [el, page, id]);
  const [tall] = useState(() => placeOf(page).tall.get(id)); return tall ? { containIntrinsicBlockSize: `auto ${tall}px` } : undefined;
}

/** A long list is given a screenful or two at a time, just before it is reached. */
export function useGrowing(page: string, all: number, by: number, least = 0) {
  const [reached, reach] = useState(() => Math.max(by, cameBack() ? placeOf(page).many : 0)), many = Math.max(reached, least), end = useRef<HTMLDivElement>(null);
  useEffect(() => { placeOf(page).many = many; }, [page, many]);
  useEffect(() => { const el = end.current; if (!el) return; const w = new IntersectionObserver(([e]) => { if (e!.isIntersecting) reach((n) => n + by); }, { rootMargin: '1200px' }); w.observe(el); return () => w.disconnect(); }, [many, all, by]);
  return [many, many < all ? end : null] as const;
}

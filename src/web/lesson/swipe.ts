import { useMemo, useRef, type PointerEvent } from 'react';

export interface Swipe {
  tap(): void;
  /** Dragged sideways this far, on something this wide. */
  move(dx: number, wide: number): void;
  /** Let go at this speed, in pixels per millisecond. */
  end(dx: number, speed: number, wide: number): void;
}
/** Tap to go on, or drag sideways to carry the scene by hand. Dragging up and down stays with the page, and a mouse may still select the words. */
export function useSwipe(on: Swipe) {
  const latest = useRef(on), drag = useRef<{ id: number; x: number; y: number; at: number; on: boolean; words: boolean; past: [number, number][] } | null>(null); latest.current = on;
  return useMemo(() => {
    const over = (e: PointerEvent<HTMLElement>, end: boolean) => {
      const d = drag.current; if (!d || d.id !== e.pointerId) return; drag.current = null;
      if (d.on) { const from = d.past.find(([t]) => e.timeStamp - t < 90) ?? d.past.at(-1)!, ms = e.timeStamp - from[0]; latest.current.end(end ? e.clientX - d.x : 0, end && ms > 8 ? (e.clientX - from[1]) / ms : 0, e.currentTarget.clientWidth); }
      else if (end && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 10 && e.timeStamp - d.at < 700 && !getSelection()?.toString()) latest.current.tap();
    };
    return {
      onPointerDown(e: PointerEvent<HTMLElement>) {
        const el = e.target as Element; if (drag.current || e.button || el.closest('button,a,input,video,iframe')) return;
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, on: false, words: e.pointerType === 'mouse' && !el.closest('[data-show]'), past: [] };
      },
      onPointerMove(e: PointerEvent<HTMLElement>) {
        const d = drag.current; if (!d || d.id !== e.pointerId || d.words) return; let dx = e.clientX - d.x;
        if (!d.on) {
          const dy = Math.abs(e.clientY - d.y); if (dy > 10 && dy > Math.abs(dx)) { drag.current = null; return; }
          if (Math.abs(dx) < 10) return;
          // It starts from where the finger is now, so the scene does not leap the ten pixels it took to be sure.
          d.on = true; d.x += Math.sign(dx) * 10; dx = e.clientX - d.x; e.currentTarget.setPointerCapture(e.pointerId);
        }
        d.past.push([e.timeStamp, e.clientX]); if (d.past.length > 12) d.past.shift();
        latest.current.move(dx, e.currentTarget.clientWidth);
      },
      onPointerUp: (e: PointerEvent<HTMLElement>) => over(e, true), onPointerCancel: (e: PointerEvent<HTMLElement>) => over(e, false),
    };
  }, []);
}
/** The further past the end, the less it follows. */
export const resist = (dx: number, wide: number) => (dx * wide * 0.4) / (wide + 0.55 * Math.abs(dx) * 4);

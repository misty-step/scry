import { useEffect, useRef } from 'react';
import { isTouch } from '../lib/look';

/** Number keys, Enter, Space, arrows and Escape only: letters move with the keyboard layout. */
export function useKeys(keys: Record<string, (() => void) | undefined>) {
  const latest = useRef(keys); latest.current = keys;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as Element; if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || el.closest?.('input,textarea,[role=dialog],[role=menu]')) return;
      const run = latest.current[e.key], press = e.key === 'Enter' || e.key === ' '; if (!run) return;
      // Holding a key down is one press, wherever it lands. A focused button or link already answers to it.
      if (press && e.repeat) { e.preventDefault(); return; } if (press && el.closest?.('button,a')) return;
      e.preventDefault(); run();
    };
    addEventListener('keydown', on); return () => removeEventListener('keydown', on);
  }, []);
}

let keyed = false;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) keyed = true; }, { capture: true });
  window.addEventListener('pointerdown', () => { keyed = false; }, { capture: true });
}
/** Whether the last thing done was a key press. Nothing the keyboard starts is animated. The keys on a phone's screen are touches. */
export const byKeyboard = () => keyed && !isTouch();
/** Nothing should slide: the keyboard drove it, or they asked for less motion. */
export const isStill = () => byKeyboard() || matchMedia('(prefers-reduced-motion: reduce)').matches;

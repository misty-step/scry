import { useEffect, useRef, useState } from 'react';
import type { Judgement, Step } from '../../shared/types';
import { feel, type Moment } from '../lib/sound';
import type { View } from './sitting';

/** How long the grains travel, and how far into that the eye takes them to be home. */
export const TRAVEL = { right: 860, close: 860, miss: 760, waiting: 860 }, HOME = 0.78;
/** While they set off the dust still turns, so something moves on the very next frame. */
const TURNING = 300;

/** The share of grains that come home: all, all but what was missed, or a loose few. */
export function share(judged: Judgement, step: Step | null): number {
  const had = judged.parts.length ? judged.parts.filter((p) => p.got === 'yes').length / judged.parts.length : 0;
  if (judged.by === 'waiting') return (step?.do === 'ask' && step.recall) || 0.5;      // Nobody has read it yet, so the prediction stands.
  return judged.outcome === 'right' ? 1 : judged.outcome === 'close' ? Math.min(0.88, Math.max(0.7, had || 0.84)) : 0.24 + 0.16 * had;
}

/** What the picture does right now, with sound and touch on the frame it clicks together. */
export function useMoment(v: View): { hold: number; judging: boolean; ms: number } {
  const { phase, told, step, hint } = v, judged = told?.judged, kind = !judged ? null : judged.by === 'waiting' ? 'waiting' : judged.outcome, [turning, setTurning] = useState(false), key = told?.key ?? '';
  const calm = useRef(typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches), old = useRef(key + kind);
  useEffect(() => {
    // Coming back to an answer given a while ago is not that moment again.
    if (phase !== 'told' || !kind || old.current === key + kind) return;
    const end = kind === 'waiting' ? null : (kind as Moment); if (calm.current) { if (end) feel(end); return; }
    // The picture's clock adds up frames, never more than 50 ms each. Counting the same way keeps the click on its frame.
    const home = TRAVEL[kind] * HOME; let frame = 0, last = 0, spent = 0; setTurning(true); feel('gather', home);
    const tick = (t: number) => { spent += last ? Math.min(50, t - last) : 16; last = t; if (spent >= home) { if (end) feel(end); return; } frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick); const off = setTimeout(() => setTurning(false), TURNING);
    return () => { cancelAnimationFrame(frame); clearTimeout(off); setTurning(false); };
  }, [phase, kind, key]);
  const hold = phase === 'told' && judged ? share(judged, step) : phase === 'lesson' || phase === 'whole' ? 1 : phase === 'ask' && hint !== null ? 0.13 : 0;
  return { hold, judging: phase === 'judging' || phase === 'opening' || turning, ms: kind ? TRAVEL[kind] : phase === 'ask' ? 820 : 700 };
}

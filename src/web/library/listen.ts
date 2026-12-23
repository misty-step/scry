import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { sentences } from '../talk/sentences';
import { hush, say, useSpeaker, type Piece } from '../talk/speaker';
import { toast } from '../ui/Toast';
import type { Spot } from './reading';

/** What is being read aloud. `now` is null until its first sentence is heard. */
export interface Heard { spot: number; now: string | null }

/** Reads a page aloud from any place on it to its end, and says which sentence is being heard. */
export function useListening(spots: Spot[]) {
  const { now } = useSpeaker(), [at, setAt] = useState<Heard | null>(null), run = useRef(0), list = useRef<{ spot: number; words: string }[]>([]), reached = useRef(0), listening = at !== null;
  const stop = () => { if (run.current) { run.current = 0; hush(); setAt(null); } };
  const begin = (from: number) => {
    const spot = Math.max(0, Math.min(spots.length - 1, from)), mine = (run.current = performance.now()); list.current = spots.slice(spot).flatMap((s, k) => sentences(s.words).map((words) => ({ spot: spot + k, words }))); reached.current = 0; setAt({ spot, now: null });
    void say(aloud(list.current, spots)).then((how) => { if (run.current !== mine) return; run.current = 0; setAt(null); if (how === 'silent') toast({ say: 'Scry can’t speak right now. Check your connection.', bad: true }); });
  };
  // The same words can stand in two places. The voice only goes forward, so it is at the next one.
  useLayoutEffect(() => {
    if (!run.current || now === null) return; const k = list.current.findIndex((x, n) => n >= reached.current && x.words === now); if (k < 0) return;
    reached.current = k; setAt({ spot: list.current[k]!.spot, now });
  }, [now]);
  // The voice stops first. Only then does Escape leave the page.
  useEffect(() => {
    if (!listening) return; const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); stop(); } }; addEventListener('keydown', key, true); return () => removeEventListener('keydown', key, true);
  }, [listening]);
  useLit(listening); useEffect(() => stop, []);
  return { at, begin, stop, next: () => { if (at) begin(at.spot + 1); }, back: () => { if (at) begin(at.spot - 1); } };
}
async function* aloud(list: { spot: number; words: string }[], spots: Spot[]): AsyncGenerator<Piece> { for (const [k, { spot, words }] of list.entries()) { yield words; if (list[k + 1] && list[k + 1]!.spot !== spot) yield { rest: spots[spot]!.rest }; } }

/** A phone lets its screen go dark when nobody touches it, and the voice would stop with it. */
function useLit(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return; let live = true, lock: WakeLockSentinel | undefined; const hold = () => void navigator.wakeLock.request('screen').then((l) => { if (live) lock = l; else void l.release(); }, () => {});
    hold(); return () => { live = false; void lock?.release(); };
  }, [on]);
}

/** The time slider: which moment each point of it stands for, and what would be left then if you stopped today. */
import { DAY, standing } from '../../shared/memory';
import type { IdeaCard, Memory } from '../../shared/types';

/** What a scale moves through time: the wall of the library, or the map. `x` is 0 now and 1 next year. */
export interface Time { readonly x: number; /** Where it is on its way to */ readonly bound: number; /** Not on its way anywhere */ readonly resting: boolean; drag(to: number): void; go(to: number, ms?: number): void; /** It is about to be moved */ warm(): void; follow(f: (x: number) => void): () => void }
const within = (x: number) => Math.min(1, Math.max(0, x));
/** Time for a page that draws nothing itself: it says where it is, on the way too. */
export class Passing implements Time {
  x = 0; bound = 0; private followers = new Set<(x: number) => void>(); private frame = 0;
  follow(f: (x: number) => void) { this.followers.add(f); return () => { this.followers.delete(f); }; }
  warm() {}
  get resting() { return this.x === this.bound; }
  drag(to: number) { cancelAnimationFrame(this.frame); this.bound = within(to); this.put(this.bound); }
  go(to: number, ms = 520 + 620 * Math.abs(to - this.x)) {
    cancelAnimationFrame(this.frame); this.bound = within(to); if (matchMedia('(prefers-reduced-motion: reduce)').matches) { this.put(this.bound); return; }
    const from = this.x, start = performance.now(), on = (t: number) => { const p = within((t - start) / ms); this.put(from + (to - from) * (p < 0.5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2)); if (p < 1) this.frame = requestAnimationFrame(on); }; this.frame = requestAnimationFrame(on);
  }
  private put(x: number) { if (x === this.x) return; this.x = x; for (const f of this.followers) f(x); }
}

/** Moments people think in, each given the room its name needs. Between two of them, equal steps multiply. */
export const MOMENTS = [
  { x: 0, days: 0, name: 'Now' }, { x: 0.2, days: 1, name: 'Tomorrow' }, { x: 0.453, days: 7, name: 'Next week' }, { x: 0.7, days: 91, name: '3 months' }, { x: 1, days: 365, name: 'Next year' },
] as const;

export function daysAt(x: number): number {
  const n = MOMENTS.findIndex((m) => x <= m.x); if (n <= 0) return n < 0 ? 365 : 0;
  const a = MOMENTS[n - 1]!, b = MOMENTS[n]!, from = Math.log1p(a.days), to = Math.log1p(b.days);
  return Math.expm1(from + ((to - from) * (x - a.x)) / (b.x - a.x));
}

/** "tomorrow", "in 3 weeks", "next year": how far ahead, in the words the scale uses. */
export function ahead(days: number): string {
  if (days < 0.75) return 'later today';
  if (days < 1.5) return 'tomorrow';
  if (days >= 360) return 'next year';
  const whole = Math.round(days); if (whole === 7) return 'next week';
  return whole < 14 ? `in ${whole} days` : whole < 60 ? `in ${Math.round(whole / 7)} weeks` : `in ${Math.min(11, Math.round(whole / 30.4))} months`;
}

/** Minutes a day, as a person would say it. */
export const aDay = (n: number, about = '') => (n < 0.75 ? 'under a minute a day' : `${about}${Math.round(n)} min a day`);
/** How many new ideas that is. */
export const often = (perDay: number) => { const n = Math.ceil(perDay), gap = Math.round(1 / Math.max(perDay, 0.03)); return n > 1 ? `${n} new ideas a day` : gap > 1 ? `one new idea every ${gap} days` : 'one new idea a day'; };

/** The next place an arrow key goes: a day at a time at first, then weeks, then months. */
export function step(x: number, by: 1 | -1): number {
  const here = ahead(daysAt(x)); for (let to = x + by * 0.002; to > 0 && to < 1; to += by * 0.002) { const there = ahead(daysAt(to)); if (there !== here) return there === 'next year' ? 1 : to; }
  return by > 0 ? 1 : 0;
}

/** Evenly spaced members of a list, when all of them would take too long to look at sixty times a second. */
const some = <T>(list: T[], most: number) => (list.length <= most ? list : Array.from({ length: most }, (_, i) => list[Math.floor((i * list.length) / most)]!));
export const memoriesOf = (ideas: IdeaCard[]) => ideas.flatMap((i) => (i.memory ? [i.memory] : []));
const total = (memories: Memory[], when: number) => memories.reduce((n, m) => n + standing(m, when), 0);

/** How many of these someone would recall if asked about all of them: the same share as the grains still in place. Answered sixty times a second, so it follows a few hundred of them from the true number now. */
export function counter(memories: Memory[], now: number) {
  const few = some(memories, 600), start = total(few, now), whole = total(memories, now);
  return (when: number) => (start && when > now ? Math.min(Math.round(whole), Math.round((whole * total(few, when)) / start)) : Math.round(whole));
}
/** How whole a topic's title is. One not begun yet has nothing to lose. */
export function strength(memories: Memory[], when: number): number { const seen = some(memories, 60); return seen.length ? total(seen, when) / seen.length : 1; }
export const whenAt = (now: number, x: number) => now + daysAt(x) * DAY;

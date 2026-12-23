/** Predicting recall, and what a day is. The same few lines run on the server, in the app (for the time slider) and in the terminal. */
import { curve, FSRS7_DEFAULT_WEIGHTS } from 'ts-fsrs/models/fsrs-7';
import type { Memory } from './types.ts';

export const MINUTE = 60_000, HOUR = 3_600_000, DAY = 86_400_000;

/** How someone remembers: like everyone, or the way their own answers have taught Scry (server/learn/mind.ts). */
export interface Mind { readonly weights: readonly number[]; /** The longest gap these are trusted with, in days */ readonly far: number }
export const EVERYONE: Mind = { weights: FSRS7_DEFAULT_WEIGHTS, far: 36_500 };
let mine = EVERYONE;
/** In the app and the terminal there is one person. The server has many, and always says whose memory it means. */
export const rememberLike = (mind: Mind | null | undefined) => { mine = mind ?? EVERYONE; };

/** The chance of recalling an idea at `when`. An idea never asked has none. */
export function recallAt(memory: Pick<Memory, 's' | 'f' | 'd' | 'at' | 'reps'> | null, when: number, mind: Mind = mine): number {
  if (!memory || !memory.reps || memory.s <= 0) return 0;
  return curve(mind.weights, Math.max(0, (when - memory.at) / DAY), { stability: memory.s, stabilityFast: memory.f, difficulty: memory.d }).retrievability;
}

/** How whole an idea's picture is. A miss stays visible until the idea is recalled again, however fresh the correction is. */
export const standing = (memory: Memory | null, when: number, mind?: Mind) => Math.min(recallAt(memory, when, mind), memory?.misses ? 0.4 : 1);

// ── Days ─────────────────────────────────────────────────────────────────────

/** A learner's day starts at four in the morning: someone still up at half past midnight has not slept on anything yet. */
const DAWN = 4 * HOUR;

const clocks = new Map<string, Intl.DateTimeFormat>();
/** How far the clocks of `tz` are ahead of UTC at a moment. */
function ahead(when: number, tz: string): number {
  let clock = clocks.get(tz);
  if (!clock) {
    const make = (timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    try { clock = make(tz || 'UTC'); } catch { clock = make('UTC'); }        // a zone this machine has never heard of
    if (clocks.size > 500) clocks.clear();
    clocks.set(tz, clock);
  }
  const p: Record<string, number> = {}; for (const { type, value } of clock.formatToParts(when)) p[type] = Number(value);
  return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute, p.second) - Math.floor(when / 1000) * 1000;
}

const dawns = new Map<string, number>();
/** When day number `day` begins in `tz`. Right on the days when clocks change, and when a country skips a day. */
export function startOf(day: number, tz: string): number {
  const key = day + tz; let at = dawns.get(key);
  if (at === undefined) {
    // Four o'clock by the clocks of the day before, and by those of the day after. If they differ, the one that really reads four is meant.
    const four = day * DAY + DAWN, a = four - ahead(four - DAY, tz), b = four - ahead(four + DAY, tz), real = (t: number) => t + ahead(t, tz) === four;
    at = a === b ? a : [Math.min(a, b), Math.max(a, b)].find(real) ?? a;
    if (dawns.size > 50_000) dawns.clear();
    dawns.set(key, at);
  }
  return at;
}
/** Which day of a learner's life this is, counted from 1970. The same number means the same day, so two of them apart is two nights' sleep. */
export function dayOf(when: number, tz: string): number {
  let day = Math.floor((when - DAWN) / DAY);
  while (startOf(day, tz) > when) day--;
  while (startOf(day + 1, tz) <= when) day++;
  return day;
}
/** The start of the learner's day containing `when`: four in the morning, where they are. */
export const dayStart = (when: number, tz: string) => startOf(dayOf(when, tz), tz);
/** The first moment of their next day. */
export const nextDay = (when: number, tz: string) => startOf(dayOf(when, tz) + 1, tz);

/** "in a few minutes", "tomorrow", "in 5 days", "in 3 months": when an idea comes back, in words. */
export function until(due: number, now: number, tz = Intl.DateTimeFormat().resolvedOptions().timeZone): string {
  if (due <= now) return 'now';
  const days = dayOf(due, tz) - dayOf(now, tz);
  if (days <= 0) return due - now < 90 * MINUTE ? 'in a few minutes' : 'later today';
  if (days === 1) return 'tomorrow';
  if (days < 14) return `in ${days} days`;
  if (days < 60) return `in ${Math.round(days / 7)} weeks`;
  if (days < 700) return `in ${Math.round(days / 30.4)} months`;
  return `in ${Math.round(days / 365)} years`;
}

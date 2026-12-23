/**
 * What an answer does to memory. Everything here is pure: the same idea with the same evidence, target and person always has the
 * same memory, on any machine, in any month. That is what lets a memory be thrown away and made again from the log (log.ts).
 * To bring in a history from elsewhere, sort it by time and give it to `replay`.
 */
import { FSRS7Algorithm, FSRS7_MODEL_BOUNDS } from 'ts-fsrs/models/fsrs-7';
import { DAY, dayOf, EVERYONE, startOf, type Mind } from '../../shared/memory.ts';
import type { Memory, Outcome, Rung } from '../../shared/types.ts';

/** Memory with the two fields only the scheduler needs. */
export interface Held extends Memory {
  /** 1: has never been solid yet · 2: has been, even if it was missed since */ state: number;
  /** 1: due the next day whatever the model says · 0: due when the model says */ step: number;
}
/** What one answer said about one idea. */
export interface Evidence {
  at: number;
  /** Where they were, because which day it was depends on it. */ tz: string;
  outcome: Outcome;
  /** A hint was given, or it took a second try. */ help?: boolean;
  /** "I know this", said before any lesson. */ already?: boolean;
}

const models = new WeakMap<Mind, FSRS7Algorithm>();
/** The model of one person's memory. */
export const modelOf = (mind: Mind) => { let model = models.get(mind); if (!model) models.set(mind, (model = new FSRS7Algorithm(mind.weights, FSRS7_MODEL_BOUNDS))); return model; };

/** How the model hears an answer. */
export const MISS = 1, HARD = 2, GOOD = 3, EASY = 4;
export const gradeOf = (e: Pick<Evidence, 'outcome' | 'help' | 'already'>, first: boolean) => (e.outcome === 'miss' ? MISS : e.outcome !== 'right' || e.help ? HARD : first && e.already ? EASY : GOOD);
/** One answer, however good, is trusted for two weeks at most. After that, five years. */
export const FIRST_AT_MOST = 14, AT_MOST = 1825;

/** A number from 0 to 1 that is always the same for this lot at this review. */
function draw(lot: string, reps: number): number {
  let h = 2166136261; for (const c of `${lot}:${reps}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}
/** Ideas learned together should not come back together for ever, so long intervals give a little, up or down. */
function spread(days: number, by: number): number {
  if (days < 2.5) return Math.round(days);
  const give = 1 + 0.15 * (Math.min(days, 7) - 2.5) + 0.1 * Math.max(0, Math.min(days, 20) - 7) + 0.05 * Math.max(0, days - 20), low = Math.max(2, Math.round(days - give)), high = Math.round(days + give);
  return low + Math.floor(by * (high - low + 1));
}
/** Days until recall falls to `keep`, before any spread. */
export const interval = (m: Pick<Memory, 's' | 'f' | 'd'>, keep: number, mind: Mind = EVERYONE) => Math.min(mind.far, modelOf(mind).next_interval({ stability: m.s, stabilityFast: m.f, difficulty: m.d }, keep));

/**
 * When to ask again. Always the start of a day: nothing trickles in during an afternoon. `lot` decides the spread: an idea's own ID, or
 * for the lines of a text the text's, so that they stay together.
 */
export function dueOf(lot: string, m: Held, keep: number, tz: string, mind: Mind = EVERYONE): number {
  const days = m.step ? 1 : Math.min(m.reps === 1 ? FIRST_AT_MOST : AT_MOST, spread(interval(m, keep, mind), draw(lot, m.reps)));
  return startOf(dayOf(m.at, tz) + Math.max(1, days), tz);
}

/** One answer moves one memory. `taught` is when the lesson was, if that is known. Null: they have nothing to remember yet. */
export function learn(lot: string, before: Held | null, e: Evidence, keep: number, taught = 0, mind: Mind = EVERYONE): Held | null {
  const day = dayOf(e.at, e.tz), missed = e.outcome === 'miss', first = !before?.reps;
  // They thought they knew it and did not. That is for the lesson to put right. There is no memory to weaken.
  if (first && missed && e.already) return before;
  // One day moves a memory once. Another look the same day clears a miss or records one, and whatever is missed comes back tomorrow.
  if (before && !first && day <= dayOf(before.at, e.tz)) return missed ? { ...before, misses: before.misses + 1, solid: false, step: 1, due: startOf(day + 1, e.tz) } : { ...before, misses: 0 };

  const grade = gradeOf(e, first), right = grade >= GOOD, sure = grade === EASY, was = first ? null : { stability: before!.s, stabilityFast: before!.f, difficulty: before!.d };
  const now = modelOf(mind).next_state(was, first ? 0 : Math.max(0, e.at - before!.at) / DAY, grade);
  // Recalled without help, on a later day than it was learned. A miss undoes it.
  const later = !first || (taught > 0 && day > dayOf(taught, e.tz)), solid = !missed && (!!before?.solid || sure || (later && !e.help));
  const climb = missed ? -1 : right ? (sure ? 2 : 1) : 0;
  const held: Held = {
    s: now.stability, f: now.stabilityFast, d: now.difficulty, at: e.at, due: 0, state: solid || before?.state === 2 ? 2 : 1, step: missed || (first && !solid) ? 1 : 0,
    reps: (before?.reps ?? 0) + 1, lapses: (before?.lapses ?? 0) + (missed && !first ? 1 : 0), misses: missed ? (before?.misses ?? 0) + 1 : 0, solid, rung: Math.min(5, Math.max(1, (before?.rung ?? 2) + climb)) as Rung,
  };
  return { ...held, due: dueOf(lot, held, keep, e.tz, mind) };
}

/** The memory that all this evidence leaves, oldest first. `lot` is the idea's ID. `from` is where the log starts, for a memory that came from elsewhere. */
export const replay = (lot: string, all: Evidence[], keep: number, from: Held | null = null, taught = 0, mind: Mind = EVERYONE) => all.reduce((m, e) => learn(lot, m, e, keep, taught, mind), from);

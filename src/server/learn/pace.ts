/** How long things take this person, so that ten minutes means about ten minutes. Learned from their own answers, as soon as there are enough of them. */
import { MINUTE } from '../../shared/memory.ts';
import type { IdeaKind, QuestionKind } from '../../shared/types.ts';

/** In milliseconds. */
export interface Pace {
  /** From seeing the question to answering it */ ask(kind: QuestionKind, rung: number): number;
  /** Going over what comes back */ read: number;
  /** A lesson */ learn(kind: IdeaKind): number;
}
/** Something they did. `took` is 0 when it is not known, as when an agent asked. */
export interface Answered { kind: QuestionKind; rung: number; at: number; took: number }
export interface Taught { kind: IdeaKind; took: number }

const S = 1000, ENOUGH = 12;
/** What each takes someone on an ordinary day, until their own pace is known. A question that asks why takes longer to answer than one that asks what. */
const ASK: Record<QuestionKind, number> = { choose: 9 * S, order: 20 * S, place: 9 * S, recite: 16 * S, spell: 20 * S, estimate: 12 * S, draw: 45 * S, recall: 12 * S }, WHY = 26 * S, READ = 6 * S;
const LEARN: Record<IdeaKind, number> = { concept: 90 * S, fact: 45 * S, word: 45 * S, line: 25 * S, symbol: 20 * S, place: 25 * S, number: 45 * S };
const usual = (kind: QuestionKind, rung: number) => (kind === 'recall' && rung >= 4 ? WHY : ASK[kind]), sort = (kind: QuestionKind, rung: number) => (kind === 'recall' && rung >= 4 ? 'why' : kind);

const within = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));
/** Medians, because one afternoon with the phone face down should not count for anything. */
function middle(n: number[]): number { const s = [...n].sort((a, b) => a - b), k = s.length >> 1; return s.length % 2 ? s[k]! : (s[k - 1]! + s[k]!) / 2; }

/** Their pace, from their latest answers in the order they came and their latest lessons. */
export function pace(answers: Answered[], lessons: Taught[]): Pace {
  const timed = answers.filter((a) => a.took > 0);
  // One number for how quick they are at everything, then their own time for each kind they have met often enough.
  const quick = timed.length >= ENOUGH ? within(middle(timed.map((a) => a.took / usual(a.kind, a.rung))), 0.4, 4) : 1;
  const own = new Map([...Map.groupBy(timed, (a) => sort(a.kind, a.rung))].filter(([, list]) => list.length >= ENOUGH).map(([k, list]) => [k, within(middle(list.map((a) => a.took)), 2 * S, 3 * MINUTE)]));
  // Between two answers lies what the second one took. The rest went on reading what came back from the first.
  const gaps = answers.slice(1).flatMap((a, i) => { const gap = a.at - a.took - answers[i]!.at; return a.took > 0 && gap > 0 && gap < MINUTE ? [gap] : []; });
  const taught = lessons.filter((l) => l.took > 0), slow = taught.length >= 5 ? within(middle(taught.map((l) => l.took / LEARN[l.kind])), 0.3, 4) : 1;
  return { ask: (kind, rung) => own.get(sort(kind, rung)) ?? usual(kind, rung) * quick, read: gaps.length >= ENOUGH ? within(middle(gaps), 2 * S, 30 * S) : READ, learn: (kind) => LEARN[kind] * slow };
}
/** Before anything is known about them. */
export const USUAL = pace([], []);

/** Minutes spent on these. A phone that was put down for an hour counts as one ordinary answer. */
export function spent(answers: Answered[], lessons: Taught[], p: Pace): number {
  const real = (took: number, most: number, otherwise: number) => (took > 0 && took <= most ? took : otherwise);
  return (answers.reduce((n, a) => n + p.read + real(a.took, 3 * MINUTE, p.ask(a.kind, a.rung)), 0) + lessons.reduce((n, l) => n + real(l.took, 10 * MINUTE, p.learn(l.kind)), 0)) / MINUTE;
}

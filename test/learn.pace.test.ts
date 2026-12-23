/** Ten minutes should mean about ten minutes, for whoever it is. */
import { expect, test } from 'vitest';
import { pace, spent, USUAL, type Answered } from '../src/server/learn/pace.ts';
import { plan, type PlanIdea } from '../src/server/learn/planner.ts';
import { DAY, HOUR, MINUTE } from '../src/shared/memory.ts';
import type { IdeaKind, QuestionKind } from '../src/shared/types.ts';

const S = 1000, now = Date.UTC(2026, 5, 3, 1);
/** Answers one after another, each taking this long, with a pause to read in between. */
const answers = (took: number[], o: { kind?: QuestionKind; rung?: number; read?: number } = {}): Answered[] => { let at = now - DAY; return took.map((t) => { at += (o.read ?? 5 * S) + t; return { kind: o.kind ?? 'recall', rung: o.rung ?? 3, at, took: t }; }); };
const of = (n: number, took: number) => Array.from({ length: n }, () => took);

test('until enough is known, everyone gets the usual pace', () => {
  expect(pace(answers(of(5, 60 * S)), []).ask('recall', 3)).toBe(USUAL.ask('recall', 3)); expect(pace([], []).learn('concept')).toBe(USUAL.learn('concept'));
  // Saying why takes longer than saying what, and a drawing longer than a tap.
  expect(USUAL.ask('recall', 4)).toBeGreaterThan(USUAL.ask('recall', 3)); expect(USUAL.ask('draw', 3)).toBeGreaterThan(USUAL.ask('choose', 1));
});
test('someone quick is quick at everything, until their own time for a kind of question is known', () => {
  const p = pace(answers(of(20, 6 * S)), []); expect(p.ask('recall', 3)).toBe(6 * S); expect(p.ask('choose', 1)).toBeCloseTo(USUAL.ask('choose', 1) / 2, 0);
  const both = pace([...answers(of(20, 6 * S)), ...answers(of(20, 11 * S), { kind: 'choose', rung: 1 })], []); expect(both.ask('recall', 3)).toBe(6 * S); expect(both.ask('choose', 1)).toBe(11 * S);
});
test('a phone put down for an hour changes nothing', () => {
  const steady = answers(of(20, 10 * S)), once = answers([...of(10, 10 * S), HOUR, ...of(9, 10 * S)]); expect(pace(once, []).ask('recall', 3)).toBe(pace(steady, []).ask('recall', 3));
  expect(spent([{ kind: 'recall', rung: 3, at: now, took: HOUR }], [], USUAL)).toBeLessThan(1); expect(spent([], [{ kind: 'concept', took: 3 * HOUR }], USUAL)).toBeLessThan(2);
});
test('nobody is taken for impossibly fast or endlessly slow', () => {
  const tap = pace(answers(of(30, 50)), of(10, 1).map((took) => ({ kind: 'concept' as IdeaKind, took }))); expect(tap.ask('recall', 3)).toBe(2 * S); expect(tap.ask('draw', 3)).toBeGreaterThan(10 * S); expect(tap.learn('concept')).toBeGreaterThan(20 * S);
  const slow = pace(answers(of(30, 40 * MINUTE)), of(10, HOUR).map((took) => ({ kind: 'concept' as IdeaKind, took }))); expect(slow.ask('recall', 3)).toBe(3 * MINUTE); expect(slow.learn('concept')).toBeLessThanOrEqual(6 * MINUTE);
});
test('an answer an agent sent without a time is not taken for an instant one', () => { expect(pace(answers(of(30, 0)), []).ask('recall', 3)).toBe(USUAL.ask('recall', 3)); expect(spent([{ kind: 'recall', rung: 3, at: now, took: 0 }], [], USUAL)).toBeGreaterThan(0.2); });
test('lessons have a pace of their own', () => { const p = pace([], of(8, 45 * S).map((took) => ({ kind: 'concept' as IdeaKind, took }))); expect(p.learn('concept')).toBe(45 * S); expect(p.learn('fact')).toBeCloseTo(USUAL.learn('fact') / 2, 0); expect(p.ask('recall', 3)).toBe(USUAL.ask('recall', 3)); });

test('the same ten minutes hold more for someone quick than for someone who takes their time', () => {
  const ideas = Array.from({ length: 200 }, (_, n): PlanIdea => ({ id: `d${n}`, topic: 't', position: n, kind: 'fact', taught: true, ready: true, like: [], help: '', memory: { s: 20, f: 5, d: 4, at: now - 20 * DAY, due: now - DAY, reps: 4, lapses: 0, misses: 0, solid: true, rung: 3 }, questions: [{ id: `d${n}/3`, kind: 'recall', rung: 3, askedAt: 0, tests: [`d${n}`], ready: true, apart: '', missed: false }] }));
  const day = (took: number) => { const p = pace(answers(of(40, took)), []); const steps = plan({ now, tz: 'America/Chicago', pace: p, minutes: 10, spent: 0, topics: [{ id: 't', kind: 'subject', keep: 0.9, position: 0, by: 0, fresh: 0, half: 0 }], ideas, today: [], lastSeen: now - DAY }); return { steps: steps.length, minutes: (steps.length * (took + 5 * S)) / MINUTE }; };
  const quick = day(5 * S), slow = day(40 * S); expect(quick.steps).toBeGreaterThan(slow.steps * 3); for (const d of [quick, slow]) { expect(d.minutes).toBeGreaterThan(9); expect(d.minutes).toBeLessThan(11.5); }
});

/** Scry learns how one person remembers from what they answer, and believes it only when it predicts better. */
import { describe, expect, test } from 'vitest';
import { insert } from '../src/server/db/changes.ts';
import { memoryOf, type MemoryRow } from '../src/server/db/rows.ts';
import type { Env } from '../src/server/env.ts';
import { kinds } from '../src/server/learn/kinds.ts';
import { settle } from '../src/server/learn/log.ts';
import { lookAgain, mindOf } from '../src/server/learn/mind.ts';
import { minds } from '../src/server/learn/morning.ts';
import { calibration, know } from '../src/server/learn/past.ts';
import { replay, type Held } from '../src/server/learn/schedule.ts';
import type { Work } from '../src/server/make/jobs.ts';
import { DAY, EVERYONE, HOUR, MINUTE, nextDay, recallAt, type Mind } from '../src/shared/memory.ts';
import type { Outcome } from '../src/shared/types.ts';
import { BORN, CHOOSE, desk, type Desk } from './learn.db.ts';
import { dice } from './learn.life.ts';

const tz = 'America/Chicago';
/** Someone whose memories last `lasts` times as long as most people's, who meets four ideas a day and answers whatever is due at noon. */
const like = (lasts: number): Mind => ({ weights: EVERYONE.weights.map((w, k) => (k < 4 ? w * lasts : k === 7 ? w + Math.log(lasts) * 0.35 : w)), far: 36_500 });
async function someone(lasts: number, seed: number) {
  const d = await desk(tz), luck = dice(seed), theirs = like(lasts), really = new Map<string, Held>(); await d.topic('all'); let met = 0, n = 0, day = 0;
  const live = async (days: number, fresh = 4) => {
    for (const end = day + days; day < end; day++) {
      const noon = BORN + 6 * HOUR + day * DAY, due = (await d.db.prepare('SELECT idea FROM memory WHERE due<=? ORDER BY idea').bind(noon).all<{ idea: string }>()).results.map((r) => r.idea);
      for (let k = 0; k < fresh; k++) { const id = `i${String(met++).padStart(4, '0')}`; await d.idea(id, 'all', { position: met }); await d.question('q' + id, id, CHOOSE); due.push(id); }
      for (const [k, idea] of due.entries()) {
        const at = noon + k * MINUTE, was = really.get(idea) ?? null, outcome: Outcome = luck() < (was ? recallAt(was, at, theirs) : 0.9) ? 'right' : 'miss'; really.set(idea, replay('', [{ at, tz: 'UTC', outcome }], 0.9, was, 0, theirs)!);
        const id = `a${String(n++).padStart(6, '0')}`; await settle(d.ctx(at), [{ idea, at, answer: id, question: 'q' + idea, tz, outcome, help: 0, already: 0, main: true }], [insert(d.db, 'answer', { id, owner: 1, idea, question: 'q' + idea, asked: '{}', at, tz, reply: '{}', outcome, judged: JSON.stringify({ outcome, parts: [], note: '', by: 'exact', sure: true, ms: 0 }), counts: 0, via: 'app' })]);
      }
    }
    return BORN + 6 * HOUR + day * DAY;
  };
  return { d, live };
}
/** The job, as the queue would run it. `stop` breaks it off after so many steps. */
async function look(d: Desk, now: number, kept: Record<string, unknown> = {}, stop = Infinity): Promise<Record<string, unknown>> {
  let steps = 0; const keep = async (more: Record<string, unknown>) => { Object.assign(kept, more); if (++steps >= stop) throw new Error('cut short'); };
  try { await kinds.mind.run(d.ctx(now), { kept, keep, input: {}, job: {}, say: async () => {} } as unknown as Work<never>); } catch (e) { if (!/cut short/.test(String(e))) throw e; } return kept;
}
const memories = async (d: Desk) => new Map((await d.db.prepare('SELECT * FROM memory ORDER BY idea').all<MemoryRow & { idea: string }>()).results.map((r) => [r.idea, memoryOf(r)!]));
const log = async (d: Desk) => (await d.db.prepare('SELECT idea, at, tz, outcome, expected, counts FROM evidence ORDER BY idea, at').all<{ idea: string; at: number; tz: string; outcome: Outcome; expected: number | null; counts: number }>()).results;
/** How far off the predictions were from some day on. Lower is better. */
const wrong = (all: { at: number; outcome: Outcome; expected: number | null; counts: number }[], since: number) => { const some = all.filter((e) => e.at >= since && e.counts && e.expected !== null); return some.reduce((n, e) => n - Math.log(e.outcome === 'miss' ? 1 - e.expected! : e.expected!), 0) / some.length; };

describe("someone whose memories last a third as long as most people's", () => {
  test('is understood after some weeks, and predicted better from then on', { timeout: 60_000 }, async () => {
    const one = await someone(0.33, 5), same = await someone(0.33, 5), now = await one.live(40); await same.live(40);
    const before = await log(one.d), old = await memories(one.d); await look(one.d, now); const mind = await mindOf(one.d.ctx(now)), fresh = await memories(one.d);
    expect(mind).not.toBe(EVERYONE); expect(await one.d.db.prepare('SELECT now<was better, answers FROM mind').first()).toMatchObject({ better: 1 });
    // What was predicted at the time stands. Every memory is what the log says, understood the new way.
    expect(await log(one.d)).toEqual(before); expect(fresh.size).toBe(old.size);
    for (const [idea, m] of fresh) { const made = replay(idea, before.filter((e) => e.idea === idea && e.counts), 0.9, null, 0, mind)!; expect([idea, m.s, m.f, m.d, m.due]).toEqual([idea, made.s, made.f, made.d, made.due]); expect(m.reps).toBe(old.get(idea)!.reps); }
    const sooner = [...fresh].filter(([idea, m]) => m.due < old.get(idea)!.due).length, later = [...fresh].filter(([idea, m]) => m.due > old.get(idea)!.due).length; expect(sooner).toBeGreaterThan(later * 3);
    // The library counts with it too.
    const recall = async (d: Desk) => { const { ideas } = await know(d.ctx(now + 60 * DAY), { limit: 500 }); return ideas.reduce((n, i) => n + i.recall, 0) / ideas.length; }; expect(await recall(one.d)).toBeLessThan((await recall(same.d)) - 0.02); expect((await calibration(one.d.ctx(now))).learned?.answers).toBeGreaterThan(100); expect((await calibration(same.d.ctx(now))).learned).toBeNull();
    await one.live(40); await same.live(40); expect(wrong(await log(one.d), now)).toBeLessThan(wrong(await log(same.d), now) - 0.01);
  });
  test('work that is cut short is taken up again where it was, and comes out the same', { timeout: 60_000 }, async () => {
    const [one, two] = [await someone(0.33, 9), await someone(0.33, 9)], now = await one.live(110, 5); await two.live(110, 5); await look(one.d, now);
    // Broken off right after the weights were found, then in the middle of the memories.
    const kept = await look(two.d, now, {}, 2); expect((await memories(two.d))).not.toEqual(await memories(one.d)); await look(two.d, now, kept);
    expect(await two.d.db.prepare('SELECT weights FROM mind').first('weights')).toBe(await one.d.db.prepare('SELECT weights FROM mind').first('weights')); expect(await memories(two.d)).toEqual(await memories(one.d));
  });
});

test('someone who remembers like everyone, or has answered little, is left as they are', { timeout: 60_000 }, async () => {
  const few = await someone(0.33, 3), now = await few.live(8), was = await memories(few.d); await look(few.d, now); expect(await mindOf(few.d.ctx(now))).toBe(EVERYONE); expect(await memories(few.d)).toEqual(was);
});

test('a history from Anki counts although it was never taken apart, unless the answers do not explain the memory', { timeout: 60_000 }, async () => {
  const { d, live } = await someone(0.33, 5), now = await live(40), want = await someone(0.33, 5); await want.live(40);
  // As an import leaves it: answers that say whether they counted, memories that are not ours, and no evidence.
  await d.db.exec(`UPDATE answer SET counts=(SELECT counts FROM evidence e WHERE e.answer=answer.id), via='import'; DELETE FROM evidence; UPDATE memory SET ours=0; DELETE FROM mind;`); await d.db.prepare(`UPDATE memory SET s=s*4 WHERE idea='i0000'`).run();
  const odd = (await memories(d)).get('i0000'); await look(d, now); await look(want.d, now); const mind = await mindOf(d.ctx(now)), theirs = await mindOf(want.d.ctx(now)); expect(mind).not.toBe(EVERYONE);
  expect((await memories(d)).get('i0000')).toEqual(odd); const m = (await memories(d)).get('i0001')!, w = (await memories(want.d)).get('i0001')!; expect(recallAt(m, now + 20 * DAY, mind)).toBeCloseTo(recallAt(w, now + 20 * DAY, theirs), 1);
});

test('it looks the morning after a day with answers, and only when there is enough that is new', { timeout: 60_000 }, async () => {
  const { d, live } = await someone(0.33, 7), now = await live(40), sent: { job: string }[] = [], env = { DB: d.db, MOUNTS: 'http://localhost/', JOBS: { send: async (m: { job: string }) => void sent.push(m) } } as unknown as Env;
  await lookAgain(d.ctx(now)).run(); const dawn = nextDay(now, tz); await lookAgain(d.ctx(now + 3 * DAY)).run(); expect(await d.db.prepare('SELECT due FROM mind').first('due')).toBe(dawn);
  await minds(env, dawn - 1); expect(sent).toHaveLength(0); await minds(env, dawn); await minds(env, dawn + MINUTE); expect(sent).toHaveLength(1);
  // After that, fifty new answers and a tenth more than last time are worth another try. One fewer is not.
  const n = (await d.db.prepare('SELECT COUNT(*) n FROM answer WHERE counts=1 AND void=0').first<number>('n'))!, enough = Math.ceil(n - n / 1.1); expect(enough).toBeGreaterThan(50);
  for (const [news, jobs] of [[enough - 1, 1], [enough + 1, 2]] as const) { await d.db.prepare("UPDATE job SET state='done'").run(); await d.db.prepare('UPDATE mind SET tried=?').bind(n - news).run(); await lookAgain(d.ctx(now + DAY)).run(); await minds(env, now + 3 * DAY); expect([news, sent.length]).toEqual([news, jobs]); }
});

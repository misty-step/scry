/**
 * How long people with a great deal in their library wait. The rows read say whether it is done the right way, however busy this machine
 * is; the times are printed, and the quickest of several calls has to be well inside what is promised.
 */
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import type { Ctx } from '../src/server/env.ts';
import { plan } from '../src/server/learn/planner.ts';
import { read } from '../src/server/learn/read.ts';
import { large } from './learn.large.ts';
import { world, type Person, type World } from './world.ts';

const NOW = Date.UTC(2026, 5, 3, 1), tz = 'America/Chicago', IDEAS = 20_000, TOPICS = 60;
let w: World, you: Person;
vi.setConfig({ testTimeout: 120_000 });
beforeAll(async () => { w = await world(); you = await w.person(); w.clock(NOW); await large(w.db, you.id, NOW, tz, { ideas: IDEAS, topics: TOPICS }); await you.call('study', {}); }, 240_000);
afterAll(() => w.stop(), 60_000);

/** Call it a number of times. Prints the median and gives back the quickest, which is what it costs when nothing else is in the way. */
async function quickest(name: string, call: () => Promise<unknown>, times = 9): Promise<number> {
  const all: number[] = []; for (let n = 0; n < times; n++) { const began = performance.now(); await call(); all.push(performance.now() - began); }
  all.sort((a, b) => a - b); console.log(`${name.padEnd(28)}median ${all[times >> 1]!.toFixed(1)} ms, quickest ${all[0]!.toFixed(1)}`); return all[0]!;
}

test('with 20,000 ideas, what comes next is there at once, and most of the library is never opened for it', async () => {
  expect(await quickest('study', () => you.call('study', { n: 40 }))).toBeLessThan(100);
  expect(await quickest('study, one topic', () => you.call('study', { n: 40, topic: `t_${you.id}_005` }))).toBeLessThan(100);
  expect(await quickest('study, more', () => you.call('study', { n: 40, more: true }))).toBeLessThan(100);
  let rows = 0; const db = { prepare: (sql: string) => w.db.prepare(sql), batch: async (list: D1PreparedStatement[]) => { const out = await w.db.batch(list); for (const r of out) rows += r.meta.rows_read; return out; } } as D1Database, ctx = { db, now: NOW, owner: you.id, tz, actor: 'you', later() {} } as unknown as Ctx;
  for (const o of [{}, { more: true }, { topic: `t_${you.id}_005` }]) { rows = 0; const r = await read(ctx, o), steps = plan(r.input); console.log(`${JSON.stringify(o).padEnd(28)}${rows.toLocaleString('en')} rows read, ${r.input.ideas.length} ideas considered, ${steps.length} steps`); expect(steps.length).toBeGreaterThan(5); expect(rows).toBeLessThan(IDEAS * 0.75); expect(r.input.ideas.length).toBeLessThan(500); }
});
test('and so is everything else about them', async () => {
  let n = 1000; const calls: Record<string, () => Promise<unknown>> = {
    'know': () => you.call('know', {}), 'history': () => you.call('history', {}), 'history of a topic': () => you.call('history', { topic: `t_${you.id}_005` }), 'calibration': () => you.call('calibration', {}),
    'answer': () => you.call('answer', { question: `q_${you.id}_${String(n++).padStart(6, '0')}_3`, reply: { how: 'gave_up' } }), 'forecast': () => you.call('forecast', {}),
  };
  for (const [name, call] of Object.entries(calls)) expect(await quickest(name, call, 5)).toBeLessThan(200);
});
test('what a topic will cost is worked out while they look at it, with 2,000 ideas', async () => {
  const other = await w.person(); await large(w.db, other.id, NOW, tz, { ideas: 2000, topics: 8 }); const topic = `t_${other.id}_002`; await other.call('forecast', { topic });
  expect(await quickest('forecast', () => other.call('forecast', {}), 5)).toBeLessThan(150); expect(await quickest('forecast, one topic', () => other.call('forecast', { topic }), 5)).toBeLessThan(150); expect(await quickest('forecast, in two weeks', () => other.call('forecast', { topic, by: NOW + 14 * 86_400_000 }), 5)).toBeLessThan(150);
});

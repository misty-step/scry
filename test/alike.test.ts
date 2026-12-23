/** Finding ideas by what they mean: how the vectors behind it are made. */
import { afterAll, beforeAll, expect, test } from 'vitest';
import { world, type World } from './world.ts';

let w: World;
beforeAll(async () => { w = await world(); }, 60_000);
afterAll(() => w.stop());

const sent = (from: number) => w.models.calls.slice(from).filter((c) => c.path === '/v1/embeddings').map((c) => c.body.input);
const kept = async (owner: number) => (await w.db.prepare('SELECT COUNT(*) n FROM likeness WHERE owner=? AND bits IS NOT NULL').bind(owner).first<number>('n')) ?? 0;
const about = (n: number) => ({ title: `Fact ${n}`, claim: `Number ${n} is the claim of this fact`, questions: [{ rung: 3, prompt: `What does fact ${n} say?`, answer: `Number ${n}` }] });

test('goes to the model one text at a time, on one bill, however many there are', async () => {
  const you = await w.person(), from = w.models.calls.length;
  await you.call('write_topic', { title: 'Sixty facts', ideas: Array.from({ length: 60 }, (_, n) => about(n)) }); await w.settled();
  expect(await kept(you.id)).toBe(60); expect(sent(from)).toHaveLength(60); expect(sent(from).every((t) => typeof t === 'string')).toBe(true);
  const bills = await w.db.prepare(`SELECT COUNT(*) n FROM usage WHERE user_id=? AND model LIKE '%embedding%'`).bind(you.id).first<number>('n'); expect(bills).toBe(2);
});
test('makes a large library findable in the background, and only once', async () => {
  const you = await w.person(), from = w.models.calls.length;
  for (let t = 0; t < 2; t++) await you.call('write_topic', { title: `Many ${t}`, ideas: Array.from({ length: 150 }, (_, n) => about(t * 1000 + n)) });
  await w.settled(); expect(await kept(you.id)).toBe(300); expect(sent(from)).toHaveLength(300);
  await you.call('search', { q: 'the claim of number 1007' }); await w.settled(); expect(sent(from)).toHaveLength(301);
});

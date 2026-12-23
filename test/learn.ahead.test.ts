/** The forecast someone sees while they choose, held against months that made-up people really live through. */
import { expect, test } from 'vitest';
import { ahead } from '../src/server/learn/ahead.ts';
import { forecast } from '../src/server/learn/forecast.ts';
import { learn, type Held } from '../src/server/learn/schedule.ts';
import { DAY, EVERYONE, type Mind } from '../src/shared/memory.ts';
import { desk } from './learn.db.ts';
import { large } from './learn.large.ts';
import { comingOf, dice, life, START, type LifeIdea, type Options } from './learn.life.ts';

const many = (n: number, of: Partial<LifeIdea> & Pick<LifeIdea, 'topic' | 'kind'>): LifeIdea[] => Array.from({ length: n }, (_, k) => ({ id: `${of.topic}${k}`, ...of }));
/** Cards someone has been going through elsewhere for up to two years. */
function deck(n: number): LifeIdea[] {
  const luck = dice(7);
  return Array.from({ length: n }, (_, k) => {
    let m: Held | null = null, at = START - (30 + luck() * 700) * DAY; if (k % 5 === 4) return { id: `card${k}`, topic: 'deck', kind: 'fact' };
    for (let j = 0; j < 20; j++) { m = learn(`card${k}`, m, { at, tz: 'America/Chicago', outcome: !m || luck() < 0.9 ? 'right' : 'miss' }, 0.9); const next: number = m!.due + 0.6 * DAY; if (next > START - 0.2 * DAY) break; at = next; }
    return { id: `card${k}`, topic: 'deck', kind: 'fact', memory: m };
  });
}
const sum = (n: number[]) => n.reduce((a, b) => a + b, 0), subject = { topics: [{ id: 't', kind: 'subject' as const }] }, set = { topics: [{ id: 't', kind: 'set' as const }] };
const start = (list: LifeIdea[], o: Options) => comingOf(life(list, { ...o, days: 0 }).ideas, o);
/** Minutes a day over the month, as forecast and as lived by this many people. */
function compare(list: LifeIdea[], o: Options, people: number) { return { said: sum(ahead(start(list, o), 30)().minutes) / 30, lived: sum(Array.from({ length: people }, (_, k) => sum(life(list, { ...o, seed: k + 1 }).days.map((d) => d.minutes)) / 30)) / people }; }

test.each<[string, LifeIdea[], Options, number]>([
  ['nine ideas about the sky', many(9, { topic: 't', kind: 'concept' }), subject, 80],
  ['twenty-six letters', many(26, { topic: 't', kind: 'symbol' }), set, 60],
  ['a fourteen-line poem', many(14, { topic: 't', kind: 'line' }), { topics: [{ id: 't', kind: 'text' }] }, 80],
  ['a hundred and twenty words', many(120, { topic: 't', kind: 'word' }), set, 6],
  ['three hundred cards from elsewhere', deck(300), { minutes: 20, topics: [{ id: 'deck', kind: 'set' }] }, 4],
])('the forecast for %s is within a tenth of what the month takes', (_, list, o, people) => {
  for (const keep of [0.8, 0.9, 0.95]) { const { said, lived } = compare(list, { ...o, keep }, people); expect(Math.abs(said / lived - 1), `at ${keep}: said ${said.toFixed(2)}, lived ${lived.toFixed(2)}`).toBeLessThan(0.1); }
});

test('someone who forgets sooner is told of more minutes, someone who holds on for longer of fewer, and both live them', () => {
  // The first gap and how fast gaps grow, as one person's answers may teach them; and no gap longer than has been tested.
  const like = (lasts: number, far = 36_500): Mind => ({ weights: EVERYONE.weights.map((w, k) => (k < 4 ? w * lasts : k === 7 ? w + Math.log(lasts) * 0.35 : w)), far }), list = many(120, { topic: 't', kind: 'word' }), said: number[] = [];
  for (const mind of [like(0.35), like(1), like(3), like(3, 6)]) { const { said: told, lived } = compare(list, { ...set, mind }, 6); said.push(told); expect(Math.abs(told / lived - 1), `said ${told.toFixed(2)}, lived ${lived.toFixed(2)}`).toBeLessThan(0.1); }
  expect(said[0]).toBeGreaterThan(said[1]! * 1.1); expect(said[2]).toBeLessThan(said[1]! * 0.95); expect(said[3]).toBeGreaterThan(said[2]!);
});

test('it is as good halfway through as at the start', () => {
  const o: Options = { ...subject }, list = many(40, { topic: 't', kind: 'concept' }), said: number[] = [], lived: number[] = [];
  for (let k = 0; k < 12; k++) {
    // Twelve days in, everything they know moves back twelve days, and the month begins from there.
    const half = life(list, { ...o, days: 12, seed: k + 1 }), then = list.map((i) => { const m = half.memory.get(i.id); return m ? { ...i, memory: { ...m, at: m.at - 12 * DAY, due: m.due - 12 * DAY } } : i; });
    said.push(sum(ahead(start(then, o), 30)().minutes) / 30); lived.push(sum(Array.from({ length: 6 }, (_, s) => sum(life(then, { ...o, seed: 100 + s }).days.map((d) => d.minutes)) / 30)) / 6);
  }
  expect(Math.abs(sum(said) / sum(lived) - 1), `said ${(sum(said) / 12).toFixed(2)}, lived ${(sum(lived) / 12).toFixed(2)}`).toBeLessThan(0.1);
});

test('the same library always has the same forecast, and holding on tighter costs more', () => {
  const given = start(many(40, { topic: 't', kind: 'fact' }), set), look = ahead(given, 30), again = ahead(given, 30), cost = [0.8, 0.9, 0.95].map((k) => sum(look(k).minutes)); expect(look(0.9)).toEqual(again(0.9)); expect(look()).toEqual(again());
  expect(cost[0]).toBeLessThan(cost[1]!); expect(cost[1]).toBeLessThan(cost[2]!);
});

test('a date that leaves time enough is met, and one that does not is not', () => {
  const by = (days: number) => ahead(start(many(60, { topic: 't', kind: 'word' }), { topics: [{ id: 't', kind: 'set', by: START + days * DAY }] }), days)(); expect(by(20).left).toBeLessThan(0.5); expect(by(4).left).toBeGreaterThan(5);
  // And living it comes out the same.
  const real = (days: number) => 60 - sum(life(many(60, { topic: 't', kind: 'word' }), { days, topics: [{ id: 't', kind: 'set', by: START + days * DAY }] }).days.map((d) => d.fresh)); expect(real(20)).toBe(0); expect(Math.abs(real(4) - by(4).left)).toBeLessThan(6);
});

test('of a very large library only a part is followed, and it comes to what all its topics take together', async () => {
  const d = await desk(), now = Date.UTC(2026, 5, 3, 1); await large(d.db, 1, now, 'America/Chicago', { ideas: 16_000, topics: 4, learned: 100, answers: 1 }); const all = await forecast(d.ctx(now), {}), each = await Promise.all([0, 1, 2, 3].map((n) => forecast(d.ctx(now), { topic: `t_1_00${n}` })));
  for (const of of ['minutes', 'reviews'] as const) expect(all[of] / sum(each.map((f) => f[of]))).toBeCloseTo(1, 1); expect(all.reviews).toBeGreaterThan(100);
});

test('what other topics need comes out of the same minutes', () => {
  // Nothing new in the other topic: what it takes is only going over what they know already.
  const mine = many(200, { topic: 'a', kind: 'word' }), theirs = deck(750).filter((i) => i.memory), look = (list: LifeIdea[], ...topics: string[]) => ahead(start(list, { minutes: 12, topics: topics.map((id) => ({ id, kind: 'set' as const })) }), 30, 'a')(), alone = look(mine, 'a'), beside = look([...mine, ...theirs], 'a', 'deck');
  expect(sum(beside.minutes)).toBeLessThan(sum(alone.minutes) * 0.7); expect(beside.left).toBeGreaterThan(alone.left + 20);
});

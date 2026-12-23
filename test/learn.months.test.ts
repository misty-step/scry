/** Four months, lived by ten made-up people each. What a day feels like, held to numbers. `diary` in learn.life.ts prints one to read. */
import { expect, test } from 'vitest';
import { learn, type Held } from '../src/server/learn/schedule.ts';
import { DAY } from '../src/shared/memory.ts';
import { dice, life, START, type Day, type LifeIdea, type Options } from './learn.life.ts';

const lives = (list: LifeIdea[], o: Options, people = 10) => Array.from({ length: people }, (_, k) => life(list, { ...o, seed: k + 1 })), sum = (n: number[]) => n.reduce((a, b) => a + b, 0), mean = (n: number[]) => sum(n) / n.length;
const recalled = (all: { days: Day[] }[]) => sum(all.flatMap((r) => r.days.map((d) => d.recalled))) / sum(all.flatMap((r) => r.days.map((d) => d.first))), minutes = (d: Day[]) => sum(d.map((x) => x.minutes)), newOn = (d: Day[], ...n: number[]) => sum(n.map((x) => d[x - 1]!.fresh));

test('nine ideas about the sky: two short evenings, a check, and then weeks of quiet', () => {
  const all = lives(Array.from({ length: 9 }, (_, n): LifeIdea => ({ id: `sky${n}`, topic: 'sky', kind: 'concept', needs: n ? [`sky${n - 1}`] : [] })), { topics: [{ id: 'sky', kind: 'subject' }] });
  for (const { days, memory } of all) {
    expect(newOn(days, 1)).toBeGreaterThanOrEqual(4); expect(newOn(days, 1)).toBeLessThanOrEqual(6); expect(newOn(days, 1, 2, 3)).toBe(9);
    expect(Math.max(...days.map((d) => d.minutes))).toBeLessThan(11.5); expect(minutes(days)).toBeLessThan(60);
    expect([...memory.values()].filter((m) => m.solid).length).toBeGreaterThanOrEqual(7);
  }
  expect(recalled(all)).toBeGreaterThan(0.8); expect(mean(all.map((r) => minutes(r.days)))).toBeLessThan(42); expect(mean(all.map((r) => r.days.filter((d) => !d.asked).length))).toBeGreaterThan(12);
});

test('twenty-six letters: known in three days, then a minute or two', () => {
  const all = lives(Array.from({ length: 26 }, (_, n): LifeIdea => ({ id: String.fromCharCode(65 + n), topic: 'nato', kind: 'symbol' })), { topics: [{ id: 'nato', kind: 'set' }] });
  for (const { days, memory } of all) {
    expect(newOn(days, 1)).toBeLessThanOrEqual(10); expect(newOn(days, 1, 2, 3, 4)).toBe(26); expect(Math.max(...days.map((d) => d.minutes))).toBeLessThan(11.5);
    expect(minutes(days.slice(6)) / 24).toBeLessThan(2.5); expect([...memory.values()].filter((m) => m.solid).length).toBeGreaterThanOrEqual(22);
  }
  expect(recalled(all)).toBeGreaterThan(0.8);
});

test('a fourteen-line poem: five lines an evening, in order, each after the last is recalled', () => {
  const all = lives(Array.from({ length: 14 }, (_, n): LifeIdea => ({ id: `l${String(n + 1).padStart(2, '0')}`, topic: 'poem', kind: 'line' })), { topics: [{ id: 'poem', kind: 'text' }] });
  for (const { days } of all) {
    const met = days.flatMap((d) => d.did.filter((x) => x.startsWith('learn')).map((x) => x.slice(6))); expect(met).toEqual([...met].sort()); expect(met).toHaveLength(14);
    expect(newOn(days, 1)).toBeLessThanOrEqual(5); expect(newOn(days, 1, 2, 3, 4, 5)).toBeGreaterThanOrEqual(12); expect(minutes(days)).toBeLessThan(75);
    // Every evening the due lines are said in the order of the poem.
    for (const d of days) { const said = d.did.filter((x) => x.startsWith('due')).map((x) => x.split(' ')[1]!); expect(said).toEqual([...said].sort()); }
  }
  expect(recalled(all)).toBeGreaterThan(0.8); expect(mean(all.map((r) => minutes(r.days)))).toBeLessThan(42);
});

test('four thousand cards from elsewhere: ten minutes stays ten minutes, most of it goes well, and what waits gets less', () => {
  const luck = dice(7), cards = Array.from({ length: 4000 }, (_, n): LifeIdea => {
    let m: Held | null = null, at = START - (30 + luck() * 700) * DAY; if (n % 5 === 4) return { id: `card${n}`, topic: 'deck', kind: 'fact' };
    for (let k = 0; k < 20; k++) { m = learn(`card${n}`, m, { at, tz: 'America/Chicago', outcome: !m || luck() < 0.9 ? 'right' : 'miss' }, 0.9); const next: number = m!.due + 0.6 * DAY; if (next > START - 0.2 * DAY) break; at = next; }
    return { id: `card${n}`, topic: 'deck', kind: 'fact', memory: m };
  });
  const all = lives(cards, { topics: [{ id: 'deck', kind: 'set' }], days: 14 }, 1);
  for (const { days } of all) {
    expect(days[0]!.due).toBeGreaterThan(200);
    for (const d of days) { expect(d.minutes).toBeGreaterThan(9); expect(d.minutes).toBeLessThan(11); expect(d.fresh).toBe(1); expect(d.asked).toBeGreaterThan(24); }
    expect(days.at(-1)!.left).toBeLessThan(days[0]!.left);
  }
  expect(recalled(all)).toBeGreaterThan(0.83);
});

test('two weeks away: coming back takes the usual minutes, and begins with what is still there', () => {
  const list = Array.from({ length: 60 }, (_, n): LifeIdea => ({ id: `f${n}`, topic: 't', kind: 'fact' })), away = Array.from({ length: 14 }, (_, n) => n + 20), all = lives(list, { topics: [{ id: 't', kind: 'set' }], days: 40, off: away }, 6);
  for (const { days } of all) { const back = days.find((d) => d.day === 35)!; expect(back.minutes).toBeLessThan(11); expect(back.recalled / Math.max(1, back.first)).toBeGreaterThan(0.6); expect(back.fresh).toBeLessThanOrEqual(5); }
});

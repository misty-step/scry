/** What the library's pages work out before they draw anything: time, rows, finding, and the side words begin on. */
import { describe, expect, it } from 'vitest';
import { DAY, standing } from '../src/shared/memory.ts';
import type { Memory } from '../src/shared/types.ts';
import { isMade, some } from '../src/web/library/row.ts';
import { fits, nameFor, sideOf, wanted } from '../src/web/library/script.ts';
import { aDay, ahead, counter, daysAt, MOMENTS, often, step, strength, whenAt } from '../src/web/library/time.ts';

const NOW = Date.UTC(2026, 9, 24, 9), memory = (s: number, more: Partial<Memory> = {}): Memory => ({ s, f: s / 3, d: 5, state: 2, step: 0, at: NOW - DAY, due: NOW + s * DAY, reps: 4, lapses: 0, misses: 0, solid: true, rung: 3, ...more }) as Memory;
const many = (n: number, f: (k: number) => Memory | null) => Array.from({ length: n }, (_, k) => ({ id: `i_${(k * 7919).toString(36).padStart(10, 'x')}`, memory: f(k) }));

describe('the time slider', () => {
  it('stands on the moments it names, and never goes back between them', () => {
    for (const m of MOMENTS) expect(daysAt(m.x)).toBeCloseTo(m.days, 6);
    let last = -1; for (let x = 0; x <= 1; x += 0.01) { const d = daysAt(x); expect(d).toBeGreaterThan(last); last = d; }
    expect(daysAt(2)).toBe(365); expect(daysAt(-1)).toBe(0);
  });
  it('says how far ahead the way people do', () => {
    expect([0.3, 1, 3, 7, 10, 21, 91, 300, 365].map(ahead)).toEqual(['later today', 'tomorrow', 'in 3 days', 'next week', 'in 10 days', 'in 3 weeks', 'in 3 months', 'in 10 months', 'next year']);
  });
  it('goes on by one of those with every arrow key, to the end and home again', () => {
    const there = [0]; while (there.at(-1)! < 1) there.push(step(there.at(-1)!, 1)); const said = there.map((x) => ahead(daysAt(x)));
    expect(new Set(said).size).toBe(said.length); expect(said.length).toBeLessThan(40); expect(said.at(-1)).toBe('next year');
    let x = 1, n = 0; while (x > 0 && n++ < 60) { const to = step(x, -1); expect(to).toBeLessThan(x); x = to; } expect(x).toBe(0);
  });
});

describe('how much is known', () => {
  const list = Array.from({ length: 3000 }, (_, k) => memory(0.5 + (k % 97) * 2, k % 13 ? {} : { misses: 1 }));
  it('is what someone would recall if asked about all of it, and only goes down without them', () => {
    const count = counter(list, NOW), sure = (when: number) => list.reduce((n, m) => n + standing(m, when), 0); expect(count(0)).toBe(Math.round(sure(NOW)));
    let last = Infinity; for (let x = 0; x <= 1; x += 0.05) { const when = whenAt(NOW, x), n = count(when); expect(n).toBeLessThanOrEqual(last); expect(Math.abs(n - sure(when))).toBeLessThan(40); last = n; }
  });
  it('is nothing when nothing was learned, and a title not begun is whole', () => { expect(counter([], NOW)(NOW + DAY)).toBe(0); expect(strength([], NOW)).toBe(1); expect(strength([memory(3), memory(3, { misses: 1 })], NOW)).toBeLessThan(0.8); });
});

describe('a row too short for its topic', () => {
  it('shows all of a topic that fits', () => { const all = many(24, () => null); expect(some(all, 24)).toBe(all); });
  it('begins with what comes first while nothing is learned, so nothing changes places as more is written', () => { expect(some(many(40, () => null), 24)).toEqual(many(40, () => null).slice(0, 23)); expect(some(many(90, () => null), 24)).toEqual(many(90, () => null).slice(0, 23)); });
  it('shows some of what was learned and then what comes next, in the order of the topic', () => {
    const all = many(600, (k) => (k < 200 ? memory(9) : null)), row = some(all, 24); expect(row).toHaveLength(23); expect(row.filter((i) => i.memory)).toHaveLength(15);
    expect(row.filter((i) => !i.memory)).toEqual(all.slice(200, 208)); expect(row).toEqual([...row].sort((a, b) => all.indexOf(a) - all.indexOf(b)));
    const few = some(many(600, (k) => (k < 3 ? memory(9) : null)), 24); expect(few.filter((i) => i.memory)).toHaveLength(3); expect(few).toHaveLength(23);
    const nearly = some(many(600, (k) => (k < 599 ? memory(9) : null)), 24); expect(nearly.filter((i) => !i.memory)).toHaveLength(1);
  });
  it('is as whole as the topic is, and nearly the same tomorrow', () => {
    const at = (n: number) => many(1000, (k) => (k < n ? memory(0.3 + (k % 41) * 1.5) : null)), today = some(at(800), 200), all = at(800).filter((i) => i.memory);
    expect(Math.abs(strength(today.flatMap((i) => i.memory ?? []), NOW) - all.reduce((n, i) => n + standing(i.memory, NOW), 0) / all.length)).toBeLessThan(0.05);
    const ids = new Set(today.map((i) => i.id)); expect(some(at(806), 200).filter((i) => !ids.has(i.id)).length).toBeLessThan(16);
  });
  it('knows a topic that is being made before anything else is known about it', () => { expect(isMade({ state: 'making' } as never)).toBe(true); expect(isMade({ state: 'learning', making: { doing: 'Drawing' } } as never)).toBe(true); expect(isMade({ state: 'queued' } as never)).toBe(false); });
});

describe('finding by name', () => {
  const finds = (typed: string, name: string) => fits(nameFor(name), wanted(typed));
  it('looks for beginnings of words, whatever their accents and order', () => {
    expect(finds('ter', 'The Terror')).toBe(true); expect(finds('error', 'The Terror')).toBe(false); expect(finds('oath ten', 'The Tennis Court Oath')).toBe(true); expect(finds('eclair', 'Éclair au café')).toBe(true); expect(finds('t', 'Tides')).toBe(false); expect(finds('  ', 'Tides')).toBe(false);
  });
  it('takes one letter where one letter is a word, and finds it inside', () => { expect(finds('憲', '日本国憲法')).toBe(true); expect(finds('사', '역사')).toBe(true); expect(finds('ж', 'Жизнь')).toBe(false); });
});

describe('words', () => {
  it('stand on the side their script begins on', () => { expect(['قفا نبك', '“שלום” means peace', '1. القانون', '12 apples', 'The word كتاب', '日本'].map((x) => sideOf(x).textAlign)).toEqual(['right', 'right', 'right', 'left', 'left', 'left']); });
  it('give the cost of a topic as someone would say it', () => {
    expect([0.2, 1, 7.6].map((n) => aDay(n, 'about '))).toEqual(['under a minute a day', 'about 1 min a day', 'about 8 min a day']);
    expect([0.05, 0.5, 0.9, 1, 1.2, 6].map(often)).toEqual(['one new idea every 20 days', 'one new idea every 2 days', 'one new idea a day', 'one new idea a day', '2 new ideas a day', '6 new ideas a day']);
  });
});

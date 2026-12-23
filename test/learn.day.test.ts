/** What a day is, and what one answer does to one memory. */
import { describe, expect, test } from 'vitest';
import { interval, learn, replay, type Evidence, type Held } from '../src/server/learn/schedule.ts';
import { DAY, dayOf, dayStart, HOUR, MINUTE, nextDay, recallAt, startOf, until } from '../src/shared/memory.ts';
import type { Outcome } from '../src/shared/types.ts';

/** The moment a clock on the wall shows this, where `ahead` is how many hours it is ahead of UTC then. */
const wall = (text: string, ahead: number) => Date.parse(text.replace(' ', 'T') + 'Z') - ahead * HOUR;
const CHICAGO = 'America/Chicago', HOWE = 'Australia/Lord_Howe', KATHMANDU = 'Asia/Kathmandu';

describe('a day begins at four in the morning', () => {
  test('half past midnight still belongs to the evening before', () => {
    const late = wall('2026-01-14 23:30', -6), later = wall('2026-01-15 00:30', -6), morning = wall('2026-01-15 04:00', -6);
    expect(dayOf(later, CHICAGO)).toBe(dayOf(late, CHICAGO)); expect(dayOf(morning - 1, CHICAGO)).toBe(dayOf(late, CHICAGO)); expect(dayOf(morning, CHICAGO)).toBe(dayOf(late, CHICAGO) + 1);
    expect(dayStart(later, CHICAGO)).toBe(wall('2026-01-14 04:00', -6)); expect(nextDay(later, CHICAGO)).toBe(morning);
  });
  test('it is four o’clock on their own clock in Kathmandu, a quarter to an hour off everyone else', () => {
    expect(dayStart(wall('2026-06-03 13:00', 5.75), KATHMANDU)).toBe(wall('2026-06-03 04:00', 5.75)); expect(dayStart(wall('2026-06-03 03:59', 5.75), KATHMANDU)).toBe(wall('2026-06-02 04:00', 5.75));
  });
  test('it is still four o’clock on the days the clocks change in Chicago', () => {
    // 8 March 2026 loses an hour at two in the morning, 1 November gains one.
    expect(dayStart(wall('2026-03-08 12:00', -5), CHICAGO)).toBe(wall('2026-03-08 04:00', -5)); expect(dayStart(wall('2026-03-08 01:30', -6), CHICAGO)).toBe(wall('2026-03-07 04:00', -6)); expect(nextDay(wall('2026-03-07 12:00', -6), CHICAGO) - dayStart(wall('2026-03-07 12:00', -6), CHICAGO)).toBe(23 * HOUR);
    expect(dayStart(wall('2026-11-01 12:00', -6), CHICAGO)).toBe(wall('2026-11-01 04:00', -6)); expect(nextDay(wall('2026-10-31 12:00', -5), CHICAGO) - dayStart(wall('2026-10-31 12:00', -5), CHICAGO)).toBe(25 * HOUR);
  });
  test('and on Lord Howe Island, where they move by half an hour', () => {
    // 5 April 2026 gains half an hour, 4 October loses it.
    expect(dayStart(wall('2026-04-05 12:00', 10.5), HOWE)).toBe(wall('2026-04-05 04:00', 10.5)); expect(nextDay(wall('2026-04-04 12:00', 11), HOWE) - dayStart(wall('2026-04-04 12:00', 11), HOWE)).toBe(24.5 * HOUR);
    expect(dayStart(wall('2026-10-04 12:00', 11), HOWE)).toBe(wall('2026-10-04 04:00', 11)); expect(nextDay(wall('2026-10-03 12:00', 10.5), HOWE) - dayStart(wall('2026-10-03 12:00', 10.5), HOWE)).toBe(23.5 * HOUR);
  });
  test('every moment of three years is in exactly one day, everywhere', () => {
    for (const tz of [CHICAGO, HOWE, KATHMANDU, 'Pacific/Apia', 'Africa/Casablanca', 'Antarctica/Troll', 'America/St_Johns', 'UTC']) {
      let last = dayOf(Date.UTC(2025, 0, 1), tz);
      for (let t = Date.UTC(2025, 0, 1); t < Date.UTC(2028, 0, 1); t += 7 * HOUR + 13 * MINUTE) { const day = dayOf(t, tz); expect(day - last === 0 || day - last === 1).toBe(true); expect(startOf(day, tz)).toBeLessThanOrEqual(t); expect(startOf(day + 1, tz)).toBeGreaterThan(t); last = day; }
    }
  });
  test('a place nobody has heard of keeps Greenwich time', () => { expect(dayStart(Date.UTC(2026, 5, 1, 12), 'Mars/Olympus')).toBe(Date.UTC(2026, 5, 1, 4)); expect(dayStart(Date.UTC(2026, 5, 1, 12), '')).toBe(Date.UTC(2026, 5, 1, 4)); });
  test('“tomorrow” means after a night’s sleep', () => {
    const now = wall('2026-01-14 23:30', -6);
    expect(until(wall('2026-01-15 04:00', -6), now, CHICAGO)).toBe('tomorrow'); expect(until(wall('2026-01-15 04:00', -6), wall('2026-01-15 00:30', -6), CHICAGO)).toBe('tomorrow'); expect(until(now + 10 * MINUTE, now, CHICAGO)).toBe('in a few minutes'); expect(until(now, now, CHICAGO)).toBe('now');
    expect(until(wall('2026-01-19 04:00', -6), now, CHICAGO)).toBe('in 5 days'); expect(until(wall('2026-04-14 04:00', -5), now, CHICAGO)).toBe('in 3 months');
  });
});

const tz = CHICAGO, D1 = wall('2026-01-14 20:00', -6), day = (n: number, hour = 20) => startOf(dayOf(D1, tz) + n, tz) + (hour - 4) * HOUR, on = (n: number, outcome: Outcome = 'right', o: Partial<Evidence> = {}): Evidence => ({ at: day(n), tz, outcome, ...o });
const after = (all: Evidence[], keep = 0.9, taught = 0) => replay('i_test', all, keep, null, taught)!, gap = (m: Held) => dayOf(m.due, tz) - dayOf(m.at, tz);

describe('what an answer does', () => {
  test('a word learned tonight is asked tomorrow, however well it went', () => { for (const keep of [0.8, 0.9, 0.95]) for (const o of ['right', 'close', 'miss'] as const) expect(gap(after([on(0, o)], keep))).toBe(1); });
  test('a word learned at half past eleven and asked again after midnight is still due in the morning', () => {
    const m = after([{ at: day(0, 23.5), tz, outcome: 'right' }, { at: day(0, 24.5), tz, outcome: 'right' }]); expect(m.reps).toBe(1); expect(m.due).toBe(day(1, 4)); expect(m.solid).toBe(false);
  });
  test('it is due from the start of its day, not from the minute it was answered', () => { const m = after([on(0), on(1)]); expect(m.due).toBe(startOf(dayOf(m.due, tz), tz)); });
  test('recalled the next day it is solid, and comes back in weeks', () => { const m = after([on(0), on(1)]); expect(m.solid).toBe(true); expect(gap(m)).toBeGreaterThan(10); expect(gap(m)).toBeLessThan(25); });
  test('each success on time puts the next one further off, up to five years', () => {
    let m = after([on(0)]), gaps = [gap(m)]; for (let n = 0; n < 7; n++) { m = learn('i_test', m, { at: m.due + 12 * HOUR, tz, outcome: 'right' }, 0.9)!; gaps.push(gap(m)); } for (let n = 1; n < 6; n++) expect(gaps[n]!).toBeGreaterThan(gaps[n - 1]! * 1.5); expect(gaps.at(-1)).toBe(1825);
  });
  test('kept lightly it is asked less often, and what must not be forgotten more often', () => { const m = (keep: number) => gap(after([on(0), on(1), on(19)], keep)); expect(m(0.8)).toBeGreaterThan(m(0.9) * 2); expect(m(0.95)).toBeLessThan(m(0.9) / 2); });
  test('when it comes back, about as many recall it as were meant to', () => { for (const keep of [0.8, 0.9, 0.95]) { const m = after([on(0), on(1), on(19), on(80)], keep); expect(recallAt(m, m.at + interval(m, keep) * DAY)).toBeCloseTo(keep, 1); } });
  test('a miss brings it back tomorrow, and undoes solid', () => { const m = after([on(0), on(1), on(19, 'miss')]); expect(gap(m)).toBe(1); expect(m).toMatchObject({ misses: 1, lapses: 1, solid: false, state: 2 }); });
  test('getting it right later that day clears the miss, but proves nothing: it is still due tomorrow', () => { const m = after([on(0), on(1), on(19, 'miss'), { at: day(19, 20.2), tz, outcome: 'right' }]); expect(m).toMatchObject({ misses: 0, solid: false, reps: 3 }); expect(gap(m)).toBe(1); });
  test('missing it later on a day it went well brings it back tomorrow after all', () => { const m = after([on(0), on(1), on(19), { at: day(19, 20.2), tz, outcome: 'miss' }]); expect(m).toMatchObject({ misses: 1, solid: false, reps: 3 }); expect(gap(m)).toBe(1); });
  test('recalled the day after a miss, it is solid again', () => { expect(after([on(0), on(1), on(19, 'miss'), on(20)])).toMatchObject({ solid: true, misses: 0 }); });
  test('with a hint it counts for less, and is not solid yet', () => { const plain = after([on(0), on(1)]), helped = after([on(0), on(1, 'right', { help: true })]); expect(helped.solid).toBe(false); expect(helped.s).toBeLessThan(plain.s); expect(gap(helped)).toBeLessThan(gap(plain)); });
  test('two misses are counted in a row, even across days', () => { expect(after([on(0), on(1, 'miss'), on(2, 'miss')]).misses).toBe(2); expect(after([on(0), on(1, 'miss'), on(2)]).misses).toBe(0); });
  test('knowing something before any lesson makes it solid at once, but two weeks is as far as one answer is trusted', () => { const m = after([on(0, 'right', { already: true })]); expect(m.solid).toBe(true); expect(gap(m)).toBeGreaterThan(5); expect(gap(m)).toBeLessThanOrEqual(14); });
  test('thinking they knew it and being wrong costs nothing: there was nothing to forget', () => { expect(replay('i_test', [on(0, 'miss', { already: true })], 0.9)).toBeNull(); });
  test('first asked the day after its lesson, one success is enough to be solid', () => { expect(after([on(1)], 0.9, day(0)).solid).toBe(true); expect(after([{ at: day(0, 21), tz, outcome: 'right' }], 0.9, day(0)).solid).toBe(false); });
  test('questions climb with success and step down with a miss', () => { expect(after([on(0)]).rung).toBe(3); expect(after([on(0), on(1), on(19)]).rung).toBe(5); expect(after([on(0), on(1), on(19, 'miss')]).rung).toBe(3); });
  test('someone who flew across the world in between has still slept once', () => { const m = after([on(0), { at: day(1, 20), tz: 'Pacific/Auckland', outcome: 'right' }]); expect(m.reps).toBe(2); expect(m.due).toBe(startOf(dayOf(m.due, 'Pacific/Auckland'), 'Pacific/Auckland')); });
  test('the same answers give the same memory every time, and different ideas do not all come back on one day', () => {
    const all = [on(0), on(1), on(19), on(80)]; expect(after(all)).toEqual(after(all)); const dues = new Set(Array.from({ length: 40 }, (_, n) => gap(replay('i_' + n, all, 0.9)!))); expect(dues.size).toBeGreaterThan(5); expect(Math.max(...dues) / Math.min(...dues)).toBeLessThan(1.35);
  });
  test('taking it one answer at a time or all at once comes to the same', () => { const all = [on(0), on(1, 'miss'), on(2), on(5, 'close'), on(9), on(30, 'miss'), on(31)]; let m: Held | null = null; for (const e of all) m = learn('i_test', m, e, 0.9); expect(m).toEqual(replay('i_test', all, 0.9)); });
});

/** The log is the truth. Whatever happens, in whatever order it arrives, memory is what the log says. */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { change, give } from '../src/server/learn/answers.ts';
import { told } from '../src/server/learn/log.ts';
import { ops } from '../src/server/learn/ops.ts';
import { replay, type Evidence, type Held } from '../src/server/learn/schedule.ts';
import { memoryOf, type MemoryRow } from '../src/server/db/rows.ts';
import { DAY, HOUR, MINUTE, recallAt } from '../src/shared/memory.ts';
import type { Body, JudgedPart, Judgement, Outcome, Reply } from '../src/shared/types.ts';
import { BORN, CHOOSE, desk, type Desk } from './learn.db.ts';
import { dice } from './learn.life.ts';

// The judge says what the reply tells it to. What an answer sets off is tested elsewhere.
vi.mock('../src/server/judge/index.ts', () => ({ judge: async (_: unknown, __: unknown, r: Reply) => JSON.parse(r.text) as Judgement }));
vi.mock('../src/server/make/more.ts', () => ({ ensureQuestions: async () => {}, ensureApart: async () => {}, fixQuestion: async () => {} }));
vi.mock('../src/server/lesson/ahead.ts', () => ({ ensureLessons: async () => {}, ensureHelp: async () => {} }));
vi.mock('../src/server/talk/alike.ts', () => ({ lookalike: async () => null }));

const says = (outcome: Outcome, parts: JudgedPart[] = []): Reply => ({ text: JSON.stringify({ outcome, parts, note: '', by: 'exact', sure: true, ms: 0 } satisfies Judgement), how: 'typed' });
const CHICAGO = 'America/Chicago';
let d: Desk;
const memory = async (idea: string): Promise<Held | null> => { const r = await d.db.prepare('SELECT * FROM memory WHERE idea=?').bind(idea).first<MemoryRow>(); return r && memoryOf(r); };
const answer = (question: string, outcome: Outcome, now: number, o: { at?: number; already?: boolean; help?: number; key?: string; tz?: string; parts?: JudgedPart[] } = {}) =>
  give(d.ctx(now, { tz: o.tz ?? CHICAGO }), { question, reply: says(outcome, o.parts), already: !!o.already, help: o.help ?? 0, took: 5000, because: '', at: o.at, via: 'app', key: o.key });
const lesson = (idea: string, now: number, at?: number) => ops.learned.run(d.ctx(now), { idea, took: 0, at });

/** How many people to follow. SCRY_LIVES=5000 for a night's worth. */
const LIVES = Number(process.env.SCRY_LIVES ?? 200);
/** One thing that happened, as the test remembers it, in its own words. */
interface Event { id: string; at: number; tz: string; main: string; says: Map<string, Outcome>; first: Map<string, Outcome>; void: boolean; ruled: boolean; help: number; already: boolean }
/** The same memory worked out from nothing but those. */
function rebuilt(idea: string, lot: string, events: Event[], learnedAt: number, keep = 0.9): Held | null {
  const own = events.filter((e) => !e.void && e.says.has(idea)).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  // A letter that nobody had taught them yet is not held against them, nor credited.
  const fair = (e: Event, m: Held | null) => e.main === idea || !!m || (learnedAt > 0 && learnedAt <= e.at);
  return own.reduce<Held | null>((m, e) => (fair(e, m) ? replay(lot, [{ at: e.at, tz: e.tz, outcome: e.says.get(idea)!, help: !e.ruled && e.help > 0, already: e.already } satisfies Evidence], keep, m, learnedAt) : m), null);
}

const UNITS = ['x', 'y', 'z'].map((u) => ({ unit: u.toUpperCase(), says: u, idea: 'letter_' + u })), WORD: Body = { kind: 'spell', word: 'XYZ', units: UNITS }, VERSE: Body = { kind: 'recite', before: '', line: 'one\ntwo\nthree', after: '', hide: 'all' };
const LINES = [1, 2, 3].map((n) => 'line_' + n), LETTERS = UNITS.map((u) => u.idea), FACTS = ['fact_a', 'fact_b'], ALL = [...FACTS, ...LETTERS, ...LINES], lot = (idea: string) => (LINES.includes(idea) ? 'poem' : idea);
beforeEach(async () => {
  d = await desk(CHICAGO); await d.topic('facts'); await d.topic('letters', { kind: 'set' }); await d.topic('poem', { kind: 'text' });
  for (const [n, id] of ALL.entries()) { const topic = FACTS.includes(id) ? 'facts' : LETTERS.includes(id) ? 'letters' : 'poem'; await d.idea(id, topic, { position: n, kind: topic === 'facts' ? 'fact' : topic === 'letters' ? 'symbol' : 'line' }); await d.question('q_' + id, id, CHOOSE); }
  await d.question('q_word', 'letter_x', WORD); await d.question('q_verse', 'line_1', VERSE);
});

describe('one truth', () => {
  test('months of answers, second thoughts and late arrivals always leave the memory the log describes', { timeout: 60_000 }, async () => {
    let answers = 0, late = 0, behind = 0, ruled = 0, taken = 0, shared = 0;
    for (let seed = 1; seed <= LIVES; seed++) {
      d.db.exec('DELETE FROM answer; DELETE FROM evidence; DELETE FROM memory; DELETE FROM base; DELETE FROM taught; UPDATE idea SET taught_at=0');
      const luck = dice(seed), pick = <T>(list: T[]) => list[Math.floor(luck() * list.length)]!, events: Event[] = [], learnedAt = new Map<string, number>(); let now = BORN + DAY;
      for (let step = 0; step < 45; step++) {
        now += luck() < 0.6 ? Math.floor(luck() * 20 * MINUTE) : Math.floor(luck() ** 3 * 40 * DAY); const what = luck();
        if (what < 0.12) { const idea = pick(ALL); if (luck() < 0.3) { await lesson(idea, now, Math.max(BORN, now - Math.floor(luck() ** 2 * 20 * DAY))); behind++; } else await lesson(idea, now); learnedAt.set(idea, (await d.db.prepare('SELECT MIN(at) at FROM taught WHERE idea=?').bind(idea).first<number>('at'))!); continue; }
        if (what < 0.3 && events.length) {
          const e = pick(events), to = pick(['right', 'close', 'miss', 'void'] as const); await change(d.ctx(now), e.id, to);
          if (to === 'void') { e.void = true; taken++; continue; }
          const off = [...e.first].some(([, o]) => o !== 'right'); e.void = false; e.ruled = true; ruled++; e.says = new Map([...e.first].map(([i, o]) => [i, off && o === 'right' ? 'right' : to])); continue;
        }
        const at = luck() < 0.25 ? Math.max(BORN, now - Math.floor(luck() ** 2 * 20 * DAY)) : now, help = luck() < 0.1 ? 1 + Math.floor(luck() * 2) : 0, tz = luck() < 0.1 ? pick(['Asia/Kathmandu', 'Australia/Lord_Howe', 'Pacific/Auckland']) : CHICAGO, which = luck(); answers++; if (at < now) late++;
        const all = which < 0.2 ? LETTERS : which < 0.4 ? LINES : null;
        if (all) {
          const parts = all.map((idea): JudgedPart => ({ says: idea, core: true, idea, got: luck() < 0.75 ? 'yes' : luck() < 0.5 ? 'no' : 'wrong' })), yes = parts.filter((p) => p.got === 'yes').length, whole: Outcome = yes === parts.length ? 'right' : yes === parts.length - 1 ? 'close' : 'miss'; shared++;
          const r = await answer(all === LETTERS ? 'q_word' : 'q_verse', whole, now, { at, help, tz, parts });
          const own = parts.map((p): [string, Outcome] => [p.idea!, p.got === 'yes' ? (help ? 'close' : 'right') : all === LINES && whole === 'close' ? 'close' : 'miss']);
          const says = new Map(own); events.push({ id: r.id, at: r.at, tz, main: all[0]!, says, first: says, void: false, ruled: false, help, already: false }); continue;
        }
        const idea = pick(ALL), outcome = pick(['right', 'right', 'right', 'close', 'miss'] as Outcome[]), known = luck() < 0.15, r = await answer('q_' + idea, outcome, now, { at, help, tz, already: known }), says = new Map([[idea, help && outcome === 'right' ? ('close' as const) : outcome]]);
        expect(r.outcome).toBe(says.get(idea)); events.push({ id: r.id, at: r.at, tz, main: idea, says, first: says, void: false, ruled: false, help, already: known });
      }
      for (const idea of ALL) expect(await memory(idea), `seed ${seed}, ${idea}`).toEqual(rebuilt(idea, lot(idea), events, learnedAt.get(idea) ?? 0));
      // What each answer said about each idea can be read back out of the answers alone.
      const rows = (await d.db.prepare(`SELECT a.*, json_extract(a.asked,'$.body.kind') kind FROM answer a`).all<Parameters<typeof told>[0] & { id: string; at: number; void: number }>()).results, again = rows.flatMap((a) => [...told(a)].map(([idea, o]) => `${idea} ${a.at} ${a.id} ${a.void ? 'void' : o}`)).sort();
      expect((await d.db.prepare('SELECT idea, at, answer, outcome FROM evidence').all<{ idea: string; at: number; answer: string; outcome: string }>()).results.map((e) => `${e.idea} ${e.at} ${e.answer} ${e.outcome}`).sort()).toEqual(again);
      // Each answer still knows what it did, to every idea it tested.
      const kept = new Map((await d.db.prepare('SELECT idea, answer, counts, expected FROM evidence').all<{ idea: string; answer: string; counts: number; expected: number | null }>()).results.map((e) => [e.idea + e.answer, e])), row = new Map((await d.db.prepare('SELECT id, before, after, expected, counts FROM answer').all<{ id: string; before: string | null; after: string | null; expected: number | null; counts: number }>()).results.map((r) => [r.id, r]));
      for (const idea of ALL) {
        const own = events.filter((e) => e.says.has(idea)).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)), lessonAt = learnedAt.get(idea) ?? 0; let was: Held | null = null, met = lessonAt;
        for (const [n, e] of own.entries()) {
          const is = rebuilt(idea, lot(idea), own.slice(0, n + 1), lessonAt), counts = (is?.reps ?? 0) > (was?.reps ?? 0) ? 1 : 0, expected = was ? recallAt(was, e.at) : null, mine = kept.get(idea + e.id)!; if (counts && (!met || e.at < met)) met = e.at;
          expect(mine.counts).toBe(counts); if (expected === null) expect(mine.expected).toBeNull(); else expect(mine.expected).toBeCloseTo(expected, 12);
          if (e.main === idea) { const r = row.get(e.id)!; expect(JSON.parse(r.before ?? 'null')).toEqual(was); expect(JSON.parse(r.after ?? 'null')).toEqual(is); expect(r.counts).toBe(counts); expect(r.expected).toBe(mine.expected); }
          was = is;
        }
        expect(await d.db.prepare('SELECT taught_at FROM idea WHERE id=?').bind(idea).first('taught_at'), `${idea} was first met`).toBe(met);
      }
    }
    expect(answers).toBeGreaterThan(LIVES * 25); for (const n of [late, behind, ruled, taken, shared]) expect(n).toBeGreaterThan(LIVES);
  });

  test('answers that arrive at the same moment all count', async () => {
    const now = BORN + 3 * DAY; await answer('q_word', 'right', now - 2 * DAY, { parts: LETTERS.map((idea) => ({ says: idea, core: true, idea, got: 'yes' })) });
    const at = (n: number) => now - n * DAY, sent = [0, 0.1, 1, 1.1, 1.9].map((n) => ({ n, outcome: (n === 1 ? 'miss' : 'right') as Outcome })), got = await Promise.all(sent.map((s) => answer('q_letter_x', s.outcome, now, { at: at(s.n) })));
    const events = got.map((r, n): Event => ({ id: r.id, at: r.at, tz: CHICAGO, main: 'letter_x', says: new Map([['letter_x', sent[n]!.outcome]]), first: new Map(), void: false, ruled: false, help: 0, already: false })), first = (await d.db.prepare(`SELECT id, at FROM answer WHERE question='q_word'`).first<{ id: string; at: number }>())!;
    events.push({ ...events[0]!, ...first, says: new Map([['letter_x', 'right']]) });
    expect(await memory('letter_x')).toEqual(rebuilt('letter_x', 'letter_x', events, 0));
    // Three days, so three of them moved it: half past three in the morning belongs to the evening before.
    expect((await d.db.prepare(`SELECT counts FROM evidence WHERE idea='letter_x' ORDER BY at`).all<{ counts: number }>()).results.map((e) => e.counts)).toEqual([1, 0, 0, 1, 0, 1]);
  });

  test('answers from a phone whose clock is wrong stay in the order they came', async () => {
    for (let n = 0; n < 12; n++) {
      // Its clock says last year, so all of them are put at the first moment there was anything to answer.
      const now = BORN + DAY + n * HOUR, then = BORN - 300 * DAY, idea = ALL[n % ALL.length]!, sent = [await answer('q_' + idea, 'miss', now, { at: then }), await answer('q_' + idea, 'miss', now, { at: then }), await answer('q_' + idea, 'right', now, { at: then })];
      expect(sent.map((r) => r.memory.misses)).toEqual([1, 2, 0]); expect(sent[0]!.at).toBeLessThan(sent[1]!.at); expect(sent[1]!.at).toBeLessThan(sent[2]!.at); for (const r of sent) await change(d.ctx(now), r.id, 'void');
    }
  });

  test('a phone cannot answer tomorrow, nor before there was a question', async () => {
    const now = BORN + 3 * DAY, soon = await answer('q_fact_a', 'right', now, { at: now + 5 * DAY }), early = await answer('q_fact_b', 'right', now, { at: 5 }); expect(soon.at).toBe(now); expect(early.at).toBe(BORN);
    for (const at of [now + 5 * DAY, 5]) await lesson('letter_x', now, at); expect((await d.db.prepare(`SELECT at FROM taught WHERE idea='letter_x' ORDER BY at`).all<{ at: number }>()).results.map((t) => t.at)).toEqual([BORN + 1, now + 1]);
  });

  test('an old answer that comes in late does not make its question look unseen for longer', async () => {
    const now = BORN + 9 * DAY; await answer('q_fact_a', 'right', now); await answer('q_fact_a', 'right', now + HOUR, { at: now - 5 * DAY }); expect(await d.db.prepare(`SELECT asked, asked_at FROM question WHERE id='q_fact_a'`).first()).toEqual({ asked: 2, asked_at: now });
  });

  test('changed one way and back again, an answer is what Scry first said it was', async () => {
    const parts: JudgedPart[] = [{ says: 'one', core: true, got: 'yes' }, { says: 'two', core: true, got: 'no' }], now = BORN + DAY, first = await answer('q_fact_a', 'miss', now, { parts }); expect((await change(d.ctx(now), first.id, 'right')).parts.map((p) => p.got)).toEqual(['yes', 'yes']);
    expect((await change(d.ctx(now), first.id, 'close')).parts).toEqual(parts); expect((await change(d.ctx(now), first.id, 'miss')).parts).toEqual(parts); expect(await memory('fact_a')).toEqual(first.memory && expect.objectContaining({ misses: 1, reps: 1 }));
  });

  test('the same answer sent twice is one answer, even at the same moment', async () => {
    const now = BORN + DAY, [a, b] = await Promise.all([answer('q_fact_a', 'right', now, { key: 'k' }), answer('q_fact_a', 'miss', now, { key: 'k' })]), c = await answer('q_fact_a', 'miss', now + HOUR, { key: 'k' });
    expect(b!.id).toBe(a!.id); expect(c.id).toBe(a!.id); expect(b!.outcome).toBe(a!.outcome); expect(c.memory).toEqual(a!.memory); expect((await memory('fact_a'))!.reps).toBe(1);
  });

  test('a memory brought from elsewhere is where the log begins', async () => {
    const at = BORN - 40 * DAY, held: Held = { s: 60, f: 20, d: 4, at, due: at + 55 * DAY, reps: 7, lapses: 1, misses: 0, solid: true, rung: 4, state: 2, step: 0 };
    await d.db.prepare(`INSERT INTO memory(idea,owner,s,f,d,state,step,at,due,reps,lapses,misses,solid,rung) VALUES('fact_a',1,60,20,4,2,0,?,?,7,1,0,1,4)`).bind(at, held.due).run();
    const now = BORN + 15 * DAY, r = await answer('q_fact_a', 'miss', now), after = await memory('fact_a'); expect(after).toMatchObject({ reps: 8, lapses: 2, misses: 1 }); expect(r.recall.before).toBeCloseTo(recallAt(held, now), 12);
    // Taking the only answer back gives back exactly what was brought.
    await change(d.ctx(now + 5 * DAY), r.id, 'void'); expect(await memory('fact_a')).toEqual({ ...held });
    // An answer older than it was in it already. It is kept, and changes nothing.
    await answer('q_fact_a', 'miss', now + 6 * DAY, { at: BORN }); const third = await answer('q_fact_a', 'right', now + 6 * DAY); expect(third.memory).toMatchObject({ reps: 9 });
  });

  test('answers from before there was a log are read into it', async () => {
    const days = [0, 1, 19].map((n) => BORN + (n + 1) * DAY); for (const at of days) await answer('q_fact_a', 'right', at); const whole = await memory('fact_a');
    d.db.exec(`DELETE FROM evidence; DELETE FROM base; UPDATE memory SET ours=0; UPDATE answer SET tz=''`); const old = (await d.db.prepare('SELECT id FROM answer ORDER BY at').all<{ id: string }>()).results;
    // The first of them can still be changed, and everything since is worked out again.
    await change(d.ctx(days[2]! + DAY), old[0]!.id, 'miss'); const now = await memory('fact_a'); expect(now!.reps).toBe(3); expect(now!.s).toBeLessThan(whole!.s);
    await change(d.ctx(days[2]! + DAY), old[0]!.id, 'right'); expect(await memory('fact_a')).toEqual(whole);
  });
});

describe('looking back', () => {
  const put = (table: string, row: Record<string, string | number | null>) => d.db.prepare(`INSERT INTO ${table}(${Object.keys(row).join(',')}) VALUES(${Object.keys(row).map(() => '?').join(',')})`).bind(...Object.values(row)).run();
  test('answers brought from elsewhere with one and the same time are never split between two pages, nor told twice', async () => {
    for (let n = 0; n < 9; n++) await put('answer', { id: 'a' + n, owner: 1, idea: 'fact_a', question: 'q_fact_a', asked: '{}', at: BORN + DAY * (n < 2 ? 3 : n < 7 ? 2 : 1), reply: '{}', outcome: 'right', judged: '{}' });
    const pages: string[][] = []; for (let before: number | undefined; ; ) { const { answers } = await ops.history.run(d.ctx(BORN + 9 * DAY), { limit: 3, before }); if (!answers.length) break; pages.push(answers.map((a) => a.id)); before = answers.at(-1)!.at; } expect(pages).toEqual([['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6'], ['a7', 'a8']]);
  });
  test('predictions are held against what happened, near enough counting as recalled', async () => {
    // Three thought to be about nine in ten, one about a third, and three that say nothing: not the first of its day, nothing expected, taken back.
    for (const [n, [expected, outcome, counts]] of ([[0.92, 'right', 1], [0.88, 'miss', 1], [0.91, 'close', 1], [0.34, 'right', 1], [0.99, 'miss', 0], [null, 'miss', 1], [0.95, 'void', 0]] as const).entries()) { await put('answer', { id: 'p' + n, owner: 1, idea: 'fact_a', question: 'q_fact_a', asked: '{}', at: BORN + n, reply: '{}', outcome: outcome === 'void' ? 'miss' : outcome, judged: '{}', void: outcome === 'void' ? 1 : 0 }); await put('evidence', { idea: 'fact_a', at: BORN + n, answer: 'p' + n, owner: 1, question: 'q_fact_a', tz: CHICAGO, outcome, counts, expected }); }
    const c = await ops.calibration.run(d.ctx(BORN + DAY), {}); expect(c.answers).toBe(4); expect(c.expected).toBeCloseTo((0.92 + 0.88 + 0.91 + 0.34) / 4, 9); expect(c.actual).toBe(0.75);
    expect(c.bins.map((b) => [b.from, b.to, b.n].map((x) => Math.round(x * 100) / 100))).toEqual([[0.25, 0.35, 1], [0.85, 0.95, 3]]); expect(c.bins[1]!.expected).toBeCloseTo((0.92 + 0.88 + 0.91) / 3, 9); expect(c.bins[1]!.actual).toBeCloseTo(2 / 3, 9);
  });
});

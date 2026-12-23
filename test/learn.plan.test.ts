/** What comes next, rule by rule. */
import { describe, expect, test } from 'vitest';
import { USUAL } from '../src/server/learn/pace.ts';
import { choose, coming, plan, type Look, type PlanIdea, type PlanInput, type PlanQuestion, type PlanTopic } from '../src/server/learn/planner.ts';
import { DAY, dayStart, HOUR, MINUTE } from '../src/shared/memory.ts';
import type { IdeaKind, Memory, TopicKind } from '../src/shared/types.ts';

const tz = 'America/Chicago', now = Date.UTC(2026, 2, 3, 1), today0 = dayStart(now, tz);
/** Asked `ago` days ago, strong enough to last `s` days, due `due` days from now. */
const mem = (o: Partial<Memory> & { ago?: number; in?: number } = {}): Memory => ({ s: 10, f: 4, d: 5, at: now - (o.ago ?? 10) * DAY, due: today0 + (o.in ?? 0) * DAY, reps: 3, lapses: 0, misses: 0, solid: true, rung: 3, ...o });
const q = (id: string, o: Partial<PlanQuestion> = {}): PlanQuestion => ({ id, kind: 'recall', rung: 3, askedAt: 0, tests: [id.split('/')[0]!], ready: true, apart: '', missed: false, ...o });
const idea = (id: string, memory: Memory | null, o: Partial<PlanIdea> = {}): PlanIdea => ({ id, topic: 't', position: Number(/\d+/.exec(id)?.[0] ?? 0), kind: 'fact', memory, taught: !!memory, ready: true, like: [], questions: [q(id + '/1', { kind: 'choose', rung: 1 }), q(id + '/3')], help: '', ...o });
const topic = (id: string, o: Partial<PlanTopic> = {}): PlanTopic => ({ id, kind: 'subject' as TopicKind, keep: 0.9, position: 0, by: 0, fresh: 0, half: 0, ...o });
const look = (idea: string, outcome: Look['outcome'], turn: number, apart = false): Look => ({ idea, outcome, turn, apart });
const next = (o: Partial<PlanInput>) => plan({ now, tz, pace: USUAL, minutes: 10, spent: 0, topics: [topic('t')], ideas: [], today: [], lastSeen: now - DAY, ...o });
const said = (o: Partial<PlanInput>) => next(o).map((p) => `${p.do === 'learn' ? 'learn ' : ''}${p.idea}`), why = (o: Partial<PlanInput>) => next(o).map((p) => `${p.because} ${p.idea}`);
const due = (n: number, o: Partial<Memory> = {}) => Array.from({ length: n }, (_, k) => idea('d' + k, mem({ ago: 10 + k, ...o })));

describe('a missed idea', () => {
  const missed = idea('m', mem({ misses: 1, solid: false, ago: 0, in: 1 }));
  test('comes back after two others', () => { expect(said({ ideas: [missed, ...due(5)], today: [look('m', 'miss', 0)] }).indexOf('m')).toBe(2); });
  test('needs only one more if one has come already', () => { expect(said({ ideas: [missed, ...due(5), idea('x', mem({ ago: 0, in: 9 }))], today: [look('m', 'miss', 0), look('x', 'right', 1)] }).indexOf('m')).toBe(1); });
  test('comes back straight away when nothing else is left, so that a day never ends on a miss', () => { expect(why({ ideas: [missed], today: [look('m', 'miss', 0)] })).toEqual(['again m']); });
  test('steps down to something easier, but recalling still comes before picking from a list', () => { expect(next({ ideas: [missed], today: [look('m', 'miss', 0)] })[0]!.question).toBe('m/3'); const m = idea('m', mem({ misses: 1, rung: 2, solid: false, ago: 0, in: 1 }), { questions: [q('m/1', { kind: 'choose', rung: 1 }), q('m/4', { rung: 4 })] }); expect(next({ ideas: [m], today: [look('m', 'miss', 0)] })[0]!.question).toBe('m/1'); });
  test('is left alone until tomorrow after three misses in a day', () => { expect(said({ ideas: [idea('m', mem({ misses: 3, ago: 0, in: 1 }))], today: [look('m', 'miss', 0), look('m', 'miss', 1), look('m', 'miss', 2)] })).toEqual([]); });
  test('is done with once recalled', () => { expect(said({ ideas: [idea('m', mem({ misses: 0, ago: 0, in: 1 }))], today: [look('m', 'miss', 0), look('m', 'right', 3)] })).toEqual([]); });
});

describe('after two misses in a row', () => {
  const stuck = (help: string) => idea('m', mem({ misses: 2, solid: false, rung: 3, ago: 1, in: 0 }), { help });
  test('it is explained another way instead of asked', () => { expect(next({ ideas: [stuck('l_new')] })).toEqual([{ do: 'learn', idea: 'm', because: 'easier', lesson: 'l_new' }]); });
  test('and right after that comes the easiest question', () => { expect(next({ ideas: [stuck(''), ...due(2)], today: [look('m', 'helped', 0)] })[0]).toEqual({ do: 'ask', idea: 'm', because: 'easier', question: 'm/1' }); });
  test('while there is no other explanation, the easiest question is asked', () => { expect(next({ ideas: [stuck('')] })).toEqual([{ do: 'ask', idea: 'm', because: 'easier', question: 'm/1' }]); });
  test('of two that are as easy, the one with the answer among the choices', () => { const m = idea('m', mem({ misses: 2, solid: false, rung: 1, ago: 1 }), { questions: [q('m/say', { rung: 1 }), q('m/pick', { kind: 'choose', rung: 1, askedAt: now - HOUR })] }); expect(next({ ideas: [m] })[0]!.question).toBe('m/pick'); });
  test('asking for another explanation brings it first, before anything else', () => { expect(why({ ideas: [...due(3), idea('m', mem({ in: 5 }), { help: 'l_new' })] })[0]).toBe('easier m'); });
});

describe('due ideas', () => {
  test('come weakest first', () => { expect(said({ ideas: due(4) })[0]).toBe('d3'); });
  test('come strongest first after days away, with the very strongest kept for the end', () => { expect(said({ ideas: due(4), lastSeen: now - 9 * DAY })).toEqual(['d1', 'd2', 'd3', 'd0']); });
  test('three days without studying is a long weekend, four is away', () => { expect(said({ ideas: due(4), lastSeen: now - 3 * DAY })[0]).toBe('d3'); expect(said({ ideas: due(4), lastSeen: now - 4 * DAY })[0]).toBe('d1'); });
  test('that come back tomorrow are not asked today', () => { expect(said({ ideas: [idea('x', mem({ in: 1 })), idea('y', mem({ in: 0 }))] })).toEqual(['y']); });
  test('fit the minutes that were promised, the strongest of them, and the rest waits', () => {
    const list = next({ ideas: due(200) }), each = (USUAL.ask('recall', 3) + USUAL.read) / MINUTE; expect(list.length * each).toBeGreaterThan(9); expect(list.length * each).toBeLessThan(10.5); expect(new Set(list.map((p) => p.idea)).has('d199')).toBe(false); expect(new Set(list.map((p) => p.idea)).has('d0')).toBe(true);
  });
  test('stop when the minutes are gone', () => { expect(said({ ideas: due(20), spent: 10 })).toEqual([]); expect(said({ ideas: due(20), spent: 9.5 }).length).toBeLessThanOrEqual(2); });
  test('end on the one they are likeliest to get', () => { const list = said({ ideas: due(6) }); expect(list.at(-1)).toBe('d0'); expect(list[0]).toBe('d5'); });
  test('change topic where that costs little, however weak one of them is', () => { const of = said({ ideas: [0, 1, 2, 3].flatMap((n) => [idea('a' + n, mem({ ago: 30 - n }), { topic: 'a' }), idea('b' + n, mem({ ago: 6 - n }), { topic: 'b' })]), topics: [topic('a'), topic('b')] }); expect(of.map((i) => i[0]).join('')).toBe('abababab'); });
  test('never put two that get mixed up side by side', () => { const list = said({ ideas: [idea('d1', mem({ ago: 20 }), { like: ['d2'] }), idea('d2', mem({ ago: 19 }), { like: ['d1'] }), idea('d3', mem({ ago: 5 })), idea('d4', mem({ ago: 4 }))] }); expect(Math.abs(list.indexOf('d1') - list.indexOf('d2'))).toBeGreaterThan(1); });
  test('are asked once a day', () => { expect(said({ ideas: [idea('d', mem({ ago: 0 }))], today: [look('d', 'right', 0)] })).toEqual([]); });
  test('without a question are passed over, not asked blank', () => { expect(said({ ideas: [idea('d', mem(), { questions: [] })] })).toEqual([]); });
});

describe('a question from a notification', () => {
  test('is the first thing asked when it is due', () => { const list = next({ ideas: due(5), first: 'd2/3' }); expect(list[0]).toMatchObject({ idea: 'd2', question: 'd2/3', because: 'due' }); expect(list.filter((p) => p.idea === 'd2')).toHaveLength(1); });
  test('or when it is not solid yet', () => { expect(next({ ideas: [...due(3), idea('x', mem({ in: 3, solid: false }))], first: 'x/3' })[0]).toMatchObject({ idea: 'x', because: 'early' }); });
  test('or when it was missed earlier today and is on its way back', () => {
    const missed = (more = {}) => ({ ...idea('x', mem({ ago: 0, in: 1, misses: 1 })), ...more }), others = due(4);
    const back = next({ ideas: [...others, missed()], first: 'x/3', today: [look('x', 'miss', 0)] }); expect(back[0]).toMatchObject({ idea: 'x', question: 'x/3', because: 'again' }); expect(back.filter((p) => p.idea === 'x')).toHaveLength(1);
    // Not once it rests until tomorrow, and not before an explanation that is waiting.
    expect(next({ ideas: [...others, missed()], first: 'x/3', today: [0, 1, 2].map((n) => look('x', 'miss', n)) }).some((p) => p.idea === 'x')).toBe(false);
    expect(next({ ideas: [...others, { ...idea('x', mem({ ago: 0, in: 1, misses: 2 })), help: 'l_1' }], first: 'x/3', today: [look('x', 'miss', 0), look('x', 'miss', 1)] }).find((p) => p.idea === 'x')).toMatchObject({ do: 'learn', lesson: 'l_1' });
  });
  test('is forgotten about once it was answered, or if it is solid and not due', () => { expect(said({ ideas: [idea('x', mem({ in: 3 }))], first: 'x/3' })).toEqual([]); expect(said({ ideas: [idea('x', mem({ ago: 0, solid: false, in: 1 }))], first: 'x/3', today: [look('x', 'right', 0)] })).toEqual([]); expect(said({ ideas: due(2), first: 'gone' })).toHaveLength(2); });
});

describe('ideas that get mixed up', () => {
  const pair = (a: string, b: string, o: Partial<PlanQuestion> = {}) => [idea(a, mem({ in: 5 }), { questions: [q(a + '/3'), q(`${a}/vs`, { apart: b, ...o })] }), idea(b, mem({ in: 5 }), { questions: [q(b + '/3')] })];
  test('are asked against each other after what is due, but not last: that is something easier', () => { expect(why({ ideas: [...pair('a', 'b'), ...due(3)] })).toEqual(['due d2', 'due d1', 'apart a', 'due d0']); });
  test('at most two pairs a day', () => { const ideas = [...pair('a', 'b'), ...pair('c', 'd'), ...pair('e', 'f')]; expect(why({ ideas }).filter((w) => w.startsWith('apart'))).toHaveLength(2); expect(why({ ideas, today: [look('a', 'right', 0, true)] }).filter((w) => w.startsWith('apart'))).toHaveLength(1); });
  test('not the same pair within a week, unless it was missed', () => { expect(why({ ideas: pair('a', 'b', { askedAt: now - 6 * DAY }) })).toEqual([]); expect(why({ ideas: pair('a', 'b', { askedAt: now - 7 * DAY }) })).toEqual(['apart a']); expect(why({ ideas: pair('a', 'b', { askedAt: now - 2 * DAY, missed: true }) })).toEqual(['apart a']); expect(why({ ideas: pair('a', 'b', { askedAt: now - HOUR, missed: true }) })).toEqual([]); });
  test('not while something due is still waiting', () => { expect(why({ ideas: [...pair('a', 'b'), ...due(200)] }).filter((w) => w.startsWith('apart'))).toEqual([]); });
  test('only once both are learned', () => { const [a, b] = pair('a', 'b'); expect(why({ ideas: [a!, { ...b!, memory: null, taught: false, questions: [] }] })).toEqual([]); });
  test('and those questions are used for nothing else, not even for a change', () => { const [a] = pair('a', 'b'); expect(next({ ideas: [{ ...a!, memory: mem(), questions: a!.questions.map((x) => (x.apart ? x : { ...x, askedAt: now - DAY })) }] })[0]!.question).toBe('a/3'); });
});

describe('a text to know by heart', () => {
  const line = (n: number, memory: Memory | null, o: Partial<PlanIdea> = {}) => idea('l' + n, memory, { topic: 'p', kind: 'line' as IdeaKind, questions: [q(`l${n}/1`, { kind: 'recite', rung: 3 })], ...o }), poem = topic('p', { kind: 'text' });
  test('has its lines asked in order, with nothing in between', () => { const list = said({ topics: [poem, topic('t')], ideas: [line(3, mem({ ago: 9 })), line(1, mem({ ago: 2 })), line(2, mem({ ago: 30 })), ...due(4)] }), at = list.indexOf('l1'); expect(list.slice(at, at + 3)).toEqual(['l1', 'l2', 'l3']); });
  const verse = (id: string, ...lines: number[]) => q(id, { kind: 'recite', tests: lines.map((n) => 'l' + n) }), own = (n: number, o: Partial<PlanQuestion> = {}) => q(`l${n}/1`, { kind: 'recite', ...o }), asked = (o: Partial<PlanInput>) => next({ topics: [poem], ...o }).map((p) => p.question);
  test('is asked as a whole verse when one question covers the lines that are due', () => { expect(asked({ ideas: [line(1, mem(), { questions: [own(1), verse('l1/verse', 1, 2, 3)] }), line(2, mem()), line(3, mem()), line(4, mem())] })).toEqual(['l1/verse', 'l4/1']); });
  test('is asked that way from the day after it was learned', () => { const young = mem({ ago: 1, reps: 1, solid: false }); expect(asked({ ideas: [line(1, young, { questions: [own(1), verse('l1/verse', 1, 2)] }), line(2, young)] })).toEqual(['l1/verse']); });
  test('keeps its order around a verse', () => { expect(asked({ ideas: [line(1, mem()), line(2, mem(), { questions: [own(2), verse('l2/verse', 2, 3)] }), line(3, mem()), line(4, mem())] })).toEqual(['l1/1', 'l2/verse', 'l4/1']); });
  test('is not asked as a whole verse for one line of it, or for two of five', () => {
    // Even though the verse has not been asked for longer.
    const first = (...lines: number[]) => line(1, mem(), { questions: [own(1, { askedAt: now - DAY }), verse('l1/verse', ...lines)] }); expect(asked({ ideas: [first(1, 2), line(2, mem({ in: 4 }))] })).toEqual(['l1/1']);
    expect(asked({ ideas: [first(1, 2, 3, 4, 5), line(2, mem()), ...[3, 4, 5].map((n) => line(n, mem({ in: 4 })))] })).toEqual(['l1/1', 'l2/1']); expect(asked({ ideas: [first(1, 2, 3, 4), line(2, mem()), ...[3, 4].map((n) => line(n, mem({ in: 4 })))] })).toEqual(['l1/verse']);
  });
  test('has the line they are stuck on asked by itself, more easily, and not inside a verse', () => { const list = next({ topics: [poem], ideas: [line(1, mem(), { questions: [own(1), verse('l1/verse', 1, 2, 3)] }), line(2, mem({ misses: 2, solid: false }), { questions: [own(2), q('l2/easy', { kind: 'recite', rung: 1 })] }), line(3, mem())] }); expect(list.map((p) => `${p.because} ${p.question}`)).toEqual(['due l1/1', 'easier l2/easy', 'due l3/1']); });
  test('brings a new line only once the one before it has been recalled', () => { expect(said({ topics: [poem], ideas: [line(1, mem({ ago: 0, in: 1, reps: 1, solid: false })), line(2, null), line(3, null)], today: [look('l1', 'right', 1)] })).toEqual(['learn l2']); expect(said({ topics: [poem], ideas: [line(1, null, { taught: true }), line(2, null, { ready: false })] })).toEqual(['l1']); });
  test('is gone through before anything else once it is begun', () => { expect(said({ topics: [poem, topic('t')], ideas: [line(1, mem({ ago: 0, in: 9 })), line(2, mem({ ago: 3 })), line(3, mem({ ago: 3 })), ...due(3)], today: [look('l1', 'right', 0)] }).slice(0, 2)).toEqual(['l2', 'l3']); });
  test('is kept only by saying it: a question about what it means is never asked in place of its words', () => {
    const means = q('l1/a', { rung: 4 }), says = q('l1/b', { kind: 'recite', rung: 2 }), pick = q('l1/c', { kind: 'choose', rung: 1 });
    for (const because of ['due', 'again', 'easier', 'new', 'early'] as const) expect(choose(line(1, mem({ rung: 4 }), { questions: [means, says, pick] }), because, 'text')!.id).toBe('l1/b');
    // Someone else's text may have nothing to say aloud. Then what there is has to do.
    expect(choose(line(1, mem({ rung: 4 }), { questions: [means, pick] }), 'due', 'text')!.id).toBe('l1/a');
  });
  test('comes back from a miss with a few words open, then once more with most of it hidden, and then rests', () => {
    const three = (m: Parameters<typeof mem>[0]) => line(1, mem({ ago: 0, in: 1, solid: false, ...m }), { questions: [1, 2, 3].map((rung) => q('l1/' + rung, { kind: 'recite', rung })) }), missed = look('l1', 'miss', 0), had = { ...look('l1', 'right', 1), eased: true };
    const ask = (question: string, hide: string, because = 'again') => [{ do: 'ask', idea: 'l1', because, question, hide }], day = (m: Parameters<typeof mem>[0], ...today: Look[]) => next({ topics: [poem], ideas: [three(m)], today });
    expect(day({ misses: 1, rung: 3 }, missed)).toEqual(ask('l1/1', 'some')); expect(day({ misses: 0, rung: 3 }, missed, had)).toEqual(ask('l1/2', 'most')); expect(day({ misses: 0 }, missed, had, look('l1', 'right', 2))).toEqual([]);
    // Missed again on the way: open again, and after three it is left alone. Close with words open is enough for a day.
    expect(day({ misses: 1 }, missed, had, look('l1', 'miss', 2))).toEqual(ask('l1/1', 'some')); expect(day({ misses: 0 }, missed, had, look('l1', 'miss', 2), look('l1', 'miss', 3), { ...had, turn: 4 })).toEqual([]); expect(day({ misses: 0 }, missed, { ...had, outcome: 'close' })).toEqual([]);
    // A few open words are how some lines are asked in the first place. Without a miss nothing follows.
    expect(day({ misses: 0 }, { ...had, turn: 0 })).toEqual([]); expect(day({ misses: 2, in: 0, ago: 1 })[0]).not.toHaveProperty('hide');
  });
  test('is always asked in its own words', () => { const i = line(1, mem({ rung: 3 }), { questions: [q('l1/1', { kind: 'recite', askedAt: now - DAY }), q('l1/2', { kind: 'recite', rung: 1, askedAt: 0 })] }); expect(choose(i, 'due', 'text')!.id).toBe('l1/1'); });
});

describe('letters', () => {
  const spell = (ready: boolean) => idea('n', mem(), { kind: 'symbol', questions: [q('n/3'), q('n/word', { kind: 'spell', rung: 5, tests: ['n', 'a', 't'], ready })] });
  test('are spelled in a word only once every letter of it is learned', () => { const m = spell(false); expect(choose({ ...m, memory: mem({ rung: 5 }) }, 'due', 'set')!.id).toBe('n/3'); expect(choose({ ...spell(true), memory: mem({ rung: 5 }) }, 'due', 'set')!.id).toBe('n/word'); });
  test('that are due together are asked in one word, but one that is not solid yet by itself first', () => {
    const l = (id: string, o: Parameters<typeof mem>[0] = {}) => idea(id, mem(o), { kind: 'symbol' }), asked = (n: PlanIdea, ...ideas: PlanIdea[]) => next({ ideas: [n, ...ideas], topics: [topic('t', { kind: 'set' })] }).map((p) => p.question).sort(), n = spell(true), top = { ...n, memory: mem({ rung: 5 }) };
    expect(asked(n, l('a'), l('t'))).toEqual(['n/word']); expect(asked(n, l('a', { solid: false }), l('t'))).toEqual(['a/3', 'n/3', 't/3']);
    // Nor is the word used to ask about one of the others, however well that one is known, as long as there is anything else to ask.
    expect(asked(top, l('a', { solid: false }))).toEqual(['a/3', 'n/3']); expect(asked(top, l('a', { in: 5 }))).toEqual(['n/word']); expect(asked({ ...top, questions: top.questions.slice(1) }, l('a', { solid: false }))).toEqual(['a/3', 'n/word']);
  });
});

describe('wording', () => {
  const i = (o: Partial<Memory>, questions: PlanQuestion[]) => idea('w', mem(o), { questions });
  test('changes from visit to visit once an idea has been recalled', () => { expect(choose(i({}, [q('w/a', { askedAt: now - DAY }), q('w/b', { askedAt: now - 9 * DAY }), q('w/c', { askedAt: now - 5 * DAY })]), 'due', 'subject')!.id).toBe('w/b'); expect(choose(i({}, [q('w/a', { rung: 3, askedAt: now - DAY }), q('w/b', { rung: 5, askedAt: 0 })]), 'due', 'subject')!.id).toBe('w/b'); });
  test('is never picked from a list once an idea is solid, except on the way back from a miss', () => { const qs = [q('w/pick', { kind: 'choose', rung: 1 }), q('w/say', { rung: 4, askedAt: now - DAY })]; expect(choose(i({ rung: 2 }, qs), 'due', 'subject')!.id).toBe('w/say'); expect(choose(i({ rung: 1, misses: 1, solid: false }, qs), 'again', 'subject')!.id).toBe('w/pick'); });
});

describe('new ideas', () => {
  const fresh = (n: number, o: Partial<PlanIdea> = {}) => Array.from({ length: n }, (_, k) => idea('n' + k, null, { kind: 'concept', ...o }));
  test('come a few at a time, so that yesterday’s have settled before more arrive', () => { expect(said({ ideas: fresh(20), topics: [topic('t', { fresh: 20 })], minutes: 60 })).toHaveLength(5); expect(said({ ideas: fresh(20), topics: [topic('t', { fresh: 20, half: 3 })], minutes: 60 })).toHaveLength(2); expect(said({ ideas: fresh(20), topics: [topic('t', { fresh: 20, half: 5 })], minutes: 60 })).toEqual([]); });
  test('fit the minutes too', () => { expect(said({ ideas: fresh(20), topics: [topic('t', { fresh: 20 })], minutes: 5 }).length).toBeLessThanOrEqual(2); });
  test('letters are half as much to hold as ideas', () => { expect(said({ ideas: fresh(26, { kind: 'symbol' }), topics: [topic('t', { fresh: 26 })], minutes: 60 })).toHaveLength(10); });
  test('come one after another from several topics, but not too many in all', () => { const ts = ['a', 'b', 'c'].map((id, n) => topic(id, { position: n, fresh: 9 })), ideas = ts.flatMap((t) => fresh(9).map((i) => ({ ...i, id: t.id + i.id, topic: t.id }))); expect(said({ ideas, topics: ts, minutes: 60 })).toHaveLength(9); });
  test('come first from the topic whose date is nearest', () => { const ts = [topic('a', { fresh: 2 }), topic('b', { position: 1, fresh: 2, by: now + 60 * DAY }), topic('c', { position: 2, fresh: 2, by: now + 30 * DAY })]; expect(said({ ideas: ts.flatMap((t) => fresh(2).map((i) => ({ ...i, id: t.id + i.id, topic: t.id }))), topics: ts, minutes: 60 })).toEqual(['cn0', 'cn1', 'bn0', 'bn1', 'an0', 'an1'].map((i) => 'learn ' + i)); });
  test('wait for what they build on', () => { expect(said({ ideas: [idea('n0', null, { ready: false }), idea('n1', null)], topics: [topic('t', { fresh: 2 })] })).toEqual(['learn n1']); });
  test('do not wait for each other for ever', () => { expect(said({ ideas: [idea('n0', null, { ready: false }), idea('n1', null, { ready: false })], topics: [topic('t', { fresh: 2 })] })).toEqual(['learn n0']); });
  test('sit among the due ones, once they are warm', () => { const list = said({ ideas: [...due(8), ...fresh(2)], topics: [topic('t', { fresh: 2 })] }); expect(list.indexOf('learn n0')).toBe(3); expect(list.indexOf('learn n1')).toBeGreaterThan(5); });
  test('are asked about right after their lesson', () => { expect(why({ ideas: [idea('n0', null, { taught: true }), ...due(3)], today: [look('n0', 'taught', 0)] })[0]).toBe('new n0'); });
  test('one a day still comes when what is due does not fit, but not on the first day back', () => { const o = { ideas: [...due(200), ...fresh(5, { kind: 'fact' as const })], topics: [topic('t', { fresh: 5 })] }; expect(said(o).filter((s) => s.startsWith('learn'))).toEqual(['learn n0']); expect(said({ ...o, today: [look('n9', 'taught', 0)] }).filter((s) => s.startsWith('learn'))).toEqual([]); expect(said({ ...o, lastSeen: now - 9 * DAY }).filter((s) => s.startsWith('learn'))).toEqual([]); });
  test('come as fast as a date needs', () => { expect(said({ ideas: fresh(48, { kind: 'fact' }), topics: [topic('t', { fresh: 100, by: now + 10 * DAY })], minutes: 60 }).length).toBeGreaterThan(20); });
  test('who thought they knew it and did not is taught it next', () => { expect(why({ ideas: [idea('n0', null), ...due(3)], today: [look('n0', 'miss', 0)] })[0]).toBe('new n0'); });
  test('the next few are known in advance, so their lessons can be drawn', () => { expect(coming({ now, tz, pace: USUAL, minutes: 10, spent: 10, topics: [topic('t', { half: 5, fresh: 9 })], ideas: fresh(9), today: [], lastSeen: 0 }, 3)).toEqual(['n0', 'n1', 'n2']); });
});

describe('asking for more', () => {
  test('goes past the minutes', () => { expect(said({ ideas: due(60), spent: 10, more: true })).toHaveLength(60); });
  test('brings a few more new ideas', () => { expect(said({ ideas: Array.from({ length: 20 }, (_, k) => idea('n' + k, null)), topics: [topic('t', { half: 5, fresh: 20 })], more: true, spent: 10 }).length).toBeGreaterThan(2); });
  test('or, with nothing due and nothing new, the weakest early', () => { expect(why({ ideas: Array.from({ length: 12 }, (_, k) => idea('d' + k, mem({ ago: 1 + k, in: 3 }))), more: true })).toHaveLength(8); expect(why({ ideas: [idea('a', mem({ ago: 1, in: 3 })), idea('b', mem({ ago: 7, in: 3 }))], more: true })[0]).toBe('early b'); });
});

test('the same day in the same state always gives the same plan', () => { const o = { ideas: [...due(30), ...Array.from({ length: 9 }, (_, k) => idea('n' + k, null))], topics: [topic('t', { fresh: 9 })] }; expect(next(o)).toEqual(next({ ...o, ideas: [...o.ideas].reverse() })); });

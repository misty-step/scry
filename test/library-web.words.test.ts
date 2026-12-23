/** Words the library's pages let someone read, hear and change: questions, the declaration, a topic as a page, and one idea's memory. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DAY } from '../src/shared/memory.ts';
import type { AnswerRow, Memory, Question } from '../src/shared/types.ts';
import { changesOf, fieldsOf, kindOf, partsOf, remarksOf } from '../src/web/library/asking.ts';
import { pastOf } from '../src/web/library/past.ts';
import { edge, isList, passagesOf, spotsOf, stopAt, stoppedAt } from '../src/web/library/reading.ts';
import { apart, cut, draft, kindOf as lineOf, topicsOf, whole } from '../src/web/library/twin.ts';

const kept = new Map<string, string>(); let room = 1e6;
vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { if (v.length > room) throw new Error('full'); kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } });
beforeEach(() => { kept.clear(); room = 1e6; });

const NOW = Date.UTC(2026, 9, 24, 9), asked = (q: Partial<Question>): Question => ({ id: 'q_1', prompt: 'Who won in 1066?', answer: 'William', why: '', parts: [], rung: 3, body: { kind: 'recall', accept: [], long: false }, ...q }) as Question;

describe('changing a question', () => {
  const choose = asked({ answer: 'William', rung: 1, body: { kind: 'choose', right: 0, options: [{ text: 'William', note: '' }, { text: 'Harold', note: 'He lost.' }, { text: 'Edgar', note: '' }] } });
  it('sends nothing when nothing was changed, whatever kind it is', () => {
    for (const q of [asked({}), choose, asked({ answer: 'a, b, c', body: { kind: 'order', items: ['a', 'b', 'c'] } as never }), asked({ answer: 'In 1066', body: { kind: 'estimate', value: 1066, low: 1000, high: 1200, unit: '' } as never })]) expect(changesOf(q, fieldsOf(q))).toEqual({});
  });
  it('keeps the answer in step with the choice that is marked, and takes out an emptied one', () => {
    expect(changesOf(choose, { ...fieldsOf(choose), right: '1' })).toEqual({ answer: 'Harold', body: { ...choose.body, right: 1 } });
    expect(changesOf(choose, { ...fieldsOf(choose), o1: ' ' })).toMatchObject({ body: { right: 0, options: [{ text: 'William' }, { text: 'Edgar' }] } });
    expect(changesOf(choose, { ...fieldsOf(choose), right: '2', o1: '' })).toMatchObject({ answer: 'Edgar', body: { right: 1 } });
  });
  it('says what is wrong instead of sending what could not be asked', () => {
    const f = fieldsOf(choose); expect(changesOf(choose, { ...f, o0: '' })).toBe('Mark the right one.'); expect(changesOf(choose, { ...f, o1: '', o2: '' })).toBe('Leave at least two to choose from.'); expect(changesOf(choose, { ...f, o1: 'william' })).toBe('Two of them are the same.');
    expect(changesOf(asked({}), { prompt: ' ' })).toBe('A question needs its words.'); expect(changesOf(asked({}), { answer: '' })).toBe('A question needs an answer.');
  });
  it('changes a number in its answer too, written the way it was', () => {
    const q = (answer: string, value: number) => asked({ answer, body: { kind: 'estimate', value, low: 10, high: 5000, unit: 'm' } as never }), to = (answer: string, value: number, next: string) => changesOf(q(answer, value), { ...fieldsOf(q(answer, value)), value: next });
    expect(to('About 2,400 m', 2400, '2600')).toMatchObject({ answer: 'About 2,600 m', body: { value: 2600 } }); expect(to('In 1066', 1066, '1067')).toMatchObject({ answer: 'In 1067' }); expect(to('A few', 3, '9000')).toEqual({ body: expect.objectContaining({ value: 9000, high: 9000 }) }); expect(to('In 1066', 1066, 'sixty')).toBe('Write the number in figures.');
  });
  it('shows what a right answer has to say only when that is more than the answer', () => {
    expect(partsOf({ answer: 'William', parts: [{ says: 'William', core: true }] })).toEqual([]); const q = asked({ parts: [{ says: 'William', core: true }, { says: 'of Normandy', core: false }] }); expect(fieldsOf(q)).toMatchObject({ p0: 'William', p1: 'of Normandy', p2: '' });
    expect(changesOf(q, { ...fieldsOf(q), p1: '', p2: 'at Hastings' })).toEqual({ parts: [{ says: 'William', core: true }, { says: 'at Hastings', core: true }] });
  });
  it('says how it is asked, and passes on only remarks a person can use', () => {
    expect(kindOf(choose)).toBe('Choose one of three'); expect(kindOf(asked({ body: { kind: 'recall', accept: [], long: true } }))).toBe('Explain it');
    const said = remarksOf([{ say: '“Who won in 1066?” (q_1): two of the choices overlap. Call `edit` with q_1a2b3c.' }, { say: 'No such thing as t_abcdef.' }], [asked({})]); expect([...said]).toEqual([['q_1', 'Two of the choices overlap.']]);
  });
});

describe('the declaration', () => {
  it('tells what is read from what only a machine needs, on the same line', () => {
    expect(cut('- [ ] A key is four heights · fading ^i_0a1b2c')).toEqual({ mark: '- [ ] ', words: 'A key is four heights', tail: ' · fading ^i_0a1b2c' }); expect(cut('# Keys ^t_9')).toEqual({ mark: '# ', words: 'Keys', tail: ' ^t_9' }); expect(cut('Ends in ^i_x').tail).toBe('');
    expect(['# A', '## B', '- c', '2) d', 'keep: 90%', '  under', 'words', ''].map(lineOf)).toEqual(['topic', 'part', 'idea', 'idea', 'set', 'under', 'plain', 'none']); expect(topicsOf('# One ^t_1\n\n- x\n\n#Two')).toEqual([{ name: 'One', line: 0 }, { name: '#Two', line: 4 }]);
  });
  it('sets the line that says which version it is apart, and puts it back', () => { const all = '# One\n\n- x\n\n<!-- scry 12 abc -->\n', { body, foot } = apart(all); expect(body).toBe('# One\n\n- x'); expect(foot).toBe('<!-- scry 12 abc -->'); expect(whole(body, foot)).toBe(all); expect(apart('<!-- scry 0 -->')).toEqual({ body: '', foot: '<!-- scry 0 -->' }); expect(apart('# No stamp')).toEqual({ body: '# No stamp', foot: '' }); });
  it('keeps what was typed for the one who typed it, and says when there was no room', () => {
    expect(draft.keep({ who: 'a@example.test', body: '# Mine', foot: 'x' })).toBe(true); expect(draft.read('a@example.test')?.body).toBe('# Mine'); expect(draft.read('b@example.test')).toBeNull(); room = 10; expect(draft.keep({ who: 'a@example.test', body: '# Longer', foot: 'x' })).toBe(false); expect(draft.read('a@example.test')?.body).toBe('# Mine'); draft.drop(); expect(draft.read('a@example.test')).toBeNull(); kept.set('scry.declaration', 'not json'); expect(draft.read('a@example.test')).toBeNull();
  });
});

describe('a topic as something to read', () => {
  const idea = (id: string, more = {}) => ({ id, title: id, claim: `${id} in one line`, section: '', kind: 'concept', glyph: 'X', picture: null, archived: false, ...more }), topic = (ideas: object[], more = {}) => ({ title: 'Tides', about: 'What moves the sea.', kind: 'subject', ideas, text: [], cites: [], sources: [], lessons: [], ...more }) as never;
  it('goes through its ideas in order, part by part, with what was quoted as numbered notes', () => {
    const t = topic([idea('a', { section: 'One' }), idea('gone', { archived: true }), idea('b', { section: 'One' }), idea('c', { section: 'Two' })], { text: [{ idea: 'a', text: 'First.\n\nSecond.' }], cites: [{ idea: 'a', source: 's', quote: 'So it is.', where: 'p. 9' }, { idea: 'c', source: 's', quote: '', where: 'p. 12' }, { idea: 'c', source: 'nowhere', quote: 'x', where: '' }], sources: [{ id: 's', title: 'A book' }] }), all = passagesOf(t);
    expect(all.map((p) => [p.i.id, p.part, p.words.length, p.notes.map((n) => n.n)])).toEqual([['a', 'One', 2, [1]], ['b', '', 1, []], ['c', 'Two', 1, [2]]]);
    const { spots, first } = spotsOf(t, all); expect(spots.map((s) => s.words)).toEqual(['Tides', 'What moves the sea.', 'One', 'a', 'First.', 'Second.', 'b', 'b in one line', 'Two', 'c', 'c in one line']); expect(first).toEqual([2, 6, 8]);
  });
  it('reads a text to know by heart as the text, and what was written about a line as a note', () => { const all = passagesOf(topic([idea('l1', { kind: 'line', claim: 'I met a traveller' })], { kind: 'text', text: [{ idea: 'l1', text: 'I met a traveller\nHe tells the whole story.' }] })); expect(all[0]!.words).toEqual(['I met a traveller']); expect(all[0]!.notes).toEqual([{ n: 1, says: 'He tells the whole story.', where: '', source: null }]); });
  it('sets many short things close together, but not a page of prose', () => { const short = passagesOf(topic(['a', 'b', 'c', 'd', 'e'].map((x) => idea(x)))); expect(isList(short)).toBe(true); expect(isList(short.slice(0, 3))).toBe(false); expect(isList(short.map((p, n) => (n < 3 ? { ...p, words: ['long '.repeat(60)] } : p)))).toBe(false); });
  it('remembers where someone stopped in each topic, for the last forty', () => { for (let n = 0; n < 50; n++) stopAt(`t${n}`, `i${n}`); expect(stoppedAt('t49')).toBe('i49'); expect(stoppedAt('t2')).toBeNull(); stopAt('t49', null); expect(stoppedAt('t49')).toBeNull(); kept.set('scry.read', '['); expect(stoppedAt('t48')).toBeNull(); });
  it('finds how far a picture reaches on each height, whatever stray grains there are', () => { const at: number[] = []; for (let n = 0; n < 4000; n++) { const y = (n % 100) / 100; at.push(y < 0.5 ? 0.6 + (n % 7) / 20 : 0.2 + (n % 7) / 20, y); } at.push(0, 0.1); const rows = edge(Float32Array.from(at), 10); expect(rows[1]).toBeCloseTo(0.6, 1); expect(rows[8]).toBeCloseTo(0.2, 1); expect(rows[4]).toBeCloseTo(0.2, 1); });
});

describe('the memory of one idea', () => {
  const row = (d: number, outcome: AnswerRow['outcome'], expected: number | null = 0.9) => ({ id: `a${d}`, at: NOW - d * DAY, outcome, expected, said: '', prompt: '' }) as AnswerRow, memory = { s: 30, f: 10, d: 5, at: NOW - 2 * DAY, due: NOW + 28 * DAY, reps: 4, misses: 0 } as Memory;
  it('runs from the first answer to a year from now, with every answer in its order and apart from the next', () => {
    const p = pastOf([row(2, 'right'), row(70, 'right', null), row(40, 'miss', 0.7), row(39, 'right', 0.8)], memory, NOW, 0.03)!, xs = p.answers.map((a) => a.x); expect(p.answers.map((a) => a.row.id)).toEqual(['a70', 'a40', 'a39', 'a2']); expect(xs[0]).toBe(0);
    for (let k = 1; k < xs.length; k++) expect(xs[k]! - xs[k - 1]!).toBeGreaterThanOrEqual(0.0299); expect(xs.at(-1)!).toBeLessThan(p.today); expect(p.when(0)).toBeCloseTo(NOW - 70 * DAY, -3); expect(p.when(p.today)).toBeCloseTo(NOW, -3); expect(p.when(1)).toBeCloseTo(NOW + 365 * DAY, -4); expect(p.xOf(NOW + 365 * DAY)).toBeCloseTo(1, 6);
  });
  it('is whole after an answer, broken after a miss until it is recalled again, and only fades from now on', () => {
    const p = pastOf([row(70, 'right', null), row(40, 'miss', 0.7), row(39, 'right', 0.4), row(2, 'right', 0.8)], memory, NOW, 0.03)!, at = p.answers.map((a) => p.recall(a.x + 1e-6)); expect(at[0]).toBeGreaterThan(0.95); expect(at[1]).toBeLessThanOrEqual(0.4); expect(at[2]).toBeGreaterThan(0.95);
    let last = Infinity; for (let x = p.today; x <= 1; x += 0.02) { const r = p.recall(x); expect(r).toBeLessThanOrEqual(last + 1e-9); last = r; } expect(last).toBeGreaterThan(0);
  });
  it('has room for sixty answers, and for none', () => { const p = pastOf(Array.from({ length: 60 }, (_, k) => row(60 - k, 'right')), memory, NOW, 0.04)!, xs = p.answers.map((a) => a.x); expect(xs.every((x, k) => !k || x > xs[k - 1]!)).toBe(true); expect(xs.at(-1)!).toBeLessThanOrEqual(p.today); expect(pastOf([], null, NOW)).toBeNull(); expect(pastOf([], memory, NOW)!.answers).toEqual([]); });
});

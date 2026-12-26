/** The small rules of the study screen, each as someone would notice it. */
import { describe, expect, it } from 'vitest';
import { judgeHere, missedIn, plain } from '../src/shared/judge.ts';
import type { Body, JudgedPart, Judgement, Question, Step } from '../src/shared/types.ts';
import { make, type Moment } from '../src/web/lib/sound.ts';
import { against, asked, filled, flow, gaps, heard, joined } from '../src/web/study/answers/gaps.ts';
import { brief, large, marks, move, numberAt, placeOf } from '../src/web/study/answers/scale.ts';
import { hintHere } from '../src/web/study/hints.ts';
import { share } from '../src/web/study/moment.ts';
import { memoryShelf, Outbox, type Errand } from '../src/web/study/outbox.ts';
import { upcoming, type Done } from '../src/web/study/plan.ts';
import { seats } from '../src/web/study/together.ts';

const q = (body: Body, answer: string, parts: string[] = []): Question => ({ id: 'q_1', idea: 'i_1', prompt: 'What?', answer, parts: parts.map((says) => ({ says, core: true })), why: '', rung: 3, body, media: null, state: 'ready' }) as unknown as Question;
const recall = (answer: string, accept: string[] = []) => q({ kind: 'recall', accept, long: false }, answer);
/** The same chances every time. */
const dice = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

describe('a hint that needs no connection', () => {
  const kinds: [Question, string][] = [
    [recall('Graupel'), 'graupel'], [q({ kind: 'recall', accept: [], long: true }, 'Air heated so fast that it expands as a shock wave', ['Heat', 'A shock wave']), 'shock'],
    [q({ kind: 'choose', right: 1, options: [{ text: 'The top', note: '' }, { text: 'The bottom', note: '' }] }, 'The bottom'), 'bottom'], [q({ kind: 'order', items: ['First light', 'Noon', 'Dusk'] }, 'First light, Noon, Dusk'), 'dusk'],
    [q({ kind: 'recite', before: '', line: 'Nothing beside remains', after: '', hide: 'all' }, 'Nothing beside remains'), 'remains'], [q({ kind: 'spell', word: 'AB', units: [{ unit: 'A', says: 'Alfa', idea: '' }, { unit: 'B', says: 'Bravo', idea: '' }] }, 'Alfa Bravo'), 'bravo'],
    [q({ kind: 'estimate', value: 343, unit: 'm/s', low: 100, high: 1000, within: 20, scale: 'linear' }, '343 m/s'), '343'], [q({ kind: 'place', on: 'world', at: [-71.6, 9.8], within: 500, name: 'Lake Maracaibo', shape: 'Venezuela' }, 'Lake Maracaibo'), 'maracaibo'], [q({ kind: 'draw', expect: 'A leader and a streamer' } as Body, 'The leader comes down', ['A leader', 'A streamer']), 'leader'],
  ];
  it('says something for every kind, and never the answer', () => { for (const [question, secret] of kinds) { const hint = hintHere(question); expect(hint.length, question.body.kind).toBeGreaterThan(8); expect(plain(hint), question.body.kind).not.toContain(secret); } });
  it('is true', () => { expect(hintHere(kinds[6]![0])).toContain('lower'); expect(hintHere(kinds[7]![0])).toContain('equator'); expect(hintHere(recall('Graupel'))).toBe('One word, beginning with G.'); });
});

describe('a text with gaps', () => {
  const line = 'My name is Ozymandias, King of Kings;\nLook on my Works, ye Mighty, and despair!';
  it('hides a few words that carry something, never two side by side, and other ones the next time', () => {
    const seen = new Set<string>();
    for (let n = 0; n < 12; n++) { const flat = gaps(line, 'some', 'key' + n).flat(), at = flat.flatMap((w, i) => (w.hidden ? [i] : [])); expect(at).toHaveLength(3); expect(at.every((i, k) => !k || i - at[k - 1]! > 1)).toBe(true); expect(at.every((i) => plain(flat[i]!.text).length > 3)).toBe(true); expect(gaps(line, 'some', 'key' + n)).toEqual(gaps(line, 'some', 'key' + n)); seen.add(at.join()); }
    expect(seen.size).toBeGreaterThan(4);
  });
  it('leaves the first word of each line when most of it is hidden', () => { expect(gaps(line, 'most', 'k').map((l) => l.filter((w) => !w.hidden).map((w) => w.text))).toEqual([['My'], ['Look']]); });
  it('knows which words were asked for, however they are answered', () => {
    const lines = gaps(line, 'some', 'k1'), hidden = lines.flat().filter((w) => w.hidden).map((w) => w.text), whole = plain(line); expect(asked(lines).map((i) => line.split(/\s+/)[i])).toEqual(hidden);
    expect(filled(lines, hidden)).toBe(line); expect(filled(lines, ['', ...hidden.slice(1)])).not.toContain(hidden[0]);
    // Said aloud: only the missing words, one of them wrong, one left out, or the whole of it.
    const said = (...words: string[]) => plain(heard(lines, words.join(' ').toLowerCase())); expect(said(...hidden)).toBe(whole); expect(said('sand', ...hidden.slice(1))).toBe(plain(filled(lines, ['sand', ...hidden.slice(1)]))); expect(said(hidden[0]!, hidden[2]!)).toBe(plain(filled(lines, [hidden[0]!, '', hidden[2]!]))); expect(said(whole)).toBe(whole);
  });
  /** The text as it is shown afterwards: [missed], ~what they said instead~. */
  const shown = (hide: 'some' | 'most' | 'all', text: string, how: 'typed' | 'gave_up' = 'typed', of = line) => { const lines = gaps(of, hide, 'k1'), judged = judgeHere(q({ kind: 'recite', before: '', line: of, after: '', hide }, of), { text, how })!, a = against(lines, judged.diff, hide); return { lines, apart: a.apart, is: a.lines.map((l) => l.map((x) => (x.is === 'had' ? x.text : x.is === 'missed' ? `[${x.text}]` : `~${x.text}~`)).join(' ')).join(' / ') }; };
  it('afterwards marks only what was missed, in the text as it is, after what they said instead', () => {
    expect(shown('all', 'my name is Ozymandias king of kings look on my word ye mighty and').is).toBe('My name is Ozymandias, King of Kings; / Look on my ~word~ [Works,] ye Mighty, and [despair!]');
    expect(shown('most', 'May God rebuke him, we humbly pray', 'typed', PRAYER).is).toBe('May God rebuke him, we humbly pray, [and do thou,]');
    expect(shown('most', 'May God forgive them we humbly pray and do thou', 'typed', PRAYER).is).toBe('May God ~forgive them~ [rebuke him,] we humbly pray, and do thou,');
    expect(shown('most', 'May God rebuke him, we humbly pray, and do thou, O Prince', 'typed', PRAYER).is).toBe(PRAYER);        // going on is nobody's mistake
  });
  it('after “I don’t know” shows the words that were hidden, but never marks a whole text', () => {
    const some = shown('some', '', 'gave_up'); expect(some.is.match(/\[/g)).toHaveLength(3); expect(some.apart).toBe(false);
    for (const hide of ['most', 'all'] as const) expect(shown(hide, '', 'gave_up')).toMatchObject({ is: line.replace('\n', ' / '), apart: true });
    expect(shown('most', 'May something else entirely went on up there', 'typed', PRAYER)).toMatchObject({ is: PRAYER, apart: true });
  });
  it('opens exactly the words it is told to, side by side if need be', () => { expect(gaps(PRAYER, 'some', 'k', [7, 8, 9]).flat().filter((w) => w.hidden).map((w) => w.text)).toEqual(['and', 'do', 'thou,']); });
  it('hides a line that is one word, or has no gaps between its words', () => { for (const one of ['Amen.', '床前明月光']) expect(gaps(one, 'most', 'k').flat()).toEqual([{ text: one, hidden: true }]); });
});

const PRAYER = 'May God rebuke him, we humbly pray, and do thou,';
describe('words that run into the line as they are typed', () => {
  const lines = gaps(PRAYER, 'most', 'k'), at = (said: string, of = lines) => { const f = flow(of, said); return `${f.words.map((w) => w || '_').join(' ')}${f.over.length ? ` + ${f.over.join(' ')}` : ''} @${f.now}`; };
  it('leaves open what is still missing', () => {
    expect(at('')).toBe('_ _ _ _ _ _ _ _ _ @0'); expect(at('May God rebuke him, we humbly pray')).toBe('God rebuke him, we humbly pray _ _ _ @5'); expect(at('May God rebuke him, we humbly pray ')).toBe('God rebuke him, we humbly pray _ _ _ @6');
  });
  it('is the same whether or not they type the word that is there', () => { expect(at('God rebuke ')).toBe(at('May God rebuke ')); expect(at('may ')).toBe(at('')); expect(at('mercy ')).toBe('mercy _ _ _ _ _ _ _ _ @1'); });
  it('waits while the word that is there is half typed', () => { for (const half of ['M', 'Ma', 'May']) expect(at(half)).toBe(at('')); expect(at('Man')).toBe('Man _ _ _ _ _ _ _ _ @0'); });
  it('says nothing about whether a word is right', () => { expect(at('one two three')).toBe('one two three _ _ _ _ _ _ @2'); });
  it('puts what is too much after the line', () => { expect(at('God rebuke him we humbly pray and do thou O Prince')).toBe('God rebuke him we humbly pray and do thou + O Prince @-1'); });
  it('is made anew from what stands in the box, so that taking back, pasting and speaking all work', () => { expect(at('God rebuke him')).toBe(at('  God\trebuke   him')); expect(at('God — rebuke')).toBe(at('God rebuke')); });
  it('goes on in the next line of a verse after a new line', () => {
    const verse = gaps('My name is Ozymandias\nLook on my Works', 'most', 'k'); expect(at('My name is\nLook on', verse)).toBe('name is _ on _ _ @3'); expect(at('My name is Ozymandias\nLook on', verse)).toBe('name is Ozymandias on _ _ @3'); expect(at('My name is Ozymandias Look on', verse)).toBe('name is Ozymandias on _ _ @3');
  });
  it('reads any script', () => { const arabic = gaps('في البدء خلق الله السماوات والأرض', 'most', 'k'); expect(at('فِي البدء خلق ', arabic)).toBe('البدء خلق _ _ _ @2'); });
  it('sends the words that were there along, once', () => {
    expect(joined(lines, 'God rebuke him')).toBe('May God rebuke him'); expect(joined(lines, 'may God rebuke him')).toBe('may God rebuke him'); expect(joined(lines, 'something else')).toBe('May something else');
    const verse = gaps('My name is Ozymandias\nLook on my Works', 'most', 'k'); expect(joined(verse, 'name is Ozymandias on my Works')).toBe('My name is Ozymandias Look on my Works'); expect(joined(verse, 'name is Ozymandias')).toBe('My name is Ozymandias');
  });
});

describe('a line that was missed, on this device', () => {
  const body: Body = { kind: 'recite', before: 'Be our defense', line: PRAYER, after: '', hide: 'most' }, idea = { id: 'i_1', kind: 'line' }, step = (id = 'i_1', kind = 'line'): Step => ({ do: 'ask', key: 'ask:' + id, because: 'due', idea: { ...idea, id, kind }, topic: {}, recall: 1, question: { ...q(body, PRAYER), id: 'q_' + id } }) as unknown as Step;
  const did = (of: Step, text: string, how: 'typed' | 'gave_up' = 'typed', known = false): Done => { const s = of as Extract<Step, { do: 'ask' }>, b = s.question.body as Extract<Body, { kind: 'recite' }>, j = judgeHere(s.question, { text, how, ...(b.hide === 'some' && how === 'typed' ? { pick: s.gaps } : {}) })!; return { key: s.key, idea: s.idea.id, outcome: j.outcome, step: s, known, missed: missedIn(b.line, j.diff).flat() }; };
  const see = (s: Step | undefined) => { const a = s as Extract<Step, { do: 'ask' }>; return a && { hide: (a.question.body as { hide: string }).hide, gaps: a.gaps, because: a.because, question: a.question.id }; };
  it('comes back with the words open that were missed, then with most of it hidden, and then it is done', () => {
    const one = did(step(), 'May God we pray'), [again] = upcoming([], [one]); expect(one.outcome).toBe('miss'); expect(one.missed).toEqual([2, 3, 5, 7, 8, 9]); expect(see(again)).toEqual({ hide: 'some', gaps: [2, 3, 5, 7, 9], because: 'again', question: 'q_i_1' });
    const two = did(again!, PRAYER), [wider] = upcoming([], [one, two]); expect(two.outcome).toBe('right'); expect(see(wider)).toEqual({ hide: 'most', gaps: undefined, because: 'again', question: 'q_i_1' }); expect(wider!.key).not.toBe(again!.key);
    expect(upcoming([], [one, two, did(wider!, PRAYER)])).toEqual([]);
  });
  it('waits for two others each time', () => { const plan = [step('i_2'), step('i_3'), step('i_4')], one = did(step(), 'May God'), at = (done: Done[]) => upcoming(plan, done).findIndex((s) => s.idea.id === 'i_1'); expect(at([one])).toBe(2); expect(at([one, did(upcoming(plan, [one])[2]!, PRAYER)])).toBe(2); });
  it('opens any few when nothing was had, and the same ones after giving up', () => { const one = did(step(), '', 'gave_up'), [again] = upcoming([], [one]); expect(see(again)).toMatchObject({ hide: 'some', gaps: [] }); const two = did(step(), 'May God rebuke him'), [open] = upcoming([], [two]), [same] = upcoming([], [two, did(open!, '', 'gave_up')]); expect(see(same)!.gaps).toEqual(see(open)!.gaps); });
  it('rests after three misses, and a line had at the first go is not asked again', () => { const miss = did(step(), 'May God'); expect(upcoming([], [miss, miss, miss])).toEqual([]); expect(upcoming([], [did(step(), PRAYER)])).toEqual([]); });
});

describe('a scale', () => {
  const far = { value: 4500, low: 1, high: 100_000, within: 500, scale: 'log' as const }, near = { value: 343, low: 100, high: 1000, within: 20, scale: 'linear' as const }, year = { value: -44, low: -500, high: 500, within: 10, scale: 'year' as const };
  it('puts a number back where it was read from, to within the width of a finger', () => { for (const b of [far, near, year]) for (let x = 0; x <= 1; x += 0.05) expect(Math.abs(placeOf(b, numberAt(b, x)) - x)).toBeLessThan(0.012); });
  it('can be set to an answer that counts, by finger and by arrow', () => { for (const b of [far, near, year]) { const x = placeOf(b, b.value); expect(Math.abs(numberAt(b, x) - b.value)).toBeLessThanOrEqual(b.within); const up = move(b, b.value, 1); expect(up).toBeGreaterThan(b.value); expect(up - b.value).toBeLessThanOrEqual(b.within); expect(move(b, b.high, 1)).toBe(b.high); } });
  it('has a few round numbers under it, and says large ones in words', () => { expect(marks(far)).toEqual([1, 100, 10_000]); expect(marks(near)).toEqual([200, 400, 600, 800, 1000]); expect([brief(year, -44), brief(far, 10_000), large(far, 30_000), large(near, 1.6e12)]).toEqual(['44 BC', '10K', '30,000', '1.6 trillion']); });
});

describe('sound', () => {
  const RATE = 44_100, peak = (s: Float32Array, from = 0, to = 1e9) => s.subarray(from, to).reduce((a, b) => Math.max(a, Math.abs(b)), 0);
  it('is quiet, short, ends in silence and is never twice the same', () => {
    for (const moment of ['gather', 'right', 'close', 'miss'] as Moment[]) { const [a, b] = [make(moment, RATE, dice(1)), make(moment, RATE, dice(2))]; expect(peak(a[0]), moment).toBeLessThan(0.25); expect(peak(a[0]), moment).toBeGreaterThan(0.02); expect(a[0].length / RATE, moment).toBeLessThan(0.75); expect(peak(a[0], a[0].length - 20), moment).toBeLessThan(0.002); expect(a[0].every(Number.isFinite)).toBe(true); expect(Buffer.from(a[0].buffer).equals(Buffer.from(b[0].buffer)), moment).toBe(false); }
  });
  it('strikes twice when it is right, once when it is close', () => { const at = (m: Moment) => { const [s] = make(m, RATE, dice(3)), step = Math.round(RATE * 0.05); return [peak(s, 0, step), peak(s, step, step * 1.4), peak(s, Math.round(RATE * 0.076), Math.round(RATE * 0.12))]; }; const [first, gap, second] = at('right') as [number, number, number]; expect(second).toBeGreaterThan(gap); expect(second).toBeGreaterThan(first * 0.8); const [one, , rest] = at('close') as [number, number, number]; expect(rest).toBeLessThan(one * 0.75); });
  it('lasts as long as the grains take to come home', () => { expect(make('gather', RATE, dice(1), 500)[0].length / RATE).toBeCloseTo(0.52, 2); });
});

describe('the picture', () => {
  const judged = (outcome: Judgement['outcome'], ...got: JudgedPart['got'][]): Judgement => ({ outcome, parts: got.map((g) => ({ says: 'x', core: true, got: g })), note: '', by: 'model', sure: true, ms: 0 });
  it('is whole for right, has gaps for close, and stays loose for a miss', () => { expect(share(judged('right', 'yes'), null)).toBe(1); const close = share(judged('close', 'yes', 'yes', 'no'), null), miss = share(judged('miss', 'no', 'yes'), null); expect(close).toBeGreaterThan(0.6); expect(close).toBeLessThan(0.9); expect(miss).toBeLessThan(0.4); expect(miss).toBeGreaterThan(0.1); });
  it('finds room for every idea kept today, none on top of another', () => {
    for (const n of [1, 2, 3, 5, 8, 12, 30]) { const all = seats(n, 340, 420); expect(all).toHaveLength(n); for (const [i, a] of all.entries()) { expect(a.x - a.side / 2).toBeGreaterThanOrEqual(-0.01); expect(a.x + a.side / 2).toBeLessThanOrEqual(340.01); expect(a.y - a.side / 2).toBeGreaterThanOrEqual(-0.01); expect(a.y + a.side / 2).toBeLessThanOrEqual(420.01); for (const b of all.slice(i + 1)) expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeGreaterThanOrEqual(a.side - 0.01); } }
  });
});

describe('what waits on the device', () => {
  const offline = () => Object.assign(new Error('offline'), { status: 0 }), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  it('is never sent for anyone but whoever did it', async () => {
    const shelf = memoryShelf(), sent: string[] = [], line = { up: false }, open = (who: string) => new Outbox({ shelf, now: Date.now, who: () => who, send: async (_: Errand, i) => { if (!line.up) throw offline(); sent.push(`${who} ${String(i.n)}`); return { id: 'a' }; } });
    void open('one@example.test').post('answer', { n: 1 }, { key: 'k1' }); await wait(5); line.up = true; const other = open('two@example.test'); await other.ready; void other.post('answer', { n: 2 }, { key: 'k2' }); await wait(20); expect(sent).toEqual(['two@example.test 2']);
    await open('one@example.test').ready; await wait(20); expect(sent).toEqual(['two@example.test 2', 'one@example.test 1']);
  });
  it('is not held up by one that is refused, and drops what was about it', async () => {
    const sent: string[] = [], box = new Outbox({ shelf: memoryShelf(), now: Date.now, who: () => 'x', send: async (op, i) => { sent.push(`${op} ${String(i.n)}`); if (i.n === 1) throw Object.assign(new Error('That question is gone.'), { status: 404 }); return { id: 'a_' + String(i.n) }; } });
    const one = box.post('answer', { n: 1 }, { key: 'k1' }), about = box.post('overrule', { n: 9 }, { key: 'k1:r', of: 'k1' }), two = box.post('answer', { n: 2 }, { key: 'k2' });
    await expect(one.done).rejects.toThrow('gone'); await expect(about.done).rejects.toThrow(); await expect(two.done).resolves.toEqual({ id: 'a_2' }); expect(sent).toEqual(['answer 1', 'answer 2']);
  });
  it('says when an answer was given and a lesson read, if there was no connection then, and leaves the rest to the server', async () => {
    const sent: Record<string, unknown>[] = [], line = { up: false }; let clock = 1000; const box = new Outbox({ shelf: memoryShelf(), now: () => clock, who: () => 'x', send: async (op, i) => { if (!line.up) throw offline(); sent.push({ op, ...i }); return { id: 'a' }; } });
    void box.post('learned', { idea: 'i' }, { key: 'l' }); clock = 2000; const last = box.post('answer', { question: 'q' }, { key: 'k' }); await last.waits; clock = 9000; line.up = true; box.nudge(); await last.done; await box.post('learned', { idea: 'j' }, { key: 'm' }).done;
    expect(sent).toEqual([{ op: 'learned', idea: 'i', at: 1000 }, { op: 'answer', question: 'q', at: 2000, via: 'offline' }, { op: 'learned', idea: 'j' }].map((x) => expect.objectContaining(x))); expect(sent[2]!.at).toBeUndefined();
  });
  it('changes the answer it is about once that has an ID', async () => {
    const sent: unknown[] = [], line = { up: false }, box = new Outbox({ shelf: memoryShelf(), now: Date.now, who: () => 'x', send: async (op, i) => { if (!line.up) throw offline(); sent.push([op, i.answer]); return { id: 'a_7' }; } });
    const first = box.post('answer', {}, { key: 'k' }); const about = box.post('overrule', { outcome: 'right' }, { key: 'k:r', of: 'k' }); await about.waits;
    expect(box.unsent()).toEqual({ answers: 1, changes: 1 });
    line.up = true; box.nudge(); await first.done;
    expect(box.unsent()).toEqual({ answers: 0, changes: 1 });
    await about.done; expect(box.unsent()).toEqual({ answers: 0, changes: 0 }); expect(sent).toEqual([['answer', undefined], ['overrule', 'a_7']]);
  });
});

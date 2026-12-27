import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { compare, judgeHere, missedIn, reopened, type JudgedPiece } from '../src/shared/judge.ts';
import type { Body, Judgement, Outcome, Part, Question, Reply } from '../src/shared/types.ts';
import { everything } from './everything.ts';
import readersInOrder from './judge/readers.json';
import { world, type Person, type World } from './world.ts';

/** Outcome, then what was had of each part: y yes, n no, x wrong. */
const mark = (j: Judgement | null) => (j ? `${j.outcome} ${j.parts.map((p) => ({ yes: 'y', no: 'n', wrong: 'x' })[p.got]).join('')}` : 'a model');
const asked = (body: Body, answer = '', parts: Part[] = [{ says: answer, core: true }]) => ({ body, answer, parts });
const here = (q: Pick<Question, 'body' | 'answer' | 'parts'>, text: string, how: Reply['how'] = 'typed', more: Partial<Reply> = {}) => judgeHere(q, { text, how, ...more });

interface Case { said: string; want: Outcome; or?: Outcome; had: string; how?: Reply['how']; pick?: number[] }
const set = JSON.parse(readFileSync(new URL('./judge/cases.json', import.meta.url), 'utf8')) as { prompt: string; answer: string; accept?: string[]; body?: Body; parts: Part[]; cases: Case[] }[];

describe('without a model', () => {
  test('what code decides is what a teacher would say, on every answer in the evaluation set', () => {
    const wrong: string[] = []; let n = 0;
    for (const q of set) for (const c of q.cases) {
      const j = here(asked(q.body ?? { kind: 'recall', accept: q.accept ?? [], long: false }, q.answer, q.parts), c.said, c.how, c.pick ? { pick: c.pick } : {}); if (!j) continue; n++;
      if (j.outcome !== c.want && j.outcome !== c.or) wrong.push(`${q.prompt} ${c.said || c.pick}: ${j.outcome}, not ${c.want}`);
    }
    expect(wrong).toEqual([]); expect(n).toBeGreaterThan(80);
  });

  const recall = (answer: string, accept: string[] = []) => asked({ kind: 'recall', accept, long: false }, answer);
  test.each(['idk', "I don't know", '?', 'no clue', 'um', 'I honestly have no idea', "I can't remember this one", 'dunno, sorry', 'No sé', 'keine Ahnung', 'pass'])('“%s” is a miss at once', (said) => expect(mark(here(recall('The tilt of the axis'), said))).toBe('miss n'));
  test.each(["I don't know, maybe the tilt?", 'nothing happens', 'no', '≠'])('“%s” is an answer, and gets read', (said) => expect(here(recall('The tilt of the axis'), said)).toBeNull());
  test('unless not knowing is the answer', () => expect(mark(here(recall('I don’t know'), "i don't know"))).toBe('right y'));
  test('only a slip that cannot be another word is forgiven unread', () => {
    expect(mark(here(recall('Einstein'), 'einstien'))).toBe('right y'); expect(here(recall('Afferent'), 'efferent')).toBeNull();
    expect(here(recall('Lyon'), 'lion')).toBeNull(); expect(mark(here(recall('Lyon'), 'lion', 'spoken'))).toBe('right y');
  });
  test('having the words of the answer in it is not enough when they are denied', () => {
    for (const said of ["it's not actually osmosis", 'it isn’t, sorry, osmosis', 'anything but, I mean, osmosis']) expect(here(recall('Osmosis'), said, 'spoken'), said).toBeNull();
    expect(mark(here(recall('Osmosis'), 'diffusion, no wait, osmosis', 'spoken'))).toBe('right y'); expect(mark(here(recall('Do not resuscitate'), 'do not resuscitate'))).toBe('right y'); expect(mark(here(recall('Osmosis'), "I'm not sure, sorry, osmosis", 'spoken'))).toBe('right y');
    const warm = asked({ kind: 'choose', right: 1, options: ['The glass', 'The Sun', 'The eye'].map((text) => ({ text, note: '' })) }, 'The Sun');
    for (const said of ["it can't be the sun", 'not the glass', 'anything but the glass']) expect(here(warm, said, 'spoken'), said).toBeNull();
    expect(mark(here(warm, 'I think it is the sun', 'spoken'))).toBe('right y'); expect(mark(here(warm, "I don't know, maybe the sun", 'spoken'))).toBe('right y');
    const change = asked({ kind: 'choose', right: 0, options: ['It does not change', 'It doubles'].map((text) => ({ text, note: '' })) }, 'It does not change'); expect(mark(here(change, 'well it does not change I think'))).toBe('right y');
  });
  test('an amount is the amount, however it is said', () => {
    for (const said of ['300000 km/s', 'three hundred thousand kilometres a second', '300 million metres per second', 'about 186,000 miles per second']) expect(mark(here(recall('300,000 km/s'), said))).toBe('right y');
    expect(here(recall('4 km'), '4 miles')).toBeNull();
  });
});

describe('exact words', () => {
  const lines = ['I met a traveller from an antique land,', 'Who said—“Two vast and trunkless legs of stone', 'Stand in the desert. . . . Near them, on the sand,'];
  const verse = asked({ kind: 'recite', before: '', line: lines.join('\n'), after: '', hide: 'all' }, lines.join(' '), lines.map((says, i) => ({ says, core: true, idea: 'i_' + i })));
  const said = 'I met a traveler from an antique land who said to vast and trunk less legs of stone stand in the dessert near them on the sand';
  test('a recitation is evidence for every line in it', () => {
    expect(mark(here(verse, said, 'spoken'))).toBe('right yyy');
    const j = here(verse, said.replace('vast', 'great'), 'spoken')!; expect(mark(j)).toBe('close yny'); expect(j.parts.map((p) => [p.idea, (p as JudgedPiece).outcome])).toEqual([['i_0', 'right'], ['i_1', 'close'], ['i_2', 'right']]);
    expect(mark(here(verse, 'I met a traveller from an antique land', 'spoken'))).toBe('miss ynn');
  });
  test('starting again, saying a word twice or going on afterwards is no mistake', () => {
    const one = asked({ kind: 'recite', before: '', line: lines[0]!, after: lines[1]!, hide: 'all' }, lines[0]!);
    for (const s of ['I met a man no wait I met a traveller from an antique land', 'um I met a a traveller from an antique land', 'I met a traveller from an antique land who said']) expect(mark(here(one, s, 'spoken'))).toBe('right y');
    expect(here(one, 'I met a young traveller from an antique land')!.note).toBe('“young” is not in it.');
  });
  test('giving more of the text than was asked is right, typed or said', () => {
    const before = 'be our defense against the wickedness and snares of the Devil.', line = 'May God rebuke him, we humbly pray,', one = asked({ kind: 'recite', before, line, after: '', hide: 'most' }, line);
    for (const s of [line, `${line} and do thou, O Prince of the heavenly hosts`, `${before} ${line}`, `snares of the devil. ${line}`, `defend us in battle, ${before} ${line} and do thou`]) for (const how of ['typed', 'spoken'] as const) expect(here(one, s, how), s).toMatchObject({ outcome: 'right', note: '' });
    // A word too many at the beginning is still one word too many, and a line that is wrong stays wrong however much comes with it.
    expect(here(one, `O ${line}`)).toMatchObject({ outcome: 'close', note: '“O” is not in it.' }); expect(here(one, `${before} God bless him and do thou, O Prince of the heavenly hosts`)!.outcome).toBe('miss');
  });
  test('in a verse too', () => { expect(mark(here(verse, `Percy Bysshe Shelley wrote this: ${lines.join(' ')} Half sunk a shattered visage lies`))).toBe('right yyy'); });
  test('what was missed is known by its place in the line, and at most five words are asked again', () => {
    const diff = (s: string) => compare(lines.join('\n'), s).diff; expect(missedIn(lines.join('\n'), diff('I met a traveller from an land who said trunkless legs of stone stand in the desert'))).toEqual([[6], [1, 2, 3], [4, 5, 6, 7, 8]]);
    const long = 'one three seven of a eleven twelve thirteen by'; expect(reopened(long, [0, 1, 2, 3, 4, 5, 6, 7])).toEqual([1, 2, 5, 6, 7]); expect(reopened(long, [3, 4, 5])).toEqual([3, 4, 5]); expect(reopened(long, [0, 1, 2, 3, 4, 5, 6, 7, 8])).toEqual([]);
  });
  test('the words are marked as they are written, one mark for each', () => {
    const marks = (line: string, s: string) => compare(line, s, true).diff.map((d) => `${d.text} ${d.is}`);
    expect(marks('Who said—“Two vast and trunkless legs', 'who said to vast legs')).toEqual(['Who same', 'said—“Two same', 'vast same', 'and missing', 'trunkless missing', 'legs same']);
    expect(marks('Four score and seven years', '4 score and 7 years')).toEqual(['Four same', 'score same', 'and same', 'seven same', 'years same']);
    expect(marks('Gather ye — rosebuds', 'gather rosebuds')).toEqual(['Gather same', 'ye missing', 'rosebuds same']);
  });
});

describe('sets, orders and amounts', () => {
  const nato: Record<string, string> = { C: 'Charlie', A: 'Alfa', B: 'Bravo', X: 'X-ray', J: 'Juliett' }, spell = (word: string) => asked({ kind: 'spell', word, units: [...word].map((unit) => ({ unit, says: nato[unit]!, idea: 'i_' + unit })) });
  test('every letter is evidence for its own word', () => {
    expect(mark(here(spell('CAB'), 'C as in Charlie, A as in Alpha, B as in Bravo', 'spoken'))).toBe('right yyy');
    expect(mark(here(spell('XJ'), 'x ray juliet', 'spoken'))).toBe('right yy');
    expect(mark(here(spell('CAB'), 'charlie bravo'))).toBe('close yny');
    const j = here(spell('CAB'), 'charlie apple bravo')!; expect(mark(j)).toBe('close yxy'); expect(j.parts[1]).toMatchObject({ idea: 'i_A', said: 'apple' });
  });
  test('Morse is typed or said', () => {
    const sos = asked({ kind: 'spell', word: 'SOS', units: [['S', '...'], ['O', '---'], ['S', '...']].map(([unit, says]) => ({ unit: unit!, says: says!, idea: 'i' })) });
    for (const s of ['... --- ...', '··· −−− ···', 'dot dot dot dash dash dash dot dot dot']) expect(mark(here(sos, s))).toBe('right yyy');
    expect(mark(here(sos, '... -.- ...'))).toBe('close yxy');
  });
  const steps = asked({ kind: 'order', items: ['Ice collides', 'Charge separates', 'A spark jumps', 'Air explodes', 'You hear it'] });
  test('an order says what was out of place, and close is one step moved a little', () => {
    expect(mark(here(steps, '', 'ordered', { pick: [0, 1, 2, 3, 4] }))).toBe('right yyyyy');
    const j = here(steps, '', 'ordered', { pick: [0, 2, 1, 3, 4] })!; expect(j.outcome).toBe('close'); expect(j.parts.filter((p) => p.got === 'no')).toHaveLength(1); expect(j.note).toMatch(/^“.+” comes right after “.+”\.$/);
    expect(here(steps, '', 'ordered', { pick: [1, 2, 3, 4, 0] })).toMatchObject({ outcome: 'miss', note: '“Ice collides” comes first.' });
    expect(here(steps, '', 'ordered', { pick: [4, 3, 2, 1, 0] })!.outcome).toBe('miss');
  });
  test('an estimate is read in its own unit', () => {
    const far = asked({ kind: 'estimate', value: 4, unit: 'km', low: 0, high: 20, within: 0.5, scale: 'linear' }, '4 km'), year = asked({ kind: 'estimate', value: 1789, unit: '', low: 1600, high: 1900, within: 2, scale: 'year' }, '1789');
    expect(here(far, 'two and a half miles')!.outcome).toBe('right'); expect(here(far, '4 miles')).toMatchObject({ outcome: 'miss', note: 'You said 6.44 km.' }); expect(here(year, "'89")!.outcome).toBe('right'); expect(here(far, '', 'typed', { pick: [4.2] })!.outcome).toBe('right');
  });
});

describe('read by models', () => {
  let w: World, me: Person;
  beforeAll(async () => { w = await world(); me = await w.person(); await everything(w.db, me.id, Date.now()); }, 60_000);
  afterAll(() => w.stop());
  beforeEach(() => { w.models.decide = () => undefined; w.models.chat = () => undefined; w.models.fail = null; w.models.calls.length = 0; });
  const reply = (text: string, how: Reply['how'] = 'typed', question = 'q_thunder000', more: Partial<Reply> = {}) => me.call('answer', { question, reply: { text, how, ...more } });
  /** Who read the answer, in order. An answer also sets off work in the background, which is not of interest here. */
  const calls = () => w.models.calls.flatMap(({ body }) => { const name = (body.response_format as { json_schema?: { name?: string } } | undefined)?.json_schema?.name ?? ('learner_answer' in ((body.state as object | undefined) ?? {}) ? 'quick' : ''); return ['quick', 'judge_again', 'see'].includes(name) ? [{ name, body }] : []; });
  const readers = () => calls().map((c) => c.name);
  /** Check the requests against the measured pair independently of the route configuration. */
  const checkReaders = (requests: { body: Record<string, unknown> }[] = calls()) => {
    expect(requests.map(({ body }) => body.model)).toEqual(readersInOrder);
    for (const { body } of requests) expect(body).not.toHaveProperty('models');
  };
  /** The better reader, or whoever looks at drawings, says this. */
  const better = (said: unknown) => { w.models.chat = (b) => (['judge_again', 'see'].includes((b.response_format as { json_schema?: { name?: string } } | undefined)?.json_schema?.name ?? '') ? said : undefined); };
  /** The quick judge says this about every part, and this about whether anything is wrong. */
  const quick = (part: [string, number], wrong: [string, number] = ['no', 0.95]) => { w.models.decide = (id) => (id === 'wrong' ? wrong : part); };

  test('a sure reading is the end of it', async () => {
    quick(['present', 0.97]); const a = await reply('the air gets so hot so fast it blows outward'); expect(a).toMatchObject({ outcome: 'right', by: 'model', sure: true }); expect(readers()).toEqual(['quick']);
  });
  test('an unsure one goes to the better reader, whose word counts', async () => {
    quick(['present', 0.45]); better({ parts: ['yes', 'no'], contradicts: false });
    const a = await reply('it heats up the air'); expect(a.outcome).toBe('miss'); expect(a.parts.map((p) => p.got)).toEqual(['yes', 'no']); expect(readers()).toEqual(['quick', 'judge_again']);
    checkReaders();
  });
  test('a pass with something wrong in it is always read twice', async () => {
    quick(['present', 0.99], ['yes', 0.99]); better({ parts: ['yes', 'yes'], contradicts: true });
    expect((await reply('heated air bursts out when two clouds collide')).outcome).toBe('miss'); expect(readers()).toEqual(['quick', 'judge_again']);
  });
  test('speech is read as speech, and a correction made aloud is read twice', async () => {
    quick(['absent', 0.99]); better({ parts: ['yes', 'yes'], contradicts: false });
    expect((await reply('clouds bumping no the hot air exploding', 'spoken')).outcome).toBe('right');
    checkReaders();
    const [one, two] = calls(); expect(JSON.stringify(one!.body.state)).toMatch(/written down by a machine/); expect(JSON.stringify(two!.body.messages)).toMatch(/takes back what came before/);
  });
  test('when one reader is down the other decides; when both are, nothing is recorded', async () => {
    await w.settled(); w.models.fail = { status: 400, times: 1 }; better({ parts: ['yes', 'yes'], contradicts: false }); expect((await reply('the air explodes')).outcome).toBe('right');
    checkReaders();
    quick(['present', 0.4]); better('not the shape asked for'); expect(await reply('the air explodes')).toMatchObject({ outcome: 'right', sure: false });
    await w.settled(); w.models.calls.length = 0;
    const before = await w.db.prepare('SELECT COUNT(*) n FROM answer WHERE owner=?').bind(me.id).first('n'); w.models.fail = { status: 400, times: 9 };
    await expect(reply('the air explodes')).rejects.toMatchObject({ code: 'model' }); expect(await w.db.prepare('SELECT COUNT(*) n FROM answer WHERE owner=?').bind(me.id).first('n')).toBe(before);
    checkReaders(w.models.calls);
  });
  test('a drawing is looked at, and what it lacks is said', async () => {
    better({ shows: 'A cloud with a bolt reaching the ground.', parts: ['wrong'], note: 'Your bolt leaves the cloud and reaches the ground; keep all of it inside.' });
    const a = await reply('', 'drawn', 'q_sheet00001', { drawing: 'data:image/png;base64,iVBORw0KGgo=' });
    expect(a).toMatchObject({ outcome: 'miss', by: 'model', note: expect.stringContaining('inside') }); expect(readers()).toEqual(['see']);
    expect((calls()[0]!.body.messages as { content: unknown }[]).at(-1)!.content).toMatchObject([{ type: 'text' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } }]);
    await expect(reply('', 'drawn', 'q_sheet00001', { drawing: 'data:text/html;base64,PGI+' })).rejects.toMatchObject({ code: 'bad_input' });
  });
});

test('in a text known by heart a word let pass for another is still named', () => {
  const diff = (line: string, said: string, spoken = false) => compare(line, said, spoken).diff.filter((d) => d.wrote).map((d) => [d.wrote, d.text]);
  expect(diff('The lone and level sands stretch far away.', 'The lone and level lands stretch far away')).toEqual([['lands', 'sands']]);
  expect(diff('The lone and level sands stretch far away.', 'the lone and level sands stretch far away')).toEqual([]);
  expect(diff('He has two hundred ships', 'he has 200 ships')).toEqual([]); expect(diff('The lone and level sands', 'the lone and level lands', true)).toEqual([]);
});

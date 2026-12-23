/** Learning on the real server: what a person meets from one day to the next, and what an agent is told and not told. */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { migrate } from '../scripts/host.mjs';
import { inWords } from '../src/server/agents/words.ts';
import { DAY, dayOf, HOUR, startOf } from '../src/shared/memory.ts';
import type { Body, Reply, Result, Step } from '../src/shared/types.ts';
import { CHOOSE, shelf, type Shelf } from './learn.db.ts';
import { world, type Person, type World } from './world.ts';

type AskStep = Extract<Step, { do: 'ask' }>;
type LearnStep = Extract<Step, { do: 'learn' }>;
const tz = 'America/Chicago', base = dayOf(Date.now(), tz) + 1, SAY: Body = { kind: 'recall', accept: [], long: false };
/** So many evenings from tomorrow, at eight unless another hour is given. */
const evening = (day: number, hour = 20) => startOf(base + day, tz) + (hour - 4) * HOUR;
let w: World;
// Months go by here in a few seconds, on a machine that may be busy with something else.
vi.setConfig({ testTimeout: 90_000 });
/** A judge that knows the right words from any others. */
beforeAll(async () => { w = await world(); w.models.decide = (id, _, { learner_answer: said, correct_answer: answer }) => (/^p\d+$/.test(id) ? (String(said).toLowerCase() === String(answer).toLowerCase() ? 'present' : 'absent') : undefined); }, 60_000);
afterAll(() => w.stop(), 60_000);

/** Somebody new, whose plan does not run out, and a way to put things in their library. */
async function someone(): Promise<{ you: Person; put: Shelf }> {
  w.clock(0); const you = await w.person(); await w.db.prepare(`UPDATE subscriptions SET status='active', period_end=period_end+400*86400 WHERE user_id=?`).bind(you.id).run(); return { you, put: shelf(w.db, you.id, Date.now() - 1000) };
}
/** Answers nobody could mishear for each other. */
const SAID = ['a copper lantern', 'seven rivers', 'the grey moth', 'an oak bridge', 'salt', 'forty paper cranes', 'a blue door', 'thunder', 'two iron gates', 'the quiet harbour', 'a red barn', 'whistling'];
/** `n` facts with a question to say, one to choose, and one put another way. IDs start with `name`. */
async function facts(put: Shelf, name: string, n: number, o: { state?: string; position?: number; keep?: number; by?: number } = {}): Promise<string[]> {
  await put.topic(name, o); const ids: string[] = [];
  for (let k = 0; k < n; k++) { const id = await put.idea(`${name}${k}`, name, { position: k, title: `Fact ${k} of ${name}`, text: `The lesson about ${name} ${k}.` }); ids.push(id); await put.question(`${id}_1`, id, CHOOSE, { rung: 1, answer: 'this' }); await put.question(`${id}_3`, id, SAY, { rung: 3, answer: SAID[k]! }); await put.question(`${id}_4`, id, SAY, { rung: 4, answer: SAID[k]! }); }
  return ids;
}
const at = (day: number, hour?: number) => w.clock(evening(day, hour)), next = async (you: Pick<Person, 'call'>, o: object = {}) => (await you.call('study', { n: 40, ...o })).steps, names = (steps: Step[]) => steps.map((s) => `${s.do === 'learn' ? 'learn' : s.because} ${s.idea.id}`);
const right = (s: Step): Reply => { const b = (s as AskStep).question.body; return b.kind === 'choose' ? { text: '', how: 'chosen', pick: [b.right] } : { text: (s as AskStep).question.answer, how: 'typed' }; }, GAVE_UP: Reply = { text: '', how: 'gave_up' };
/** Go through whatever comes next, answering as `how` says, until nothing is left or `most` steps are done. */
async function sit(you: Person, how: (s: AskStep) => Reply = right, most = 99): Promise<{ did: string[]; results: Result[] }> {
  const did: string[] = [], results: Result[] = [];
  for (let n = 0; n < most; n++) { const [s] = await next(you); if (!s) break; did.push(names([s])[0]!); if (s.do === 'learn') await you.call('learned', { idea: s.idea.id, took: 20_000, ...(s.lesson ? { lesson: s.lesson.id } : {}) }); else results.push(await you.call('answer', { question: s.question.id, reply: how(s), took: 8000, because: s.because })); }
  return { did, results };
}

describe('from one day to the next', () => {
  test('a word learned tonight is asked tomorrow, not after midnight, and then not for weeks', async () => {
    const { you, put } = await someone(); await facts(put, 'night', 2); at(0, 23.5);
    expect((await sit(you)).did).toEqual(['learn night0', 'new night0', 'learn night1', 'new night1']);
    at(0, 24.6); expect(await next(you)).toEqual([]); const { today } = await you.call('study', {}); expect(today).toMatchObject({ answered: 2, learned: 2, left: 0, next: startOf(base + 1, tz) }); expect(today.kept.sort()).toEqual(['night0', 'night1']);
    at(1, 7); const { did, results } = await sit(you); expect(did).toHaveLength(2); for (const r of results) { expect(r.memory.solid).toBe(true); expect(dayOf(r.due, tz) - base - 1).toBeGreaterThan(10); }
    at(5); expect(await next(you)).toEqual([]);
  });
  test('what was missed counts as kept only once it has been recalled', async () => {
    const { you, put } = await someone(); await facts(put, 'slip', 3); at(0); await sit(you); at(1); const kept = async () => (await you.call('study', {})).today.kept.length, [first] = await next(you);
    await you.call('answer', { question: (first as AskStep).question.id, reply: GAVE_UP }); expect(await kept()).toBe(0); await sit(you, right, 1); expect(await kept()).toBe(1); await sit(you); expect(await kept()).toBe(3);
  });
  test('a miss says whether it is asked again today, and after three it rests until tomorrow', async () => {
    const { you, put } = await someone(); await facts(put, 'tough', 1); at(0); await sit(you); at(1); const agent = await you.agent(), miss = () => you.call('answer', { question: 'tough0_3', reply: GAVE_UP });
    const first = await miss(); expect(first).toMatchObject({ outcome: 'miss', again: true }); expect(dayOf(first.due, tz)).toBe(base + 2); expect((await miss()).again).toBe(true);
    const third = await miss(); expect(third.again).toBeUndefined(); expect(dayOf(third.due, tz)).toBe(base + 2); expect(await next(you)).toEqual([]);
    // Judged right after all, it is not one of three any more.
    expect((await you.call('overrule', { answer: third.id, outcome: 'right' })).again).toBeUndefined(); expect((await agent.call('answer', { question: 'tough0_3', reply: GAVE_UP })).again).toBeUndefined(); at(2); expect((await miss()).again).toBe(true);
  });
  test('an answer kept on a phone that was offline counts for the evening it was given', async () => {
    const { you, put } = await someone(); await facts(put, 'train', 1); at(0); await sit(you); at(3);
    const r = await you.call('answer', { question: 'train0_3', reply: { text: SAID[0]! }, at: evening(1), via: 'offline', key: 'on the train' }); expect(r).toMatchObject({ outcome: 'right', at: evening(1) }); expect(r.memory.at).toBe(evening(1)); expect(dayOf(r.due, tz) - base).toBeGreaterThan(10);
    // Sent again because the reply never arrived, it is still one answer.
    expect((await you.call('answer', { question: 'train0_3', reply: { text: 'something else' }, key: 'on the train' })).id).toBe(r.id); expect((await you.call('history', { idea: 'train0' })).answers).toHaveLength(2);
  });
  test('a lesson sent twice, because the first reply never arrived, was read once', async () => {
    const { you, put } = await someone(); await facts(put, 'lost', 1); at(0); for (const sent of [{}, { at: evening(0) - 900 }]) await you.call('learned', { idea: 'lost0', took: 20_000, ...sent }); expect(await w.db.prepare(`SELECT COUNT(*) n FROM taught WHERE idea='lost0'`).first('n')).toBe(1);
    // Read again on another day, before it was ever asked, it counts again.
    at(1); await you.call('learned', { idea: 'lost0', took: 20_000 }); expect(await w.db.prepare(`SELECT COUNT(*) n FROM taught WHERE idea='lost0'`).first('n')).toBe(2);
  });
  test('a question from a notification comes first while it is worth asking, and is let go once it was answered', async () => {
    const { you, put } = await someone(); await facts(put, 'bell', 4); at(0); await sit(you); at(1, 9);
    const steps = await next(you, { first: 'bell2_4' }); expect(steps[0]).toMatchObject({ do: 'ask', question: { id: 'bell2_4' } }); expect(steps.filter((s) => s.idea.id === 'bell2')).toHaveLength(1);
    await you.call('answer', { question: 'bell2_4', reply: right(steps[0]!) }); expect((await next(you, { first: 'bell2_4' })).some((s) => s.idea.id === 'bell2')).toBe(false); expect((await next(you, { first: 'q_gone' })).length).toBe(3);
  });
  test('kept more lightly, a topic comes back later; held tighter, sooner', async () => {
    const { you, put } = await someone(); await facts(put, 'hold', 3); for (const d of [0, 1]) { at(d); await sit(you); }
    const back = async () => { await you.call('study', {}); return Math.min(...(await you.call('know', { topic: 'hold' })).ideas.map((i) => i.due)); }, usual = await back();
    await you.call('set_topic', { id: 'hold', keep: 0.8 }); const light = await back(); await you.call('set_topic', { id: 'hold', keep: 0.95 }); const tight = await back(); await you.call('set_topic', { id: 'hold', keep: 0.9 });
    expect(light).toBeGreaterThan(usual + 20 * DAY); expect(tight).toBeLessThan(usual - 5 * DAY); expect(await back()).toBe(usual);
    // What it will take is known at once, before anything has been asked at the new strength.
    await you.call('set_topic', { id: 'hold', keep: 0.95 }); const f = await you.call('forecast', { topic: 'hold' }); await you.call('study', {}); expect(await you.call('forecast', { topic: 'hold' })).toEqual(f);
  });
  test('what did not fit today is asked tomorrow, and the day says so', async () => {
    const { you, put } = await someone(); await facts(put, 'full', 12); at(0);
    // All of it learned weeks ago, all of it due, and two minutes a day.
    await w.db.batch([w.db.prepare(`INSERT INTO memory(idea,owner,s,f,d,state,step,at,due,reps,lapses,misses,solid,rung) SELECT id,owner,12,8,5,2,0,?1,?2,3,0,0,1,3 FROM idea WHERE topic='full'`).bind(evening(-14), evening(-1)), w.db.prepare(`UPDATE idea SET taught_at=created_at WHERE topic='full'`), w.db.prepare('INSERT INTO prefs(owner,minutes) VALUES(?,2) ON CONFLICT(owner) DO UPDATE SET minutes=2').bind(you.id)]);
    const { did } = await sit(you); expect(did.length).toBeGreaterThan(3); expect(did.length).toBeLessThan(10); expect((await you.call('study', {})).today).toMatchObject({ left: 0, answered: did.length, next: startOf(base + 1, tz) });
    at(1); expect((await next(you)).length).toBeGreaterThan(2);
  });
  test('what is offered at the end can be had', async () => {
    const { you, put } = await someone(); await facts(put, 'offer', 12); await facts(put, 'later', 2, { state: 'queued', position: 1 }); at(0); await sit(you);
    const { today } = await you.call('study', {}); if (today.offer?.do !== 'learn') throw new Error(JSON.stringify(today.offer)); const more = await next(you, { more: true }); expect(more[0]).toMatchObject({ do: 'learn', idea: { id: today.offer.idea!.id } }); expect(more.filter((s) => s.do === 'learn')).toHaveLength(today.offer.count!);
    // With nothing new left in it, the topic that is waiting its turn.
    await w.db.prepare(`UPDATE idea SET archived_at=1 WHERE topic='offer' AND taught_at=0`).run(); const then = (await you.call('study', {})).today.offer; expect(then).toMatchObject({ do: 'start', topic: { id: 'later' } });
    await you.call('set_topic', { id: 'later', state: 'learning' }); expect(names(await next(you, { more: true, topic: 'later' }))[0]).toBe('learn later0');
    at(1); await sit(you); at(3); await sit(you); const ahead = (await you.call('study', {})).today.offer; expect(ahead?.do).toBe('ahead'); expect((await next(you, { more: true })).map((s) => s.do === 'ask' && s.because)).toEqual(Array(ahead!.count).fill('early'));
  });
  test('after one topic studied by name: what is due elsewhere, then its own next idea, then another’s', async () => {
    const { you, put } = await someone(); await facts(put, 'elsewhere', 4); at(0); await sit(you); await facts(put, 'named', 12, { position: 1 }); at(1);
    const alone = async () => { for (let n = 0; n < 40; n++) { const [s] = await next(you, { topic: 'named' }); if (!s) break; if (s.do === 'learn') await you.call('learned', { idea: s.idea.id, took: 20_000 }); else await you.call('answer', { question: s.question.id, reply: right(s), took: 8000 }); } return (await you.call('study', { topic: 'named' })).today; };
    const today = await alone(), due = (await next(you)).filter((s) => s.do === 'ask').length; expect(due).toBeGreaterThan(0); expect(today.offer).toEqual({ do: 'rest', count: due });
    const { text, next: then } = inWords(await (await you.agent()).call('study', { topic: 'named' }), { now: evening(1), tz, home: w.url }); expect(text).toMatch(/^That topic is done for today\./); expect(then).toContain(`${due} questions are still due today in other topics`);
    await sit(you); const { offer } = await alone(); expect(offer).toMatchObject({ do: 'learn', topic: { id: 'named' } }); expect(names(await next(you, { topic: 'named', more: true }))).toContain(`learn ${offer!.idea!.id}`);
    // Nothing new is left in it, so the offer is from another topic, and says which.
    await w.db.prepare(`UPDATE idea SET archived_at=1 WHERE topic='named' AND taught_at=0`).run(); await facts(put, 'onward', 3, { position: 2 }); expect((await you.call('study', { topic: 'named' })).today.offer).toMatchObject({ do: 'learn', topic: { id: 'onward' } });
  });
});

describe('a line to know by heart', () => {
  test('comes back at the words that were missed, then with more hidden, and none of that counts as another day', async () => {
    const { you, put } = await someone(), line = 'May God rebuke him, we humbly pray, and do thou,', part = [{ says: line, core: true, idea: 'line1' }]; await put.topic('prayer', { kind: 'text' }); await put.idea('line1', 'prayer', { kind: 'line', claim: line, text: line });
    for (const [n, hide] of (['some', 'most', 'all'] as const).entries()) await put.question('line1_' + (n + 1), 'line1', { kind: 'recite', before: '', line, after: '', hide }, { rung: n + 1, answer: line, parts: part });
    w.clock(evening(0)); await you.call('learned', { idea: 'line1' }); const next = async () => (await you.call('study', { n: 5 })).steps[0] as AskStep | undefined, say = async (text: string, pick?: number[], how: Reply['how'] = 'typed') => { const s = (await next())!; return you.call('answer', { question: s.question.id, reply: { text, how, ...(pick ? { pick } : {}) } }); };
    expect((await next())!.gaps).toBeUndefined(); const miss = await say('May God bless us and pray'); expect(miss).toMatchObject({ outcome: 'miss', again: true });
    const back = (await next())!; expect(back).toMatchObject({ because: 'again', question: { body: { hide: 'some' } } }); expect(back.gaps).toHaveLength(5); expect(back.gaps!.every((i) => !['May', 'God', 'pray,'].includes(line.split(' ')[i]!))).toBe(true);
    // Giving up says nothing new about which words are hard.
    await say('', undefined, 'gave_up'); expect((await next())!.gaps).toEqual(back.gaps); const had = await say(line, back.gaps); expect(had.outcome).toBe('right');
    const wider = (await next())!; expect(wider).toMatchObject({ because: 'again', question: { body: { hide: 'most' } } }); expect(wider).not.toHaveProperty('gaps'); const last = await say(line); expect(last.outcome).toBe('right'); expect(await next()).toBeUndefined();
    // The first answer of the day is the only one that moved the memory.
    for (const k of ['s', 'f', 'd', 'reps', 'lapses', 'at'] as const) expect(last.memory[k], k).toBe(miss.memory[k]); expect(last.due).toBe(startOf(base + 1, tz)); expect(await w.db.prepare(`SELECT SUM(counts) n FROM evidence WHERE idea='line1'`).first('n')).toBe(1);
    // An agent is told how much is hidden, not which words were missed.
    w.clock(evening(1)); await say('nothing at all of it'); const agent = await you.agent(); expect(JSON.stringify((await agent.call('study', {})).steps)).not.toMatch(/gaps|rebuke/);
  });
});

describe('second thoughts', () => {
  test('any answer can be judged again, however old, and everything since follows from it', async () => {
    const { you, put } = await someone(); await facts(put, 'old', 1); at(0); await sit(you); at(1); const wrong = await you.call('answer', { question: 'old0_3', reply: GAVE_UP }); await sit(you); at(2); await sit(you); at(3); await sit(you);
    const before = (await you.call('know', { topic: 'old' })).ideas[0]!, fixed = await you.call('overrule', { answer: wrong.id, outcome: 'right' }), after = (await you.call('know', { topic: 'old' })).ideas[0]!;
    expect(fixed).toMatchObject({ outcome: 'right', by: 'you' }); expect(fixed.memory.lapses).toBe(0); expect(after.due).toBeGreaterThan(before.due);
    // Changing it back leaves things exactly as they were.
    await you.call('overrule', { answer: wrong.id, outcome: 'miss' }); expect((await you.call('know', { topic: 'old' })).ideas[0]).toEqual(before);
  });
  test('taken back entirely, an answer never happened', async () => {
    const { you, put } = await someone(); await facts(put, 'undo', 1); at(0); await sit(you); at(1); const was = (await you.call('know', { topic: 'undo' })).ideas[0], a = await you.call('answer', { question: 'undo0_3', reply: GAVE_UP });
    await you.call('overrule', { answer: a.id, outcome: 'void' }); expect((await you.call('know', { topic: 'undo' })).ideas[0]).toEqual(was); expect((await you.call('history', { topic: 'undo' })).answers).toHaveLength(1); expect(names(await next(you))).toEqual(['due undo0']);
    // And said again with a hint, as a second try.
    const second = await you.call('answer', { question: 'undo0_3', reply: { text: SAID[0]! }, help: 2 }); expect(second.outcome).toBe('close'); expect(second.memory.reps).toBe(2);
  });
  test('a doubted question costs nothing, is not asked again, and is put right', async () => {
    const { you, put } = await someone(); await facts(put, 'doubt', 1); at(0); await sit(you); at(1); const [s] = await next(you), id = (s as AskStep).question.id, a = await you.call('answer', { question: id, reply: GAVE_UP });
    const { did } = await you.call('doubt', { question: id, answer: a.id, why: 'there are two right answers' }); expect(did.say).toMatch(/taken back/i);
    const again = await next(you); expect(names(again)).toEqual(['due doubt0']); expect((again[0] as AskStep).question.id).not.toBe(id); await w.settled();
    const q = (await w.db.prepare('SELECT state, prompt FROM question WHERE id=?').bind(id).first<{ state: string; prompt: string }>())!; expect(q.state === 'ready' ? q.prompt !== `Ask ${id}` : q.state).toBeTruthy(); expect(q.state).not.toBe('doubted');
    await expect(you.call('doubt', { question: id, answer: 'a_other' })).rejects.toMatchObject({ code: 'bad_input' }); await expect(you.call('doubt', { question: 'q_none' })).rejects.toMatchObject({ code: 'not_found' });
  });
  test('undoing a doubt brings the question back', async () => {
    const { you, put } = await someone(); await facts(put, 'fair', 1); at(0); await sit(you); w.models.fail = { status: 500, times: 40 };
    const { did } = await you.call('doubt', { question: 'fair0_4' }); await you.call('undo', { event: did.event }); w.models.fail = null; expect(await w.db.prepare(`SELECT state FROM question WHERE id='fair0_4'`).first('state')).toBe('ready'); await w.settled(); expect(await w.db.prepare(`SELECT state FROM question WHERE id='fair0_4'`).first('state')).toBe('ready');
  });
});

/** Which other idea an answer was taken for, as it is stored. */
const mixed = (answer: string) => w.db.prepare(`SELECT judged->>'confusedWith' other FROM answer WHERE id=?`).bind(answer).first('other');

describe('what an answer sets off', () => {
  test('after two misses in a row it is explained another way, once, and then comes the easiest question', async () => {
    const { you, put } = await someone(); await facts(put, 'hard', 1); w.clock(0); await sit(you);
    for (const _ of [1, 2]) await you.call('answer', { question: 'hard0_3', reply: { text: 'I think it is a kind of fish' } }); await w.settled(20_000);
    const [help] = await next(you) as [LearnStep]; expect(help).toMatchObject({ do: 'learn', because: 'easier', idea: { id: 'hard0' }, lesson: { purpose: 'help' } });
    await you.call('learned', { idea: 'hard0', took: 30_000, lesson: help.lesson!.id }); const [then] = await next(you); expect(then).toMatchObject({ do: 'ask', because: 'easier', idea: { id: 'hard0' }, question: { rung: 1 } });
    await you.call('answer', { question: (then as AskStep).question.id, reply: GAVE_UP }); await w.settled(20_000); expect((await next(you)).some((s) => s.do === 'learn' && s.because === 'easier')).toBe(false);
  });
  test('answering one thing with another links the two, says so, and from then on they are asked against each other', async () => {
    const { you, put } = await someone(); await facts(put, 'twin', 2); for (const d of [0, 1]) { at(d); await sit(you); }
    at(2); const r = await you.call('answer', { question: 'twin0_3', reply: { text: SAID[1]! } }); expect(r.outcome).toBe('miss'); await w.settled(20_000);
    expect(await mixed(r.id)).toBe('twin1'); expect(await w.db.prepare(`SELECT COUNT(*) n FROM link WHERE how='like' AND a IN ('twin0','twin1') AND b IN ('twin0','twin1')`).first('n')).toBe(1);
    // Once the miss is put right, while it is fresh. Then not for a week.
    expect((await sit(you)).did).toEqual(['again twin0', expect.stringMatching(/^apart twin/)]); for (const d of [3, 4, 8, 9, 10]) { at(d); await sit(you); } const days = (await w.db.prepare(`SELECT at FROM answer WHERE owner=? AND because='apart' ORDER BY at`).bind(you.id).all<{ at: number }>()).results.map((a) => dayOf(a.at, tz) - base); expect(days).toEqual([2, 9]);
  });
  test('giving up, or saying “I don’t know”, is not taken for something else', async () => {
    const { you, put } = await someone(); await facts(put, 'blank', 2); for (const d of [0, 1]) { at(d); await sit(you); } at(2); const n = w.models.calls.length; await you.call('answer', { question: 'blank0_3', reply: GAVE_UP }); await you.call('answer', { question: 'blank1_3', reply: { text: "I don't know" } }); await w.settled(); expect(w.models.calls.slice(n).some((c) => c.path === '/v1/embeddings' && JSON.stringify(c.body).includes('know'))).toBe(false); expect(await w.db.prepare(`SELECT COUNT(*) n FROM link WHERE a LIKE 'blank%' AND how='like'`).first('n')).toBe(0);
  });
  test('lessons for the next three new ideas are begun as soon as there is a plan', async () => {
    const { you } = await someone(); const { topic } = await you.call('add', { wish: 'why is the sky blue', start: true }); await w.settled(20_000); await you.call('study', {}); await w.settled(20_000);
    const ideas = (await you.call('topic', { id: topic })).ideas.map((i) => i.id), begun = (await w.db.prepare(`SELECT idea FROM lesson_need WHERE owner=?`).bind(you.id).all<{ idea: string }>()).results.map((r) => r.idea); for (const i of ideas.slice(0, 3)) expect(begun).toContain(i);
  });
  test('an idea that has no question yet gets one', async () => {
    const { you, put } = await someone(); await put.topic('bare'); await put.idea('bare0', 'bare', { text: 'Ice is lighter than water, so it floats.' }); at(0); await you.call('learned', { idea: 'bare0' }); expect(await next(you)).toEqual([]); await w.settled(20_000); expect((await next(you))[0]).toMatchObject({ do: 'ask', idea: { id: 'bare0' } });
  });
  test('it all happens for an agent’s answers too', async () => {
    const { you, put } = await someone(), agent = await you.agent(); await facts(put, 'voice', 2); for (const d of [0, 1]) { at(d); await sit(you); } at(2); const r = await agent.call('answer', { question: 'voice0_3', reply: { text: SAID[1]!, how: 'spoken' } }); await w.settled(20_000); expect(await mixed(r.id)).toBe('voice1');
  });
});

describe('agents', () => {
  /** Ideas whose every telling word is marked, so that a leak can be seen: SHOWS0 to SHOWS3. */
  async function marked(put: Shelf, name: string, ids: number[]) {
    for (const n of ids) { const id = await put.idea(`${name}${n}`, name, { position: n, title: `Name ${n}`, claim: `Claim SHOWS${n}.`, text: `Text SHOWS${n}.` }); for (const rung of [3, 4]) await put.question(`${id}_${rung}`, id, { kind: 'recall', accept: [`Accept SHOWS${n}`], long: false }, { rung, prompt: `What is ${n}, way ${rung}?`, answer: `Answer SHOWS${n}`, why: `Why SHOWS${n}`, parts: [{ says: `Part SHOWS${n}`, core: true }] }); }
  }
  /** Everything anyone can read, and whether it gives this idea away. */
  async function shown(who: Pick<Person, 'call'>, name: string, n: number): Promise<string[]> {
    const id = `${name}${n}`, all = { know: await who.call('know', { topic: name }), 'know everything': await who.call('know', {}), history: await who.call('history', {}), 'its history': await who.call('history', { idea: id }), idea: await who.call('idea', { id }), topic: await who.call('topic', { id: name }), library: await who.call('library', {}), search: await who.call('search', { q: `Name ${n}` }), declaration: await who.call('declaration', { topic: name }) };
    return Object.entries(all).filter(([, v]) => JSON.stringify(v).includes(`SHOWS${n}`)).map(([k]) => k);
  }
  test('cannot find an answer anywhere until it has been given, and then can', async () => {
    const { you, put } = await someone(), agent = await you.agent(); await put.topic('ask'); await marked(put, 'ask', [0, 1]); at(0); await sit(you); await w.settled(20_000); await w.db.prepare(`UPDATE question SET deleted_at=1 WHERE owner=? AND origin='fresh'`).bind(you.id).run(); at(1);
    // Due today, whether or not it has been asked yet.
    const { steps } = await agent.call('study', { n: 1 }), first = steps[0] as AskStep; expect(steps).toHaveLength(1); expect(JSON.stringify(steps)).not.toContain('SHOWS'); expect(first.question.prompt).toMatch(/^What is/); for (const n of [0, 1]) { expect(await shown(agent, 'ask', n)).toEqual([]); expect((await shown(you, 'ask', n)).length).toBe(9); }
    const n = Number(first.idea.id.at(-1)), r = await agent.call('answer', { question: first.question.id, reply: { text: `Answer SHOWS${n}`, how: 'spoken' } }); expect(r).toMatchObject({ outcome: 'right', answer: `Answer SHOWS${n}` }); expect((await shown(agent, 'ask', n)).length).toBe(9); expect(await shown(agent, 'ask', 1 - n)).toEqual([]);
  });
  test('nor when it is asked early, or right after its lesson', async () => {
    const { you, put } = await someone(), agent = await you.agent(); await put.topic('soon'); await marked(put, 'soon', [0]); for (const d of [0, 1]) { at(d); await sit(you); } at(3);
    const read = (id: string) => agent.call('lesson', { id }).then((l) => JSON.stringify(l), (e: { code: string }) => e.code), drawn = (n: number) => w.db.prepare(`INSERT INTO lesson(id,owner,idea,purpose,kind,body,state,made_by,created_at) VALUES(?1,?2,?3,'teach','steps',?4,'ready','agent',?5)`).bind(`l_soon${n}`, you.id, `soon${n}`, JSON.stringify({ kind: 'steps', steps: [{ say: `Drawn SHOWS${n}` }] }), evening(0)).run();
    await drawn(0); expect(await read('l_soon0')).toContain('SHOWS0');
    expect((await agent.call('study', { n: 1, more: true })).steps[0]).toMatchObject({ do: 'ask', because: 'early', idea: { id: 'soon0' } }); expect(await shown(agent, 'soon', 0)).toEqual([]); expect(await read('l_soon0')).toBe('clash');
    // Something new: its lesson is for the agent to give. What the questions want is not in it.
    await marked(put, 'soon', [1]); const [teach] = (await agent.call('study', { n: 1 })).steps as [LearnStep]; expect(teach).toMatchObject({ do: 'learn', text: 'Text SHOWS1.', guess: null, prove: null }); expect(JSON.stringify(teach)).not.toMatch(/(Answer|Part|Why|Accept) SHOWS/);
    await agent.call('learned', { idea: 'soon1' }); const [ask] = (await agent.call('study', { n: 1 })).steps; expect(ask).toMatchObject({ do: 'ask', because: 'new', idea: { id: 'soon1' } }); expect(JSON.stringify(ask)).not.toContain('SHOWS'); expect(await shown(agent, 'soon', 1)).toEqual([]);
  });
  test('are told what is known already, best first, and what would be left of it later', async () => {
    const { you, put } = await someone(), agent = await you.agent(); await facts(put, 'known', 3); await facts(put, 'other', 2, { position: 1, state: 'queued' }); at(0); await sit(you); at(1); await you.call('answer', { question: 'known1_3', reply: GAVE_UP }); await sit(you); at(2); await sit(you); at(3);
    const now = await agent.call('know', {}), later = await agent.call('know', { at: evening(200) }); expect(now).toMatchObject({ known: 3, of: 5 }); expect(now.ideas.map((i) => i.id).slice(0, 3).sort()).toEqual(['known0', 'known1', 'known2']); expect(now.ideas[2]!.id).toBe('known1'); expect(now.ideas.slice(3).map((i) => [i.id, i.recall, i.learned])).toEqual([['other0', 0, false], ['other1', 0, false]]);
    expect(later.at).toBe(evening(200)); for (const i of later.ideas.slice(0, 3)) { const was = now.ideas.find((x) => x.id === i.id)!; expect(i.recall).toBeLessThan(was.recall - 0.1); expect(i.recall).toBeGreaterThan(0); }
    expect((await agent.call('know', { limit: 1 }))).toMatchObject({ of: 5, known: 3, ideas: [{ title: expect.any(String) }] }); await expect(agent.call('know', { topic: 't_none' })).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('looking back and ahead', () => {
  test('every answer is there, newest first, page by page, with what was asked and what was said', async () => {
    const { you, put } = await someone(); await facts(put, 'back', 4); for (const d of [0, 1]) { at(d); await sit(you, (s) => (s.idea.id === 'back2' ? { text: 'something else', how: 'typed' } : right(s)), 12); }
    const all = (await you.call('history', { limit: 200 })).answers; expect(all.length).toBeGreaterThan(8); expect(all.map((a) => a.at)).toEqual([...all.map((a) => a.at)].sort((a, b) => b - a)); const wrong = all.find((a) => a.idea === 'back2')!; expect(wrong).toMatchObject({ title: 'Fact 2 of back', topic: 'back', outcome: 'miss', said: 'something else' }); expect(wrong.prompt).not.toBe(''); expect(wrong.answer).not.toBe('');
    const pages: string[] = []; for (let before: number | undefined; ; ) { const { answers } = await you.call('history', { limit: 3, ...(before ? { before } : {}) }); if (!answers.length) break; pages.push(...answers.map((a) => a.id)); before = answers.at(-1)!.at; } expect(pages).toEqual(all.map((a) => a.id));
    // How well it was predicted, from the same answers.
    const c = await you.call('calibration', {}); expect(c.answers).toBeGreaterThan(0); expect(c.expected).toBeGreaterThan(0.5); expect(c.expected).toBeLessThanOrEqual(1); expect(c.bins.reduce((n, b) => n + b.n, 0)).toBe(c.answers);
  });
  test('the minutes a topic will take are known before it is begun, for each strength, and by a date', async () => {
    const { you, put } = await someone(); await facts(put, 'cost', 30); at(0); const f = await you.call('forecast', { topic: 'cost' }), at90 = (k: number) => f.options.find((o) => o.keep === k)!.minutes;
    expect(f).toMatchObject({ keep: 0.9, minutes: at90(0.9) }); expect(at90(0.8)).toBeLessThan(at90(0.9)); expect(at90(0.9)).toBeLessThan(at90(0.95)); expect(f.minutes).toBeGreaterThan(1); expect(f.minutes).toBeLessThan(8); expect(f.by).toBeUndefined();
    const roomy = await you.call('forecast', { topic: 'cost', by: evening(20) }), tight = await you.call('forecast', { topic: 'cost', by: evening(2) }); expect(roomy.by).toEqual({ days: 20, newPerDay: 1.5, fits: true }); expect(tight.by).toEqual({ days: 2, newPerDay: 15, fits: false }); expect(tight.minutes).toBeGreaterThan(10); expect(roomy.minutes).toBeLessThan(tight.minutes);
    expect((await you.call('forecast', {})).minutes).toBe(f.minutes); await expect(you.call('forecast', { topic: 't_none' })).rejects.toMatchObject({ code: 'not_found' });
    // Nothing to learn costs nothing.
    const empty = await someone(); expect(await empty.you.call('forecast', {})).toMatchObject({ keep: 0.9, minutes: 0, reviews: 0 });
    // Two topics kept differently: what both take together, at their average.
    await facts(put, 'lighter', 5, { keep: 0.8, position: 1 }); const both = await you.call('forecast', {}); expect(both.keep).toBe(0.85); expect(both.minutes).toBeGreaterThan(f.minutes);
  });
});

test('what is not there, or is somebody else’s, is not passed over as if there were nothing to do', async () => {
  const { you, put } = await someone(), { you: other } = await someone(); await facts(put, 't_mine', 1); at(0); await sit(you); const gone = { code: 'not_found' };
  for (const [who, topic, idea] of [[you, 't_none', 'i_none'], [other, 't_mine', 't_mine0']] as const) { await expect(who.call('study', { topic })).rejects.toMatchObject(gone); for (const o of [{ topic }, { idea }]) await expect(who.call('history', o)).rejects.toMatchObject(gone); await expect(who.call('know', { topic })).rejects.toMatchObject(gone); await expect(who.call('forecast', { topic })).rejects.toMatchObject(gone); await expect(who.call('learned', { idea })).rejects.toMatchObject(gone); }
  await expect(other.call('answer', { question: 't_mine0_3', reply: GAVE_UP })).rejects.toMatchObject(gone); const [a] = (await you.call('history', { idea: 't_mine0', topic: 't_mine' })).answers; expect(a).toMatchObject({ idea: 't_mine0' }); await expect(other.call('overrule', { answer: a!.id, outcome: 'miss' })).rejects.toMatchObject(gone); await expect(other.call('doubt', { question: 't_mine0_3' })).rejects.toMatchObject(gone);
  // One that was put away is still theirs: there is nothing to do in it, and what it was is there to see.
  await you.call('archive', { ids: ['t_mine'] }); expect((await you.call('library', {})).topics).toEqual([]); expect((await you.call('study', { topic: 't_mine' })).steps).toEqual([]); expect((await you.call('know', { topic: 't_mine' })).of).toBe(1); expect((await you.call('forecast', { topic: 't_mine' })).options).toHaveLength(3);
});

test('a library from before any of this is brought up to date, and starting again changes nothing', async () => {
  const { you, put } = await someone(); await facts(put, 'grown', 3); for (const d of [0, 1]) { at(d); await sit(you); } at(2); await you.call('answer', { question: 'grown1_3', reply: GAVE_UP });
  const seen = async () => ({ know: (await you.call('know', { topic: 'grown' })).ideas, answers: (await you.call('history', { topic: 'grown' })).answers.map((a) => [a.id, a.outcome, a.at]) }), was = await seen();
  // As it was: answers and memories, and nothing that this area adds.
  await w.db.batch(['DROP TABLE evidence', 'DROP TABLE base', 'DROP TABLE taught', 'DROP TABLE aim', 'DROP TABLE unanswered', ...['tz', 'already', 'void', 'was'].map((c) => `ALTER TABLE answer DROP COLUMN ${c}`), 'ALTER TABLE memory DROP COLUMN ours'].map((s) => w.db.prepare(s)));
  await migrate(w.db); await migrate(w.db); expect(await seen()).toEqual(was);
  at(3); const steps = names(await next(you)); expect(steps.some((s) => s.endsWith('grown1'))).toBe(true); await sit(you);
  // Its oldest answers can be changed like any other, and everything since follows.
  const [first] = (await you.call('history', { idea: 'grown0' })).answers.slice(-1), before = (await you.call('know', { topic: 'grown' })).ideas.find((i) => i.id === 'grown0')!; await you.call('overrule', { answer: first!.id, outcome: 'miss' }); expect((await you.call('know', { topic: 'grown' })).ideas.find((i) => i.id === 'grown0')!.due).toBeLessThan(before.due);
  await migrate(w.db); expect((await seen()).answers.length).toBeGreaterThan(was.answers.length);
});

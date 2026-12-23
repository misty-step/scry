import { afterAll, beforeAll, expect, test } from 'vitest';
import { DAY } from '../src/shared/memory.ts';
import { world, type Person, type World } from './world.ts';

let w: World, you: Person;
beforeAll(async () => { w = await world(); you = await w.person(); });
afterAll(() => w.stop());

const idea = (n: number) => ({ title: `Idea ${n}`, claim: `Claim ${n}.`, kind: 'concept', scene: `scene ${n}`, needs: n > 1 ? [n - 2] : [], like: [] });
const written = { why: 'It matters.', text: 'A lesson.', questions: [{ rung: 1, prompt: 'Which?', answer: 'This', parts: [], why: 'Because.', accept: [], choices: [{ text: 'This', note: 'Yes.' }, { text: 'That', note: 'It is the other one.' }] }, { rung: 3, prompt: 'What is it?', answer: 'The thing', parts: [{ says: 'It is the thing', core: true }], why: 'So.', accept: [], choices: [] }] };

test('a wish becomes something to study, and answers move memory', async () => {
  w.models.chat = (body) => { const name = (body.response_format as { json_schema: { name: string } } | undefined)?.json_schema.name; if (name === 'outline') return { title: 'A topic', about: 'About it.', kind: 'subject', ideas: [1, 2, 3].map(idea) }; if (name === 'write' || name === 'questions') { const n = (JSON.parse(body.messages[1]!.content as string) as { write_these: unknown[] }).write_these.length; return { ideas: Array(n).fill(written) }; } return undefined; };
  const { topic } = await you.call('add', { wish: 'something' }); await w.settled();
  const made = await you.call('topic', { id: topic });
  expect(made).toMatchObject({ title: 'A topic', state: 'learning', making: null }); expect(made.ideas.map((i) => i.title)).toEqual(['Idea 1', 'Idea 2', 'Idea 3']); expect(made.ideas.every((i) => i.picture)).toBe(true);

  const first = (await you.call('study', {})).steps[0]!; expect(first).toMatchObject({ do: 'learn', idea: { title: 'Idea 1' } });
  await you.call('learned', { idea: first.idea.id });
  const ask = (await you.call('study', {})).steps.find((s) => s.do === 'ask')!; if (ask.do !== 'ask') throw new Error();
  const right = await you.call('answer', { question: ask.question.id, reply: ask.question.body.kind === 'choose' ? { how: 'chosen', pick: [ask.question.body.right] } : { text: ask.question.answer }, key: 'once' });
  expect(right.outcome).toBe('right'); expect(right.due - Date.now()).toBeLessThan(2 * DAY);
  expect((await you.call('answer', { question: ask.question.id, reply: { text: 'different' }, key: 'once' })).id).toBe(right.id);
});

test('an agent sees the question but not the answer', async () => {
  // Something they have just been taught, so that a question about it is waiting.
  await you.call('learned', { idea: (await you.call('study', {})).steps.find((x) => x.do === 'learn')!.idea.id });
  const agent = await you.agent(), s = await agent.call('study', {}), text = JSON.stringify(s.steps.filter((x) => x.do === 'ask'));
  const answers = (await you.call('study', {})).steps.flatMap((x) => (x.do === 'ask' ? [x.question.answer] : [])); expect(answers.length).toBeGreaterThan(0); for (const a of answers) expect(text).not.toContain(JSON.stringify(a)); expect(text).not.toContain('"right"');
  await expect((await you.agent(false)).call('add', { wish: 'x' })).rejects.toMatchObject({ code: 'read_only' });
});

test('one person cannot reach another', async () => {
  const other = await w.person(), mine = (await you.call('library', {})).topics[0]!;
  await expect(other.call('topic', { id: mine.id })).rejects.toMatchObject({ code: 'not_found' }); await expect(other.call('archive', { ids: [mine.ideas[0]!.id] })).rejects.toMatchObject({ code: 'not_found' });
  const r = await other.raw(`api/v2/grains?ids=${mine.ideas[0]!.picture}`); expect(new DataView(await r.arrayBuffer()).getUint32(0, true)).toBe(0);
});

test('what was changed can be put back', async () => {
  const t = (await you.call('library', {})).topics[0]!, { did } = await you.call('archive', { ids: [t.id] });
  expect((await you.call('library', {})).topics).toHaveLength(0); await you.call('undo', { event: did.event }); expect((await you.call('library', {})).topics).toHaveLength(1);
});

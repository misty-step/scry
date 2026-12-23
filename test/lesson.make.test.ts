import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Lesson } from '../src/shared/types.ts';
import { chat } from './fixtures/lesson.ts';
import { world, type Person, type World } from './world.ts';

let w: World, you: Person, topic: string, ideas: string[];
const idea = (title: string, kind: 'concept' | 'word' = 'concept') => ({ title, kind, claim: `${title} works like this.`, text: `A concrete case of ${title}.`, questions: [{ rung: 4, prompt: `How does ${title} work?`, answer: 'Like this', parts: [{ says: 'It works like this', core: true }] }] });
beforeAll(async () => {
  w = await world(); you = await w.person();
  await you.call('write_topic', { title: 'Locks', ideas: [idea('Pins'), idea('Springs'), idea('Wards'), idea('Tumbler', 'word')] });
  const t = (await you.call('library', {})).topics.find((x) => x.title === 'Locks')!; topic = t.id; ideas = t.ideas.map((i) => i.id);
});
afterAll(() => w.stop());
const lessons = async (id: string): Promise<Lesson[]> => (await you.call('idea', { id })).lessons;
const asked = (name: string) => w.models.calls.filter((c) => (c.body.response_format as { json_schema?: { name: string } } | undefined)?.json_schema?.name === name);

test('a drawn lesson is made, and another takes its place until that is undone', async () => {
  await you.call('make_lesson', { idea: ideas[0]!, about: 'the springs' }); await w.settled();
  const [first] = await lessons(ideas[0]!); expect(first).toMatchObject({ purpose: 'teach', body: { kind: 'steps' }, madeBy: 'scry' });
  const body = first!.body; if (body.kind !== 'steps') throw new Error(); expect(body.steps).toHaveLength(5); expect(body.steps.every((s) => s.svg?.startsWith('<svg viewBox="0 0 400 400">'))).toBe(true);
  expect(JSON.stringify(asked('steps').at(-1)!.body.messages)).toContain('the springs');

  await you.call('make_lesson', { idea: ideas[0]! }); await w.settled();
  const now = await lessons(ideas[0]!); expect(now).toHaveLength(1); expect(now[0]!.id).not.toBe(first!.id);
  const event = await w.db.prepare(`SELECT seq FROM event WHERE op='make_lesson' ORDER BY seq DESC LIMIT 1`).first<number>('seq'); await you.call('undo', { event: event! });
  expect((await lessons(ideas[0]!)).map((l) => l.id)).toEqual([first!.id]); expect(await you.call('lesson', { id: first!.id })).toEqual(first);
});

test('what is wrong is named, put right once, and a lesson that is still poor is never shown', async () => {
  const whole = chat({ response_format: { json_schema: { name: 'steps' } } }) as { plan: string; steps: { say: string; draw: string }[] }; let fixed = true;
  const bad = { ...whole, steps: whole.steps.map((s, i) => (i === 3 ? { ...s, draw: s.draw + '<text id="far" class="label" x="30" y="30">much too long to be read at a glance</text>' + '<g id="round" transform="rotate(180 200 200)"><text id="over" class="word" x="90" y="90">over</text></g>' } : s)) };
  w.models.chat = (b) => { const name = (b.response_format as { json_schema: { name: string } } | undefined)?.json_schema.name; return name === 'steps' ? bad : name === 'repair' && fixed ? { steps: [{ step: 4, say: '', draw: '<text id="far">long</text>', gone: ['round'] }] } : undefined; };
  await you.call('make_lesson', { idea: ideas[1]! }); await w.settled();
  const told = JSON.stringify(asked('repair').at(-1)!.body.messages); expect(told).toContain('Step 4: “over” is upside down'); expect(told).toContain('is long. Use one or two words');
  const [made] = await lessons(ideas[1]!); if (made?.body.kind !== 'steps') throw new Error(); expect(made.body.steps[3]!.svg).toContain('>long</text>'); expect(JSON.stringify(made.body)).not.toMatch(/over<|much too long/);

  fixed = false; await you.call('make_lesson', { idea: ideas[2]! }); await w.settled();
  expect(await lessons(ideas[2]!)).toEqual([]); expect(await w.db.prepare(`SELECT error, tries FROM job WHERE kind='lesson' ORDER BY created_at DESC LIMIT 1`).first()).toMatchObject({ error: expect.stringContaining('No drawing of “Wards”'), tries: 1 });
  w.models.chat = () => undefined;
});

test('what will be asked by name is said in the lesson, or it is written again', async () => {
  const { topic: t } = await you.call('write_topic', { title: 'Safes', ideas: [{ title: 'Relockers', kind: 'concept', claim: 'A safe that is drilled locks itself again.', text: 'Behind the lock of a good safe hangs a pane of glass on wires. When a drill breaks it, spring bolts shoot home, and the man behind this trick was called Houlton.', questions: [{ rung: 3, prompt: 'Whose trick is the pane of glass?', answer: 'Houlton' }, { rung: 4, prompt: 'Why does drilling make it worse?', answer: 'The glass breaks and frees the bolts' }] }] });
  const id = (await you.call('topic', { id: t })).ideas[0]!.id, whole = chat({ response_format: { json_schema: { name: 'steps' } } }) as { steps: { say: string; draw: string; gone: string[] }[] };
  w.models.chat = (b) => ((b.response_format as { json_schema: { name: string } } | undefined)?.json_schema.name === 'repair' ? { steps: [{ step: 2, say: 'Houlton hung a pane of glass behind the lock, and the pins rest against it.', draw: '', gone: [] }] } : undefined);
  await you.call('make_lesson', { idea: id }); await w.settled(); w.models.chat = () => undefined;
  expect(JSON.stringify(asked('steps').at(-1)!.body.messages)).toContain('Whose trick is the pane of glass? (Houlton)'); expect(JSON.stringify(asked('steps').at(-1)!.body.messages)).not.toContain('Why does drilling');
  expect(JSON.stringify(asked('repair').at(-1)!.body.messages)).toContain('No step says what this question asks for: “Whose trick is the pane of glass?” (Houlton)');
  const [made] = await lessons(id); if (made?.body.kind !== 'steps') throw new Error(); expect(made.body.steps[1]!.say).toContain('Houlton');
  // Whoever draws one by hand hears it too, and may keep it all the same.
  expect(await (await you.agent()).call('draw_lesson', { idea: id, steps: whole.steps })).toMatchObject({ lesson: expect.stringMatching(/^l_/), flaws: [{ must: false, says: expect.stringContaining('(Houlton)') }] });
});

test('another way in starts from what they said, and its words come before its drawings', async () => {
  const q = (await you.call('idea', { id: ideas[1]! })).questions[0]!; await you.call('answer', { question: q.id, reply: { text: 'the key squashes the springs flat' } });
  let words: Lesson | undefined;
  await you.call('make_lesson', { idea: ideas[1]!, purpose: 'help', about: 'I do not get what the springs are for' });
  for (let i = 0; i < 100 && !words; i++) { words = (await lessons(ideas[1]!)).find((l) => l.purpose === 'help'); await new Promise((r) => setTimeout(r, 15)); }
  await w.settled(); const sent = JSON.stringify(asked('help').at(-1)!.body.messages); expect(sent).toContain('the key squashes the springs flat'); expect(sent).toContain('I do not get what the springs are for');
  const done = (await lessons(ideas[1]!)).filter((l) => l.purpose === 'help'); expect(done).toHaveLength(1); expect(done[0]!.id).toBe(words!.id);
  if (done[0]!.body.kind !== 'steps') throw new Error(); expect(done[0]!.body.steps.map((s) => !!s.svg)).toEqual([true, true, true, true]); expect(done[0]!.body.steps[0]!.say).toMatch(/^You may be picturing/);
  w.models.chat = () => undefined;
});

test('something to play with is a script for the frame, and one that breaks is made again once', async () => {
  await you.call('make_lesson', { idea: ideas[2]!, kind: 'play' }); await w.settled();
  const [made] = await lessons(ideas[2]!); if (made?.body.kind !== 'play') throw new Error(); expect(made.body.html).toMatch(/^<script>.*scry\.scene.*<\/script>$/s);
  expect(await you.call('mend_lesson', { id: made.id, why: 'x is not defined at line 3' })).toEqual({ again: true }); expect(await you.call('mend_lesson', { id: made.id, why: 'again' })).toEqual({ again: false }); await w.settled();
  expect(JSON.stringify(asked('play').at(-1)!.body.messages)).toContain('x is not defined at line 3');
  const [second, ...none] = await lessons(ideas[2]!); expect(none).toEqual([]); expect(second!.id).not.toBe(made.id);
  expect(await you.call('mend_lesson', { id: second!.id, why: 'still' })).toEqual({ again: false }); expect(await lessons(ideas[2]!)).toEqual([]);
  await expect((await you.agent()).call('mend_lesson', { id: second!.id, why: 'x' })).rejects.toMatchObject({ code: 'read_only' });
});

test('an agent can draw one itself, and hears what is wrong with it', async () => {
  const agent = await you.agent(), steps = (chat({ response_format: { json_schema: { name: 'steps' } } }) as { steps: { say: string; draw: string; gone: string[] }[] }).steps;
  const poor = await agent.call('draw_lesson', { idea: ideas[3]!, steps: steps.slice(0, 2) }); expect(poor).toMatchObject({ lesson: null, flaws: [{ must: true, says: expect.stringContaining('There must be 3 to 8') }] }); expect(await lessons(ideas[3]!)).toEqual([]);
  const { lesson, flaws } = await agent.call('draw_lesson', { idea: ideas[3]!, steps }); expect(flaws).toEqual([]); expect((await lessons(ideas[3]!))[0]).toMatchObject({ id: lesson, madeBy: 'agent:test agent' });
});

test('an agent can build something to play with itself, and one that breaks is not made again at anyone’s cost', async () => {
  const agent = await you.agent(), play = 'const n = scry.slider({ name: "Heat", min: 0, max: 9, value: 3 });\nscry.scene(({ c, w, h }) => { c.fillRect(0, 0, w * n.value / 9, h); });', before = asked('play').length;
  expect(await agent.call('draw_lesson', { idea: ideas[3]!, play: 'fetch("https://example.test")' })).toMatchObject({ lesson: null, flaws: [{ says: expect.stringContaining('never calls scry.scene'), must: true }, { says: expect.stringContaining('calls fetch') }] });
  await expect(agent.call('draw_lesson', { idea: ideas[3]! })).rejects.toMatchObject({ code: 'bad_input' });
  const { lesson, flaws, did } = await agent.call('draw_lesson', { idea: ideas[3]!, play }), all = await lessons(ideas[3]!); expect(flaws).toEqual([]);
  // It stands beside the drawn one, and does not take its place.
  expect(all.map((l) => l.body.kind).sort()).toEqual(['play', 'steps']); expect(all.find((l) => l.id === lesson)).toMatchObject({ madeBy: 'agent:test agent', body: { html: `<script>${play}</script>` } });
  await you.call('undo', { event: did!.event }); expect((await lessons(ideas[3]!)).map((l) => l.body.kind)).toEqual(['steps']);
  const again = await agent.call('draw_lesson', { idea: ideas[3]!, play }); expect(await you.call('mend_lesson', { id: again.lesson!, why: 'x is not defined' })).toEqual({ again: false }); await w.settled(); expect(asked('play')).toHaveLength(before);
});

test('nothing is begun that this month cannot pay for, and nobody reaches another person’s lesson', async () => {
  const poor = await w.person(); await poor.call('write_topic', { title: 'Locks', ideas: [idea('Pins')] }); const id = (await poor.call('library', {})).topics[0]!.ideas[0]!.id;
  await w.db.prepare('UPDATE subscriptions SET allowance_micros=20000 WHERE user_id=?').bind(poor.id).run();
  await expect(poor.call('make_lesson', { idea: id })).rejects.toMatchObject({ code: 'plan', fix: expect.stringContaining('What you have still works') });
  await expect(poor.call('lesson', { id: (await lessons(ideas[0]!))[0]!.id })).rejects.toMatchObject({ code: 'not_found' }); await expect(poor.call('make_lesson', { idea: ideas[0]! })).rejects.toMatchObject({ code: 'not_found' });
  expect((await you.call('topic', { id: topic })).lessons.length).toBeGreaterThan(2);
});

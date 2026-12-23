/** The library through its operations: writing into it, changing it, taking changes back, and never giving an answer away. */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { NewIdea } from '../src/server/library/write.ts';
import { parse } from '../src/server/library/document.ts';
import { everything } from './everything.ts';
import { world, type Person, type World } from './world.ts';

const DAY = 86_400_000;
let w: World;
/** Someone with one of everything. Its IDs are fixed, so there is one such person. */
let whole: Person;
beforeAll(async () => { w = await world(); whole = await w.person(); await everything(w.db, whole.id, Date.now()); }, 60_000);
afterAll(() => w.stop());

const recall = (prompt: string, answer: string) => ({ prompt, answer });
const idea = (title: string, claim: string, more: Partial<Parameters<Person['call']>[1]> & Record<string, unknown> = {}) => ({ title, claim, text: `About ${title}.`, questions: [recall(`What about ${title}?`, claim)], ...more }) as unknown as NewIdea;
const learn = async (p: Pick<Person, 'call'>, question: string, text: string) => p.call('answer', { question, reply: { text } });
const state = async (p: Pick<Person, 'call'>) => { const { topics } = await p.call('library', { archived: true }); return topics.map((t) => ({ title: t.title, about: t.about, keep: t.keep, by: t.by, state: t.state, ideas: t.ideas.map((i) => ({ title: i.title, claim: i.claim, section: i.section, away: i.archived, reps: i.memory?.reps ?? 0 })) })); };

describe('write_topic', () => {
  test('an imperfect topic arrives, and says what is wrong with it', async () => {
    const p = await w.person(), a = await p.agent();
    await a.call('write_topic', { title: 'Before', ideas: [idea('Static charge', 'Rubbing moves electrons.')] });
    const r = await a.call('write_topic', { title: 'Storms', ideas: [
      idea('Thunder', 'Air expands faster than sound.', { needs: ['lightning', 'Static charge', 'Thunder', 'Nothing here'], like: ['Lightning'] }),
      idea('Lightning', 'Charge jumps to the ground.', { needs: ['Thunder'] }),
      idea('thunder ', 'Air expands faster than sound.', { questions: [recall('What makes the bang?', 'Air expanding.')] }),
      idea('Lightning', 'It is also the name of a tune.'),
      idea('Hail', 'Ice that fell and rose many times.', { questions: [{ prompt: 'Which is hail?', answer: 'Ice', body: { kind: 'choose', options: [{ text: 'Ice' }, { text: 'Snow' }], right: 5 } }] }),
      idea('Sleet', 'Rain that freezes on the way down.', { questions: [], text: '' }),
    ] });
    const all = r.doubts.map((d) => d.say).join('\n'), t = await a.call('topic', { id: r.topic }), full = await a.call('idea', { id: r.ideas[0]! });
    expect(t.ideas.map((i) => i.title)).toEqual(['Thunder', 'Lightning', 'Lightning', 'Hail', 'Sleet']); expect(r.ideas[2]).toBe(r.ideas[0]);
    expect(full.questions.length).toBe(2);
    expect(full.near.map((n) => [n.how, n.idea.title]).sort()).toEqual([['like', 'Lightning'], ['needs', 'Lightning'], ['needs', 'Static charge']]);
    for (const say of ['“thunder ” was there twice', 'Two ideas are called “Lightning”', '“Thunder” needs itself', 'nothing is called that', '“Lightning” needs “Thunder”, which already needs “Lightning”', 'right is 5, but the choices are numbered 0 to 1']) expect(all).toContain(say);
  });

  test('two thousand ideas in one call, undone in one', async () => {
    const p = await w.person(), a = await p.agent(), ideas = Array.from({ length: 2000 }, (_, n) => idea(`Idea ${n}`, `The value of number ${n} is ${n * 7}.`, { needs: n % 10 ? [`Idea ${n - 1}`] : [], section: `Part ${Math.floor(n / 100)}` }));
    const at = Date.now(), r = await a.call('write_topic', { title: 'Two thousand', ideas }), took = Date.now() - at;
    expect(r.ideas.length).toBe(2000); expect(r.doubts.length).toBeLessThanOrEqual(50); expect(took).toBeLessThan(15_000);
    expect((await a.call('topic', { id: r.topic })).ideas.length).toBe(2000);
    await a.call('undo', { event: r.did.event }); expect((await a.call('library', {})).topics).toEqual([]);
  }, 60_000);
});

test('an idea looks the same in the library, in its topic and on its own', async () => {
  const p = whole, { topics } = await p.call('library', {}), small = (await p.call('library', { brief: true })).topics.flatMap((t) => t.ideas);
  const plainly = (i: (typeof small)[number]) => ({ ...i, memory: i.memory && { ...i.memory, s: 0, f: 0, d: 0 } }); let places = 0;
  for (const t of topics) for (const [n, card] of (await p.call('topic', { id: t.id })).ideas.entries()) {
    const { text: _, lessons: __, cites: ___, ...own } = card as typeof card & Record<string, unknown>; expect(plainly(t.ideas[n]!)).toEqual(plainly(own as never)); if (card.where) places++;
    expect(plainly(small.find((i) => i.id === card.id)!)).toEqual({ ...plainly(own as never), claim: '', alt: '' });
  }
  expect(places).toBeGreaterThan(0); const one = topics.flatMap((t) => t.ideas).find((i) => i.where)!; expect(plainly(await p.call('idea', { id: one.id }) as never)).toMatchObject(plainly(one));
});

describe('pictures nobody described', () => {
  const drawn = async (topic: string) => (await w.db.prepare(`SELECT i.title, i.scene, i.picture IS NOT NULL picture FROM idea i WHERE i.topic=? ORDER BY i.position`).bind(topic).all<{ title: string; scene: string; picture: number }>()).results;

  test('show what the idea is called, and letters and lines are left alone', async () => {
    const p = await w.person(), r = await p.call('write_topic', { title: 'A mixture', ideas: [idea('Kettle', 'It boils water.'), idea('Teapot', 'It keeps tea warm.', { scene: 'A round red teapot' }), idea('あ', 'It says “a”.', { kind: 'symbol' })] }); await w.settled();
    expect(await drawn(r.topic)).toEqual([{ title: 'Kettle', scene: 'Kettle', picture: 1 }, { title: 'Teapot', scene: 'A round red teapot', picture: 1 }, { title: 'あ', scene: '', picture: 0 }]);
    const renamed = await p.call('edit', { id: r.ideas[0]!, title: 'Samovar' }); await p.call('edit', { id: r.ideas[1]!, title: 'Jug' }); expect((await drawn(r.topic)).map((i) => i.scene)).toEqual(['Samovar', 'A round red teapot', '']);
    await p.call('undo', { event: renamed.did.event }); expect((await drawn(r.topic)).map((i) => [i.title, i.scene])[0]).toEqual(['Kettle', 'Kettle']);
  });

  test('a long topic goes on being drawn as it is learned', async () => {
    const p = await w.person(), r = await p.call('write_topic', { title: 'Long', ideas: Array.from({ length: 40 }, (_, n) => idea(`Tool ${n + 1}`, `Tool ${n + 1} does job ${n + 1}.`)) }); await w.settled(30_000);
    const first = await drawn(r.topic); expect(first.map((i) => i.picture).join('')).toBe('1'.repeat(27) + '0'.repeat(13));
    for (const id of r.ideas.slice(0, 26)) await p.call('learned', { idea: id }); const asked = (await p.call('idea', { id: r.ideas[0]! })).questions[0]!; await learn(p, asked.id, asked.answer); await w.settled(30_000);
    expect((await drawn(r.topic)).map((i) => i.picture).join('')).toBe('1'.repeat(36) + '0'.repeat(4));
  });
});

describe('edit and undo', () => {
  test('words change, memory stays, and what no longer fits is pointed out', async () => {
    const p = await w.person(), a = await p.agent(), r = await p.call('write_topic', { title: 'Rocks', ideas: [idea('Basalt', 'Basalt is 50 percent silica.', { questions: [recall('How much silica is in basalt?', '50 percent')] }), idea('Granite', 'Granite is lighter than basalt.')] });
    const [basalt, granite] = r.ideas as [string, string], question = (await p.call('idea', { id: basalt })).questions[0]!.id; await learn(p, question, '50 percent');
    const before = (await p.call('idea', { id: basalt })).memory;
    // An agent is told which question to put right, and not what its answer was. Without a model, words and figures are compared.
    w.models.fail = { status: 500, times: 1000 };
    const e = await a.call('edit', { id: basalt, claim: 'Basalt is 48 percent silica.' }); expect(e.doubts.map((d) => d.say).join()).toBe(`“How much silica is in basalt?” still has the old answer. Change it with \`edit\` (${question}).`);
    await a.call('undo', { event: e.did.event }); expect((await p.call('edit', { id: basalt, claim: 'Basalt is 48 percent silica.' })).doubts.map((d) => d.say).join()).toContain('still has the old answer, “50 percent”'); w.models.fail = null;
    const q = await a.call('edit', { id: question, answer: '48 percent' }); expect(q.doubts).toEqual([]);
    const now = await p.call('idea', { id: basalt }); expect(now.memory).toEqual(before); expect(now.questions[0]).toMatchObject({ answer: '48 percent', parts: [{ says: '48 percent' }] });
    const other = await p.call('write_topic', { title: 'Volcanoes', ideas: [idea('Lava', 'Lava is melted rock.')] }), move = await a.call('edit', { id: basalt, topic: other.topic });
    expect(move.did.say).toBe('Moved “Basalt” to “Volcanoes”'); expect((await p.call('topic', { id: other.topic })).ideas.map((i) => [i.title, i.memory?.reps ?? 0])).toEqual([['Lava', 0], ['Basalt', 1]]);
    await a.call('undo', { event: move.did.event }); expect((await p.call('topic', { id: r.topic })).ideas.map((i) => i.id)).toEqual([basalt, granite]);
  });

  test('a corrected fact doubts the questions that still have it wrong, and a new wording doubts none', async () => {
    const wrong = new Set(['It raises it', 'A vegetable']), asked: string[] = []; w.models.decide = (id, _q, state) => { const card = state[id] as { answer: string } | undefined; if (!id.startsWith('card_')) return undefined; asked.push(card!.answer); return wrong.has(card!.answer) ? 'wrong' : 'right'; };
    const p = await w.person(), r = await p.call('write_topic', { title: 'Corrections', ideas: [idea('Glucagon', 'Glucagon raises blood sugar.', { questions: [recall('What does glucagon do to blood sugar?', 'It raises it'), recall('Which organ makes glucagon?', 'The pancreas')] }), idea('Tomato', 'To a botanist the tomato is a vegetable.', { questions: [recall('What is a tomato to a botanist?', 'A vegetable')] }), idea('Guernica', 'Pablo Picasso painted Guernica.', { questions: [recall('Who painted the bombing of a Basque town?', 'Pablo Picasso')] })] }), [glucagon, tomato, guernica] = r.ideas as [string, string, string], say = (d: { say: string }[]) => d.map((x) => x.say).join();
    const first = say((await p.call('edit', { id: glucagon, claim: 'Glucagon lowers blood sugar.' })).doubts); expect(first).toContain('“What does glucagon do to blood sugar?” still has the old answer'); expect(first).not.toContain('Which organ');
    expect(say((await p.call('edit', { id: guernica, claim: 'Picasso painted Guernica.' })).doubts)).toBe('');
    const pulled = (await p.call('declaration', { peek: true })).markdown; expect(say((await p.call('apply', { markdown: pulled.replace('is a vegetable.', 'is a fruit, not a vegetable.') })).doubts)).toContain('“What is a tomato to a botanist?” still has the old answer'); expect(tomato).toBeTruthy();
    // Moving it, or changing its place, asks nobody.
    asked.length = 0; await p.call('edit', { id: guernica, position: 9 }); expect(asked).toEqual([]);
    // Nobody waits for a slow one.
    w.models.slow = (path) => (path.includes('decisions') ? 4000 : 0); const t = Date.now(); await p.call('edit', { id: guernica, claim: 'Guernica was painted in 1937.' }); expect(Date.now() - t).toBeLessThan(3000); w.models.slow = () => 0; w.models.decide = () => undefined;
  });
  test('undo works once, twice, and after a later change to the same thing', async () => {
    const p = await w.person(), r = await p.call('write_topic', { title: 'Undo', ideas: [idea('One', 'The first.'), idea('Two', 'The second.')] }), id = r.ideas[0]!, is = async () => { const i = await p.call('idea', { id }); return [i.title, i.claim, i.why]; };
    const first = await p.call('edit', { id, title: 'Uno', why: 'Spanish.' }), second = await p.call('edit', { id, title: 'Un' });
    expect((await p.call('undo', { event: first.did.event })).did.say).toBe('Undone, except one thing changed again since'); expect(await is()).toEqual(['Un', 'The first.', '']);
    expect((await p.call('undo', { event: first.did.event })).did.say).toBe('Already undone');
    await p.call('undo', { event: second.did.event }); expect(await is()).toEqual(['Uno', 'The first.', '']);
    const third = await p.call('edit', { id, title: 'Eins' }), fourth = await p.call('edit', { id, title: 'Ichi' });
    await expect(p.call('undo', { event: third.did.event })).rejects.toMatchObject({ code: 'clash', fix: expect.stringContaining(String(fourth.did.event)) });
    for (const name of ['archive', 'remove'] as const) { const d = await p.call(name, { ids: [r.topic] }); expect((await p.call('library', {})).topics.length).toBe(0); await p.call('undo', { event: d.did.event }); expect((await p.call('library', {})).topics.map((t) => t.ideas.length)).toEqual([2]); }
    await expect((await w.person()).call('undo', { event: fourth.did.event })).rejects.toMatchObject({ code: 'not_found' });
  });

  test('nobody else can read or change it', async () => {
    const p = await w.person(), other = await w.person(), r = await p.call('write_topic', { title: 'Private', ideas: [idea('Mine', 'It is mine.')] }), pulled = await p.call('declaration', {});
    for (const go of [() => other.call('topic', { id: r.topic }), () => other.call('idea', { id: r.ideas[0]! }), () => other.call('edit', { id: r.ideas[0]!, title: 'Theirs' }), () => other.call('archive', { ids: [r.topic] }), () => other.call('remove', { ids: [r.ideas[0]!] }), () => other.call('set_topic', { id: r.topic, title: 'Theirs' }), () => other.call('declaration', { topic: r.topic })]) await expect(go()).rejects.toMatchObject({ code: 'not_found' });
    const plan = await other.call('plan', { markdown: pulled.markdown }); expect(plan.changes).toEqual([]); expect(plan.problems.some((x) => x.stops)).toBe(true);
    expect((await other.call('search', { q: 'mine' })).found).toEqual([]);
  });
});

describe('what an agent may see', () => {
  afterAll(() => w.clock(0));
  test('nothing that answers a question it is about to ask', async () => {
    const p = await w.person(), a = await p.agent(), r = await p.call('write_topic', { title: 'Secrets', ideas: [idea('Boiling point', 'Water boils at ninety-seven on this hill.', { why: 'ninety-seven matters', cite: { title: 'Guide', quote: 'boils at ninety-seven' }, questions: [recall('At how many degrees does water boil on this hill?', 'ninety-seven'), { prompt: 'Which is it?', answer: 'ninety-seven', body: { kind: 'choose', options: [{ text: 'ninety-seven', note: 'ninety-seven it is' }, { text: 'a hundred' }], right: 0 } }] }), idea('Melting', 'Ice melts at zero.'),
      idea('Lost Lake', 'It lies in ninety-sevenland.', { kind: 'place', questions: [{ prompt: 'Where is it?', answer: 'In ninety-sevenland', body: { kind: 'place', on: 'world', at: [12.3456, 45.6789], within: 100, name: 'ninety-seven', shape: 'ninety-sevenland' } }] }),
      idea('Its depth', 'It is ninety-seven metres deep.', { kind: 'number', questions: [{ prompt: 'How deep is it?', answer: 'ninety-seven', body: { kind: 'estimate', value: 97.531, unit: 'm', low: 0, high: 500, within: 5, scale: 'linear' } }] }), idea('First line', 'Ninety-seven winters had the lake', { kind: 'line', questions: [{ prompt: 'How does it begin?', answer: 'Ninety-seven winters had the lake', body: { kind: 'recite', before: '', line: 'Ninety-seven winters had the lake', after: '', hide: 'all' } }] })] });
    const id = r.ideas[0]!, question = (await p.call('idea', { id })).questions[0]!.id, now = Date.now(); w.clock(now); await learn(p, question, 'ninety-seven');
    for (const [n, text, ...pick] of [[2, '', 12.3456, 45.6789], [3, '', 97.531], [4, 'Ninety-seven winters had the lake']] as [number, string, ...number[]][]) expect((await p.call('answer', { question: (await p.call('idea', { id: r.ideas[n]! })).questions[0]!.id, reply: { text, ...(pick.length ? { pick } : {}) } })).outcome).toBe('right');
    w.clock(now + 3 * DAY);
    // Everything that reads, asked in every way that could be about this. Whatever is added later is looked at too.
    const reads = ((await (await a.raw('api/v2')).json()) as { operations: { name: string; writes: boolean }[] }).operations.filter((o) => !o.writes).map((o) => o.name), ways = [{}, { id }, { id: r.ideas[1] }, { id: r.topic }, { topic: r.topic }, { idea: id }, { question }, { q: 'boiling point' }];
    const look = async () => { const all: string[] = []; for (const name of reads) for (const way of ways) { const got = await a.raw('api/v2/' + name, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(way) }); if (got.ok) all.push(`${name} ${JSON.stringify(way)} ${await got.text()}`); } return all.join('\n'); };
    const full = await a.call('idea', { id }); expect(full.hidden).toContain('This is about to be asked'); expect(full.questions[1]!.body).not.toHaveProperty('right');
    // Someone who would rather read it gets its words. The answers to its questions still wait.
    const read = await a.call('idea', { id, peek: true }); expect(read.claim).toContain('ninety-seven'); expect(read.hidden).toContain('The answers to its questions are left out'); expect(JSON.stringify([read.questions, read.answers]).replaceAll('["ninety-seven","a hundred"]', '')).not.toContain('ninety-seven'); expect((await p.call('idea', { id })).questions[0]!.answer).toBe('ninety-seven');
    // The words of the choices have to be there. Which one is right does not.
    const seen = (await look()).replaceAll('["ninety-seven","a hundred"]', ''); expect(seen).not.toMatch(/ninety-seven|12\.3456|45\.6789|97\.531/i); expect(seen).toContain('"waiting":true');
    await a.call('answer', { question, reply: { text: 'ninety-seven' } }); expect(await look()).toMatch(/Water boils at ninety-seven/);
  });
  test('not even by asking early, or by looking up what it has just been given to ask', async () => {
    const now = Date.now(); w.clock(now); const p = await w.person(), a = await p.agent(), r = await p.call('write_topic', { title: 'Early', ideas: [idea('Colour of the door', 'The door is viridian.', { questions: [recall('What colour is the door?', 'viridian')] })] }), id = r.ideas[0]!, question = (await p.call('idea', { id })).questions[0]!.id;
    await learn(p, question, 'viridian'); w.clock(now + DAY); await p.call('answer', { question, reply: { text: 'viridian' } }); w.clock(now + 2 * DAY); expect((await a.call('idea', { id })).claim).toContain('viridian');
    const [asked] = (await a.call('study', { more: true })).steps; if (asked?.do !== 'ask') throw new Error('nothing was asked'); expect([asked.because, asked.idea.id]).toEqual(['early', id]);
    for (const got of [await a.call('idea', { id }), await a.call('library', {}), await a.call('topic', { id: r.topic }), await a.call('search', { q: 'door' }), await a.call('declaration', {}), await a.call('know', {})]) expect(JSON.stringify(got)).not.toContain('viridian');
    // After an attempt it is open: the lesson, and the answer to that question.
    const key = async (peek = false) => (await a.call('idea', { id, peek })).questions.find((q) => q.id === asked.question.id)!.answer, answer = (await p.call('idea', { id })).questions.find((q) => q.id === asked.question.id)!.answer; expect(answer).not.toBe(''); expect(await key(true)).toBe('');
    expect((await a.call('answer', { question: asked.question.id, reply: { text: 'green?' } })).outcome).toBe('miss'); expect((await a.call('idea', { id })).claim).toContain('viridian'); expect(await key()).toBe(answer);
    // It was a miss, so it is put again before long. From then on nobody can look it up for them, not even by saying that they want to read it first.
    const again = (await a.call('study', { more: true })).steps[0]; if (again?.do !== 'ask') throw new Error('nothing was asked'); expect([again.because, again.idea.id]).toEqual(['again', id]);
    expect((await a.call('idea', { id })).claim).toBe(''); expect(await key()).toBe(''); expect(await key(true)).toBe('');
    const peeked = await a.call('idea', { id, peek: true }); expect(JSON.stringify(peeked)).not.toContain('viridian'); expect(peeked.hidden).toContain('gave_up');
    // Whoever would rather see it than try gives up, and then it is open.
    const told = (await p.call('idea', { id })).questions.find((q) => q.id === again.question.id)!.answer; expect(told).not.toBe(''); expect((await a.call('answer', { question: again.question.id, reply: { how: 'gave_up' } })).answer).toBe(told); expect((await a.call('idea', { id })).claim).toContain('viridian');
  });
  test('nor by planning, applying or editing: what stood there is not said, only that it changed', async () => {
    const now = Date.now(); w.clock(now); const p = await w.person(), a = await p.agent(), line = (n: number, claim: string) => idea(`Line ${n}`, claim, { kind: 'line', questions: [{ prompt: `Line ${n}?`, answer: claim, body: { kind: 'recite', before: '', line: claim, after: '', hide: 'all' } }] });
    const doors = await p.call('write_topic', { title: 'Doors', ideas: [idea('The front door', 'It is viridian, like the shutters.', { questions: [{ ...recall('What colour is the front door?', 'viridian'), parts: [{ says: 'viridian', core: true }] }, { prompt: 'Which one is it?', answer: 'viridian', body: { kind: 'choose', right: 0, options: [{ text: 'viridian' }, { text: 'ochre' }, { text: 'magenta' }] } }] })] }), id = doors.ideas[0]!;
    const poem = await p.call('write_topic', { title: 'A verse', kind: 'text', ideas: [line(1, 'The viridian sea'), line(2, 'Has no need of me')] }), ask = async (i: string) => (await p.call('idea', { id: i })).questions[0]!.id, front = await ask(id);
    await learn(p, front, 'viridian'); await learn(p, await ask(poem.ideas[0]!), 'The viridian sea'); w.clock(now + 3 * DAY);
    const pulled = (await a.call('declaration', {})).markdown, all: unknown[] = [pulled], piece = (...lines: string[]) => lines.join('\n') + '\n';
    for (const markdown of [piece('# Doors', '', '- The front door', '  It was painted.'), piece('# Doors', '', `- Its new name ^${id}`, '  It was painted.'), piece('# A verse', '', `- The ochre sea ^${poem.ideas[0]}`), piece('# A verse', '', '- Has no need of me', `- Line 1 ^${poem.ideas[0]}`), pulled.replace(/^- .*\n( {2}.*\n)?/gm, '')]) all.push(await a.call('plan', { markdown }));
    // Someone else changes it after it was pulled, and it is due when the agent hands in its own words.
    await p.call('edit', { id, claim: 'It is viridian again.' }); all.push(await a.call('plan', { markdown: pulled.replace('to be asked today', 'strong').replace(/(- The front door.*\n)/, '$1  It is red.\n') }));
    all.push(await a.call('edit', { id: front, prompt: 'Is the front door viridian, or what colour?' }), await a.call('edit', { id: front, answer: 'moss' }), await a.call('edit', { id, claim: 'It has been painted ochre.' }), await a.call('apply', { markdown: piece('# Doors', '', '- The front door', '  It was painted magenta.') }));
    const said = JSON.stringify(all.map((x) => (typeof x === 'string' ? x : { ...(x as object) }))).replace('Is the front door viridian, or what colour?', ''); expect(said).not.toMatch(/viridian/i); expect(said).toMatch(/It was painted magenta/); expect(said).toMatch(/no longer fits|still has the old answer/);
    // To the person it is their own.
    expect(JSON.stringify(await p.call('plan', { markdown: piece('# A verse', '', `- The ochre sea ^${poem.ideas[0]}`) }))).toMatch(/viridian/);
  });
});

describe('the declaration', () => {
  const pull = async (p: Pick<Person, 'call'>, topic?: string) => (await p.call('declaration', topic ? { topic } : {})).markdown;
  /** Only the words: no IDs, no strengths, no line numbers. */
  const bare = (text: string) => parse(text, Date.now(), 'America/Chicago').topics.map((t) => ({ title: t.title, about: t.about ?? '', keep: t.keep ?? '90%', by: t.by ?? '', state: t.state ?? 'learning', ideas: t.ideas.map((i) => [i.section, i.title, i.claim]) }));

  // One of every kind of question, idea and lesson. Its IDs are fixed, so one person has it.
  let p: Person; beforeAll(() => { p = whole; });

  test('pulled and applied without an edit changes nothing', async () => {
    const a = await p.agent(), markdown = await pull(a); expect(await a.call('plan', { markdown })).toEqual({ say: 'Nothing to change', changes: [], problems: [] });
    expect((await a.call('apply', { markdown })).did).toEqual({ event: 0, say: 'Nothing to change' }); expect(await pull(a)).toBe(markdown);
    for (const t of (await p.call('library', {})).topics) expect((await a.call('plan', { markdown: await pull(a, t.id) })).changes).toEqual([]);
  });

  test('edited by hand, planned, applied, and taken back in one go', async () => {
    const before = await state(p), text = await pull(p);
    const thunder = (await p.call('search', { q: 'Air Exploding Outward' })).found[0]!.id, had = (await p.call('idea', { id: thunder })).memory;
    const edited = text.replace('# How Storms Work', '# Storms').replace('Say where lightning and thunder come from.', 'keep: 95%\nby: 1 March 2028\n\nSay where thunder comes from.').replace('Air Exploding Outward · strong', 'Thunder is air expanding')
      .replace(/- Sheet Lightning[^]*?\n(?=\n#)/, '- Ball lightning\n  Rare, and nobody knows why.\n- [ ] Why some lightning never lands\n').replace('- Half sunk a shattered visage lies, whose frown,', '- Half sunk, a shattered visage lies, whose frown,') .replace(/(- Half sunk.*\n)/, '$1- And wrinkled lip, and sneer of cold command,\n');
    const plan = await p.call('plan', { markdown: edited });
    expect(plan.changes.map((c) => c.say).sort()).toEqual(['Rename “How Storms Work” to “Storms”', 'Describe “How Storms Work” as “Say where thunder comes from.”', 'Keep “How Storms Work” at 95% instead of 90%', 'Know “How Storms Work” by 1 March 2028', 'Rename “Air Exploding Outward” to “Thunder is air expanding”', 'Add “Ball lightning” to “How Storms Work”', 'Have Scry write about “Why some lightning never lands” in “How Storms Work”', 'Put “Sheet Lightning” away', 'Change the line “Half sunk a shattered visage lies, whose frown,” to “Half sunk, a shattered visage lies, whose frown,”', 'Add “And wrinkled lip, and sneer of cold command,” to “Ozymandias”'].sort());
    expect(await state(p)).toEqual(before);
    const done = await p.call('apply', { markdown: edited }); expect(done.say).toContain('3 new'); await w.settled();
    const after = await state(p), storms = after.find((t) => t.title === 'Storms')!; expect(storms).toMatchObject({ keep: 0.95, about: 'Say where thunder comes from.' });
    expect(storms.ideas.find((i) => i.title === 'Sheet Lightning')!.away).toBe(true); expect((await p.call('idea', { id: thunder })).memory).toEqual(had);
    // A line that changed is asked for as it is now, and the next one is led in by it.
    const lines = after.find((t) => t.title === 'Ozymandias')!.ideas; expect(lines.at(-1)!.claim).toBe('And wrinkled lip, and sneer of cold command,');
    const last = (await p.call('search', { q: 'wrinkled lip' })).found[0]!.id, ask = (await p.call('idea', { id: last })).questions; expect(ask.map((q) => q.body)).toEqual(['some', 'most', 'all'].map((hide) => ({ kind: 'recite', before: 'Half sunk, a shattered visage lies, whose frown,', line: 'And wrinkled lip, and sneer of cold command,', after: '', hide })));
    expect((await p.call('plan', { markdown: edited })).changes).toEqual([]);
    await p.call('undo', { event: done.did.event }); expect(await state(p)).toEqual(before);
    expect((await p.call('undo', { event: done.did.event })).did.say).toBe('Already undone');
  });

  test('someone else’s change since the pull is noticed, not overwritten', async () => {
    const p = await w.person(), a = await p.agent(), r = await p.call('write_topic', { title: 'Shared', ideas: [idea('Left', 'On the left.'), idea('Right', 'On the right.')] }), text = await pull(p);
    await a.call('edit', { id: r.ideas[0]!, claim: 'To the west.' }); await a.call('write_idea', { topic: r.topic, ...idea('Middle', 'In between.') });
    const done = await p.call('apply', { markdown: text.replace('On the left.', 'Leftmost.').replace('On the right.', 'Rightmost.') });
    expect(done.problems.map((x) => x.say)).toEqual(['The sentence “Left” was changed since this was pulled. It says “To the west.” now, and was left so.']);
    expect((await state(p))[0]!.ideas.map((i) => i.claim)).toEqual(['To the west.', 'Rightmost.', 'In between.']);
  });

  test('a mistake stops all of it, and most of a library is not put away by accident', async () => {
    const p = await w.person(); await p.call('write_topic', { title: 'Many', ideas: Array.from({ length: 30 }, (_, n) => idea('Number ' + n, `It is ${n}.`)) }); const text = await pull(p), before = await state(p);
    await expect(p.call('apply', { markdown: text.replace('# Many', '# Many more').replace(/\^i_\w+/, '^i_nothing000') })).rejects.toMatchObject({ code: 'bad_input', message: expect.stringContaining('There is no idea i_nothing000') });
    const cut = text.replace(/- Number 5 [^]*(?=\n<!--)/, ''); await expect(p.call('apply', { markdown: cut })).rejects.toMatchObject({ code: 'clash', message: expect.stringContaining('put away 25 of 30 ideas') });
    expect(await state(p)).toEqual(before);
    await p.call('apply', { markdown: cut, sure: true }); expect((await p.call('library', {})).topics[0]!.ideas.length).toBe(5);
    await p.call('apply', { markdown: text }); expect((await p.call('library', {})).topics[0]!.ideas.length).toBe(5);        // an old copy brings nothing back by itself
    await p.call('apply', { markdown: '# Many\n\n- Number 7\n' }); expect((await p.call('library', {})).topics[0]!.ideas.map((i) => i.title)).toContain('Number 7');
  });

  test('a new topic by name is written by Scry, once', async () => {
    const p = await w.person(), text = '# How bread rises\nkeep: 95%\n\n- [ ] Why yeast needs warmth\n';
    const done = await p.call('apply', { markdown: text }); expect(done.changes.map((c) => c.do)).toEqual(['make']);
    expect(await p.call('plan', { markdown: text })).toMatchObject({ changes: [] });
    await w.settled(); expect((await p.call('library', {})).topics.map((t) => [t.keep, t.state !== 'making'])).toEqual([[0.95, true]]);
    await p.call('undo', { event: done.did.event }); expect((await p.call('library', {})).topics).toEqual([]);
  });

  test('whatever is edited, applying makes the document true, twice changes nothing, and undo puts it all back', async () => {
    let seed = 11; const next = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; }, upTo = (n: number) => Math.floor(next() * n), WORDS = 'storm ice - # charge keep: air 1. heat · strong sound “cloud” tall \\ quiet river stone'.split(' '), words = () => Array.from({ length: 2 + upTo(4) }, () => WORDS[upTo(WORDS.length)]).join(' ') + ' ' + upTo(1e6);
    for (let round = 0; round < 25; round++) {
      const p = await w.person();
      // Straight into the database: thirty libraries need no pictures.
      for (let t = 0; t < 1 + upTo(3); t++) { const topic = `t_r${round}x${t}`; await w.db.batch([w.db.prepare('INSERT INTO topic(id,owner,title,about,position,created_at,updated_at) VALUES(?,?,?,?,?,1,1)').bind(topic, p.id, words(), next() < 0.5 ? words() : '', t), ...Array.from({ length: 1 + upTo(7) }, (_, n) => w.db.prepare('INSERT INTO idea(id,owner,topic,title,claim,section,position,created_at,updated_at) VALUES(?,?,?,?,?,?,?,1,1)').bind(`i_r${round}x${t}x${n}`, p.id, topic, words(), words(), n > 2 && next() < 0.6 ? 'Later' : '', n))]); }
      const text = await pull(p), before = await state(p), blocks = text.split('\n').reduce<string[][]>((all, l) => { if (/^(#|- |<!--)/.test(l)) all.push([l]); else all.at(-1)!.push(l); return all; }, []);
      for (let k = 0; k < 1 + upTo(5); k++) {
        const ideas = blocks.flatMap((b, n) => (b[0]!.startsWith('- ') ? [n] : [])), at = ideas[upTo(ideas.length)]; if (at === undefined) break; const b = blocks[at]!;
        const what = upTo(6), id = / \^i_\w+$/.exec(b[0]!)?.[0] ?? '';
        if (what === 0) b[0] = '- Renamed ' + upTo(1e6) + id;
        if (what === 1 && b[1]?.startsWith('  ')) b[1] = '  Now it says ' + upTo(1e6);
        if (what === 2) { const [x] = blocks.splice(at, 1), to = 1 + upTo(blocks.length - 2); blocks.splice(to, 0, x!.filter(Boolean)); }
        if (what === 3) blocks.splice(at, 1);
        if (what === 4) blocks.splice(at, 0, ['- Brand new ' + upTo(1e6), '  With a sentence ' + upTo(1e6)]);
        if (what === 5) blocks.splice(at, 0, ['## Part ' + upTo(3)]);
      }
      const edited = blocks.map((b) => (b[0]!.startsWith('<!--') || b[0]!.startsWith('#') ? '\n' : '') + b.join('\n')).join('\n'), plan = await p.call('plan', { markdown: edited }), done = await p.call('apply', { markdown: edited, sure: true });
      expect(plan.problems, edited).toEqual([]); expect(done.changes.map((c) => c.say)).toEqual(plan.changes.map((c) => c.say));
      expect(bare(await pull(p)), `${text}\n=====\n${edited}\n=====\n${plan.changes.map((c) => c.say).join('\n')}`).toEqual(bare(edited));
      expect((await p.call('plan', { markdown: edited })).changes, edited).toEqual([]);
      if (done.did.event) { await p.call('undo', { event: done.did.event }); expect(await state(p)).toEqual(before); expect(bare(await pull(p))).toEqual(bare(text)); }
    }
  }, 60_000);
});

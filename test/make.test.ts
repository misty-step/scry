/** From a few words, a link or a file to something worth learning: every road, as the person who asked would find it. */
import { strToU8, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { ROUTES } from '../src/server/models/routes.ts';
import type { Env } from '../src/server/env.ts';
import { rescue, runJob } from '../src/server/make/jobs.ts';
import { encode } from '../src/server/make/png.ts';
import type { Body, IdeaCard, Question } from '../src/shared/types.ts';
import { SAID } from '../src/server/make/cut.ts';
import { MICHAEL } from './make/public-texts.ts';
import { chat, members, web } from './make/stand-in.ts';
import { world, type Person, type World } from './world.ts';

let w: World, you: Person;
/** Whole topics are made here, by several jobs at once: quick on a quiet machine, slow on a busy one. */
const LONG = 60_000; vi.setConfig({ testTimeout: LONG });
beforeAll(async () => { w = await world(); you = await w.person(); }, 60_000);
afterAll(() => w.stop());

type Of<K extends Body['kind']> = Extract<Body, { kind: K }>;
const topic = (id: string, who = you) => who.call('topic', { id });
const make = async (wish: string, more: { files?: string[]; topic?: string } = {}, who = you) => { const { topic: id } = await who.call('add', { wish, start: !more.topic, ...more }); await w.settled(LONG); return topic(id, who); };
const questions = async (idea: string, who = you): Promise<Question[]> => (await w.db.prepare(`SELECT * FROM question WHERE idea=? AND owner=? AND deleted_at=0 AND state='ready' ORDER BY rung, created_at`).bind(idea, who.id).all<Record<string, string>>()).results.map((r) => ({ ...r, body: JSON.parse(r.body!) as Body, parts: JSON.parse(r.parts!) as Question['parts'], media: r.media ? (JSON.parse(r.media) as Question['media']) : undefined }) as unknown as Question);
const cites = (id: string) => w.db.prepare('SELECT i.title, i.claim, c.quote, c.place, s.kind, s.title "from", s.author, s.url, s.text FROM cite c JOIN idea i ON i.id=c.idea JOIN source s ON s.id=c.source WHERE i.topic=? AND i.deleted_at=0 ORDER BY i.position').bind(id).all<Record<'title' | 'claim' | 'quote' | 'place' | 'kind' | 'from' | 'author' | 'url' | 'text', string>>().then((r) => r.results);
const upload = async (bytes: Uint8Array | string, type: string, name: string, who = you) => ((await (await who.raw('api/v2/files?name=' + encodeURIComponent(name), { method: 'POST', headers: { 'content-type': type }, body: bytes as BodyInit })).json()) as { id: string }).id;
const flat = (s: string) => s.replace(/\s+/g, ' ');
/** Which of its answers a model is being asked for. */
const shape = (body: Record<string, unknown>) => (body.response_format as { json_schema?: { name: string } } | undefined)?.json_schema?.name;

describe('a few words', () => {
  test('a question becomes ideas in order, each with a lesson, a question on every rung and a picture', async () => {
    const t = await make('why is the sky blue');
    expect(t).toMatchObject({ title: 'Why the sky is blue', state: 'learning', note: '', making: null, kind: 'subject' }); expect(t.ideas.map((i) => i.title)).toEqual(['Sunlight holds every colour', 'Air scatters blue most', 'Why it is not violet', 'Sunsets are red']); expect(t.ideas.every((i) => i.picture)).toBe(true);
    for (const i of t.ideas) expect((await questions(i.id)).map((q) => q.rung)).toEqual([1, 2, 3, 4, 5]);
    expect((await questions(t.ideas[1]!.id)).find((q) => q.rung === 3)).toMatchObject({ body: { kind: 'estimate', value: 4, unit: 'times' }, answer: '4 times' });
    expect((await questions(t.ideas[3]!.id)).find((q) => q.rung === 2)?.body.kind).toBe('order');
  });
  test('what was written from memory gets sources afterwards, quoted word for word', async () => {
    const t = (await you.call('library', {})).topics.find((x) => x.title === 'Why the sky is blue')!, found = await cites(t.id);
    expect(found.length).toBeGreaterThanOrEqual(3); for (const c of found) { expect(c.quote.length).toBeGreaterThan(20); expect(flat(c.text)).toContain(flat(c.quote)); expect(c.url).toMatch(/^https:\/\/example\.org\//); }
  });
  test('a claim that no page settles stays without a source, and is never given one that says something else', async () => {
    const page = flat(web('https://example.org/why-the-sky-is-blue')!.body.replace(/<[^>]+>/g, ' ')), sentence = (start: string) => new RegExp(`${start}[^.]*\\.`).exec(page)![0]; let asked = 0;
    w.models.chat = (body) => (shape(body) !== 'find' ? undefined : { found: asked++ ? [] : [{ claim: 1, page: 1, quote: sentence('White sunlight'), verdict: 'supports' }, { claim: 3, page: 1, quote: sentence('Violet is'), verdict: 'supports' }, { claim: 4, page: 1, quote: sentence('White sunlight'), verdict: 'supports' }] });
    w.models.decide = (id) => (id === 'pair_2' ? 'no' : undefined);
    const t = await make('why is the sky blue'); w.models.chat = () => undefined; w.models.decide = () => undefined;
    expect((await cites(t.id)).map((c) => [c.title, c.quote.split(' ')[0]])).toEqual([['Sunlight holds every colour', 'White'], ['Why it is not violet', 'Violet']]);
  });
  test('something nobody could learn from says so, and what to try', async () => {
    const t = await make('asdf'); expect(t).toMatchObject({ state: 'failed', ideas: [], making: null }); expect(t.note).toMatch(/could not tell what “asdf” is about.*Try /);
    expect((await make('???')).note).toMatch(/could not tell/);
  });
  test('something the models will not write about ends the same way, briefly', async () => {
    w.models.chat = (body) => (shape(body) === 'outline' ? '' : undefined); w.models.decide = (id) => (id === 'what' ? 'subject' : undefined);
    const t = await make('something nobody should be taught'); w.models.chat = () => undefined; w.models.decide = () => undefined; expect(t).toMatchObject({ state: 'failed', making: null }); expect(t.note.length).toBeLessThan(200);
  });
});

describe('a set', () => {
  test('has every member, in order, asked both ways by code from its own neighbours', async () => {
    const t = await make('capitals of South America'), names = members('capitals').members as { a: string; b: string }[]; expect(t).toMatchObject({ kind: 'set', state: 'learning' }); expect(t.ideas.map((i) => i.title)).toEqual(names.map((m) => m.b)); expect(t.ideas[0]!.claim).toBe('Buenos Aires is the capital of Argentina.');
    for (const [n, i] of t.ideas.entries()) {
      const all = await questions(i.id), [first] = all, forward = all.find((q) => q.rung === 3)!, back = all.find((q) => q.rung === 4)!; expect(first!.body.kind).toBe('choose');
      const { options, right } = first!.body as Of<'choose'>; expect(options[right]!.text).toBe(names[n]!.b); expect(new Set(options.map((o) => o.text)).size).toBe(3); expect(options.every((o) => names.some((m) => m.b === o.text))).toBe(true);
      expect(forward).toMatchObject({ prompt: `What is the capital of ${names[n]!.a}?`, answer: names[n]!.b }); expect(back).toMatchObject({ answer: names[n]!.a });
    }
    expect(w.models.calls.some((c) => JSON.stringify(c.body).includes('"name":"write"') && JSON.stringify(c.body).includes('Quito'))).toBe(false);
  });
  test('whose answers begin with what is asked is never asked in a way that gives them away, and is soon spelled with', async () => {
    const t = await make('NATO phonetic alphabet'), names = members('nato').members as { a: string; b: string }[], order = new Map(t.ideas.map((i, n) => [i.id, n])); expect(t.ideas.map((i) => i.title).join('')).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ'); expect(t.ideas[0]).toMatchObject({ glyph: 'A', kind: 'symbol', claim: 'A is Alfa.' });
    let words = 0;
    for (const [n, i] of t.ideas.entries()) {
      const all = await questions(i.id), { a, b } = names[n]!; expect(all.some((q) => q.answer === a)).toBe(false); expect(all.find((q) => q.rung === 3)).toMatchObject({ prompt: `What is the NATO word for ${a}?`, answer: b });
      const { options, right } = all.find((q) => q.body.kind === 'choose')!.body as Of<'choose'>; expect(options).toHaveLength(3); expect(options[right]!.text).toBe(b); expect(options.every((o) => o.text.startsWith(a))).toBe(true);
      for (const q of all) if (q.body.kind === 'spell') { words++; expect(q.body.units.every((u) => order.get(u.idea)! <= n)).toBe(true); expect(q.body.units.some((u) => u.idea === i.id)).toBe(true); }
    }
    expect(words).toBeGreaterThan(15); expect((await questions(t.ideas[0]!.id)).find((q) => q.rung === 3)!.body).toMatchObject({ accept: ['Alfa', 'Alpha'] });
  });
  test('of places is asked on the map', async () => {
    const t = await make('capitals of South America'), lima = t.ideas.find((i) => i.title === 'Lima')!, q = (await questions(lima.id)).find((x) => x.body.kind === 'place')!;
    expect(q).toMatchObject({ prompt: 'Where is Lima?', body: { on: 'world', at: [-77, -12], shape: 'Peru' } }); expect((q.body as Of<'place'>).within).toBeGreaterThanOrEqual(150);
  });
  test('of words in another language can be heard, and is written in the language of the asker', async () => {
    const t = await make('aprender los días de la semana en japonés'), all = await questions(t.ideas[0]!.id);
    expect(t.title).toBe('Los días en japonés'); expect(t.ideas[0]!.claim).toBe('Lunes se dice getsuyōbi (月曜日).'); const heard = all.find((q) => q.media)!; expect(heard.media).toMatchObject({ kind: 'audio', src: 'say:月曜日' }); expect(heard.prompt).not.toMatch(/getsu|月/); expect(heard.answer).toBe('lunes');
    expect((await questions(t.ideas[2]!.id)).some((q) => q.prompt === '¿Qué día viene después de kayōbi?')).toBe(true);
    expect((await questions(t.ideas[3]!.id)).find((q) => q.body.kind === 'order')).toMatchObject({ body: { items: ['getsuyōbi', 'kayōbi', 'suiyōbi', 'mokuyōbi'] }, why: 'Lunes, martes, miércoles, jueves' });
  });
});

describe('a list of their own', () => {
  const NUMBERS = 'uno dos tres cuatro cinco seis siete ocho nueve diez'.split(' '), words = (n: number) => Array.from({ length: n }, (_, i) => `la palabra ${NUMBERS[i % 10]} ${NUMBERS[Math.floor(i / 10) % 10]} ${i}\tthe word number ${i}`);
  test('every line becomes an idea, asked both ways, and shows the line it is from', async () => {
    const lines = words(40), calls = w.models.calls.length, t = await make(lines.join('\n')); expect(t).toMatchObject({ kind: 'set', state: 'learning', title: 'Words of your own', note: '' }); expect(t.ideas).toHaveLength(40);
    expect((await cites(t.id)).map((c) => flat(c.quote))).toEqual(lines.map(flat)); expect((await questions(t.ideas[7]!.id)).map((q) => q.prompt)).toEqual(expect.arrayContaining(['How do you say “the word number 7”?', `What does “${lines[7]!.split('\t')[0]}” mean?`]));
    // Nothing has to be looked up or decided about it.
    expect(w.models.calls.slice(calls).filter((c) => c.path === '/alpha/decisions' || c.path.startsWith('/web'))).toEqual([]);
  });
  test('the same from a file; past what one topic takes it says so', async () => {
    const t = await make('For my trip', { files: [await upload(words(170).join('\n'), 'text/plain', 'viaje.txt')] }); expect(t).toMatchObject({ kind: 'set', note: 'This is the first 150 of your 170 lines, which is as many as one topic takes.' }); expect(t.ideas).toHaveLength(150);
  });
  test('added to a topic they have: an idea for every line there too, however short', async () => {
    const t = await make('kites'), lines = NUMBERS.flatMap((n, i) => [`${n}\t${i + 1}`, `${n} mil\t${i + 1}000`]); w.models.chat = (body) => (shape(body) === 'outline' ? { title: '', about: '', kind: 'set', ideas: lines.map((l) => ({ title: l.split('\t')[0], claim: `${l.replace('\t', ' is ')}.`, kind: 'word', scene: '', needs: [], like: [], section: '', source: 1, quote: l })) } : undefined);
    const more = await make(lines.join('\n'), { topic: t.id }); w.models.chat = () => undefined; expect(more.title).toBe(t.title); expect(more.ideas.slice(t.ideas.length).map((i) => i.title)).toEqual(lines.map((l) => l.split('\t')[0]));
  });
  test('only words, without what they mean: each still becomes an idea', async () => {
    w.models.decide = (id) => (id === 'how' ? 'material' : undefined); const t = await make(Array.from({ length: 70 }, (_, i) => `obdurate ${i}`).join('\n')); w.models.decide = () => undefined; expect(t.kind).toBe('set'); expect(t.ideas).toHaveLength(70);
  });
});

describe('words to know by heart', () => {
  test('named but not given: fetched, cited, and never retyped', async () => {
    const t = await make('Ozymandias'), poem = (web('https://example.org/ozymandias')!.body.match(/<p>([\s\S]*?)<\/p>/)![1]!).split(/<br>\n/);
    expect(t).toMatchObject({ kind: 'text', title: 'Ozymandias', state: 'learning' }); expect(t.about).toContain('Shelley'); expect(t.ideas.map((i) => i.claim)).toEqual(poem); expect(t.ideas[0]).toMatchObject({ title: 'Line 1', glyph: '1', kind: 'line' });
    const from = await cites(t.id); expect(from).toHaveLength(14); expect(from[0]).toMatchObject({ kind: 'web', url: 'https://example.org/ozymandias', quote: poem[0] });
    const one = await questions(t.ideas[0]!.id), last = await questions(t.ideas[13]!.id), four = await questions(t.ideas[3]!.id);
    expect(one.map((q) => (q.body as Of<'recite'>).hide)).toEqual(['some', 'most', 'all']); expect(one[0]!.prompt).toBe('How does it begin?'); expect((four[0]!.body as Of<'recite'>).before).toBe(poem[2]);
    const stretch = four.find((q) => q.rung === 4)!; expect((stretch.body as Of<'recite'>).line).toBe(poem.slice(0, 4).join('\n')); expect(stretch.parts.map((p) => p.idea)).toEqual(t.ideas.slice(0, 4).map((i) => i.id)); expect(stretch.idea ?? t.ideas[3]!.id).toBe(t.ideas[3]!.id);
    const whole = last.find((q) => q.rung === 5)!; expect((whole.body as Of<'recite'>).line).toBe(poem.join('\n')); expect(whole.parts).toHaveLength(14); expect(whole.parts.every((p) => p.core)).toBe(true);
  });
  test('given: kept to the letter, stanza by stanza, with a note on what it means', async () => {
    const poem = 'The Eagle\n\nHe clasps the crag with crooked hands;\nClose to the sun in lonely lands,\nRing’d with the azure world, he stands.\n\nThe wrinkled sea beneath him crawls;\nHe watches from his mountain walls,\nAnd like a thunderbolt he falls.', t = await make(poem);
    expect(t).toMatchObject({ kind: 'text', title: 'The Eagle' }); expect(t.ideas.map((i) => i.claim).join('\n')).toBe(poem.split('\n').slice(2).filter(Boolean).join('\n')); expect(t.ideas.map((i) => i.section)).toEqual(['I', 'I', 'I', 'II', 'II', 'II']);
    const idea = await you.call('idea', { id: t.ideas[0]!.id }); expect(idea.text.split('\n\n')[0]).toBe(t.ideas[0]!.claim); expect(idea.text.split('\n\n').length).toBe(2);
    // Where it was copied from is not a line of it, and need not open.
    const from = await make(`${poem}\n\nhttps://gone.example.net/eagle`); expect(from).toMatchObject({ kind: 'text', state: 'learning' }); expect(from.ideas.map((i) => i.claim)).toEqual(t.ideas.map((i) => i.claim));
    expect((await cites(t.id))[0]).toMatchObject({ kind: 'text', text: poem }); expect((await questions(t.ideas[5]!.id)).filter((q) => q.rung >= 4).map((q) => (q.body as Of<'recite'>).line.split('\n').length)).toEqual([3, 6]);
  });
  test('written out after a few words of their own: those very words, not a version from somewhere else', async () => {
    const calls = w.models.calls.length, t = await make(`Help me learn this prayer by heart\n\n${MICHAEL}`); expect(t).toMatchObject({ kind: 'text', state: expect.stringMatching(/learning|queued/) }); expect(t.ideas.map((i) => i.claim).join(' ')).toBe(MICHAEL); expect(t.ideas[0]!.claim).toBe('St. Michael the Archangel, defend us in battle.');
    expect(w.models.calls.slice(calls).some((c) => JSON.stringify(c.body).includes('web_search'))).toBe(false); expect((await cites(t.id))[0]).toMatchObject({ kind: 'text' });
  });
  test.each(['Help me learn this: ', 'Memorize this prayer: ', 'Can you help me learn St. Michael’s prayer word for word? '])('written out on the same line as %s', async (lead) => {
    const from = w.models.calls.length, t = await make(lead + MICHAEL); expect(t.ideas.map((i) => i.claim).join(' ')).toBe(MICHAEL); expect(t.ideas[0]!.claim).toBe('St. Michael the Archangel, defend us in battle.');
    expect(JSON.stringify(w.models.calls.slice(from).filter((c) => shape(c.body) === 'cut').map((c) => c.body))).not.toContain(lead.trim());
  });
  test('what a model proposes is where the lines end, and a wrong word in it changes nothing', async () => {
    const speech = 'We came here to work, and we will work until it is done.\n\nNobody asked us to come, and nobody will ask us to stay.\n\nWe stay all the same.'; w.models.decide = (id) => (id === 'what' ? 'heart' : id === 'how' ? 'heart' : undefined);
    w.models.chat = (body) => (shape(body) === 'pick' ? { page: 1, from: 1, to: 5, begins: '', ends: '', skip: [], verse: false, title: 'A speech', author: '', about: '', free: true, phrases: SAID } : shape(body) === 'cut' ? { paragraphs: [{ n: 1, lines: ['We came here to work,', 'and we will work until it is done.'] }, { n: 2, lines: ['Nobody asked us to arrive,', 'and nobody will ask us to stay.'] }] } : undefined);
    const t = await make(speech); w.models.decide = () => undefined; w.models.chat = () => undefined; expect(t.ideas.map((i) => i.claim)).toEqual(['We came here to work,', 'and we will work until it is done.', 'Nobody asked us to come, and nobody will ask us to stay.', 'We stay all the same.']); expect(t.ideas.map((i) => i.section)).toEqual(['I', 'I', 'II', 'III']);
  });
  test('prose is cut where someone would breathe, and joins again to exactly what was given', async () => {
    const oath = 'I will tell the truth.\nI will not leave out what matters,\nand I will say so when I am not sure.\nI will keep what I am told.', t = await make(oath); expect(t.kind).toBe('text'); expect(flat(t.ideas.map((i) => i.claim).join(' '))).toBe(flat(oath));
  });
});

describe('material', () => {
  test('a link: its ideas come from what it says, and each quotes it', async () => {
    const t = await make('https://example.org/tides'), all = await cites(t.id); expect(t.state).toBe('learning'); expect(all.length).toBe(t.ideas.length); expect(all[0]).toMatchObject({ kind: 'web', from: 'Tides', author: 'E. Harbour', url: 'https://example.org/tides' });
    for (const c of all) expect(flat(c.text)).toContain(flat(c.quote)); expect(all.at(-1)!.place).toBe('Why some are higher');
    const sent = w.models.calls.filter((c) => JSON.stringify(c.body).includes('"name":"write"')).at(-1)!; expect(JSON.stringify(sent.body)).toContain('the_source_says');
  });
  test('a sentence that only shares the words of a claim is not given as its source, and the idea is left out', async () => {
    const wrong = { title: 'One tide a day', claim: 'Most shores have one high tide and one low tide in a little over a day, never two.', quote: 'Most shores have only one high tide and one low tide in a little over a day.' }, near = { title: 'The near side', claim: 'The sea rises on the side of the Earth that faces the Moon.', quote: 'The Moon pulls hardest on the side of the Earth facing it, and the sea there rises towards it.' };
    const asked: Record<string, unknown>[] = []; w.models.chat = (body) => { if (shape(body) !== 'outline') return undefined; const made = chat(body) as { ideas: object[] }; Object.assign(made.ideas[1]!, near); Object.assign(made.ideas[2]!, wrong); return made; };
    w.models.decide = (id, _, state) => { if (id !== 'pair_0') return undefined; const pair = state.pair_0 as { claim: string; quote: string }; asked.push(pair); return pair.claim === wrong.claim ? 'no' : 'yes'; };
    const t = await make('https://example.org/tides'), all = await cites(t.id); w.models.chat = () => undefined; w.models.decide = () => undefined;
    expect(t.ideas.map((i) => i.title)).not.toContain(wrong.title); expect(all.find((c) => c.title === near.title)?.quote).toBe('The Moon pulls hardest on the side of the Earth that faces it, and the sea there rises towards it.');
    // What was copied exactly needs no second look.
    expect(asked.map((p) => p.claim).sort()).toEqual([wrong.claim, near.claim].sort());
  });
  test('when nobody can say whether it shows the claim, the idea stays and goes without a source', async () => {
    const quote = 'The Moon pulls hardest on the side of the Earth facing it, and the sea there rises towards it.'; w.models.chat = (body) => { if (shape(body) === 'find') return { found: [] }; if (shape(body) !== 'outline') return undefined; const made = chat(body) as { ideas: object[] }; Object.assign(made.ideas[1]!, { title: 'The near side', quote }); return made; };
    w.models.slow = () => (JSON.stringify(w.models.calls.at(-1)!.body).includes('pair_0') ? 7000 : 0);
    const t = await make('https://example.org/tides'), all = await cites(t.id); w.models.chat = () => undefined; w.models.slow = () => 0; expect(t.ideas.map((i) => i.title)).toContain('The near side'); expect(all.map((c) => c.title)).not.toContain('The near side'); expect(all).toHaveLength(t.ideas.length - 1);
  });
  test('a lesson an agent wrote is kept as it is, and nobody is asked to copy it out', async () => {
    const text = 'A kettle on the stove hums before it boils. Small bubbles form at the hot bottom, rise into cooler water and collapse, and each collapse is a tiny click. Together they make the hum. It stops when all the water is hot enough for bubbles to live.', from = w.models.calls.length;
    const { topic: id } = await you.call('write_topic', { title: 'Kettles', ideas: [{ title: 'Why a kettle hums', claim: 'A kettle hums because small bubbles collapse in cooler water.', text }] }); await w.settled(LONG);
    const said = w.models.calls.slice(from).filter((c) => shape(c.body) === 'write').map((c) => JSON.parse((c.body.messages as { content: string }[]).at(-1)!.content) as { now: string }); expect(said).toHaveLength(1); expect(said[0]!.now).toMatch(/leave "text" empty/); expect(said[0]!.now).not.toMatch(/unchanged/);
    const i = (await topic(id)).ideas[0]!; expect(await w.db.prepare('SELECT text FROM idea WHERE id=?').bind(i.id).first('text')).toBe(text); expect(await w.db.prepare('SELECT why FROM idea WHERE id=?').bind(i.id).first('why')).not.toBe(''); expect((await questions(i.id)).length).toBeGreaterThan(2);
  });
  // Compare the requests themselves, including the second pass over scans.
  const checkReader = (from: number, name: string, count = 1) => {
    const requests = w.models.calls.slice(from).filter((c) => shape(c.body) === name);
    expect(requests).toHaveLength(count);
    for (const { body } of requests) expect(body).toMatchObject({ model: ROUTES.read.model, provider: { data_collection: 'deny', zdr: true } });
    return requests[0]!.body;
  };
  test('a PDF: read once, cited by page', async () => {
    const from = w.models.calls.length;
    const t = await make('', { files: [await upload('%PDF-1.4 pretend', 'application/pdf', 'tides_and_harbours.pdf')] }), all = await cites(t.id); expect(all.length).toBeGreaterThan(3); expect(all[0]).toMatchObject({ kind: 'pdf', from: 'Two tides a day', author: 'E. Harbour', place: 'page 1' }); expect(all.at(-1)!.place).toBe('page 2');
    checkReader(from, 'named');
  });
  test('is asked for as many ideas as it holds: by its length, or by the questions it asks itself', async () => {
    const count = () => Number(/About (\d+) ideas suit/.exec(JSON.stringify(w.models.calls.filter((c) => shape(c.body) === 'outline').at(-1)!.body))![1]), qa = Array.from({ length: 12 }, (_, i) => `Q${i + 1}: What does the harbour master do on day ${i + 1} when the tide is late and the boats are waiting?\nA: He rings the bell and waits for it.`).join('\n\n');
    await make('https://example.org/tides'); expect(count()).toBe(4); await make(qa); expect(count()).toBe(12);
  });
  test('a file reaches the model byte for byte, however often it has to be sent; one too large for that says so', async () => {
    const pdf = (size: number) => { const b = Uint8Array.from({ length: size }, (_, i) => (i * 31 + (i >> 8)) % 256); b.set(strToU8('%PDF-1.4 ')); return b; }, given = pdf(100_001), from = w.models.calls.length;
    w.models.fail = { status: 503, times: 1 }; expect((await make('', { files: [await upload(given, 'application/pdf', 'a.pdf')] })).state).toBe('learning');
    const sent = w.models.calls.slice(from).flatMap((c) => /"file_data":"data:application\/pdf;base64,([^"]+)"/.exec(JSON.stringify(c.body))?.[1] ?? []); expect(sent).toHaveLength(2); for (const s of sent) expect(Buffer.from(s, 'base64').equals(given)).toBe(true);
    const large = await make('', { files: [await upload(pdf(20_600_000), 'application/pdf', 'b.pdf')] }); expect(large).toMatchObject({ state: 'failed', note: 'That PDF is 21 MB, too large to read in one go. Send the chapters you want to learn.' });
  });
  test('a PDF that is only pictures of pages is read too, and cited by page just the same', async () => {
    const from = w.models.calls.length;
    const t = await make('', { files: [await upload('%PDF-1.4 a scan', 'application/pdf', 'scan0004.pdf')] }), all = await cites(t.id); expect(all.length).toBeGreaterThan(3); expect(all[0]).toMatchObject({ kind: 'pdf', from: 'Two tides a day', place: 'page 1' }); expect(all.at(-1)!.place).toBe('page 2'); expect(all[0]!.text).not.toMatch(/^# /m);
    checkReader(from, 'named', 2);
  });
  test('a recording: each idea knows its minute, and can be heard again there', async () => {
    const from = w.models.calls.length;
    const t = await make('', { files: [await upload(new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0, ...Array<number>(400).fill(7)]), 'audio/mpeg', 'harbour talk.mp3')] }), all = await cites(t.id); expect(all[0]).toMatchObject({ kind: 'audio' }); expect(all.map((c) => c.place).every((p) => /^\d+:\d\d$/.test(p))).toBe(true);
    checkReader(from, 'recording');
  });
  test('a video: the seconds that explain each idea can be watched again', async () => {
    const from = w.models.calls.length;
    const t = await make('https://www.youtube.com/watch?v=abcdefghijk'); expect(t.ideas.length).toBeGreaterThan(3);
    const clips = (await w.db.prepare(`SELECT l.body FROM lesson l JOIN idea i ON i.id=l.idea WHERE i.topic=? AND l.kind='clip' ORDER BY i.position`).bind(t.id).all<{ body: string }>()).results.map((l) => JSON.parse(l.body) as { url: string; from: number; to: number }); expect(clips).toHaveLength(t.ideas.length);
    for (const c of clips) { expect(c.url).toBe('https://www.youtube.com/watch?v=abcdefghijk'); expect(c.to - c.from).toBeGreaterThanOrEqual(20); }
    expect(checkReader(from, 'recording').provider).toMatchObject({ only: ['google-ai-studio'] });
  });
  test('a long video uses the same reader with room for a longer transcript', async () => {
    const from = w.models.calls.length;
    const t = await make('https://www.youtube.com/watch?v=longharbour');
    expect(t.ideas.length).toBeGreaterThan(3);
    expect(checkReader(from, 'recording').max_tokens).toBeGreaterThan(ROUTES.read.max);
  });
  test('a long recording waits when its estimate exceeds the remaining allowance', async () => {
    const p = await w.person(), from = w.models.calls.length;
    await w.db.prepare('UPDATE subscriptions SET period_used_micros=allowance_micros-300000 WHERE user_id=?').bind(p.id).run();
    const t = await make('https://www.youtube.com/watch?v=longharbour', {}, p);
    expect(t.state).toBe('failed');
    expect(t.note).toMatch(/allowance/i);
    expect(w.models.calls.slice(from).some((c) => shape(c.body) === 'recording')).toBe(false);
  });
  test('a photo of a labelled diagram: one idea a label, found on a copy with the labels covered', async () => {
    const from = w.models.calls.length;
    const photo = await encode({ width: 200, height: 200, data: new Uint8Array(200 * 200 * 4).fill(240) }), file = await upload(photo, 'image/png', 'IMG_0001.png'), t = await make('', { files: [file] });
    expect(t.ideas.map((i) => i.title)).toEqual(['Nucleus', 'Cell wall', 'Vacuole', 'Chloroplast']);
    const q = (await questions(t.ideas[0]!.id)).find((x) => x.body.kind === 'place')!, body = q.body as Of<'place'>; expect(q.prompt).toBe('Where is the nucleus?'); expect(body.at).toEqual([0.32, 0.38]); expect(body.on).toMatch(/^f_/); expect(body.on).not.toBe(file);
    const seen = await you.raw('media/file/' + body.on), svg = await seen.text(); expect(seen.headers.get('content-type')).toBe('image/svg+xml'); expect(seen.headers.get('content-security-policy')).toMatch(/default-src 'none'.*sandbox/); expect(svg.match(/<rect /g)).toHaveLength(4); expect(svg).not.toMatch(/<script|Nucleus/);
    checkReader(from, 'photo');
  });
  test('a long paste is read as material, and what it does not say is left out', async () => {
    const text = (web('https://example.org/x')!.body.replace(/<[^>]+>/g, ' ') + ' ').replace(/\s+/g, ' ').repeat(3), t = await make(text); expect(t.kind).toBe('subject'); expect((await cites(t.id))[0]).toMatchObject({ kind: 'text' });
  });
  test('an address in the middle of a long text is part of the text; one that a long request is about is opened', async () => {
    const text = (web('https://example.org/x')!.body.replace(/<[^>]+>/g, ' ') + ' ').replace(/\s+/g, ' ').repeat(3), opened = () => w.models.calls.filter((c) => c.path.startsWith('/web')).length, before = opened();
    const t = await make(`${text} More at https://gone.example.net/tides.`); expect(t.state).toBe('learning'); expect((await cites(t.id))[0]).toMatchObject({ kind: 'text', url: '' }); expect(opened()).toBe(before);
    const ask = `${'I sail a small boat and want to know when the harbour will be deep enough. '.repeat(7)}Please go by https://example.org/tides`, u = await make(ask); expect((await cites(u.id))[0]).toMatchObject({ kind: 'web', url: 'https://example.org/tides' });
  });
  test('more links than can be read: the first of them, and it says so', async () => {
    const t = await make(Array.from({ length: 8 }, (_, i) => `https://example.org/tides?part=${i}`).join(' ')); expect(t.state).toBe('learning'); expect(t.note).toBe('Only the first 6 of your 8 links were read.');
  });
  test('an address inside our own network is not opened, and says what to do instead', async () => {
    for (const bad of ['http://192.168.1.1/admin', 'https://private.example.org/secrets', 'http://localhost:8080/']) { const t = await make(bad); expect(t.state).toBe('failed'); expect(t.note).toBe('That address is not on the public web. Paste its text, or attach the file.'); }
  });
});

describe('a book', () => {
  test('has as many ideas as it has substance for, in its parts, and is drawn as it is learned', async () => {
    const t = await make('Thinking, Fast and Slow'); expect(t.kind).toBe('book'); expect(t.ideas).toHaveLength(21); expect([...new Set(t.ideas.map((i) => i.section))]).toEqual(['Part one', 'Part two', 'Part three']); expect(t.ideas.filter((i) => i.picture)).toHaveLength(18);
    // The stand-in teaches in six ways. After that it repeats itself, and repeats are let go down to the last two.
    for (const [n, i] of t.ideas.entries()) expect((await questions(i.id)).length).toBeGreaterThanOrEqual(n < 6 ? 5 : 2);
  });
  /** Chapters of so many sentences each, bound as a book. */
  const bind = (title: string, chapters: [name: string, sentences: number, about: string][]) => {
    const files = chapters.map(([name, n, about], c) => [`c${c}`, name, Array.from({ length: n }, (_, i) => `<p>${about} number ${i + 1} is a sentence with enough words in it to be worth quoting back to someone.</p>`).join('')] as const);
    return zipSync({ mimetype: strToU8('application/epub+zip'), 'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'), 'book.opf': strToU8(`<package><metadata><dc:title>${title}</dc:title><dc:creator>A. Writer</dc:creator></metadata><manifest>${files.map(([id]) => `<item id="${id}" href="${id}.html"/>`).join('')}</manifest><spine>${files.map(([id]) => `<itemref idref="${id}"/>`).join('')}</spine></package>`), ...Object.fromEntries(files.map(([id, name, body]) => [`${id}.html`, strToU8(`<html><body><h1>${name}</h1>${body}</body></html>`)])) }, { level: 0 });
  };
  test('given as a file is read front to back in parts, a long chapter giving more ideas than a short one, and its index none', async () => {
    const book = bind('The Harbour', [['Flood', 900, 'Wave'], ['Ebb', 300, 'Boat'], ['Index', 200, 'Entry']]);
    const from = w.models.calls.length, said: string[] = []; w.models.slow = (path) => (path.endsWith('/completions') ? 40 : 0);
    const { topic: id } = await you.call('add', { files: [await upload(book, 'application/epub+zip', 'harbour.epub')], start: true }); const now = () => w.db.prepare(`SELECT doing FROM job WHERE topic=? AND kind='outline' AND state<>'done'`).bind(id).first<string>('doing'); for (let d = await now(); d; d = await now()) { if (said.at(-1) !== d) said.push(d); await new Promise((r) => setTimeout(r, 5)); } await w.settled(LONG); w.models.slow = () => 0; const t = await topic(id);
    const asks = w.models.calls.slice(from).filter((c) => shape(c.body) === 'outline').map((c) => JSON.stringify(c.body)); expect(asks.map((a) => /part \d of \d\. Choose (?:about )?\w+ ideas?/.exec(a)?.[0])).toEqual(['part 1 of 3. Choose about 9 ideas', 'part 2 of 3. Choose about 12 ideas', 'part 3 of 3. Choose about 12 ideas']); expect(asks.join()).not.toContain('Entry number');
    expect(t).toMatchObject({ kind: 'book', state: 'learning', title: 'The Harbour' }); const all = await cites(id); expect(new Set(all.map((c) => c.place))).toEqual(new Set(['Flood', 'Ebb'])); expect(all).toHaveLength(t.ideas.length); expect(all[0]).toMatchObject({ kind: 'book', from: 'The Harbour', author: 'A. Writer' }); expect(said.join()).toMatch(/Reading part [23] of 3/);
    expect(t.ideas).toHaveLength(18); expect(t.ideas.every((i) => i.picture)).toBe(true); expect(await w.db.prepare(`SELECT COUNT(*) n FROM job WHERE topic=? AND kind='picture'`).bind(id).first('n')).toBe(2);
  });
  test('and a part that gave too many leaves fewer for the next, so the whole stays the size it should be', async () => {
    w.models.chat = (body) => { if (shape(body) !== 'outline') return undefined; const made = chat(body) as { ideas: { title: string }[] }; return { ...made, ideas: Array.from({ length: 40 }, (_, n) => { const i = made.ideas[n % made.ideas.length]!; return { ...i, title: `${i.title}, ${n + 1}` }; }) }; };
    // Only the choosing matters here: the writing is held back, then called off.
    w.models.slow = () => (shape(w.models.calls.at(-1)!.body) === 'write' ? 1500 : 0); const from = w.models.calls.length;
    const { topic: id } = await you.call('add', { files: [await upload(bind('The Long Coast', [['North', 640, 'Shore'], ['South', 640, 'Beach']]), 'application/epub+zip', 'coast.epub')], start: true });
    while (await w.db.prepare(`SELECT 1 FROM job WHERE topic=? AND kind='outline' AND state<>'done'`).bind(id).first()) await new Promise((r) => setTimeout(r, 20));
    const all = await cites(id), asks = w.models.calls.slice(from).filter((c) => shape(c.body) === 'outline').map((c) => Number(/Choose about (\d+) ideas/.exec(JSON.stringify(c.body))![1]));
    await you.call('remove', { ids: [id] }); await w.settled(LONG); w.models.slow = () => 0; w.models.chat = () => undefined;
    expect(asks).toEqual([13, 9]); expect(all.filter((c) => c.place === 'North')).toHaveLength(17); expect(all.filter((c) => c.place === 'South')).toHaveLength(12);
  });
});

describe('going deeper', () => {
  test('adds what is missing, linked to what is there, and one undo takes it all back', async () => {
    const t = await make('gliders'), { did } = await you.call('add', { topic: t.id }); await w.settled(LONG); const more = await topic(t.id); expect(more.ideas.length).toBe(t.ideas.length + 3); expect(more.state).toBe('learning'); expect(new Set(more.ideas.map((i) => i.title)).size).toBe(more.ideas.length);
    expect((await you.call('idea', { id: more.ideas.at(-1)!.id })).near.length).toBeGreaterThan(0);
    await you.call('undo', { event: did.event }); expect((await topic(t.id)).ideas.map((i) => i.id)).toEqual(t.ideas.map((i) => i.id));
  });
  test('with another pasted text: its ideas quote that one, and the earlier ones keep theirs', async () => {
    const say = (what: string) => `The ${what} is kept in good order by one person who has done so for forty years without a day off. Every morning the ${what} is looked over from top to bottom before the first boat leaves the harbour. When the weather turns bad the ${what} matters more than anything else along that coast. `.repeat(3);
    const t = await make(say('lighthouse')), before = await cites(t.id), all = await (async () => { await make(say('foghorn'), { topic: t.id }); return cites(t.id); })(); expect(all.length).toBeGreaterThan(before.length); expect(new Set(all.map((c) => c.text)).size).toBe(2); for (const c of all) expect(flat(c.text)).toContain(flat(c.quote)); expect(all.slice(0, before.length)).toEqual(before);
  });
  test('and thinking better of it before the ideas arrive leaves none behind', async () => {
    const t = await make('balloons'), ids = t.ideas.map((i) => i.id), asked = w.models.calls.length; w.models.slow = (path) => (path.endsWith('/completions') ? 400 : 0);
    const { did } = await you.call('add', { topic: t.id }); while (w.models.calls.length === asked) await new Promise((r) => setTimeout(r, 2)); await you.call('undo', { event: did.event }); await w.settled(LONG); w.models.slow = () => 0;
    // The one that was on its way was made, and went. Nothing was written for it, or for the others.
    expect(await w.db.prepare('SELECT COUNT(*) n FROM idea WHERE topic=? AND deleted_at>0').bind(t.id).first('n')).toBe(1); expect(w.models.calls.slice(asked).map((c) => shape(c.body))).toEqual(['outline']);
    const after = await topic(t.id); expect(after.ideas.map((i) => i.id)).toEqual(ids); expect(after).toMatchObject({ state: 'learning', note: '', making: null });
  });
});

describe('it holds together', () => {
  /** The same work, handed out by the test itself. */
  const env = (): Env => ({ DB: w.db, FILES: w.files, LOCAL: '1', MOUNTS: w.url, MODEL_API: w.models.url, OPENROUTER_API_KEY: 'test', JOBS: { send: async ({ job }: { job: string }) => { await runJob(env(), job); } } }) as unknown as Env;
  const count = async (id: string) => w.db.prepare(`SELECT (SELECT COUNT(*) FROM idea WHERE topic=?1 AND deleted_at=0) ideas, (SELECT COUNT(*) FROM question q JOIN idea i ON i.id=q.idea WHERE i.topic=?1 AND q.deleted_at=0) questions, (SELECT COUNT(*) FROM source WHERE topic=?1) sources, (SELECT COUNT(*) FROM cite c JOIN idea i ON i.id=c.idea WHERE i.topic=?1) cites`).bind(id).first();

  test.each(['why is the sky blue', 'capitals of South America', 'Ozymandias', 'https://example.org/tides', 'gliding'])('everything done twice makes nothing twice: %s', async (wish) => {
    const t = await make(wish), before = await count(t.id), jobs = (await w.db.prepare('SELECT id FROM job WHERE topic=? ORDER BY created_at').bind(t.id).all<{ id: string }>()).results;
    for (const j of jobs) { await w.db.prepare(`UPDATE job SET state='waiting', tries=0 WHERE id=?`).bind(j.id).run(); await runJob(env(), j.id); } await w.settled(LONG);
    expect(await count(t.id)).toEqual(before); expect((await topic(t.id)).state).toBe('learning');
  });
  test('stopped in the middle, it goes on from there', async () => {
    const t = await make('NATO phonetic alphabet'), gone = t.ideas.slice(9).map((i) => i.id), marks = gone.map(() => '?').join(',');
    await w.db.batch([w.db.prepare(`DELETE FROM question WHERE idea IN (${marks})`).bind(...gone), w.db.prepare(`DELETE FROM idea WHERE id IN (${marks})`).bind(...gone), w.db.prepare(`UPDATE job SET state='running', beat=0, started_at=1, kept='{}', tries=1 WHERE topic=? AND kind='outline'`).bind(t.id)]);
    // What it is comes to light late, after the first guess has already come back empty.
    w.models.slow = (path) => (path.endsWith('/decisions') ? 700 : 0);
    await rescue(env(), Date.now()); await w.settled(LONG); w.models.slow = () => 0; const again = await topic(t.id); expect(again.ideas.map((i) => i.title).join('')).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ'); expect(again.ideas.slice(0, 9).map((i) => i.id)).toEqual(t.ideas.slice(0, 9).map((i) => i.id));
  });
  test('stopped after the last idea of something given, it sees that nothing is missing', async () => {
    const t = await make('https://example.org/tides'); await w.db.prepare(`UPDATE job SET state='running', beat=0, started_at=1, kept='{}', tries=1 WHERE topic=? AND kind='outline'`).bind(t.id).run();
    await rescue(env(), Date.now()); await w.settled(LONG); const again = await topic(t.id); expect(again).toMatchObject({ state: 'learning', note: '' }); expect(again.ideas.map((i) => i.id)).toEqual(t.ideas.map((i) => i.id));
  });
  test('an idea that is left out takes no other’s place: what leans on what stays as it was meant', async () => {
    w.models.chat = (body) => { if (shape(body) !== 'outline') return undefined; const made = chat(body) as { ideas: { quote: string; claim: string }[] }; Object.assign(made.ideas[1]!, { quote: 'Nobody ever wrote these words about anything whatsoever.', claim: 'Nothing here resembles whatever somebody wrote.' }); return made; };
    const t = await make('https://example.org/tides'); w.models.chat = () => undefined; const all = (chat({ ...w.models.calls.findLast((c) => shape(c.body) === 'outline')!.body } as never) as { ideas: { title: string }[] }).ideas.map((i) => i.title), ids = new Map(t.ideas.map((i) => [i.id, i.title]));
    expect(t.ideas.map((i) => i.title)).toEqual(all.filter((_, n) => n !== 1)); const leans = (await w.db.prepare(`SELECT a, b FROM link WHERE how='needs' AND a IN (SELECT id FROM idea WHERE topic=?)`).bind(t.id).all<{ a: string; b: string }>()).results.map((l) => [ids.get(l.a), ids.get(l.b)]);
    expect(leans.sort()).toEqual(all.flatMap((title, n) => (n > 2 ? [[title, all[n - 1]]] : [])).sort());
  });
  test('a model that will not stop is stopped', async () => {
    w.models.chat = (body) => { if (shape(body) !== 'outline') return undefined; const made = chat(body) as { ideas: { title: string }[] }; return { ...made, ideas: Array.from({ length: 40 }, (_, n) => ({ ...made.ideas[n % made.ideas.length]!, title: `Thought number ${n + 1}` })) }; };
    const t = await make('lampposts'); w.models.chat = () => undefined; expect(t.ideas).toHaveLength(15);
  });
  test('no two ideas are asked the same thing: the one learned first keeps the question', async () => {
    const t = await make('kites'), [first, , third, fourth] = t.ideas as [IdeaCard, IdeaCard, IdeaCard, IdeaCard], prompts = async (i: IdeaCard) => (await questions(i.id)).map((q) => q.prompt);
    /** Have one idea written again, two of its questions being those another has already. */
    const anew = async (i: IdeaCard, other: IdeaCard) => {
      const theirs = (await questions(other.id)).filter((q) => q.body.kind === 'recall').slice(0, 2); expect(theirs).toHaveLength(2);
      w.models.chat = (body) => { if (shape(body) !== 'write') return undefined; const made = chat(body) as { ideas: { questions: { rung: number }[] }[] }; for (const one of made.ideas) one.questions = one.questions.map((q) => { const o = theirs.find((x) => x.rung === q.rung); return o ? { ...q, ask: 'say', prompt: o.prompt, answer: o.answer, parts: o.parts, accept: [] } : q; }); return made; };
      const job = `j_${i.id.slice(2)}`; await w.db.batch([w.db.prepare('DELETE FROM question WHERE idea=?').bind(i.id), w.db.prepare(`UPDATE idea SET text='' WHERE id=?`).bind(i.id), w.db.prepare(`INSERT INTO job(id,owner,topic,kind,input,created_at) VALUES(?,?,?,'write',?,0)`).bind(job, you.id, t.id, JSON.stringify({ ideas: [i.id] }))]); await runJob(env(), job); w.models.chat = () => undefined;
      const [mine, others] = await Promise.all([prompts(i), prompts(other)]); expect(mine.filter((q) => others.includes(q))).toEqual([]); for (const all of [mine, others]) expect(all.length).toBeGreaterThanOrEqual(3); return { theirs: theirs.map((q) => q.prompt), mine, others };
    };
    const later = await anew(third, first); expect(later.others).toEqual(expect.arrayContaining(later.theirs)); const sooner = await anew(first, fourth); expect(sooner.mine.some((q) => sooner.theirs.includes(q))).toBe(true);
  });
  test('when the money runs out partway, what is made can be studied and the rest can be asked for again', async () => {
    const p = await w.person(), money = (used: string) => w.db.prepare(`UPDATE subscriptions SET period_used_micros=${used} WHERE user_id=?`).bind(p.id).run(), t = await make('why is the sky blue', {}, p), gone = t.ideas.slice(2).map((i) => i.id);
    await w.db.batch([w.db.prepare('DELETE FROM question WHERE idea IN (?,?)').bind(...gone), w.db.prepare(`UPDATE idea SET text='', picture=NULL WHERE id IN (?,?)`).bind(...gone), w.db.prepare(`UPDATE job SET state='waiting', tries=0 WHERE topic=? AND kind='write' AND (input LIKE ? OR input LIKE ?)`).bind(t.id, ...gone.map((g) => `%${g}%`))]);
    await money('allowance_micros'); for (const j of (await w.db.prepare(`SELECT id FROM job WHERE topic=? AND state='waiting'`).bind(t.id).all<{ id: string }>()).results) await runJob(env(), j.id);
    const half = await topic(t.id, p); expect(half.state).toBe('learning'); expect(half.note).toMatch(/^Some of this is not written yet\. This month’s allowance is used up\./); expect((await p.call('study', {})).steps.length).toBeGreaterThan(0);
    await money('0'); await p.call('retry', { topic: t.id }); await w.settled(LONG);
    const whole = await topic(t.id, p); expect(whole.note).toBe(''); expect(whole.ideas).toHaveLength(4); for (const i of whole.ideas) expect((await questions(i.id, p)).length).toBeGreaterThanOrEqual(3); expect(whole.ideas.every((i) => i.picture)).toBe(true);
  });
  test('without any money nothing is made, and it says so; money only put aside for other work is waited for', async () => {
    const p = await w.person(), money = (used: string) => w.db.prepare(`UPDATE subscriptions SET period_used_micros=${used} WHERE user_id=?`).bind(p.id).run();
    await money('allowance_micros'); const none = await make('lanterns', {}, p); expect(none).toMatchObject({ state: 'failed', ideas: [] }); expect(none.note).toMatch(/allowance is used up/);
    await money('allowance_micros-150000'); await p.call('retry', { topic: none.id }); await w.settled(LONG); const all = await topic(none.id, p); expect(all).toMatchObject({ state: 'learning', note: '' }); for (const i of all.ideas) expect((await questions(i.id, p)).length).toBeGreaterThanOrEqual(3);
  });
  test('a topic deleted while it is being made stops costing anything, and is finished if it is brought back', async () => {
    const asked = (id: string) => w.db.prepare('SELECT COUNT(DISTINCT i.id) n FROM idea i JOIN question q ON q.idea=i.id WHERE i.topic=?').bind(id).first<number>('n'), alive = (id: string) => w.db.prepare('SELECT COUNT(*) n FROM idea WHERE topic=? AND deleted_at=0').bind(id).first<number>('n');
    w.models.slow = (path) => (path.endsWith('/completions') ? 250 : 0); const { topic: id } = await you.call('add', { wish: 'Thinking, Fast and Slow', start: true }); while ((await asked(id))! < 2) await new Promise((r) => setTimeout(r, 20));
    const { did } = await you.call('remove', { ids: [id] });
    // One more was on its way.
    await w.db.prepare(`INSERT INTO idea(id,owner,topic,title,created_at,updated_at) VALUES('i_late000000',?,?,'Late',?,0)`).bind(you.id, id, Date.now() - 100).run();
    await w.settled(LONG); w.models.slow = () => 0; expect(await asked(id)).toBeLessThan(21); expect(await alive(id)).toBe(0); expect(await w.db.prepare(`SELECT COUNT(*) n FROM job WHERE topic=? AND state='failed'`).bind(id).first('n')).toBe(0);
    const calls = w.models.calls.length; await rescue(env(), Date.now()); await w.settled(LONG); expect(w.models.calls.length).toBe(calls);
    await you.call('undo', { event: did.event }); await rescue(env(), Date.now()); await w.settled(LONG);
    const t = await topic(id); expect(t).toMatchObject({ state: 'learning', note: '', making: null }); expect(t.ideas).toHaveLength(21); expect(new Set(t.ideas.map((i) => i.title)).size).toBe(21); for (const i of t.ideas) expect((await questions(i.id)).length).toBeGreaterThanOrEqual(2);
  });
  test('a model that is down for a moment is asked again; one that stays down leaves a way on', async () => {
    w.models.fail = { status: 500, times: 1 }; expect((await make('lanterns')).state).toBe('learning');
    w.models.fail = { status: 500, times: 40 }; const { topic: id } = await you.call('add', { wish: 'lighthouses', start: true }); await w.settled(LONG); w.models.fail = null; const t = await topic(id); expect(t.state).toBe('failed'); expect(t.note).toMatch(/Try again/);
    await you.call('retry', { topic: id }); await w.settled(LONG); expect(await topic(id)).toMatchObject({ state: 'learning', note: '' });
  });
});

describe('someone’s own files', () => {
  test('are theirs alone, are what their bytes say, and can never run', async () => {
    const png = await encode({ width: 8, height: 8, data: new Uint8Array(256).fill(9) }), id = await upload(png, 'text/html', 'x.html'), r = await you.raw('media/file/' + id); expect(r.status).toBe(200); expect(r.headers.get('content-type')).toBe('image/png'); expect(r.headers.get('x-content-type-options')).toBe('nosniff'); expect(new Uint8Array(await r.arrayBuffer())).toEqual(png);
    expect((await (await w.person()).raw('media/file/' + id)).status).toBe(404);
    for (const [body, type] of [['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'image/svg+xml'], ['<!doctype html><script>alert(1)</script>', 'image/png'], ['%PDF-1.4', 'image/png']] as const) expect((await you.raw('media/file/' + (await upload(body, type, 'x.png')))).status).toBe(400);
    expect((await you.raw('media/file/f_nothere000')).status).toBe(404); expect((await you.raw('media/file/..%2Fsecrets')).status).toBe(404);
  });
  test('can be sent without saying how long they are, but not empty', async () => {
    const send = (...parts: string[]) => you.raw('api/v2/files?name=a.txt', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: new ReadableStream({ start(c) { for (const p of parts) c.enqueue(strToU8(p)); c.close(); } }), duplex: 'half' } as RequestInit);
    const r = (await (await send('High water ', 'comes twice a day.')).json()) as { id: string; size: number }; expect(r.size).toBe(29); expect(await (await w.files.get('files/' + r.id))!.text()).toBe('High water comes twice a day.');
    expect((await send()).status).toBe(400); expect((await you.raw('api/v2/files?name=a.txt', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '' })).status).toBe(400);
  });
  test('sound can be asked for a piece at a time', async () => {
    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, ...Array.from({ length: 994 }, (_, i) => i % 251)]), id = await upload(mp3, 'audio/mpeg', 'a.mp3'), some = async (range: string) => you.raw('media/file/' + id, { headers: { range } });
    const a = await some('bytes=100-199'); expect(a.status).toBe(206); expect(a.headers.get('content-range')).toBe('bytes 100-199/1000'); expect(new Uint8Array(await a.arrayBuffer())).toEqual(mp3.slice(100, 200)); const b = await some('bytes=990-'); expect(b.headers.get('content-range')).toBe('bytes 990-999/1000'); const c = await some('bytes=-5'); expect(new Uint8Array(await c.arrayBuffer())).toEqual(mp3.slice(995)); expect((await some('bytes=2000-')).status).toBe(416);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Brought, Field } from '../src/shared/bring.ts';
import { table } from '../src/server/bring/table.ts';
import { csv, deck, notes, quizlet, vault, zip } from './fixtures/bring/files.ts';
import { world, type Person, type World } from './world.ts';

let w: World; beforeAll(async () => { w = await world(); }, 60_000); afterAll(() => w.stop());
const send = async (p: Person, bytes: Uint8Array | string, name: string) => ((await (await p.raw('api/v2/files?name=' + encodeURIComponent(name), { method: 'POST', body: bytes as BodyInit })).json()) as { id: string }).id;
type How = { into?: string; title?: string; columns?: Field[]; heading?: boolean };
const bring = async (p: Person, bytes: Uint8Array | string, name: string, how: How = {}): Promise<Brought> => { const { job } = await p.call('import', { file: await send(p, bytes, name), ...how }); await w.settled(30_000); return p.call('receipt', { job }); };
const say = (r: Brought) => Object.fromEntries(r.brought.map((b) => [b.say, b.n]));
const asked = async (p: Person) => (await w.db.prepare('SELECT i.title idea, i.section, i.kind, t.title topic, t.kind topic_kind, q.prompt, q.answer, q.body, q.parts, q.rung, q.why, q.media FROM question q JOIN idea i ON i.id=q.idea JOIN topic t ON t.id=i.topic WHERE i.owner=? AND i.deleted_at=0 ORDER BY t.position, i.position, q.created_at, q.rowid').bind(p.id).all<{ idea: string; section: string; kind: string; topic: string; topic_kind: string; prompt: string; answer: string; body: string; parts: string; rung: number; why: string; media: string }>()).results;

describe('rows', () => {
  it('shows what it takes each column to be, then brings them as they are', async () => {
    const p = await w.person(), file = await send(p, csv, 'cell biology.csv'), seen = await p.call('preview', { file });
    expect(seen).toMatchObject({ kind: 'cards', title: 'Cell biology', count: 3, heading: true }); expect(seen.columns.map((c) => c.is)).toEqual(['question', 'answer', 'section']); expect(seen.examples[1]).toEqual({ prompt: 'Meiosis', answer: 'Division that makes "gametes", four of them', section: 'Cells' });
    const r = await bring(p, csv, 'cell biology.csv'); expect(r).toMatchObject({ state: 'done', topics: [{ title: 'Cell biology', ideas: 3 }] }); expect(r.left).toEqual([{ say: 'line has a question or an answer missing', n: 1, examples: ['missing question'] }]);
    expect((await asked(p)).map((q) => [q.section, q.prompt, q.answer])).toEqual([['Cells', 'Mitosis', 'Cell division that makes two identical cells'], ['Cells', 'Meiosis', 'Division that makes "gametes", four of them'], ['Transport', 'Osmosis', 'Water moving across a membrane,\ntowards more salt']]);
    expect(say(await bring(p, csv + 'Diffusion,Things spreading out,Transport\n', 'cell biology.csv'))).toEqual({ idea: 1, question: 1, 'were here already': 3 });
  });
  it('finds the question and the answer in the sheets people keep', () => {
    const is = (text: string) => table(text)?.columns.map((c) => ({ question: 'Q', answer: 'A', note: 'n', section: 's', tags: 't', none: '-' })[c.is]).join('') ?? null, heading = (text: string) => table(text)?.heading;
    expect(is('Spanish,English\nel perro,the dog\nel gato,the cat\n')).toBe('QA'); expect(is('English,Spanish\nthe dog,el perro\nthe cat,el gato\n')).toBe('AQ'); expect(is('French,German\nchien,Hund\nchat,Katze\n')).toBe('QA');
    expect(is('No.\tWord\tMeaning\n1.\tperro\tdog\n2.\tgato\tcat\n3.\tcasa\thouse')).toBe('-QA'); expect(is('Dato,Ord,Betydning,Lært\n02.01.2024,hund,dog,TRUE\n03.01.2024,kat,cat,FALSE\n05.01.2024,hus,house,TRUE')).toBe('-QA-');
    expect(is('Term (in Latin),Meaning in the language spoken at home,Example\nlupus,wolf,lupus est\ncanis,dog,canis est\n')).toBe('QAn'); expect(is('漢字,かな,意味\n水,みず,water\n火,ひ,fire\n')).toBe('QnA');
    expect(is('Notes to self,Word,Definition\n,perro,dog\nask Ana,gato,cat\n,casa,house\n')).toBe('nQA'); expect(is('year,event\n1702,The wall is built\n1741,The great storm\n1755,The harbour opens\n')).toBe('QA');
    // One line is one question, and sentences are not rows.
    expect([is('el perro,the dog\n'), heading('el perro,the dog\n')]).toEqual(['QA', false]); expect(is('It was late, and nobody came.\nThe lamp, however, was still lit.\nWe waited, talking, until dawn.\n')).toBeNull();
  });
  it('lets them say otherwise', async () => {
    const p = await w.person(), r = await bring(p, 'der Hund;the dog\ndie Katze;the cat\n', 'words.txt', { title: 'German', columns: ['answer', 'question'] }); expect(r.topics[0]!.title).toBe('German');
    expect((await asked(p)).map((q) => [q.prompt, q.answer])).toEqual([['the dog', 'der Hund'], ['the cat', 'die Katze']]);
  });
  it('puts them in a topic that is here already, and says no to more than one undo could take out', async () => {
    const p = await w.person(), first = await bring(p, csv, 'cell biology.csv'), into = first.topics[0]!.id, more = await bring(p, 'Diffusion,Things spreading out\nTurgor,Water pressing on a cell wall\n', 'more.csv', { into });
    expect(more.topics).toMatchObject([{ id: into, ideas: 5 }]); await p.call('undo', { event: more.event }); expect((await asked(p)).length).toBe(3);
    const far = await bring(p, Array.from({ length: 20_001 }, (_, i) => `word ${i},meaning ${i}`).join('\n'), 'far too many.csv', { into }); expect(far).toMatchObject({ state: 'failed', error: 'That is 20,001 ideas, too many to put into one topic. Bring the file in by itself, and it gets topics of its own.' });
    expect((await asked(p)).length).toBe(3);
  });
  it('reads a set copied out of Quizlet', async () => {
    const p = await w.person(); await bring(p, quizlet, 'Pasted.txt', { title: 'Leaves' });
    expect((await asked(p)).map((q) => [q.prompt, q.answer])).toEqual([['photosynthesis', 'How plants turn light into sugar'], ['stomata', 'Pores in a leaf\nthat let gas in and out'], ['chlorophyll', 'The green pigment']]);
  });
});

describe('notes', () => {
  it('finds the questions in a page of Markdown, and only those', async () => {
    const p = await w.person(), r = await bring(p, notes, 'cell-notes.md'), q = await asked(p);
    expect(r.topics[0]!.title).toBe('Cell notes'); expect(q.map((x) => [x.section, x.prompt, x.answer])).toEqual([
      ['Energy', 'What does a mitochondrion make?', "Most of the cell's ATP."], ['Energy', 'Name the stages of respiration', '• Glycolysis\n• Krebs cycle\n• Electron transport'],
      ['Terms', 'ribosome', 'builds proteins from mRNA'], ['Terms', 'nucleus', 'holds the DNA'], ['Terms', 'holds the DNA', 'nucleus'],
      ['Terms', 'The ____ packs proteins and lysosomes take waste apart.', 'Golgi apparatus'], ['Terms', 'The Golgi apparatus packs proteins and ____ take waste apart.', 'lysosomes'], ['Terms', 'What is this?', 'A drawing of a cell.']]);
    expect(r.left).toEqual([{ say: 'picture or sound was not in the file', n: 1, examples: ['cell.png'] }]);
  });
  it('ends an answer where the next paragraph asks something itself, and not before', async () => {
    const p = await w.person(); await bring(p, '# The heart\n\nQ: Where does the beat begin?\nA: In the sinoatrial node.\n\nIt sits in the wall of the right atrium.\n\nSystole :: The ventricles squeeze.\n\nQ: Which valve has two flaps?\nA: The mitral valve.\n\nThe ==aorta== carries blood to\nthe body.\n\nQ: Which artery is low in oxygen?\nA: The pulmonary artery.\n\nWhy?\n?\nIt comes from the right side.\n', 'heart.md');
    expect((await asked(p)).map((q) => [q.prompt, q.answer])).toEqual([['Where does the beat begin?', 'In the sinoatrial node.'], ['Systole', 'The ventricles squeeze.'], ['Which valve has two flaps?', 'The mitral valve.'], ['The ____ carries blood to\nthe body.', 'aorta'], ['Which artery is low in oxygen?', 'The pulmonary artery.'], ['Why?', 'It comes from the right side.']]);
  });
  it('takes a whole folder: a topic for each part of it, pictures with their notes, prose kept to learn from', async () => {
    const p = await w.person(), file = await send(p, vault(), 'Marrow Bay.zip'), seen = await p.call('preview', { file }); expect(seen).toMatchObject({ kind: 'cards', title: 'Marrow Bay', count: 11, pages: 1 });
    const r = await bring(p, vault(), 'Marrow Bay.zip'); expect(r.error).toBe(''); expect(r.topics.map((t) => [t.title, t.ideas])).toEqual([['Cells', 7], ['History', 2]]);
    expect(say(r)).toMatchObject({ ideas: 9, questions: 11, 'picture or sound': 1 }); expect(r.left).toEqual([{ say: 'file could not be read', n: 1, examples: ['plan.pages'] }]);
    expect(r.pages).toMatchObject({ n: 1, list: [{ title: 'The tide book' }] });
    const picture = (await asked(p)).find((x) => x.prompt === 'What is this?')!; expect(JSON.parse(picture.media)).toMatchObject({ kind: 'image', src: expect.stringMatching(/^media\/file\/f_/) as string }); const shown = await p.raw((JSON.parse(picture.media) as { src: string }).src); expect(shown.status === 200 ? shown.headers.get('content-type') : await shown.text()).toBe('image/png');
  });
});

describe('a file for every question', () => {
  it('puts questions about one thing together, mends them, and keeps what they say about each other', async () => {
    const p = await w.person(), r = await bring(p, zip(deck()), 'deck.zip'), q = await asked(p); expect(r.error).toBe(''); expect(r.topics.map((t) => [t.title, t.ideas])).toEqual([['Deck', 3], ['The lantern oath', 4]]);
    const guess = q.find((x) => x.prompt.startsWith('Which best'))!, body = JSON.parse(guess.body) as { options: { text: string }[]; right: number }; expect(guess).toMatchObject({ idea: 'Pretesting effect', section: 'Psychology', rung: 1 }); expect(body.options[body.right]!.text).toBe('Guessing before learning helps later recall'); expect(body.right).not.toBe(0);
    expect(q.filter((x) => x.idea === 'Pretesting effect').length).toBe(2); expect(JSON.parse(q.find((x) => x.prompt.startsWith('Why does'))!.parts)).toEqual([{ says: 'It activates related knowledge', core: true }, { says: 'It makes the answer more noticeable', core: true }, { says: 'Feedback must follow', core: false }]);
    // Never asked for the exact sentence, only for what it says.
    expect(JSON.parse(q.find((x) => x.idea === 'Testing effect')!.body)).toEqual({ kind: 'recall', accept: [], long: false }); expect(JSON.parse(q.find((x) => x.idea === 'Canberra')!.body)).toEqual({ kind: 'recall', accept: ['Canberra, ACT'], long: false });
    expect(q.filter((x) => x.topic_kind === 'text').every((x) => x.kind === 'line')).toBe(true); expect(q.filter((x) => x.topic_kind === 'text' && x.idea === 'Line 4').map((x) => x.rung)).toEqual([1, 2, 3, 4, 5]);
    expect(r.left).toEqual([{ say: 'question had been replaced by a newer one', n: 1, examples: ['Testing effect?'] }]);
    const links = (await w.db.prepare('SELECT a.title a, b.title b, l.how FROM link l JOIN idea a ON a.id=l.a JOIN idea b ON b.id=l.b WHERE l.owner=? ORDER BY l.how').bind(p.id).all()).results;
    expect(links).toHaveLength(2); expect(links.filter((l) => l.how === 'needs')).toHaveLength(1);                       // each asked for the other first; one of them has to give way
    expect((await w.db.prepare('SELECT s.title FROM cite c JOIN source s ON s.id=c.source WHERE s.owner=?').bind(p.id).all()).results).toEqual([{ title: 'Make It Stay' }]);
  });
  it('can be studied: a line of the text comes back as it was written', async () => {
    const p = await w.person(); await bring(p, zip(deck()), 'deck.zip'); const line = (await asked(p)).find((x) => x.idea === 'Line 3' && x.rung === 3)!;
    const id = await w.db.prepare('SELECT q.id FROM question q JOIN idea i ON i.id=q.idea WHERE i.owner=? AND q.prompt=? AND q.answer=? AND q.rung=3').bind(p.id, line.prompt, line.answer).first<string>('id');
    expect((await p.call('answer', { question: id!, reply: { text: 'I keep the oil for the longest night' } })).outcome).toBe('right');
  });
  it('takes it all back with one undo', async () => { const p = await w.person(), r = await bring(p, vault(), 'v.zip'); await p.call('undo', { event: r.event }); expect((await p.call('library', {})).topics).toEqual([]); });
});

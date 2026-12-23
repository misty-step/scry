/** What happens around an import: several at once, large ones in pieces, ones that break, and what Scry can do with it afterwards. */
import type { Miniflare } from 'miniflare';
import { unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { patches } from '../src/server/bring/covered.ts';
import { encode } from '../src/server/make/png.ts';
import type { Arriving, Brought } from '../src/shared/bring.ts';
import { basic, occlusion, pack, type FakeDeck, type FakeNote } from './fixtures/bring/anki.ts';
import { world, type Person, type World } from './world.ts';

let mf: Miniflare; vi.mock('../scripts/host.mjs', async (original) => { const m = await original<typeof import('../scripts/host.mjs')>(); return { ...m, host: async (o: Parameters<typeof m.host>[0]) => { const h = await m.host(o); mf = h.mf as Miniflare; return h; } }; });
let w: World; beforeAll(async () => { w = await world(); }, 60_000); afterAll(() => w.stop());
const tick = async () => { await (await mf.getWorker()).scheduled({ cron: '* * * * *' }); await w.settled(30_000); };
const DAY = 86_400_000, now = Date.now(), born = Math.floor(now / 1000) - 900 * 86_400, ago = (d: number) => now - d * DAY;
const send = async (p: Person, body: Uint8Array, name: string) => ((await (await p.raw('api/v2/files?name=' + encodeURIComponent(name), { method: 'POST', body: body as BodyInit })).json()) as { id: string }).id;
const done = async (p: Person, job: string): Promise<Brought> => { await w.settled(60_000); return p.call('receipt', { job }); };
const bring = async (p: Person, body: Uint8Array, name = 'deck.apkg') => done(p, (await p.call('import', { file: await send(p, body, name) })).job);
const say = (r: Pick<Brought, 'brought'>) => Object.fromEntries(r.brought.map((b) => [b.say, b.n])), left = (r: Pick<Brought, 'left'>) => r.left.map((l) => [l.say, l.n]);
const note = (guid: string, front: string, back: string, more: Partial<FakeNote['cards'][number]> = {}, deck = 'Verbs'): FakeNote => ({ guid, type: basic.name, deck, fields: [front, back], cards: [{ ord: 0, ...more }] });
const deck = (notes: FakeNote[], more: Partial<FakeDeck> = {}): FakeDeck => ({ born, types: [basic, occlusion], notes, ...more });
const known = { type: 2, due: 905, days: 20, log: [[ago(400), 3, 0], [ago(390), 3], [ago(15), 3]] as [number, number, number?][] };
const verbs = deck([note('v1', 'to run', 'correr', known), note('v2', 'to eat', 'comer')]), nouns = deck([note('v2', 'to eat', 'comer'), note('n1', 'house', 'casa', {}, 'Nouns')]);

describe('several at once', () => {
  it('come in one after another, so the second knows what the first brought', async () => {
    const p = await w.person(), files = [await send(p, pack(verbs, 'older'), 'verbs.apkg'), await send(p, pack(nouns, 'older'), 'nouns.apkg')], jobs: string[] = [];
    // Pressed twice, it is one import.
    for (const file of files) { const both = await Promise.all([p.call('import', { file }), p.call('import', { file })]); expect(both[0]!.job).toBe(both[1]!.job); jobs.push(both[0]!.job); }
    const [a, b] = [await done(p, jobs[0]!), await done(p, jobs[1]!)]; expect([a.state, b.state]).toEqual(['done', 'done']); expect([a.ideas, b.ideas]).toEqual([2, 1]); expect(say(b)['was here already']).toBe(1);
    expect((await p.call('imports', {})).imports.map((i) => [i.name, i.ideas, i.state, i.undone])).toEqual([['nouns.apkg', 1, 'done', false], ['verbs.apkg', 2, 'done', false]]);
    const other = await w.person(); expect((await other.call('imports', {})).imports).toEqual([]); await expect(other.call('receipt', { job: jobs[0]! })).rejects.toMatchObject({ code: 'not_found' });
  });
  it('do not wait for one that has died, which is ended with what to do', async () => {
    const p = await w.person(), id = Number(p.id), at = now - 10 * 60_000;
    await w.db.batch([w.db.prepare("INSERT INTO job(id,owner,kind,state,created_at,ended_at) VALUES('j_dead',?,'import','failed',?,?)").bind(id, at, at), w.db.prepare("INSERT INTO brought(id,owner,kind,name,state,job,created_at) VALUES('j_lost',?,'anki','lost.apkg','running','j_dead',?)").bind(id, at)]);
    const file = await send(p, pack(verbs, 'older'), 'verbs.apkg'); await w.db.prepare("INSERT INTO brought(id,owner,kind,name,file,state,plan,created_at) VALUES('j_idle',?,'anki','verbs.apkg',?,'waiting',?,?)").bind(id, file, JSON.stringify({ now: at, tz: 'America/Chicago' }), at).run();
    await tick(); expect(await p.call('receipt', { job: 'j_lost' })).toMatchObject({ state: 'failed', error: 'It stopped before it was finished.' }); expect(await p.call('receipt', { job: 'j_idle' })).toMatchObject({ state: 'done', ideas: 2 });
  });
});

describe('a large file', () => {
  const big = (() => { const noise = new Uint8Array(7 << 20); for (let i = 0; i < noise.length; i += 65_536) crypto.getRandomValues(noise.subarray(i, Math.min(noise.length, i + 65_536))); return pack({ ...verbs, media: { 'noise.bin': noise } }, 'older'); })();
  const start = async (p: Person, size: number) => (await p.raw('api/v2/files/pieces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'big.apkg', size }) })).json() as Promise<Arriving>;
  it('goes up in pieces, and is a file like any other once they are all there', async () => {
    const p = await w.person(), other = await w.person(), { id, piece, pieces } = await start(p, big.length); expect(pieces).toBe(2); const url = `api/v2/files/pieces/${id}`, put = (who: Person, n: number, body: Uint8Array) => who.raw(`${url}/${n}`, { method: 'PUT', body: body as BodyInit });
    expect((await put(p, 2, big.subarray(piece))).status).toBe(200);
    // Nobody else's, not half a piece, not before all of it is here.
    expect((await put(other, 1, big.subarray(0, piece))).status).toBe(404); expect((await put(p, 1, big.subarray(0, 99))).status).toBe(400); expect((await p.raw(url, { method: 'POST' })).status).toBe(400);
    // A piece may be sent twice, as it is when the connection drops at its end.
    for (let i = 0; i < 2; i++) expect((await put(p, 1, big.subarray(0, piece))).status).toBe(200);
    const file = (await (await p.raw(url, { method: 'POST' })).json()) as { id: string; size: number }; expect(file).toMatchObject({ id, name: 'big.apkg', size: big.length }); expect((await p.raw(url, { method: 'POST' })).status).toBe(404);
    expect((await done(p, (await p.call('import', { file: id })).job)).ideas).toBe(2);
  });
  it('is thrown away when the rest never comes, and refused when it is absurd', async () => {
    const p = await w.person(), { id } = await start(p, big.length); await w.db.prepare('UPDATE arriving SET created_at=? WHERE id=?').bind(now - 2 * DAY, id).run(); await tick();
    expect(await w.db.prepare('SELECT COUNT(*) n FROM arriving').first('n')).toBe(0); expect((await p.raw(`api/v2/files/pieces/${id}`, { method: 'POST' })).status).toBe(404);
    const r = await p.raw('api/v2/files/pieces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x', size: 9e9 }) }); expect(((await r.json()) as { error: { fix: string } }).error.fix).toMatch(/without its pictures/);
  });
});

describe('the receipt', () => {
  it('says since when, how much of it they know today, and that it was taken out again', async () => {
    const p = await w.person(), r = await bring(p, pack(verbs, 'newest')); expect(r).toMatchObject({ state: 'done', share: 1, undone: false, ideas: 2, knows: { now: 1, of: 1 } }); expect(Math.abs(r.since - ago(400))).toBeLessThan(DAY);
    await p.call('undo', { event: r.event }); expect(await p.call('receipt', { job: r.id })).toMatchObject({ undone: true, topics: [], knows: null, minutes: null, hard: null }); expect((await p.call('imports', {})).imports[0]).toMatchObject({ undone: true });
  });
});

describe('the ones they keep missing', () => {
  const slipping = { type: 2, due: 905, days: 2, log: [[ago(60), 3, 0], [ago(50), 1], [ago(40), 3], [ago(30), 1], [ago(20), 3], [ago(4), 3]] as [number, number, number?][] };
  const leech = deck([note('l1', 'Name the three domains of life', 'Archaea<br>Bacteria<br>Eukarya', { ...slipping, lapses: 9 }), note('l2', 'el puente', 'bridge', { ...slipping, lapses: 5 }), note('v1', 'to run', 'correr', known)]);
  it('are those they miss now, not those they missed years ago', async () => {
    const often = [ago(2200), ago(2190), ago(2180), ago(2170)].map((at) => [at, 1] as [number, number]), since = [2100, 2050, 1950, 1700, 1300, 700, 100].map((d) => [ago(d), 3] as [number, number]);
    const p = await w.person(), r = await bring(p, pack(deck([
      note('old', 'la cuchara', 'spoon', { type: 2, due: 1100, days: 300, lapses: 4, log: [[ago(2300), 3, 0], ...often, ...since] }),
      note('now', 'el tenedor', 'fork', { type: 2, due: 901, days: 1, lapses: 3, log: [[ago(28), 3, 0], [ago(24), 1], [ago(20), 3], [ago(14), 1], [ago(9), 3], [ago(2), 1]] }),
      note('once', 'el vaso', 'glass', { type: 2, due: 903, days: 3, lapses: 1, log: [[ago(9), 3, 0], [ago(6), 1], [ago(3), 3]] }),
    ]), 'older')); expect(r.hard).toEqual({ n: 1, ideas: [{ id: expect.any(String), title: 'el tenedor', missed: 3 }] });
  });
  it('are offered, looked over when asked, and their own cards stay as they were', async () => {
    const p = await w.person(), r = await bring(p, pack(leech, 'older')); expect(r.hard).toMatchObject({ n: 2, ideas: [{ title: 'Name the three domains of life', missed: 9 }, { title: 'el puente', missed: 5 }] });
    const theirs = async () => (await w.db.prepare("SELECT prompt, answer, body, state FROM question WHERE owner=? AND origin LIKE 'anki:%' ORDER BY id").bind(p.id).all()).results, before = await theirs(), calls = w.models.calls.length, ids = r.hard!.ideas.map((i) => i.id);
    const over = await done(p, (await p.call('look_over', { ideas: ids })).job); expect(over).toMatchObject({ state: 'done', kind: 'hard', minutes: null, looked: [{ id: ids[0], says: 'It asks for several things at once.' }, { id: ids[1] }] }); expect(say(over)).toEqual({ 'ideas looked over': 2, 'new questions, beside yours': 4 });
    expect(w.models.calls.length - calls).toBe(1); expect(await theirs()).toEqual(before); const added = async () => (await w.db.prepare("SELECT COUNT(*) n FROM question WHERE owner=? AND origin LIKE 'again:%' AND deleted_at=0").bind(p.id).first<number>('n'))!; expect(await added()).toBe(4);
    // They have been seen to, and are not offered twice. One undo takes the new questions away.
    expect((await p.call('receipt', { job: r.id })).hard).toBeNull(); await p.call('undo', { event: over.event }); expect(await added()).toBe(0); expect(await theirs()).toEqual(before); expect((await p.call('receipt', { job: r.id })).hard?.n).toBe(2);
    const other = await w.person(); await expect(other.call('look_over', { ideas: ids })).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('a long answer on a card', () => {
  const cards = deck([note('dna', 'Who discovered the structure of DNA?', 'James Watson<br>Francis Crick'), note('oz', 'What is the capital of Australia?', 'Canberra<br>Not Sydney, which is only the largest city', known),
    note('gas', 'Name three noble gases', 'Helium<br>Neon<br>Argon'), note('made', 'Why are there seasons?', 'Many people think that the Earth is closer to the Sun in summer. In fact the axis of the Earth is tilted, so each half leans towards the Sun for part of the year and gets more light.'), note('short', 'el perro', 'the dog')]);
  const kept = async (p: Person) => Object.fromEntries((await w.db.prepare('SELECT q.prompt, q.answer, q.parts, q.body, q.why, i.claim FROM question q JOIN idea i ON i.id=q.idea WHERE q.owner=?').bind(p.id).all<{ prompt: string; answer: string; parts: string; body: string; why: string; claim: string }>()).results.map((q) => [q.prompt, { ...q, parts: (JSON.parse(q.parts) as { says: string; core: boolean }[]).map((x) => (x.core ? '*' : '-') + x.says), accept: (JSON.parse(q.body) as { accept: string[] }).accept }]));
  const open = (p: Person) => w.db.prepare('SELECT COUNT(*) n FROM cut WHERE owner=?').bind(p.id).first<number>('n');
  const PIECES: Record<string, [string, string[]]> = { 'Who discovered the structure of DNA?': ['several', ['James Watson', 'Francis Crick']], 'What is the capital of Australia?': ['one', ['Canberra', 'Sydney']], 'Name three noble gases': ['list', ['Helium', 'Neon', 'Argon']], 'Why are there seasons?': ['one', ['the Sun moves around us']] };
  const reads = (body: { messages: { content: unknown }[]; response_format?: unknown }) => (JSON.stringify(body.response_format ?? '').includes('"needed"') ? { cards: (JSON.parse(String(body.messages[1]!.content)) as { n: number; question: string }[]).map(({ n, question }) => ({ n, asks: PIECES[question]![0], pieces: PIECES[question]![1] })) } : undefined);
  it('needs what its question asks for, in the words of the card', async () => {
    w.models.chat = reads; const p = await w.person(), from = w.models.calls.length; await bring(p, pack(cards, 'older')); w.models.chat = () => undefined; const q = await kept(p);
    expect(q['Who discovered the structure of DNA?']).toMatchObject({ answer: 'James Watson\nFrancis Crick', parts: ['*James Watson', '*Francis Crick'], accept: [], why: '', claim: 'James Watson, Francis Crick' });
    expect(q['What is the capital of Australia?']).toMatchObject({ answer: 'Canberra', parts: ['*Canberra'], why: 'Not Sydney, which is only the largest city', claim: 'Canberra' });
    expect(q['Name three noble gases']!.parts).toEqual(['-Helium', '-Neon', '-Argon']);
    // A piece that is not in the card is nobody's answer. The guess stays.
    expect(q['Why are there seasons?']!.parts).toEqual(['*Many people think that the Earth is closer to the Sun in summer.']); expect(q['el perro']!.parts).toEqual(['*the dog']);
    expect(w.models.calls.slice(from).filter((c) => JSON.stringify(c.body).includes('"needed"'))).toHaveLength(1); expect(await open(p)).toBe(0);
  });
  it('comes in all the same when no model answers, or none may be asked', async () => {
    for (const how of ['down', 'spent'] as const) {
      const p = await w.person(); if (how === 'spent') await w.db.prepare('UPDATE subscriptions SET period_used_micros=allowance_micros WHERE user_id=?').bind(p.id).run(); else w.models.fail = { status: 500, times: 1000 };
      const from = w.models.calls.length, r = await bring(p, pack(cards, 'older')).finally(() => { w.models.fail = null; }), q = await kept(p); expect(r).toMatchObject({ state: 'done', ideas: 5, error: '' });
      expect(q['Who discovered the structure of DNA?']).toMatchObject({ answer: 'James Watson', parts: ['*James Watson'], why: 'Francis Crick' }); expect(await open(p)).toBe(0); if (how === 'spent') expect(w.models.calls.length).toBe(from);
    }
  }, 90_000);
  it('stops after so many, whatever the size of the collection', async () => {
    const p = await w.person(), many = deck(Array.from({ length: 700 }, (_, i) => note(`m${i}`, `What is thing ${i}?`, `Thing ${i}<br>and a remark about it, Number ${i}`.replace('and', 'And')))), from = w.models.calls.length;
    await bring(p, pack(many, 'older')); expect(w.models.calls.slice(from).filter((c) => JSON.stringify(c.body).includes('"needed"'))).toHaveLength(40); expect(await open(p)).toBe(0);
  }, 90_000);
});

describe('pictures with their labels covered', () => {
  const card = (ord: number, more: object = {}) => ({ ord, ...known, ...more }), shapes = '{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.1:oi=1}}<br>{{c2::image-occlusion:ellipse:left=.6:top=.1:rx=.1:ry=.05:oi=1}}<br>{{c3::image-occlusion:polygon:left=.1:top=.7:points=.1,.7 .4,.7 .4,.9 .1,.9:oi=1}}';
  let photo: Uint8Array; beforeAll(async () => { const S = 200; photo = await encode({ width: S, height: S, data: new Uint8Array(S * S * 4).fill(200) }); });
  const flower = (later = false): FakeDeck => deck([{ guid: 'flower', type: occlusion.name, deck: 'Botany', fields: [shapes, '<img src="flower.png">', 'A flower', '', ''], cards: [card(0, later ? { log: [...known.log, [ago(1), 3]], due: 940 } : {}), card(1, { due: 700 }), card(2, { type: 0, queue: 0, due: 3, log: [] })] }], { media: { 'flower.png': photo } });
  const parts = async (p: Person) => (await w.db.prepare("SELECT i.title, i.deleted_at gone, m.reps, (SELECT COUNT(*) FROM answer a WHERE a.idea=i.id) past, (SELECT group_concat(kind) FROM (SELECT kind FROM question WHERE idea=i.id ORDER BY kind)) asks FROM idea i LEFT JOIN memory m ON m.idea=i.id WHERE i.owner=? ORDER BY i.position").bind(p.id).all()).results;
  it('says where every patch is, whatever its shape', () => {
    const all = patches(shapes); expect(all.map((p) => p.card)).toEqual([0, 1, 2]); expect(all.map((p) => p.boxes[0]!.map((x) => Math.round(x * 100) / 100))).toEqual([[0.1, 0.1, 0.3, 0.2], [0.6, 0.1, 0.8, 0.2], [0.1, 0.7, 0.4, 0.9]]);
    expect(patches('{{c1::image-occlusion:rect:left=x:top=.1}} {{c0::image-occlusion:rect:left=.1:top=.1:width=.2:height=.1}} {{c2::image-occlusion:text:left=.1:top=.1:text=a\\:b}} {{c1::plain}}')).toEqual([]);
  });
  it('wait until they are asked for, then every part has its own history', async () => {
    const p = await w.person(), r = await bring(p, pack(flower(), 'newest')); expect(r).toMatchObject({ state: 'done', ideas: 0, topics: [], covered: { n: 1 } }); expect(left(r)).toEqual([['picture has its labels covered, and its answers are inside the picture', 1]]); expect((await p.call('library', {})).topics).toEqual([]);
    const calls = w.models.calls.length, read = await done(p, (await p.call('read_covered', { job: r.id })).job); expect(w.models.calls.length - calls).toBe(1); expect(read).toMatchObject({ state: 'done', kind: 'covered', ideas: 3, error: '', topics: [{ title: 'Botany', ideas: 3 }] }); expect(read.name).toBe('the pictures in Deck');
    expect(await parts(p)).toEqual([{ title: 'Petal', gone: 0, reps: 3, past: 3, asks: 'place,recall' }, { title: 'Stamen', gone: 0, reps: 3, past: 3, asks: 'place,recall' }, { title: 'Pistil', gone: 0, reps: null, past: 0, asks: 'place,recall' }]);
    expect(say(read)).toMatchObject({ 'covered parts, each now an idea': 3, questions: 6, 'past reviews': 6, 'was overdue. It comes back first': 1, 'due date, kept to the day': 1, 'picture read': 1 });
    // The first receipt no longer says that anything is missing.
    const first = await p.call('receipt', { job: r.id }); expect([first.covered, first.left]).toEqual([null, []]); await expect(p.call('read_covered', { job: r.id })).rejects.toMatchObject({ code: 'not_found' });
    // What is shown is a drawing of ours: the picture with numbered patches over it, and what is under them only after the answer.
    const q = (await w.db.prepare("SELECT prompt, media, body, answer FROM question WHERE owner=? AND kind='recall' ORDER BY prompt").bind(p.id).first<{ prompt: string; media: string; body: string; answer: string }>())!; expect([q.prompt, q.answer]).toEqual(['What is number 1?', 'Petal']);
    const src = (JSON.parse(q.media) as { src: string }).src, shown = await p.raw(src); expect(shown.headers.get('content-type')).toBe('image/svg+xml'); const svg = await shown.text(); expect(svg.match(/<rect /g)).toHaveLength(3); expect(svg).not.toMatch(/Petal|script/); expect((JSON.parse(q.body) as { shows: { src: string } }).shows.src).not.toBe(src);
    expect((await (await w.person()).raw(src)).status).toBe(404);

    // Undone, they are out of sight again, and reading them again costs nothing.
    await p.call('undo', { event: read.event }); expect((await p.call('library', {})).topics).toEqual([]); expect((await p.call('receipt', { job: r.id })).covered).toMatchObject({ n: 1 });
    const again = await done(p, (await p.call('read_covered', { job: r.id })).job); expect(w.models.calls.length - calls).toBe(1); expect(again).toMatchObject({ state: 'done', ideas: 3, topics: [{ ideas: 3 }] }); expect((await parts(p)).map((x) => x.gone)).toEqual([0, 0, 0]);
    // They went on in Anki for a day. What they did there comes along.
    const more = await bring(p, pack(flower(true), 'newest')); expect(more).toMatchObject({ ideas: 0, covered: null }); expect(say(more)).toMatchObject({ 'were here already': 3, 'review made since last time': 1 }); expect((await parts(p)).map((x) => x.past)).toEqual([4, 3, 0]);
  });
  it('brings the newest history when a newer file comes before they are read', async () => {
    const p = await w.person(), first = await bring(p, pack(flower(), 'older')), r = await bring(p, pack(flower(true), 'older')); expect(r.covered).toMatchObject({ n: 1 }); expect((await p.call('receipt', { job: first.id })).covered).toBeNull();
    await done(p, (await p.call('read_covered', { job: r.id })).job); expect((await parts(p)).map((x) => x.past)).toEqual([4, 3, 0]);
  });
  it('says which parts nobody could make out, and does not lose the picture', async () => {
    const p = await w.person(), r = await bring(p, pack(flower(), 'older')); w.models.chat = (b) => ((b.response_format as { json_schema?: { name?: string } } | undefined)?.json_schema?.name === 'patches' ? { title: '', asks: '', patches: [{ n: 1, name: '', also: [], where: '', claim: '', place: false }] } : undefined);
    const read = await done(p, (await p.call('read_covered', { job: r.id })).job); w.models.chat = () => undefined; expect(read).toMatchObject({ state: 'done', ideas: 0, topics: [] }); expect(left(read)).toEqual([['covered parts have nothing under them that Scry could make out', 3]]);
    // It is not offered again, and it still leaves with everything else.
    const now = await p.call('receipt', { job: r.id }); expect(now.covered).toBeNull(); expect(left(now)[0]![1]).toBe(1); const z = unzipSync(new Uint8Array(await (await p.raw('api/v2/export.zip')).arrayBuffer())); expect(new TextDecoder().decode(z['data/covered.json'])).toContain('A flower');
  });
  it('goes out with everything else and comes back as it was', async () => {
    const p = await w.person(); await bring(p, pack(flower(), 'older')); const zip = unzipSync(new Uint8Array(await (await p.raw('api/v2/export.zip')).arrayBuffer())), other = await w.person(), r = await bring(other, zipSync(zip), 'scry.zip');
    expect(r).toMatchObject({ state: 'done', covered: { n: 1 } }); expect((await other.call('library', {})).topics).toEqual([]); const read = await done(other, (await other.call('read_covered', { job: r.id })).job); expect(read).toMatchObject({ ideas: 3, topics: [{ title: 'Botany' }] }); expect((await parts(other)).map((x) => x.past)).toEqual([3, 3, 0]);
  });
});

/** Everything out, and everything in again. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cleaned } from '../src/server/lesson/check.ts';
import { moved, mover } from '../src/server/bring/scry/shape.ts';
import type { Brought } from '../src/shared/bring.ts';
import type { LessonBody } from '../src/shared/types.ts';
import starters from '../src/starters/index.ts';
import { everything } from './everything.ts';
import { basic, cloze, occlusion, pack, png, reversed, wav, type FakeDeck } from './fixtures/bring/anki.ts';
import { vault } from './fixtures/bring/files.ts';
import { world, type Person, type World } from './world.ts';

const DAY = 86_400_000;
let w: World; beforeAll(async () => { w = await world(); }, 60_000); afterAll(() => w.stop());
type Zip = Record<string, Uint8Array>; type Row = Record<string, unknown>;
const text = (b?: Uint8Array) => new TextDecoder().decode(b), bytes = (s: string) => new TextEncoder().encode(s), data = (z: Zip, name: string) => JSON.parse(text(z[`data/${name}.json`])) as Row[], TABLES = ['topics', 'ideas', 'sources', 'pictures', 'files', 'covered', 'history', 'talk'];
const take = async (p: Pick<Person, 'raw'>): Promise<Zip> => { const r = await p.raw('api/v2/export.zip'); expect(r.status).toBe(200); return unzipSync(new Uint8Array(await r.arrayBuffer())); };
const send = async (p: Person, body: Uint8Array, name: string) => ((await (await p.raw('api/v2/files?name=' + encodeURIComponent(name), { method: 'POST', body: body as BodyInit })).json()) as { id: string }).id;
const bring = async (p: Person, body: Uint8Array, name = 'scry-2026-12-22.zip'): Promise<Brought> => { const { job } = await p.call('import', { file: await send(p, body, name) }); await w.settled(60_000); return p.call('receipt', { job }); };
const give = (p: Person, z: Zip) => bring(p, zipSync(z));
const say = (r: Brought) => Object.fromEntries(r.brought.map((b) => [b.say, b.n]));
/** The same things in the same order, whatever IDs do to the order. */
const sorted = (rows: Row[]) => rows.map((r) => (Array.isArray(r.answers) ? { ...r, links: sort(r.links as Row[]), questions: sort(r.questions as Row[]), lessons: sort((r.lessons as { body: LessonBody }[]).map((l) => ({ ...l, body: cleaned(l.body) }))), cites: sort(r.cites as Row[]), files: [...(r.files as string[])].sort(), answers: sort((r.answers as Row[]).map((a) => ({ ...a, says: sort(a.says as Row[]) }))) } : r)).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
const sort = (rows: Row[]) => [...rows].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

const now = Date.now(), born = Math.floor(now / 1000) - 900 * 86_400;
const deck: FakeDeck = { born, types: [basic, reversed, cloze, occlusion], media: { 'leaf.png': png, 'bark.wav': wav }, notes: [
  { guid: 'a1', type: basic.name, deck: 'Trees', tags: 'bark forest', fields: ['What is this tree?<img src="leaf.png">', 'Oak'], cards: [{ ord: 0, type: 2, due: 910, days: 40, log: [[now - 90 * DAY, 3, 0], [now - 80 * DAY, 3], [now - 30 * DAY, 3]] }] },
  { guid: 'a2', type: reversed.name, deck: 'Trees::Bark', fields: ['birch', 'bouleau'], cards: [{ ord: 0, type: 2, due: 905, days: 20, log: [[now - 60 * DAY, 3, 0], [now - 50 * DAY, 1], [now - 15 * DAY, 3]] }, { ord: 1, type: 2, due: 901, days: 9, log: [[now - 40 * DAY, 3, 0], [now - 8 * DAY, 3]] }] },
  { guid: 'a3', type: cloze.name, deck: 'Trees', fields: ['The {{c1::cambium}} makes new wood.', ''], cards: [{ ord: 0 }] },
  { guid: 'a4', type: occlusion.name, deck: 'Trees', fields: ['{{c1::image-occlusion:rect:left=.1:top=.2:width=.2:height=.1}}<br>', '<img src="leaf.png">', 'A leaf', '', ''], cards: [{ ord: 0, type: 2, due: 920, days: 30, log: [[now - 30 * DAY, 3, 0], [now - 10 * DAY, 3]] }] },
] };

/** Somebody who has used all of it. */
async function busy(): Promise<Person> {
  const p = await w.person(), q = (sql: string, ...v: unknown[]) => w.db.prepare(sql).bind(...v).run(); await everything(w.db, p.id, now); await p.call('start_with', { slug: 'blue-sky' }); await bring(p, pack(deck, 'newest'), 'Trees.apkg'); await bring(p, vault(), 'Marrow Bay.zip');
  for (let day = 0; day < 3; day++) { w.clock(now + day * DAY); const { steps } = await p.call('study', { n: 12 }); for (const s of steps) { if (s.do === 'learn') { await p.call('learned', { idea: s.idea.id, lesson: s.lesson?.id }); continue; } const b = s.question.body; await p.call('answer', { question: s.question.id, key: `k${day} ${s.key}`, took: 4000, because: s.because, reply: b.kind === 'choose' ? { text: '', how: 'chosen', pick: [day % 2] } : b.kind === 'draw' ? { text: '', how: 'drawn', drawing: 'data:image/png;base64,' + Buffer.from(png).toString('base64') } : { text: day % 2 ? 'I do not know' : s.question.answer, how: 'typed' } }); } }
  const spell = await w.db.prepare(`SELECT q.id FROM question q JOIN idea i ON i.id=q.idea WHERE i.owner=? AND q.kind='spell'`).bind(p.id).first<string>('id'); await p.call('answer', { question: spell!, reply: { text: 'Charlie Alfa Bravo Indigo November', how: 'typed' } });
  const draw = await w.db.prepare(`SELECT q.id FROM question q JOIN idea i ON i.id=q.idea WHERE i.owner=? AND q.kind='draw'`).bind(p.id).first<string>('id'); if (draw) await p.call('answer', { question: draw, reply: { text: '', how: 'drawn', drawing: 'data:image/png;base64,' + Buffer.from(png).toString('base64') } });
  const grains = new Uint8Array(600).map((_, i) => i % 251); for (const e of ['ink', 'glow']) await w.files.put(`pictures/p_busybusy01.${e}`, grains); await w.files.put('pictures/p_busybusy01.png', png); await q(`INSERT INTO picture(id,owner,scene,alt,files,created_at) VALUES('p_busybusy01',?,'An oak','An oak alone on a hill','pictures/p_busybusy01',?)`, p.id, now); await q(`UPDATE idea SET picture='p_busybusy01', origin='' WHERE id='i_thunder000'`);
  await q(`INSERT INTO talk(id,owner,thread,about,who,text,did,at) VALUES('k_busybusy01',?,'k_busybusy01','{"idea":"i_thunder000"}','you','Why is it loud?','[]',?)`, p.id, now); await p.call('archive', { ids: ['i_sheet00000'] }); await p.call('remove', { ids: ['i_place10000'] }); await p.call('set_prefs', { minutes: 25, voice: 'Ashley' });
  await w.settled(60_000); w.clock(0); return p;
}

describe('taking everything out and bringing it back', () => {
  let p: Person, z: Zip; const later = now + 5 * DAY, life = async (who: Person) => { w.clock(later); const [study, history] = [await who.call('study', { n: 20 }), await who.call('history', { limit: 100 })]; w.clock(0); return { study, history }; };
  beforeAll(async () => { p = await busy(); z = await take(p); }, 120_000);

  it('has all of it, and says what everything is', () => {
    expect(Object.keys(z)).toEqual(expect.arrayContaining(['README.md', 'library.md', 'answers.csv', 'Anki.apkg', 'scry/library.json', 'pictures/p_busybusy01.png', ...TABLES.map((t) => `data/${t}.json`), 'data/settings.json'])); expect(text(z['library.md'])).toContain('# How Storms Work');
    const ideas = data(z, 'ideas'), said = text(z['README.md']); expect(ideas.map((i) => i.title)).toContain('Air Exploding Outward'); expect(ideas.map((i) => i.title)).not.toContain('Reykjavík');
    // Every field there is, is explained.
    for (const t of TABLES) for (const row of data(z, t)) for (const k of Object.keys(row)) expect(said, `${t}.${k}`).toContain('`' + k + '`'); for (const i of ideas) for (const list of ['questions', 'answers', 'lessons', 'links', 'cites', 'met'] as const) for (const row of i[list] as Row[]) for (const k of Object.keys(row)) expect(said, `${list}.${k}`).toContain('`' + k + '`');
    const answers = ideas.reduce((n, i) => n + (i.answers as Row[]).length, 0), csv = text(z['answers.csv']).trim().split('\n'); expect(answers).toBeGreaterThan(20); expect(csv.length).toBeGreaterThanOrEqual(answers + 1); expect(csv[0]).toBe('when,topic,idea,question,you said,right answer,result,counted,with help,seconds,answered in');
    expect(Object.keys(z).some((n) => n.startsWith('drawings/'))).toBe(ideas.some((i) => (i.answers as Row[]).some((a) => (a.reply as Row).how === 'drawn')));
  });

  it('comes back the same for somebody else on the same server, with IDs of its own', async () => {
    const q = await w.person(), r = await give(q, z); expect(r.error).toBe(''); expect(r).toMatchObject({ state: 'done', kind: 'scry' });
    // Nothing is lost on the way. A covered picture nobody had read is still waiting, and says so again.
    expect(r.left.map((l) => [l.n, l.examples])).toEqual([[1, ['A leaf']]]); expect(r.covered?.n).toBe(1);
    const back = await take(q), change = await mover(q.id, (JSON.parse(text(z['scry/library.json'])) as { library: string }).library), shipped = new Set(starters.flatMap((s) => s.pictures.map((x) => x.id))), to = (id: string) => (shipped.has(id) ? id : change(id)); const theirs = (v: Row[]) => moved(v, to).map((x) => ({ ...x, ...(x.origin ? { origin: String(x.origin).replace(/(?<=^|:)[a-z]_[0-9a-z]{4,40}(?=:|$)/g, to) } : {}) }));
    for (const t of TABLES) { const was = sorted(theirs(data(z, t))), is = sorted(data(back, t)); if (t === 'files') { const plain = (rows: Row[]) => rows.map((x) => ({ ...x, path: String(x.path).slice(-4) })); expect(plain(is)).toEqual(plain(was)); } else if (t === 'history') expect(is.filter((e) => e.op !== 'import' || e.at !== is.at(-1)!.at).length).toBeGreaterThanOrEqual(was.length); else expect(is, t).toEqual(was); }
    // Nobody sees the difference: the same things to do today, and the same past. Only where two are equally urgent may the order differ, because IDs decide it.
    const a = await life(p), b = await life(q); expect(b.study.steps.length).toBeGreaterThan(5); const what = (x: typeof a) => x.study.steps.map((s) => `${s.do} ${s.idea.title}`).sort(); expect(what(b)).toEqual(what(a)); const numbers = (x: typeof a) => Object.entries(x.study.today).filter(([, v]) => typeof v === 'number'); expect(numbers(b)).toEqual(numbers(a)); const past = (x: typeof a) => x.history.answers.filter((h) => h.title !== 'Reykjavík').map((h) => `${h.at} ${h.title} ${h.prompt} ${h.said} ${h.outcome} ${h.expected}`).sort(); expect(past(b)).toEqual(past(a));
    expect(JSON.parse(text(back['data/settings.json']))).toMatchObject({ minutes: 25 }); expect(await (await q.raw('media/picture/' + to('p_busybusy01'))).arrayBuffer()).toEqual(png.buffer.slice(png.byteOffset, png.byteOffset + png.length));
    // The first person still has theirs, untouched.
    const still = await take(p); for (const t of TABLES) expect(data(still, t), t).toEqual(data(z, t));
    // Twice is once.
    const again = await give(q, z); expect(say(again)).toEqual({ [`ideas were here already`]: data(z, 'ideas').length }); expect(data(await take(q), 'ideas').length).toBe(data(z, 'ideas').length);
  });

  it('comes home to the same IDs after the account is deleted', async () => {
    const q = await w.person(), had = await give(q, z); expect(had.state).toBe('done'); const mine = await take(q); await q.call('delete_account', { email: q.email }); const again = await w.person(q.email), r = await give(again, mine); expect(r.error).toBe('');
    const back = await take(again); for (const t of TABLES.filter((x) => x !== 'history')) expect(sorted(data(back, t)), t).toEqual(sorted(data(mine, t)));
  });

  it('brings back a topic deleted since, and one undo takes it away again', async () => {
    const id = 't_everything0'; await p.call('remove', { ids: [id] }); const r = await give(p, z); expect(say(r)).toMatchObject({ topic: 1, ideas: 4 }); expect((await p.call('topic', { id })).ideas.length).toBeGreaterThan(2);
    await p.call('undo', { event: r.event }); expect((await p.call('library', {})).topics.map((t) => t.id)).not.toContain(id);
  });
});

describe('the package for Anki', () => {
  it('is a sound collection: a deck a topic, one awake card an idea, with its day and its reviews', async () => {
    const p = await w.person(); await bring(p, pack(deck, 'older'), 'Trees.apkg'); const inside = unzipSync((await take(p))['Anki.apkg']!), dir = mkdtempSync(join(homedir(), '.cache/tmp/scry-out-')); try {
      writeFileSync(join(dir, 'c'), inside['collection.anki21']!); const db = new DatabaseSync(join(dir, 'c'), { readOnly: true }); expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
      expect(db.prepare('SELECT COUNT(*) n FROM notes').get()).toEqual({ n: 3 }); expect(db.prepare('SELECT COUNT(*) n FROM cards WHERE queue>=0').get()).toEqual({ n: 3 }); expect(db.prepare('SELECT COUNT(*) n FROM revlog').get()).toEqual({ n: 8 });
      const decks = Object.values(JSON.parse((db.prepare('SELECT decks FROM col').get() as { decks: string }).decks) as Record<string, { name: string }>).map((d) => d.name); expect(decks).toEqual(expect.arrayContaining(['Trees', 'Trees::Bark'])); expect(JSON.parse(text(inside.media))).toEqual({ 0: expect.stringMatching(/^scry-f_.*\.png$/) as string }); expect(inside['0']).toEqual(png); db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('an export that has been through somebody else’s hands', () => {
  it('brings in only what is what it says it is', async () => {
    const p = await w.person(), victim = await w.person(); await victim.call('start_with', { slug: 'blue-sky' }); const theirs = (await w.db.prepare('SELECT id, title FROM idea WHERE owner=? LIMIT 1').bind(victim.id).first<{ id: string; title: string }>())!;
    const at = '2026-01-02T03:04:05.000Z', topic = { id: 't_hostile001', title: 'Hostile', state: 'learning', created: at, updated: at }, idea = { id: 'i_hostile001', topic: 't_hostile001', title: '<img src=x onerror=alert(1)>', claim: 'A', created: at, updated: at, picture: 'p_nothere001', memory: null, links: [{ to: theirs.id, how: 'needs', created: at }], cites: [], files: [], met: [],
      questions: [{ id: 'q_hostile001', rung: 3, prompt: 'Q', answer: 'A', parts: [], why: '', body: { kind: 'recall', accept: [], long: false }, media: { kind: 'image', src: 'https://evil.test/x.png', alt: '' } }, { id: 'q_hostile002', rung: 3, prompt: { not: 'words' }, answer: 'A', parts: [], body: { kind: 'recall' } }],
      lessons: [{ id: 'l_hostile001', purpose: 'teach', body: { kind: 'steps', steps: [{ say: 'Look', svg: '<svg viewBox="0 0 400 400"><script>alert(1)</script><path d="M10 10 L50 50" onclick="alert(1)"/></svg>' }] } }, { id: 'l_hostile002', purpose: 'teach', body: { kind: 'clip', url: 'javascript:alert(1)', from: 0, to: 1 } }],
      answers: [{ id: 'a_hostile001', at, question: 'q_hostile001', outcome: 'right', says: [{ idea: theirs.id, outcome: 'miss', counts: true }, { idea: 'i_hostile001', outcome: 'right', counts: true }] }] };
    const z: Zip = { 'scry/library.json': bytes('{"format":1,"library":"x","ideas":1}'), 'data/topics.json': bytes(JSON.stringify([topic])), 'data/ideas.json': bytes(JSON.stringify([idea, { id: 'i_hostile002', topic: 't_unknown001', title: 'Lost' }, 7, { id: 5 }], null, 2)), 'data/sources.json': bytes(JSON.stringify([{ id: 's_hostile001', kind: 'web', title: 'S', url: 'javascript:alert(1)', text: '' }])),
      'data/files.json': bytes(JSON.stringify([{ id: 'f_chostile01', name: 'x', type: 'image/svg+xml', created: at, path: 'files/x.svg' }, { id: 'f_hostile002', name: 'up', type: 'image/png', created: at, path: '../../etc/passwd' }])), 'files/x.svg': bytes('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      'data/history.json': bytes(JSON.stringify([{ at, actor: 'you', op: 'archive', ref: theirs.id, say: 'Put away', undo: JSON.stringify([{ table: 'idea', id: theirs.id, gone: true }]) }])), 'data/settings.json': bytes('{"minutes":100000}') };
    const r = await give(p, z); expect(r.error).toBe(''); expect(r.state).toBe('done'); expect(say(r)).toMatchObject({ topic: 1, idea: 1, question: 1 });
    const back = await take(p), i = data(back, 'ideas')[0]!; expect(i).toMatchObject({ title: '<img src=x onerror=alert(1)>', picture: null, links: [] }); expect((i.questions as Row[])[0]!.media).toBe(null); expect(JSON.stringify(i.lessons)).not.toMatch(/script|onclick|javascript/); expect((i.lessons as Row[]).length).toBe(1); expect((i.answers as { says: Row[] }[])[0]!.says.length).toBe(1);
    expect(data(back, 'sources')[0]!.url).toBe(''); expect((await p.raw('media/file/f_chostile01')).status).toBe(400); expect((await p.call('me', {})).prefs.minutes).toBe(10); expect(data(back, 'history').some((e) => e.undo)).toBe(false);
    expect((await w.db.prepare('SELECT COUNT(*) n FROM evidence WHERE owner<>? AND idea=?').bind(victim.id, theirs.id).first('n'))).toBe(0); expect((await victim.call('idea', { id: theirs.id })).title).toBe(theirs.title);
    const event = (await w.db.prepare(`SELECT seq FROM event WHERE owner=? AND op='archive'`).bind(p.id).first<number>('seq'))!; await expect(p.call('undo', { event })).rejects.toMatchObject({ code: 'not_found' });
  });
});

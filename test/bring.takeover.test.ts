/** The day the first version hands over: everyone's library, their history and their dates, and a paying person who notices nothing. */
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { run } from '../scripts/takeover.mjs';
import { settle } from '../src/server/learn/log.ts';
import { learn } from '../src/server/learn/schedule.ts';
import { numbered } from '../src/server/bring/v1/cards.ts';
import { memoryOf } from '../src/server/db/rows.ts';
import type { Ctx } from '../src/server/env.ts';
import { EVERYONE } from '../src/shared/memory.ts';
import { database } from './learn.db.ts';
import { DAY, handedOver, LAPTOP, live, NOW, people, POEM, READER, type Known } from './fixtures/bring/live.ts';
import { world, type World } from './world.ts';

let dir: string, k: Known; const at = (name: string) => join(dir, name);
beforeAll(() => { dir = mkdtempSync(join(homedir(), '.cache/tmp/scry-takeover-')); const l = live(at('live.sqlite')); k = people(l); l.db.close(); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const copy = (name: string, change?: (db: DatabaseSync) => void) => { copyFileSync(at('live.sqlite'), at(name)); if (change) { const db = new DatabaseSync(at(name)); change(db); db.close(); } return at(name); };
const open = (name: string) => { const db = new DatabaseSync(at(name)); return { all: (sql: string, ...v: (string | number)[]) => db.prepare(sql).all(...v) as Record<string, any>[], one: (sql: string, ...v: (string | number)[]) => db.prepare(sql).get(...v) as Record<string, any>, close: () => db.close() }; };
const IDEA = `SELECT i.*, t.title topic_title, t.state topic_state, t.origin topic_origin, m.s, m.at, m.due, m.reps, m.lapses, m.misses, m.solid, m.rung FROM v1_number v JOIN idea i ON i.id=v.id JOIN topic t ON t.id=i.topic LEFT JOIN memory m ON m.idea=i.id WHERE v.kind='card' AND v.n=?`;

describe('taking over', () => {
  test('everything comes over, and nothing old is touched', async () => {
    const t = await run(copy('one.sqlite'), { sql: at('one.sql') }), { counts: c } = t, db = open('one.sqlite'), before = open('live.sqlite');
    expect(t.people).toBe(4); expect(c.cards).toBe(before.one('SELECT COUNT(*) n FROM items').n); expect(c.ideas + c.kept).toBe(c.cards); expect(c.reviews).toBe(before.one('SELECT COUNT(*) n FROM reviews').n); expect(c.answers).toBe(c.reviews);
    expect(db.one('SELECT COUNT(*) n FROM answer').n).toBe(c.reviews); expect(t.begun).toBe(0); expect(c).toMatchObject({ kept: 9, archived: 1, waiting: 1, links: 1, retries: 1 });
    for (const table of ['users', 'subscriptions', 'ledger', 'usage', 'agent_tokens', 'push_subscriptions', 'readwise_connections', 'items', 'reviews', 'ideas', 'interactions']) { const cols = before.all(`SELECT name FROM pragma_table_info('${table}')`).map((x) => `"${x.name}"`).join(','); expect(db.all(`SELECT ${cols} FROM ${table}`), table).toEqual(before.all(`SELECT ${cols} FROM ${table}`)); }

    // Every date to the second, and nobody finds more waiting than before.
    const due = before.all(`SELECT id, max(due_at,snoozed_until) due FROM items WHERE reps>0 AND deleted_at=0 AND snoozed_until<253402214400`); expect(due.length).toBeGreaterThan(8);
    for (const { id, due: when } of due) expect(db.one(IDEA, id).due, `card ${id}`).toBe(when * 1000);
    db.close(); before.close();
  });

  test('each kind of card is what it was', async () => {
    const db = open('one.sqlite'), of = (n: number) => db.one(IDEA, n), asks = (n: number) => db.all(`SELECT q.* FROM question q JOIN v1_number v ON v.id=q.idea AND v.kind='card' WHERE v.n=? ORDER BY q.created_at`, n), said = (n: number) => db.all(`SELECT a.* FROM answer a JOIN v1_number v ON v.id=a.idea AND v.kind='card' WHERE v.n=? ORDER BY a.at`, n);
    expect(of(k.france!)).toMatchObject({ title: 'Capital of France?', claim: 'Paris', topic_title: 'Capitals', topic_state: 'learning', section: '', reps: 4, misses: 0, solid: 1, taught_at: (NOW - 60 * DAY) * 1000, archived_at: 0, deleted_at: 0 }); expect(asks(k.france!)).toMatchObject([{ kind: 'recall', prompt: 'Capital of France?', answer: 'Paris', asked: 5 }]);
    const [lyon, again] = said(k.france!); expect(JSON.parse(lyon!.reply)).toEqual({ text: 'Lyon', how: 'typed' }); expect(lyon).toMatchObject({ outcome: 'miss', counts: 1, via: 'app', at: (NOW - 60 * DAY) * 1000 }); expect(JSON.parse(lyon!.judged)).toMatchObject({ note: 'Lyon is its third city.', by: 'model' }); expect(again).toMatchObject({ outcome: 'right', counts: 0 });
    // Missed twice running, so it is asked about gently; it keeps its place between the two and its two lapses.
    expect(of(k.mongolia!)).toMatchObject({ section: 'Asia', misses: 2, solid: 0, lapses: 2 }); expect(of(k.japan!).section).toBe('Asia 2');
    // Left alone inside a topic that was not: it stands on its own, still left alone.
    expect(of(k.peru!)).toMatchObject({ topic_title: 'Capitals: South America', topic_state: 'paused' }); expect(of(k.moon!).topic_state).toBe('paused');
    expect(of(k.snoozed!).due).toBe((NOW + 4 * DAY + 5) * 1000); expect(of(k.archived!).archived_at).toBeGreaterThan(0); expect(of(k.new!)).toMatchObject({ taught_at: 0, reps: null }); expect(of(k.deleted!).deleted_at).toBe((NOW - 2 * DAY) * 1000); expect(of(k.inGone!).deleted_at).toBe((NOW - 6 * DAY) * 1000);

    const ice = of(k.ice!); expect(ice).toMatchObject({ made_by: 'agent:laptop', topic_title: 'Water' }); expect(ice.text).toContain('Ice cubes ride high in the glass.'); expect(asks(k.ice!)[0]!.why).toBe('Ice cubes ride high in the glass.'); expect(said(k.ice!)).toMatchObject([{ via: 'agent:laptop', took: 4200 }, { outcome: 'close' }]);
    expect(db.all('SELECT s.kind, s.title, s.url, s.note FROM cite c JOIN source s ON s.id=c.source WHERE c.idea=? ORDER BY s.title', ice.id)).toEqual([{ kind: 'video', title: 'Ice, slowly', url: 'https://example.test/film', note: 'Four minutes' }, { kind: 'web', title: 'example.test', url: 'https://example.test/ice', note: '' }]);
    expect(JSON.parse(db.one('SELECT raw FROM original WHERE idea=?', ice.id).raw).tags.toSorted()).toEqual(['kitchen', 'physics']); expect(db.one(`SELECT a, b FROM link WHERE how='needs'`)).toEqual({ a: ice.id, b: of(k.steam!).id });
    // Whatever looks like code in a card is only words.
    expect(asks(k.html!)[0]).toMatchObject({ prompt: 'Which <b>tag</b> & entity make "bold"?', answer: "<b>, or <strong>; 'tis \\so {{c1::simple}} 🌊" });
    const maxim = asks(k.maxim!)[0]!; expect(maxim).toMatchObject({ kind: 'recite', prompt: 'The maxim at Delphi?' }); expect(JSON.parse(maxim.body)).toMatchObject({ line: 'Know thyself', before: '' }); expect(JSON.parse(said(k.maxim!)[0]!.judged).diff).toEqual([{ text: 'Know', is: 'same' }, { text: 'yourself', is: 'extra' }, { text: 'thyself', is: 'missing' }]);

    const poem = db.all(`SELECT i.title, i.claim, i.kind, i.section, t.kind how, (SELECT COUNT(*) FROM question q WHERE q.idea=i.id) asks FROM idea i JOIN topic t ON t.id=i.topic WHERE t.title='Kettle Song' ORDER BY i.position`); expect(poem.map((p) => p.claim)).toEqual(POEM); expect(poem[0]).toMatchObject({ title: 'Line 1', kind: 'line', how: 'text', section: '' }); expect(Math.min(...poem.map((p) => p.asks))).toBeGreaterThan(1);
    const third = db.one(`SELECT q.prompt, q.body FROM question q JOIN idea i ON i.id=q.idea JOIN topic t ON t.id=i.topic WHERE t.title='A gap' AND i.claim=? AND q.rung=3`, POEM[2]!); expect(JSON.parse(third.body).line).toBe(POEM[2]);
    expect(db.one(`SELECT origin, made_by FROM topic WHERE title='Kitchen numbers'`)).toEqual({ origin: `v1:${k.starter}`, made_by: 'scry' }); expect(db.all('SELECT title FROM topic WHERE owner=1 AND deleted_at=0 ORDER BY position LIMIT 1')).toEqual([{ title: 'Water' }]);
    expect(of(k.long!)).toMatchObject({ topic_title: 'Tables' }); expect(asks(k.long!)[0]!.answer).toBe('Ω'.repeat(1500)); expect(of(k.long!).text).toContain('Ünïcode, over and over.'); db.close();
  });

  test('highlights are highlights again, and only what was studied or rewritten is an idea', async () => {
    const db = open('one.sqlite'), marks = db.all(`SELECT h.key, h.used_at>0 used, s.title, s.deleted_at>0 gone FROM highlight h JOIN source s ON s.id=h.source WHERE h.owner=4 ORDER BY h.place`);
    expect(marks.filter((m) => m.title === 'The Slow Harbour')).toEqual([{ key: 'readwise:90101', used: 1, title: 'The Slow Harbour', gone: 0 }, { key: 'readwise:90102', used: 0, title: 'The Slow Harbour', gone: 0 }, { key: 'readwise:90103', used: 1, title: 'The Slow Harbour', gone: 0 }]);
    expect(marks.filter((m) => m.title === 'An Unread Shelf')).toHaveLength(5); expect(marks.find((m) => m.title === 'Letters to a Beekeeper')).toMatchObject({ gone: 1 }); expect(db.all('SELECT title, origin FROM topic WHERE owner=4')).toEqual([{ title: 'The Slow Harbour', origin: 'readwise:901' }]);
    expect(db.one(IDEA, k.marked!)).toMatchObject({ topic_title: 'The Slow Harbour', reps: 2 }); expect(db.one(IDEA, k.marked!).title).toMatch(/^The tide does not decide/); expect(db.one(IDEA, k.unread!)).toBeUndefined(); expect(db.one(IDEA, k.rewritten!)).toMatchObject({ title: 'What does a rope remember?' });
    expect(db.one(`SELECT kind, url, text FROM source WHERE owner=4 AND title='Why lighthouses blink'`)).toMatchObject({ kind: 'web', url: 'https://example.test/lights' }); db.close();
  });

  test('again changes nothing; what they did in the old version since comes over; what they did in the new one stays', async () => {
    const again = await run(at('one.sqlite')); expect(again.wrote).toEqual({}); expect(again.due).toBeGreaterThan(8);
    const db = new DatabaseSync(at('one.sqlite')); db.exec(`UPDATE items SET due_at=due_at+${DAY}, reps=reps+1 WHERE id IN (${k.france},${k.two}); UPDATE items SET prompt='Capital of the French?' WHERE id=${k.france}; INSERT INTO event(owner,at,actor,op) VALUES(2,1,'you','edit')`); const was = db.prepare(`SELECT m.due FROM memory m JOIN v1_number v ON v.id=m.idea AND v.kind='card' WHERE v.n=?`), before = { france: was.get(k.france!)!.due as number, two: was.get(k.two!)!.due as number }; db.close();
    const more = await run(at('one.sqlite')); expect(more).toMatchObject({ begun: 1, wrote: { memory: 1, idea: 1, question: 1, original: 1 } }); const after = open('one.sqlite');
    expect(after.one(IDEA, k.france!)).toMatchObject({ due: before.france + DAY * 1000, title: 'Capital of the French?' }); expect(after.one(IDEA, k.two!).due).toBe(before.two); after.close();
  });

  test('forward, back for some days, and forward again: what was added and answered on both sides counts, and nobody is in the way of anybody', async () => {
    const file = copy('back.sqlite'); await run(file); const raw = () => new DatabaseSync(file), T = NOW * 1000, card = (n: number) => { const db = open('back.sqlite'); try { return db.one(`SELECT i.id, i.topic, i.taught_at, i.title, q.id question, m.*, b.held base FROM v1_number v JOIN idea i ON i.id=v.id LEFT JOIN question q ON q.idea=i.id LEFT JOIN memory m ON m.idea=i.id LEFT JOIN base b ON b.idea=i.id WHERE v.kind='card' AND v.n=?`, n); } finally { db.close(); } };
    // Ada answers one thing here, makes something new, and an agent of hers lists her cards, which gives the new one a number.
    const db = database(file), ctx = { db, owner: 1, tz: 'America/Chicago', now: T } as Ctx, was = card(k.france!);
    await settle(ctx, [{ idea: was.id, at: T, answer: 'a_here', question: was.question, tz: '', outcome: 'right', help: 0, already: 0, main: true }], [
      db.prepare(`INSERT INTO answer(id,owner,idea,question,asked,at,reply,outcome,judged) VALUES('a_here',1,?,?,'{}',?,'{}','right','{}')`).bind(was.id, was.question, T), db.prepare(`INSERT INTO event(owner,at,actor,op) VALUES(1,?,'you','answer')`).bind(T),
      db.prepare(`INSERT INTO idea(id,owner,topic,title,claim,position,created_at,updated_at) VALUES('i_new',1,?,'New here','It is.',1,?,?)`).bind(was.topic, T, T)]);
    await numbered(ctx); const here = card(k.france!); expect(here).toMatchObject({ ours: 1, reps: was.reps + 1 }); expect(card(1_000_000_000).title).toBe('New here');

    // Days in the first version: a new card, a new one learned, and three known ones asked again, one of them the one she answered here.
    const v1 = raw(), at = NOW + 40 * DAY, study = (n: number, verdict: string) => { const c = v1.prepare('SELECT user_id, prompt, answer FROM items WHERE id=?').get(n) as Record<string, any>; v1.prepare(`INSERT INTO reviews(user_id,item_id,at,answer,verdict,reason,judge,via,graded_prompt,graded_expected) VALUES(?,?,?,?,?,'','exact','typed',?,?)`).run(c.user_id, n, at, c.answer, verdict, c.prompt, c.answer); v1.prepare('UPDATE items SET reps=reps+1, stability=30, difficulty=5, last_review=?, due_at=? WHERE id=?').run(at, at + 30 * DAY + 7, n); };
    const { lastInsertRowid } = v1.prepare(`INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at) VALUES(1,?1,'Capital of Ghana?','Accra',?2,?2)`).run(k.capitals!, at), added = Number(lastInsertRowid);
    for (const n of [k.france!, k.mongolia!, k.new!]) study(n, 'right'); v1.close();
    copyFileSync(file, join(dir, 'back-too.sqlite')); const t = await run(file, { sql: join(dir, 'back.sql') });

    expect(t).toMatchObject({ begun: 1, joined: 3, apart: 1 }); expect(card(added)).toMatchObject({ title: 'Capital of Ghana?', taught_at: 0 }); expect(card(1_000_000_000).title).toBe('New here');
    for (const n of [k.mongolia!, k.new!]) expect(card(n)).toMatchObject({ due: (at + 30 * DAY + 7) * 1000, at: at * 1000, ours: 0 }); expect(card(k.new!).taught_at).toBe(at * 1000);
    // Asked in both: its memory is what this answer makes of what she knew here.
    const both = card(k.france!), one = (await database(file).prepare('SELECT * FROM answer WHERE idea=? AND at=?').bind(both.id, at * 1000).first<{ id: string; counts: number }>())!, want = learn(both.id, memoryOf(here as never), { at: at * 1000, tz: 'America/Chicago', outcome: 'right' }, 0.9, 0, EVERYONE)!;
    expect(both).toMatchObject({ ours: 1, reps: here.reps + 1, at: at * 1000, due: want.due, s: want.s }); expect(both.due).toBeGreaterThan(here.due); expect(one.counts).toBe(1);
    expect(await run(file)).toMatchObject({ wrote: {}, joined: 0 });

    // The real database is given the same work as SQL, and is then the same.
    const too = new DatabaseSync(join(dir, 'back-too.sqlite')); too.exec(`BEGIN; ${readFileSync(join(dir, 'back.sql'), 'utf8')} COMMIT;`); too.close(); const [a, b] = [open('back.sqlite'), open('back-too.sqlite')]; for (const table of ['idea', 'question', 'memory', 'answer', 'evidence', 'base', 'taught', 'v1_number', 'highlight']) expect(b.all(`SELECT * FROM ${table}`), table).toEqual(a.all(`SELECT * FROM ${table}`)); a.close(); b.close();
  });

  test('a book nobody had begun, studied after going back, is there to study when they come forward', async () => {
    const file = copy('book.sqlite'); await run(file); const db = new DatabaseSync(file), { id: n } = db.prepare(`SELECT i.id FROM items i JOIN v1_number v ON v.kind='card' AND v.n=i.id AND v.id GLOB 'readwise:*' JOIN ideas d ON d.id=i.idea_id WHERE d.title='An Unread Shelf' LIMIT 1`).get() as { id: number };
    db.exec(`INSERT INTO event(owner,at,actor,op) VALUES(4,1,'you','edit'); INSERT INTO reviews(user_id,item_id,at,answer,verdict,reason,judge,via) SELECT user_id,id,${NOW},'x','right','','exact','typed' FROM items WHERE id=${n}; UPDATE items SET reps=1, stability=3, difficulty=5, last_review=${NOW}, due_at=${NOW + 3 * DAY} WHERE id=${n}`); db.close();
    expect(await run(file)).toMatchObject({ begun: 1, joined: 1 }); const o = open('book.sqlite'); expect(o.one(IDEA, n)).toMatchObject({ topic_title: 'An Unread Shelf', reps: 1, due: (NOW + 3 * DAY) * 1000 }); expect(o.all(`SELECT 1 FROM highlight h JOIN source s ON s.id=h.source WHERE s.title='An Unread Shelf' AND h.used_at>0`)).toHaveLength(1); o.close(); expect((await run(file)).wrote).toEqual({});
  });

  test('stops before writing when there is something it does not understand', async () => {
    const wrong: [string, string, (db: DatabaseSync) => void][] = [
      ['unknown_table', 'a table', (db) => db.exec('CREATE TABLE surprises(id INTEGER)')], ['unknown_column', 'a column', (db) => db.exec('ALTER TABLE items ADD COLUMN mood TEXT')], ['highlight', 'a passage', (db) => db.exec(`UPDATE items SET source='{"title":"No number"}' WHERE id=${k.marked}`)],
      ['time', 'milliseconds', (db) => db.exec(`UPDATE items SET due_at=due_at*1000 WHERE id=${k.france}`)], ['schedule', 'a schedule', (db) => db.exec(`UPDATE items SET stability=0 WHERE id=${k.france}`)], ['made_by', 'a maker', (db) => db.exec(`UPDATE items SET created_by='robot' WHERE id=${k.france}`)],
      ['strangers', 'somebody else’s topic', (db) => db.exec(`UPDATE items SET user_id=2 WHERE id=${k.new}`)], ['broken_reference', 'a hole', (db) => db.exec(`PRAGMA foreign_keys=OFF; DELETE FROM ideas WHERE id=${k.tides}`)], ['origin', 'an origin', (db) => db.exec(`UPDATE ideas SET origin='kindle:4' WHERE id=${k.water}`)],
      ['deep_topic', 'a topic too deep', (db) => db.exec(`UPDATE ideas SET parent_id=${k.asia} WHERE id=${k.water}`)], ['idea_diagrams', 'a drawing', (db) => db.exec(`INSERT INTO idea_diagrams(user_id,idea_id,body) VALUES(1,${k.water},'<svg/>')`)],
    ];
    for (const [name, what, change] of wrong) {
      const file = copy('wrong.sqlite', change); await expect(run(file), what).rejects.toMatchObject({ why: [expect.objectContaining({ name })] });
      const db = open('wrong.sqlite'); expect(db.all(`SELECT 1 FROM sqlite_master WHERE name='v1_number'`), what).toEqual([]); db.close();
    }
    // Looked at by a person, and let through.
    await expect(run(copy('wrong.sqlite', (db) => db.exec('CREATE TABLE surprises(id INTEGER)')), { accept: ['unknown_table'] })).resolves.toMatchObject({ people: 4 });
  });

  test('the same work as plain SQL makes the same library', async () => {
    const file = copy('plain.sqlite'); await run(copy('two.sqlite'), { sql: at('two.sql') }); const sql = readFileSync(at('two.sql'), 'utf8'), db = new DatabaseSync(file), statements = sql.split(/;\n(?=CREATE|INSERT|UPDATE|ALTER)/); expect(Math.max(...statements.map((s) => Buffer.byteLength(s)))).toBeLessThan(100_000);
    db.exec(`BEGIN; ${sql} COMMIT;`); db.exec(`BEGIN; ${sql.replace(/^(CREATE|ALTER).*?;$/gms, '')} COMMIT;`); db.close(); const a = open('two.sqlite'), b = open('plain.sqlite');
    for (const table of ['topic', 'idea', 'question', 'memory', 'answer', 'source', 'cite', 'link', 'original', 'highlight', 'v1_number', 'v1_event', 'v1_retry']) expect(b.all(`SELECT * FROM ${table}`), table).toEqual(a.all(`SELECT * FROM ${table}`));
    a.close(); b.close();
  });
});

describe('the day after, in the app', () => {
  let w: World; beforeAll(async () => { w = await world(); await run(copy('day.sqlite'), { sql: at('day.sql') }); await handedOver(w, at('live.sqlite'), at('day.sql')); }, 120_000); afterAll(() => w.stop());

  test('a paying person is the same paying person, with the same things to do', async () => {
    const ada = await w.person('ada@example.test'), old = open('live.sqlite'), me = await ada.call('me', {}); expect(ada.id).toBe(1);
    expect(me).toMatchObject({ email: 'ada@example.test', plan: { state: 'active', open: true, pays: true, until: (NOW + 20 * DAY) * 1000, allowance: 3_500_000, used: 120_000 }, reminder: { on: true, chosen: true, minute: 480, devices: 1 } }); expect(me.agents.map((a) => [a.name, a.writes])).toEqual([['laptop', true], ['reader', false]]);
    // What the first version would have asked today, less what they had told it to leave alone, is what this one asks.
    const was = old.all(`SELECT i.id, i.prompt FROM items i JOIN ideas d ON d.id=i.idea_id WHERE i.user_id=1 AND i.reps>0 AND i.deleted_at=0 AND d.deleted_at=0 AND max(i.due_at,i.snoozed_until)<? AND d.id NOT IN (SELECT idea_id FROM paused_topics) ORDER BY i.id`, NOW + 60);
    const { steps } = await ada.call('study', { n: 40 }), asked = steps.filter((s) => s.do === 'ask'); expect(was.length).toBeGreaterThan(2); expect(asked.map((s) => s.idea.title).toSorted()).toEqual(was.map((x) => x.prompt).toSorted());
    // Their next answer builds on what they knew, and the date moves on from there.
    const france = asked.find((s) => s.idea.title === 'Capital of Mongolia?')!, r = await ada.call('answer', { question: france.question.id, reply: { text: 'Ulaanbaatar', how: 'typed' }, because: 'due', key: 'first' }); expect(r.outcome).toBe('right'); expect(r.memory.reps).toBe(4); expect(r.due).toBeGreaterThan(Date.now() + DAY * 1000 / 2);
    const past = await ada.call('history', { idea: france.idea.id, limit: 50 }); expect(past.answers).toHaveLength(4); expect(past.answers.map((a) => a.outcome)).toEqual(['right', 'miss', 'miss', 'right']); old.close();
  });

  test('the agents they use go on working, with the tokens they have', async () => {
    const as = (token: string) => (path: string, body?: unknown) => fetch(new URL(path, w.url), { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const r = await as(LAPTOP)('api/v2/library', {}); expect(r.status).toBe(200); expect(JSON.stringify(await r.json())).toContain('Capitals'); expect((await as(READER)('api/v2/set_prefs', { minutes: 5 })).status).toBe(403);
  });

  test('someone whose trial is over still has everything, and nobody is given another', async () => {
    const ben = await w.person('ben@example.test'), me = await ben.call('me', {}); expect(ben.id).toBe(2); expect(me).toMatchObject({ plan: { state: 'ended', open: false }, counts: { topics: 1, ideas: 2, answers: 1 } }); await expect(ben.call('study', { n: 5 })).rejects.toMatchObject({ code: 'plan' });
    const zip = await ben.raw('api/v2/export.zip'); expect(zip.status).toBe(200); expect((await zip.arrayBuffer()).byteLength).toBeGreaterThan(1000); const cy = await w.person('cy@example.test'); expect((await cy.call('me', {})).plan.state).toBe('trial');
  });

  test('someone who reads finds their books where highlights are kept', async () => {
    const dot = await w.person('dot@example.test'), { sources, readwise } = await dot.call('highlights', {}); expect(readwise).toMatchObject({ connected: true }); expect(sources.map((s) => [s.title, s.count, s.fresh, !!s.topic]).toSorted()).toEqual([['An Unread Shelf', 5, 5, false], ['The Slow Harbour', 3, 1, true], ['Why lighthouses blink', 0, 0, false]]);
  });
});

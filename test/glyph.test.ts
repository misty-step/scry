/** Per-item glyph assignment across v1 takeover, v1 API, Anki/CSV/Markdown import, library writes, and the one-time repair script. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { run as takeover } from '../scripts/takeover.mjs';
import { repair } from '../scripts/repair-glyphs.mjs';
import { glyphFor, glyphsFor } from '../src/server/db/glyph.ts';
import { convert, type NoteType } from '../src/server/bring/anki/note.ts';
import { markdown, rows } from '../src/server/bring/notes.ts';
import { basic, pack } from './fixtures/bring/anki.ts';
import { live, NOW, DAY } from './fixtures/bring/live.ts';
import { world, type World } from './world.ts';

const NATO: [string, string][] = [
  ['A', 'Alfa'], ['B', 'Bravo'], ['C', 'Charlie'], ['D', 'Delta'], ['E', 'Echo'], ['F', 'Foxtrot'],
  ['G', 'Golf'], ['H', 'Hotel'], ['I', 'India'], ['J', 'Juliett'], ['K', 'Kilo'], ['L', 'Lima'],
  ['M', 'Mike'], ['N', 'November'], ['O', 'Oscar'], ['P', 'Papa'], ['Q', 'Quebec'], ['R', 'Romeo'],
  ['S', 'Sierra'], ['T', 'Tango'], ['U', 'Uniform'], ['V', 'Victor'], ['W', 'Whiskey'], ['X', 'X-ray'],
  ['Y', 'Yankee'], ['Z', 'Zulu'],
];
const AZ = NATO.map(([l]) => l);

describe('per-item glyph extraction', () => {
  it('gives every NATO phonetic alphabet item A–Z its own letter instead of N', () => {
    expect(glyphsFor(NATO.map(([l, w]) => ({ kind: 'fact', title: `NATO alphabet: ${l}`, claim: w })), 'NATO phonetic alphabet')).toEqual(AZ);
    expect(glyphsFor(NATO.map(([l, w]) => ({ kind: 'fact', title: `What is the NATO word for ${l}?`, claim: w })), 'NATO phonetic alphabet')).toEqual(AZ);
    expect(glyphsFor(NATO.map(([l, w]) => ({ kind: 'fact', title: `What is a NATO word for ${l}?`, claim: w })), 'NATO phonetic alphabet')).toEqual(AZ);
    expect(glyphsFor(NATO.map(([l, w]) => ({ kind: 'fact', title: `NATO alphabet: ${w}`, claim: l })), 'NATO phonetic alphabet')).toEqual(AZ);
  });

  it('works for single NATO items, mixed topics, and other shared-prefix decks', () => {
    expect(glyphFor('fact', 'NATO alphabet: A', 'Alfa')).toBe('A');
    expect(glyphFor('fact', 'NATO alphabet: I', 'India')).toBe('I');
    expect(glyphFor('fact', 'NATO alphabet: N', 'November')).toBe('N');
    expect(glyphFor('fact', 'What is the NATO word for A?', 'Alfa', { topic: 'NATO phonetic alphabet' })).toBe('A');
    expect(glyphFor('fact', 'What is the NATO word for I?', 'India', { topic: 'NATO phonetic alphabet' })).toBe('I');
    expect(glyphFor('fact', 'What is the NATO phonetic alphabet?', 'Spelling alphabet', { topic: 'NATO phonetic alphabet' })).toBe('N');

    expect(glyphsFor([
      { kind: 'fact', title: 'NATO alphabet: A', claim: 'Alfa' },
      { kind: 'fact', title: 'NATO alphabet: B', claim: 'Bravo' },
      { kind: 'fact', title: 'What is the NATO word for C?', claim: 'Charlie' },
      { kind: 'fact', title: 'What is the NATO word for D?', claim: 'Delta' },
      { kind: 'fact', title: "Why does Juliett have two t's?", claim: 'So French speakers pronounce the final t.' },
    ], 'NATO phonetic alphabet')).toEqual(['A', 'B', 'C', 'D', 'J']);

    expect(glyphsFor([
      { kind: 'fact', title: 'HTTP status: 200', claim: 'OK' },
      { kind: 'fact', title: 'HTTP status: 404', claim: 'Not Found' },
      { kind: 'fact', title: 'HTTP status: 500', claim: 'Internal Server Error' },
    ], 'HTTP Status Codes')).toEqual(['200', '404', '500']);

    expect(glyphsFor([
      { kind: 'fact', title: 'Greek letter: α', claim: 'Alpha' },
      { kind: 'fact', title: 'Greek letter: β', claim: 'Beta' },
      { kind: 'fact', title: 'Greek letter: γ', claim: 'Gamma' },
    ], 'Greek Alphabet')).toEqual(['α', 'β', 'γ']);

    expect(glyphsFor([
      { kind: 'fact', title: 'What does git rebase do?', claim: 'Reapplies commits' },
      { kind: 'fact', title: 'What does git bisect do?', claim: 'Binary searches commits' },
      { kind: 'fact', title: 'What does git cherry-pick do?', claim: 'Copies a commit' },
    ], 'Git Commands')).toEqual(['R', 'B', 'C']);

    expect(glyphFor('fact', 'Capital of Kyrgyzstan?', 'Bishkek')).toBe('K');
    expect(glyphFor('concept', 'Air Exploding Outward', 'Air expands.')).toBe('A');
    expect(glyphFor('concept', 'The Great Gatsby', 'A novel.')).toBe('G');
    expect(glyphFor('symbol', 'C++', 'A language')).toBe('C++');
    expect(glyphFor('fact', 'How do I bake bread?', 'With flour and yeast.')).toBe('B');
  });

  it('expands shared initials from visible cues and handles repeated or truncated titles', () => {
    const make = (title: string) => ({ kind: 'word' as const, title, claim: 'secret' });
    const elements = ['Carbon', 'Calcium', 'Copper'].map(make);
    expect(glyphsFor(elements)).toEqual(['Car', 'Cal', 'Cop']);
    expect(glyphsFor(elements.toReversed())).toEqual(['Cop', 'Cal', 'Car']);
    expect(glyphsFor([...elements, make('C')])).toEqual(['Car', 'Cal', 'Cop', 'C']);
    const same = Array.from({ length: 300 }, (_, n) => ({ ...make('Secret ' + n), said: 'Clue' }));
    const marks = glyphsFor(same);
    expect(new Set(marks).size).toBe(same.length);
    expect(marks.every((m) => m.startsWith('C') && m.length <= 16)).toBe(true);
    expect(glyphsFor(same.map((m) => ({ ...m, said: '' })))).not.toContain('S');
  });

  it('works in Anki note conversion, CSV rows, and Markdown notes', () => {
    const basicType: NoteType = { id: 1, name: 'Basic', cloze: false, fields: ['Front', 'Back'], templates: [{ name: 'Card 1', front: '{{Front}}', back: '{{FrontSide}}<hr id=answer>{{Back}}' }] };
    expect(NATO.map(([l, w]) => convert(basicType, [`NATO alphabet: ${l}`, w], [0], () => true, () => undefined, 'NATO phonetic alphabet').glyph)).toEqual(AZ);

    const table = rows({ html: false, heading: true, sure: 1, columns: [{ is: 'question', name: 'Question', values: [] }, { is: 'answer', name: 'Answer', values: [] }], rows: NATO.map(([l, w]) => [`What is the NATO word for ${l}?`, w]) }, 'NATO phonetic alphabet');
    expect(table.groups[0]!.items.map((i) => i.glyph)).toEqual(AZ);

    const md = markdown(`# NATO phonetic alphabet\n\n${NATO.map(([l, w]) => `NATO alphabet: ${l} :: ${w}`).join('\n')}\n`, 'nato.md');
    expect(md.items.map((i) => i.glyph)).toEqual(AZ);
  });
});

describe('end-to-end NATO glyph assignment and repair', () => {
  let w: World, dir: string;
  beforeAll(async () => {
    dir = mkdtempSync(join(homedir(), '.cache/tmp/scry-glyph-'));
    w = await world();
  }, 60_000);
  afterAll(async () => {
    await w.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('assigns A–Z during v1 takeover of the v1 NATO phonetic alphabet starter', async () => {
    const file = join(dir, 'v1-nato.sqlite');
    const l = live(file);
    const iso = new Date((NOW - 30 * DAY) * 1000).toISOString();
    l.put('users', { id: 1, email: 'p@example.test', auth_subject: 's1', tz: 'America/Chicago', created_at: NOW - 30 * DAY });
    l.put('user', { id: 'u1', name: '', email: 'p@example.test', emailVerified: 1, createdAt: iso, updatedAt: iso });
    l.put('identities', { subject: 'u1', learner: 1 });
    l.put('subscriptions', { user_id: 1, customer_ref: 'c1', subscription_ref: 's1', status: 'active', period_start: NOW - 10 * DAY, period_end: NOW + 20 * DAY, allowance_micros: 3_000_000 });
    const tid = l.put('ideas', { user_id: 1, title: 'NATO phonetic alphabet', summary: 'Spell anything aloud.', origin: 'starter:nato-alphabet', position: 1, created_at: NOW - 20 * DAY });
    for (const [n, [letter, word]] of NATO.entries()) {
      l.put('items', { user_id: 1, idea_id: tid, prompt: `NATO alphabet: ${letter}`, answer: word, source: 'starter · NATO phonetic alphabet', created_at: NOW - 20 * DAY + n, due_at: NOW - 20 * DAY + n });
    }
    l.db.close();

    await takeover(file);
    const db = new DatabaseSync(file, { readOnly: true });
    const glyphs = (db.prepare(`SELECT glyph FROM idea ORDER BY position`).all() as { glyph: string }[]).map((r) => r.glyph);
    db.close();
    expect(glyphs).toEqual(AZ);
  });

  it('assigns A–Z via v1 API, Anki import, and write_topic', async () => {
    const p = await w.person();
    const { token } = await p.agent();

    // 1. v1 API batch add + edit
    const res = await fetch(new URL('/api/v1/items', w.url), {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ items: NATO.map(([l, w]) => ({ question: `NATO alphabet: ${l}`, answer: w, idea: 'NATO phonetic alphabet' })) }),
    });
    expect(res.status).toBe(201);
    const lib1 = await p.call('library', {});
    const v1Topic = lib1.topics.find((t) => t.title === 'NATO phonetic alphabet')!;
    expect(v1Topic.ideas.map((i) => i.glyph)).toEqual(AZ);

    // 2. Anki .apkg import
    const apkg = pack({
      born: NOW - 100 * DAY,
      types: [basic],
      notes: NATO.map(([l, w]) => ({ guid: `nato-${l}`, type: 'Basic', deck: 'NATO Radio', fields: [`What is the NATO word for ${l}?`, w], cards: [{ ord: 0 }] })),
    }, 'newest');
    const up = await p.raw('api/v2/files?name=nato.apkg', { method: 'POST', body: apkg as unknown as BodyInit });
    const { id: fileId } = (await up.json()) as { id: string };
    await p.call('import', { file: fileId });
    await w.settled(60_000);
    const lib2 = await p.call('library', {});
    const ankiTopic = lib2.topics.find((t) => t.title === 'NATO Radio')!;
    expect(ankiTopic.ideas.map((i) => i.glyph)).toEqual(AZ);

    // 3. write_topic without explicit glyphs
    const wt = await p.call('write_topic', {
      title: 'NATO Codes',
      kind: 'set',
      ideas: NATO.map(([l, w]) => ({ title: `NATO alphabet: ${l}`, claim: `${l} is ${w}.`, kind: 'fact' as const, questions: [{ prompt: `What is the NATO word for ${l}?`, answer: w }] })),
    });
    const t3 = await p.call('topic', { id: wt.topic });
    expect(t3.ideas.map((i) => i.glyph)).toEqual(AZ);
  }, 60_000);

  it('keeps marks distinct through CSV import, incremental writes, explicit choices, edits and undo', async () => {
    const p = await w.person();
    const up = await p.raw('api/v2/files?name=Elements.csv', { method: 'POST', body: 'Question,Answer\nCarbon,C\nCalcium,Ca\nCopper,Cu\n' });
    await p.call('import', { file: (await up.json() as { id: string }).id });
    await w.settled();
    const t = (await p.call('library', {})).topics.find((t) => t.title === 'Elements')!;
    expect(t.ideas.map((i) => i.glyph)).toEqual(['Car', 'Cal', 'Cop']);

    const { topic, ideas } = await p.call('write_topic', { title: 'Names', ideas: [
      { title: 'Carbon', claim: 'Element 6' }, { title: 'Krypton', claim: 'Element 36', glyph: 'K' },
      { title: 'Potassium', claim: 'Element 19', glyph: 'C' },
    ] });
    const marks = async () => (await p.call('topic', { id: topic })).ideas.map((i) => i.glyph);
    expect(await marks()).toEqual(['Car', 'K', 'C']);
    const { idea } = await p.call('write_idea', { topic, title: 'Copper', claim: 'Element 29' });
    expect(await marks()).toEqual(['Car', 'K', 'C', 'Cop']);
    await p.call('edit', { id: ideas[1]!, title: 'Noble gas' });
    await p.call('edit', { id: idea, title: 'Calcium' });
    expect(await marks()).toEqual(['Car', 'K', 'C', 'Cal']);
    const reset = await p.call('edit', { id: ideas[1]!, glyph: '' });
    expect((await marks())[1]).toBe('N');
    await p.call('undo', { event: reset.did.event });
    await p.call('edit', { id: ideas[1]!, title: 'Other gas' });
    expect((await marks())[1]).toBe('K');
  });

  it('lets a later author choice displace only the automatic mark, with one undo', async () => {
    const p = await w.person();
    const { topic, ideas } = await p.call('write_topic', { title: 'Elements', ideas: [
      { title: 'Carbon', claim: 'Element six' }, { title: 'Iron', claim: 'Element twenty-six' },
      { title: 'Reserved', claim: 'Already taken', glyph: 'C·1' },
    ] });
    const marks = async () => (await p.call('topic', { id: topic })).ideas.map((i) => i.glyph);
    const original = ['C', 'I', 'C·1'];
    expect(await marks()).toEqual(original);
    const added = await p.call('write_idea', { topic, title: 'Chlorine', claim: 'Element seventeen', glyph: 'C' });
    expect(await marks()).toEqual(['C·2', 'I', 'C·1', 'C']);
    await p.call('undo', { event: added.did.event });
    expect(await marks()).toEqual(original);

    const edited = await p.call('edit', { id: ideas[1]!, glyph: 'C' });
    expect(await marks()).toEqual(['C·2', 'C', 'C·1']);
    await p.call('undo', { event: edited.did.event });
    expect(await marks()).toEqual(original);
    await p.call('edit', { id: ideas[1]!, glyph: 'C' });
    await p.call('edit', { id: ideas[1]!, title: 'Chosen' });
    await p.call('edit', { id: ideas[0]!, title: 'Graphite' });
    expect(await marks()).toEqual(['G', 'C', 'C·1']);
  });

  it('reserves an incoming chosen mark on both kinds of topic move, including a merged duplicate', async () => {
    const p = await w.person();
    const { topic } = await p.call('write_topic', { title: 'Elements', ideas: [{ title: 'Carbon', claim: 'Element six' }] });
    const source = await p.call('write_topic', { title: 'Other', ideas: [
      { title: 'Chlorine', claim: 'Element seventeen' }, { title: 'Chlorine', claim: 'Element seventeen', glyph: 'C' },
    ] });
    const marks = async () => (await p.call('library', {})).topics.find((t) => t.id === topic)!.ideas.map((i) => i.glyph);
    const moved = await p.call('edit', { id: source.ideas[0]!, topic });
    expect(await marks()).toEqual(['C·1', 'C']);
    await p.call('undo', { event: moved.did.event });
    expect(await marks()).toEqual(['C']);
    const { markdown } = await p.call('declaration', { peek: true });
    const block = `- Chlorine ^${source.ideas[0]}\n  Element seventeen\n`;
    const applied = await p.call('apply', { markdown: markdown.replace(block, '').replace('  Element six\n', '  Element six\n' + block) });
    expect(await marks()).toEqual(['C·1', 'C']);
    await p.call('undo', { event: applied.did.event });
    expect(await marks()).toEqual(['C']);
    expect((await p.call('topic', { id: source.topic })).ideas.map((i) => i.glyph)).toEqual(['C']);
  });

  it('keeps an author’s numeric mark when a text is cut into new lines', async () => {
    const p = await w.person(), first = 'The small boat reached the shore.', last = 'A blue heron watched it come in.';
    const { topic, ideas } = await p.call('write_topic', { title: 'Harbour', kind: 'text', ideas: [
      { kind: 'line', title: 'Line 1', claim: first, text: first }, { kind: 'line', title: 'Line 2', claim: last, text: last },
    ] });
    await p.call('edit', { id: ideas[1]!, glyph: '1' });
    const cut = await p.call('recut', { topic, lines: ['The small boat', 'reached the shore.', last], verse: true });
    const lines = (await p.call('topic', { id: topic })).ideas;
    expect(lines[2]!.id).toBe(ideas[1]);
    expect(lines.map((i) => i.glyph)).toEqual(['1·1', '2', '1']);
    await p.call('undo', { event: cut.did!.event });
    expect((await p.call('topic', { id: topic })).ideas.map((i) => i.glyph)).toEqual(['1·1', '1']);
  });

  it('reserves earlier marks when multiple import batches join an existing topic', async () => {
    const p = await w.person();
    const { topic } = await p.call('write_topic', { title: 'Catalog', ideas: [
      { title: 'Custom', claim: 'Keep this', glyph: 'Car' }, { title: 'Another', claim: 'Also keep this', glyph: 'C·1' },
    ] });
    const csv = ['Question,Answer', ...Array.from({ length: 205 }, (_, i) => `Carton${i},Box`)].join('\n');
    const up = await p.raw('api/v2/files?name=Cartons.csv', { method: 'POST', body: csv });
    await p.call('import', { file: (await up.json() as { id: string }).id, into: topic });
    await w.settled(30_000);
    const marks = (await p.call('topic', { id: topic })).ideas.map((i) => i.glyph);
    expect(marks.slice(0, 2)).toEqual(['Car', 'C·1']);
    expect(new Set(marks).size).toBe(207);
  }, 45_000);

  it('repairs already-broken production rows safely and idempotently without touching custom glyphs or engravings', async () => {
    const file = join(dir, 'prod-copy.sqlite');
    const sqlOut = join(dir, 'repair.sql');
    const l = live(file);
    const iso = new Date((NOW - 30 * DAY) * 1000).toISOString();
    l.put('users', { id: 1, email: 'p@example.test', auth_subject: 's1', tz: 'America/Chicago', created_at: NOW - 30 * DAY });
    l.put('user', { id: 'u1', name: '', email: 'p@example.test', emailVerified: 1, createdAt: iso, updatedAt: iso });
    l.put('identities', { subject: 'u1', learner: 1 });
    l.put('subscriptions', { user_id: 1, customer_ref: 'c1', subscription_ref: 's1', status: 'active', period_start: NOW - 10 * DAY, period_end: NOW + 20 * DAY, allowance_micros: 3_000_000 });
    const tid = l.put('ideas', { user_id: 1, title: 'NATO phonetic alphabet', summary: 'Spell anything aloud.', origin: 'starter:nato-alphabet', position: 1, created_at: NOW - 20 * DAY });
    for (const [n, [letter, word]] of NATO.entries()) {
      l.put('items', { user_id: 1, idea_id: tid, prompt: `NATO alphabet: ${letter}`, answer: word, source: 'starter · NATO phonetic alphabet', created_at: NOW - 20 * DAY + n, due_at: NOW - 20 * DAY + n });
    }
    l.db.close();
    await takeover(file);

    // Simulate pre-fix production state: every NATO item has glyph='N', plus customize B and attach a picture to C.
    const db = new DatabaseSync(file);
    db.exec(`UPDATE idea SET glyph='N', auto_glyph=0`);
    const rowsBefore = db.prepare(`SELECT id, title FROM idea ORDER BY position`).all() as { id: string; title: string }[];
    const idB = rowsBefore[1]!.id;
    const idC = rowsBefore[2]!.id;
    db.prepare(`UPDATE idea SET glyph='★' WHERE id=?`).run(idB);
    db.prepare(`INSERT INTO picture(id, owner, scene, alt, files, created_at) VALUES('p_custom1', 1, 'Charlie', 'Charlie', 'pictures/p_custom1', 1)`).run();
    db.prepare(`UPDATE idea SET picture='p_custom1' WHERE id=?`).run(idC);
    // Both match a historical heuristic. Neither is evidence of automatic assignment.
    db.exec(`INSERT INTO topic(id,owner,title,ink,created_at,updated_at) VALUES('t_custom',1,'Elements','ochre',1,1);
      INSERT INTO idea(id,owner,topic,title,claim,glyph,created_at,updated_at) VALUES
        ('i_potassium',1,'t_custom','K: Potassium','Potassium','K',1,1),
        ('i_krypton',1,'t_custom','K: Krypton','Krypton','K',1,1)`);
    db.close();

    // Dry-run emits SQL for A, D..M, O..Z (23 rows: skips N already right, B custom glyph, C has picture)
    const dry = await repair(file, { sql: sqlOut });
    expect(dry.topics).toBe(1);
    expect(dry.ideas).toBe(23);
    const sqlText = readFileSync(sqlOut, 'utf8');
    expect(sqlText).toContain(`AND "glyph"='N' AND "picture" IS NULL;`);
    expect(sqlText).not.toContain(idB);
    expect(sqlText).not.toContain(idC);

    // Apply SQL to the copy and verify idempotence
    const db2 = new DatabaseSync(file);
    // A user selected the same letter between planning and applying. Recheck the version.
    db2.exec(`BEGIN; UPDATE idea SET version=2 WHERE title='NATO alphabet: A'; ${sqlText}`);
    expect(db2.prepare("SELECT glyph FROM idea WHERE title='NATO alphabet: A'").get()?.glyph).toBe('N');
    db2.exec('ROLLBACK');
    db2.exec(`BEGIN; ${sqlText} COMMIT;`);
    expect(db2.prepare("SELECT glyph FROM idea WHERE id='i_potassium'").get()?.glyph).toBe('K');
    const after = db2.prepare(`SELECT title, glyph, picture FROM idea WHERE topic<>'t_custom' ORDER BY position`).all() as { title: string; glyph: string; picture: string | null }[];
    db2.close();
    expect(after[0]!.glyph).toBe('A');
    expect(after[1]!.glyph).toBe('★'); // custom preserved
    expect(after[2]!.glyph).toBe('N'); // had picture, untouched
    expect(after[2]!.picture).toBe('p_custom1');
    expect(after.slice(3).map((r) => r.glyph)).toEqual(AZ.slice(3));

    // Re-running repair reports 0 remaining changes
    const again = await repair(file);
    expect(again.ideas).toBe(0);
  });
});

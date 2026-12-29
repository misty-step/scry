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
      ideas: NATO.map(([l, w]) => ({ title: `NATO alphabet: ${l}`, claim: `${l} is ${w}.`, kind: 'fact', questions: [{ prompt: `What is the NATO word for ${l}?`, answer: w }] })),
    });
    const t3 = await p.call('topic', { id: wt.topic });
    expect(t3.ideas.map((i) => i.glyph)).toEqual(AZ);
  }, 60_000);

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
    db.exec(`UPDATE idea SET glyph='N'`);
    const rowsBefore = db.prepare(`SELECT id, title FROM idea ORDER BY position`).all() as { id: string; title: string }[];
    const idB = rowsBefore[1]!.id;
    const idC = rowsBefore[2]!.id;
    db.prepare(`UPDATE idea SET glyph='★' WHERE id=?`).run(idB);
    db.prepare(`INSERT INTO picture(id, owner, scene, alt, files, created_at) VALUES('p_custom1', 1, 'Charlie', 'Charlie', 'pictures/p_custom1', 1)`).run();
    db.prepare(`UPDATE idea SET picture='p_custom1' WHERE id=?`).run(idC);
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
    db2.exec(`BEGIN; ${sqlText} COMMIT;`);
    const after = db2.prepare(`SELECT title, glyph, picture FROM idea ORDER BY position`).all() as { title: string; glyph: string; picture: string | null }[];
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

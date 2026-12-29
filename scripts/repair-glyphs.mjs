#!/usr/bin/env node
// Finds ideas in a COPY of a Scry database whose fallback letter (`glyph`) came from a shared topic/prompt prefix
// (e.g. every card in "NATO phonetic alphabet" getting "N") and writes safe, idempotent SQL to repair them.
//
//   node scripts/repair-glyphs.mjs <copy.sqlite | export.sql> [--sql <file>] [--apply]
//
// Only ideas with `picture IS NULL` whose current `glyph` still matches the old single-card heuristic are touched,
// so custom glyphs and real engravings are never overwritten. Never touches production directly: inspect the SQL
// produced by `--sql` on a local copy first, then apply it with `wrangler d1 execute --remote --file <file>`.
import { build } from 'esbuild';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = new URL('..', import.meta.url).pathname;

/** The old single-item opener list and glyph heuristic that assigned "N" to every "NATO alphabet: A..Z" card. */
const OLD_OPENERS = new Set(`what which who whom whose when where why how is are was were be been does do did can could will would should has have had in on at of to for from with by the a an this that these those it its you we they name give define describe explain list state
  identify translate complete many much long far old often big large called known as and or not kind type sort two three four five main following mean means word term there your one if true false el la los las un una unos unas le les des du l d il lo gli uno der die das den dem ein eine
  einen het een o os um uma que qué cuál cuáles quién cómo dónde cuándo cuántos wer wie wo wann warum welche welcher welches qui quoi quel quelle comment où quand pourquoi`.split(/\s+/));

function oldGlyphFor(kind, title, answer = '') {
  if (kind === 'symbol') return title.trim().slice(0, 3);
  const number = kind === 'number' ? /\d[\d.,:°%]{0,3}/.exec(answer + ' ' + title)?.[0] : undefined;
  return number ?? [...title.replace(/^(a|an|the) /i, '').trim()][0]?.toUpperCase() ?? '·';
}

function oldLetter(kind, title, claim) {
  const words = title.match(/[\p{L}\p{N}]+/gu) ?? [], tells = (w) => !OLD_OPENERS.has(w.toLowerCase());
  return oldGlyphFor(kind, words.slice(1).find((w) => /^\p{Lu}./u.test(w) && tells(w)) ?? words.find(tells) ?? title, claim);
}

const literal = (s) => `'${String(s).replaceAll("'", "''")}'`;

let cachedGlyphsFor;
async function loadGlyphsFor() {
  if (cachedGlyphsFor) return cachedGlyphsFor;
  const made = await build({ entryPoints: [join(root, 'src/server/db/glyph.ts')], bundle: true, write: false, format: 'esm', platform: 'node', target: 'node24', logLevel: 'error' });
  cachedGlyphsFor = (await import(`data:text/javascript;base64,${Buffer.from(made.outputFiles[0].text).toString('base64')}`)).glyphsFor;
  return cachedGlyphsFor;
}

/**
 * Compute safe compare-and-swap glyph repairs for a local SQLite database.
 * When `apply` is true, runs the updates inside a transaction on `file`.
 */
export async function repair(file, { sql, apply = false } = {}) {
  const glyphsFor = await loadGlyphsFor();
  const db = new DatabaseSync(file, { readOnly: !apply });
  try {
    const topics = db.prepare(`SELECT id, title FROM topic WHERE deleted_at=0 ORDER BY id`).all();
    const byTopic = db.prepare(`SELECT id, title, claim, kind, glyph, picture FROM idea WHERE topic=? AND deleted_at=0 ORDER BY position, created_at, id`);
    const updates = [];
    let affectedTopics = 0;

    for (const t of topics) {
      const ideas = byTopic.all(t.id).filter((i) => i.kind !== 'line');
      if (!ideas.length) continue;
      const next = glyphsFor(ideas.map((i) => ({ kind: i.kind, title: i.title, claim: i.claim })), t.title);
      let topicTouched = false;
      ideas.forEach((row, idx) => {
        if (row.picture !== null) return;
        const want = next[idx];
        if (!want || want === row.glyph) return;
        // Only update glyphs that match what the old broken heuristic produced, so custom glyphs are preserved.
        const wasAuto = row.glyph === '' || row.glyph === oldLetter(row.kind, row.title, row.claim) || row.glyph === oldGlyphFor(row.kind, row.title, row.claim);
        if (!wasAuto) return;
        topicTouched = true;
        updates.push({ id: row.id, topic: t.id, from: row.glyph, to: want });
      });
      if (topicTouched) affectedTopics++;
    }

    const statements = updates.map((u) => `UPDATE "idea" SET "glyph"=${literal(u.to)} WHERE "id"=${literal(u.id)} AND "glyph"=${literal(u.from)} AND "picture" IS NULL;`);
    if (sql) writeFileSync(sql, statements.length ? statements.join('\n') + '\n' : '', { mode: 0o600 });
    if (apply && statements.length) {
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const s of statements) db.exec(s);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    }
    return { topics: affectedTopics, ideas: updates.length, updates, statements };
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const flag = (name) => { const at = args.indexOf(name); if (at < 0) return false; args.splice(at, 1); return true; };
  const option = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args.splice(at, 2)[1]; };
  const sql = option('--sql'), apply = flag('--apply'), [given, ...more] = args;
  if (!given || more.length || !existsSync(given)) {
    console.error('node scripts/repair-glyphs.mjs <copy.sqlite | export.sql> [--sql <file>] [--apply]');
    process.exit(64);
  }
  let file = given;
  if (given.endsWith('.sql')) {
    file = given.replace(/\.sql$/, '.sqlite');
    if (existsSync(file)) { console.error(`${file} already exists. Pass that file instead, or move it away.`); process.exit(64); }
    const db = new DatabaseSync(file), text = readFileSync(given, 'utf8').replace(/^CREATE TABLE IF NOT EXISTS sqlite_sequence\(name,seq\);$/m, ''), whole = /^\s*(PRAGMA[^;]*;\s*)*BEGIN\b/i.test(text);
    try { db.exec('PRAGMA foreign_keys=OFF'); if (!whole) db.exec('BEGIN'); db.exec(text); if (!whole) db.exec('COMMIT'); } catch (e) { db.close(); rmSync(file, { force: true }); console.error(`Could not load export: ${e.message}`); process.exit(1); }
    db.close();
  }
  const r = await repair(file, { sql, apply });
  console.log(`${r.ideas} idea${r.ideas === 1 ? '' : 's'} across ${r.topics} topic${r.topics === 1 ? '' : 's'} ${apply ? 'repaired' : 'would be repaired'}.${sql ? ` SQL written to ${sql}.` : ''}`);
}

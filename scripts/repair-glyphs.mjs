#!/usr/bin/env node
// Finds ideas in a COPY of a Scry database whose fallback letter (`glyph`) came from a shared topic/prompt prefix
// (e.g. every card in "NATO phonetic alphabet" getting "N") and writes safe, idempotent SQL to repair them.
//
//   node scripts/repair-glyphs.mjs <copy.sqlite | export.sql> [--sql <file>] [--apply]
//
// Restricted to unedited migrated starter cards with matching originals and repeated legacy marks.
// See scripts/repair-glyphs.md for the dry run and review procedure.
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

// A guessed initial alone cannot distinguish an automatic glyph from an author's choice.
// Recheck the migration evidence when applying the SQL, including on pre-auto_glyph copies.
const untouched = `idea.version=1 AND idea.updated_at=idea.created_at AND idea.deleted_at=0 AND idea.made_by='scry'
  AND EXISTS (SELECT 1 FROM original o WHERE o.owner=idea.owner AND o.idea=idea.id AND json_valid(o.raw)
    AND idea.origin='v1:'||json_extract(o.raw,'$.card.id') AND json_extract(o.raw,'$.card.user_id')=idea.owner
    AND json_extract(o.raw,'$.card.source') LIKE 'starter · %' AND json_extract(o.raw,'$.card.prompt')=idea.title
    AND json_extract(o.raw,'$.card.answer')=idea.claim)`;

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
    const topics = db.prepare(`SELECT id, owner, title FROM topic WHERE deleted_at=0 AND origin LIKE 'v1:%' AND made_by='scry' ORDER BY id`).all();
    const byTopic = db.prepare(`SELECT id, title, claim, kind, glyph, picture, created_at, (${untouched}) AS original_card
      FROM idea WHERE owner=? AND topic=? AND deleted_at=0 AND kind<>'line' ORDER BY position, created_at, id`);
    const updates = [], statements = [];
    let affectedTopics = 0;
    for (const t of topics) {
      const ideas = byTopic.all(t.owner, t.id);
      const legacy = ideas.filter((i) => i.original_card && i.picture === null && i.glyph === oldLetter(i.kind, i.title, i.claim));
      const groups = Map.groupBy(legacy, (i) => i.glyph);
      const repairable = new Set(legacy.filter((i) => groups.get(i.glyph).length > 1));
      if (!repairable.size) continue;
      const next = glyphsFor(ideas.map((i) => ({ ...i, fixed: repairable.has(i) || i.picture !== null ? undefined : i.glyph })), t.title);
      const before = updates.length;
      ideas.forEach((row, idx) => {
        if (!repairable.has(row) || next[idx] === row.glyph) return;
        const to = next[idx];
        updates.push({ id: row.id, topic: t.id, from: row.glyph, to });
        statements.push(`UPDATE "idea" SET "glyph"=${literal(to)} WHERE "id"=${literal(row.id)} AND owner=${literal(t.owner)} AND topic=${literal(t.id)}
          AND created_at=${literal(row.created_at)} AND ${untouched}
          AND EXISTS (SELECT 1 FROM topic t WHERE t.id=idea.topic AND t.owner=idea.owner AND t.deleted_at=0)
          AND "glyph"=${literal(row.glyph)} AND "picture" IS NULL;`);
      });
      if (updates.length > before) affectedTopics++;
    }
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

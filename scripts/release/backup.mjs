// A backup that can go back in. What `wrangler d1 export` writes cannot, as it stands: it fills a table before the ones it points to are there, and D1 refuses that.
//   node scripts/release/backup.mjs <export.sql> <restorable.sql>
// Into an empty database: node_modules/.bin/wrangler d1 execute <name> --remote --file <restorable.sql>. Production itself is better taken back with
// `wrangler d1 time-travel restore`, to the moment that swap.mjs wrote down.
import { closeSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/** An export as a database file. D1 writes out its own bookkeeping table as if it were ours. */
export function loaded(sql, into) {
  rmSync(into, { force: true }); const db = new DatabaseSync(into);
  try { db.exec('PRAGMA foreign_keys=OFF; BEGIN'); db.exec(readFileSync(sql, 'utf8').replace(/^CREATE TABLE IF NOT EXISTS sqlite_sequence\(name,seq\);$/m, '')); db.exec('COMMIT'); } finally { db.close(); }
}
const literal = (v) => (v === null ? 'NULL' : typeof v === 'string' ? `'${v.replaceAll("'", "''")}'` : v instanceof Uint8Array ? `X'${Buffer.from(v).toString('hex')}'` : String(v));
/** Every table first, then what is in them, then what watches over them. Returns the tables with a row too long for one statement, which D1 would not take. */
export function restorable(file, out) {
  const db = new DatabaseSync(file, { readOnly: true }), to = openSync(out, 'w', 0o600), long = new Set(), say = (s) => { if (Buffer.byteLength(s) > 100_000) long.add(/"(\w+)"/.exec(s)[1]); writeSync(to, s + ';\n'); };
  try {
    const all = db.prepare(`SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY rowid`).all(), tables = all.filter((o) => o.type === 'table');
    say('PRAGMA defer_foreign_keys=ON'); for (const t of tables) say(t.sql);
    for (const { name } of tables) {
      const columns = db.prepare('SELECT name FROM pragma_table_xinfo(?) WHERE hidden=0').all(name).map((c) => `"${c.name}"`).join(','), rows = db.prepare(`SELECT ${columns} FROM "${name}"`); rows.setReadBigInts(true);
      for (const r of rows.iterate()) say(`INSERT INTO "${name}"(${columns}) VALUES(${Object.values(r).map(literal).join(',')})`);
    }
    if (db.prepare(`SELECT 1 FROM sqlite_master WHERE name='sqlite_sequence'`).get()) for (const { name, seq } of db.prepare('SELECT name, seq FROM sqlite_sequence').all()) { say(`DELETE FROM sqlite_sequence WHERE name=${literal(name)}`); say(`INSERT INTO sqlite_sequence(name,seq) VALUES(${literal(name)},${seq})`); }
    for (const type of ['index', 'view', 'trigger']) for (const o of all) if (o.type === type) say(o.sql);
    return [...long];
  } finally { closeSync(to); db.close(); }
}
if (import.meta.main) { const [sql, out] = process.argv.slice(2); if (!sql || !out) { console.error('node scripts/release/backup.mjs <export.sql> <restorable.sql>'); process.exit(64); } const file = out + '.sqlite'; try { loaded(sql, file); const long = restorable(file, out); console.log(out + (long.length ? `\nRows too long for D1 in ${long.join(', ')}: put those in by hand.` : '')); } finally { rmSync(file, { force: true }); } }

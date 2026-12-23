#!/usr/bin/env node
// Fills the new version's tables in a COPY of the live database from its old ones, and checks that nobody has lost anything.
//
//   node scripts/takeover.mjs <copy> [--sql <file>] [--accept <name,name>]
//
// <copy> is a SQLite file, or the .sql file `wrangler d1 export` writes (it is loaded into a new file beside it first). The old tables are only read.
// --sql writes the same work as plain SQL, to run on the real database once the copy has been looked at. --accept lets a named trouble pass.
// It opens nothing but the file it is given, prints no one's name or words, and can be run again: what is there already is left as it is.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { existsSync, openSync, readdirSync, readFileSync, rmSync, writeSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = new URL('..', import.meta.url).pathname, server = join(root, 'src/server');
/** Every statement that makes the new tables, in the order the app itself runs them. */
export function tables() {
  const areas = readdirSync(server, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `${d.name}/schema.sql`).filter((f) => existsSync(join(server, f))).sort();
  return ['db/accounts.sql', 'db/learning.sql', ...areas].flatMap((f) => { const all = readFileSync(join(server, f), 'utf8').replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean), adds = (s) => /^ALTER TABLE \S+ ADD COLUMN /i.test(s); return [...all.filter((s) => !adds(s)), ...all.filter(adds)]; });
}
async function logic() {
  const made = await build({ entryPoints: [join(server, 'bring/v1/takeover.ts')], bundle: true, write: false, format: 'esm', platform: 'node', target: 'node24', loader: { '.md': 'text', '.txt': 'text', '.sql': 'text', '.html': 'text', '.bin': 'binary', '.wasm': 'empty' }, external: ['cloudflare:*'], logLevel: 'error' });        // nothing here learns how a person remembers, so the compiled part stays out
  return import(`data:text/javascript;base64,${Buffer.from(made.outputFiles[0].text).toString('base64')}`);
}
/** A database file, as the takeover reads and writes it. */
export function opened(file) {
  const db = new DatabaseSync(file), kept = new Map(), ready = (sql) => { let s = kept.get(sql); if (!s) { if (kept.size > 300) kept.clear(); kept.set(sql, (s = db.prepare(sql))); } return s; };
  db.exec('PRAGMA foreign_keys=ON');
  return {
    all: (sql, ...v) => ready(sql).all(...v), run: (sql, ...v) => Number(ready(sql).run(...v).changes), exec: (sql) => db.exec(sql), close: () => db.close(),
    mark(sql) { const h = createHash('sha256'); for (const row of db.prepare(sql).iterate()) h.update(JSON.stringify(Object.values(row).map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v))) + '\n'); return h.digest('hex'); },
  };
}
export async function run(file, { sql, accept = [] } = {}) {
  const { takeover } = await logic(), db = opened(file), out = sql ? openSync(sql, 'w', 0o600) : null;
  try { return await takeover(db, tables(), { accept: new Set(accept), ...(out === null ? {} : { out: (s) => writeSync(out, s + '\n') }) }); }
  catch (e) { if (out !== null) rmSync(sql, { force: true }); throw e; }
  finally { if (out !== null) closeSync(out); db.close(); }
}

if (import.meta.main) {
  const args = process.argv.slice(2), option = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args.splice(at, 2)[1]; }, sql = option('--sql'), accept = (option('--accept') ?? '').split(',').filter(Boolean), [given, ...more] = args;
  if (!given || more.length || !existsSync(given)) { console.error('node scripts/takeover.mjs <copy of the live database: a SQLite file, or the .sql file of an export> [--sql <file>] [--accept <name,name>]'); process.exit(64); }
  let file = given;
  if (given.endsWith('.sql')) {
    file = given.replace(/\.sql$/, '.sqlite'); if (existsSync(file)) { console.error(`${file} is there already. Give that instead, or move it away.`); process.exit(64); }
    const db = new DatabaseSync(file), text = readFileSync(given, 'utf8').replace(/^CREATE TABLE IF NOT EXISTS sqlite_sequence\(name,seq\);$/m, ''), whole = /^\s*(PRAGMA[^;]*;\s*)*BEGIN\b/i.test(text);        // sqlite3's own .dump brings its transaction along
    try { db.exec('PRAGMA foreign_keys=OFF'); if (!whole) db.exec('BEGIN'); db.exec(text); if (!whole) db.exec('COMMIT'); } catch (e) { db.close(); rmSync(file, { force: true }); console.error(`That export could not be loaded: ${e.message}`); process.exit(1); } db.close(); console.log(`Loaded into ${file}`);
  }
  const say = (n, one, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`, line = (a, b) => console.log(`  ${a.padEnd(22)}${b}`), began = Date.now();
  try {
    const t = await run(file, { sql, accept }), c = t.counts, wrote = Object.entries(t.wrote);
    console.log(`Everything in ${say(t.people, 'library', 'libraries')} is over. ${say(t.tables, 'table')} of the first version are exactly as they were.\n`);
    line('Topics', `${c.topics}, with ${say(c.sections, 'section')}`); line('Cards', `${c.cards} in, ${c.ideas} ideas and ${say(c.kept, 'highlight')} nobody had studied out`); line('Of those', `${c.removed} removed, ${c.archived} put away, ${c.waiting} new ones that were snoozed`);
    line('Reviews', `${c.reviews} in, ${c.answers} out`); line('Dates to come back', `${t.due}, the same to the second`); line('Beside them', `${say(c.sources, 'source')}, ${say(c.links, 'link')}, ${say(c.events, 'line')} of history, ${say(c.retries, 'receipt')}`);
    if (t.begun) line('Already begun', `${say(t.begun, 'person', 'people')}, whose changes in the new version were left alone`), line('Since then', `${say(t.joined, 'answer')} from the first version added to what they know; ${say(t.apart, 'date is', 'dates are')} the new version’s own`);
    console.log(`\n${wrote.length ? `Written: ${wrote.map(([k, n]) => `${k} ${n}`).join(', ')}` : 'Nothing was left to write'}. ${((Date.now() - began) / 1000).toFixed(1)} seconds.`);
  } catch (e) {
    if (!e.why) throw e;
    console.error('Stopped. Nothing was written.\n'); for (const w of e.why) console.error(`  ${w.name.padEnd(18)}${w.say}: ${w.n}${w.examples.length ? `, such as ${w.examples.join(', ')}` : ''}`);
    console.error('\nPut it right in the copy, or pass --accept with its name once someone has looked.'); process.exitCode = 2;
  }
}

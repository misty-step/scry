// Gives a database the tables, columns and indexes this version needs and it does not have. It only ever adds, so whatever version is running goes on as before.
import { rmSync, writeFileSync } from 'node:fs';
import { tables } from '../takeover.mjs';
import { kept } from './cloudflare.mjs';

/** What is missing, as statements. */
export function missing(at) {
  const all = tables(), adds = (s) => /^ALTER TABLE "?(\w+)"? ADD COLUMN "?(\w+)/i.exec(s), have = new Set(at.ask(`SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite%'`).map((r) => r.name.toLowerCase()));
  const altered = [...new Set(all.flatMap((s) => adds(s)?.[1] ?? []))].filter((t) => have.has(t.toLowerCase()));
  const columns = new Set(altered.length ? at.ask(`SELECT m.name t, c.name FROM sqlite_master m JOIN pragma_table_info(m.name) c WHERE m.type='table' AND m.name IN (${altered.map((t) => `'${t}'`).join(',')})`).map((r) => `${r.t}.${r.name}`.toLowerCase()) : []);
  return all.filter((s) => { const add = adds(s), name = /^CREATE (?:UNIQUE )?(?:TABLE|INDEX|TRIGGER|VIEW) IF NOT EXISTS "?(\w+)/i.exec(s)?.[1]; return add ? !columns.has(`${add[1]}.${add[2]}`.toLowerCase()) : !name || !have.has(name.toLowerCase()); });
}
export function addTables(at) {
  const need = missing(at); if (!need.length) return 0;
  const file = kept(`tables-${at.name}.sql`); writeFileSync(file, need.map((s) => s + ';').join('\n') + '\n', { mode: 0o600 });
  try { at.apply(file); } finally { rmSync(file, { force: true }); }
  const left = missing(at); if (left.length) throw new Error(`Still missing after adding them: ${left.map((s) => s.slice(0, 60)).join('; ')}`);
  return need.length;
}

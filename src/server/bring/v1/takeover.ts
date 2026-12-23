/**
 * Everyone's library, out of the first version's tables and into the new ones, in one database file. It all happens or none of it does:
 * before it is kept, every card, review and date is counted and compared on both sides, and the old tables are compared with what they were.
 */
import { ARCHIVED, troubles, type Cell, type Old, type Trouble } from './old.ts';
import { settle, type Said } from '../../learn/log.ts';
import type { Ctx } from '../../env.ts';
import { BEGUN, literal, script, statement, WRITTEN, type Table } from './put.ts';
import { take, type Took } from './take.ts';

export interface Database extends Old { run(sql: string, ...values: Cell[]): number; exec(sql: string): void; /** A fingerprint of everything a question gives back. */ mark(sql: string): string }
export interface Taken { people: number; counts: Took; /** Rows written or changed, by table. */ wrote: Partial<Record<Table, number>>; /** People who have begun in the new version: what they have there is theirs and stays. */ begun: number; /** Answers of theirs the first version has taken since, added to what they know here */ joined: number; /** Dates of theirs that are the new version's own */ apart: number; due: number; tables: number }
export class Stopped extends Error { constructor(readonly why: Trouble[]) { super('Stopped'); } }

const NAMED = /^CREATE TABLE IF NOT EXISTS "?(\w+)"?/i, ADDS = /^ALTER TABLE \S+ ADD COLUMN /i;
/** What the old version would ask about on some day, to the second, whichever tables it is asked of. */
const DUE_BEFORE = `SELECT i.id n, max(i.due_at, i.snoozed_until)*1000 due FROM items i JOIN ideas d ON d.id=i.idea_id LEFT JOIN ideas p ON p.id=d.parent_id
  WHERE i.user_id=? AND i.reps>0 AND i.deleted_at=0 AND d.deleted_at=0 AND COALESCE(p.deleted_at,0)=0 AND i.snoozed_until<${ARCHIVED} AND NOT EXISTS (SELECT 1 FROM paused_topics x WHERE x.idea_id IN (d.id, d.parent_id)) ORDER BY i.id`;
const DUE_AFTER = `SELECT v.n, m.due FROM v1_number v JOIN idea i ON i.id=v.id JOIN topic t ON t.id=i.topic JOIN memory m ON m.idea=i.id
  WHERE v.owner=? AND v.kind='card' AND i.deleted_at=0 AND i.archived_at=0 AND t.deleted_at=0 AND t.archived_at=0 AND t.state='learning' ORDER BY v.n`;

/** Answers they gave in the first version after they had begun here, about something they have answered here as well. */
const UNHEARD = `SELECT a.idea, a.at, a.id answer, a.question, a.tz, a.outcome FROM answer a JOIN memory m ON m.idea=a.idea WHERE a.owner=? AND a.key GLOB 'v1:*' AND a.counts=1 AND a.void=0 AND m.ours=1
  AND NOT EXISTS (SELECT 1 FROM evidence e WHERE e.idea=a.idea AND e.at=a.at AND e.answer=a.id) ORDER BY a.idea, a.at`;
/** As much of D1 as `settle` asks for, on the copy. What it writes is written down as plain SQL too. */
function d1(db: Database, out: (sql: string) => void): D1Database {
  const make = (sql: string, v: Cell[] = []) => ({ bind: (...b: Cell[]) => make(sql, b), now() { if (/^SELECT/i.test(sql)) return { results: db.all(sql, ...v) }; db.run(sql, ...v); let n = 0; out(`${sql.replace(/\?(\d*)/g, (_, k) => literal(v[k ? k - 1 : n++]!))};`); return { results: [] }; } });
  return { prepare: (sql: string) => make(sql), batch: async (list: ReturnType<typeof make>[]) => list.map((s) => s.now()) } as unknown as D1Database;
}

/** `ddl` makes the new tables; `out` is given the same work as plain SQL. Troubles whose names are in `accept` were looked at by a person. */
export async function takeover(db: Database, ddl: string[], { accept = new Set<string>(), out = () => {} }: { accept?: ReadonlySet<string>; out?: (sql: string) => void } = {}): Promise<Taken> {
  const known = new Set(ddl.flatMap((s) => NAMED.exec(s)?.[1] ?? [])), stop = (name: string, say: string, examples: string[] = [], n = 1): never => { throw new Stopped([{ name, say, n, examples }]); };
  const sound = db.all<{ integrity_check: string }>('PRAGMA integrity_check')[0]!.integrity_check; if (sound !== 'ok') stop('damaged', 'The file is damaged', [sound]);
  const why = troubles(db, known).filter((t) => !accept.has(t.name)); if (why.length) throw new Stopped(why);

  const tables = db.all<{ name: string; sql: string }>(`SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name`), old = tables.filter((t) => !WRITTEN.has(t.name));
  const marks = old.map((t) => { const columns = db.all<{ name: string }>('SELECT name FROM pragma_table_xinfo(?)', t.name).map((c) => `"${c.name}"`), ask = `SELECT ${columns.join(',')} FROM "${t.name}" ORDER BY ${/WITHOUT ROWID/i.test(t.sql) ? columns.slice(0, 2).join(',') : 'rowid'}`; return { name: t.name, ask, was: db.mark(ask) }; });

  db.exec('BEGIN IMMEDIATE');
  try {
    const have = new Set(db.all<{ name: string }>('SELECT name FROM sqlite_master').map((r) => r.name)), column = (s: string) => { const [, t, c] = /^ALTER TABLE (\S+) ADD COLUMN (\S+)/i.exec(s)!; return db.all('SELECT 1 FROM pragma_table_info(?) WHERE name=?', t!, c!).length > 0; };
    for (const s of ddl) { if (ADDS.test(s) ? column(s) : have.has(/IF NOT EXISTS "?(\w+)/i.exec(s)?.[1] ?? '')) continue; db.exec(s); out(`${s};`); }

    const people = db.all<{ id: number; tz: string }>('SELECT id, tz FROM users ORDER BY id'), total: Partial<Took> = {}, wrote: Taken['wrote'] = {}; let begun = 0, joined = 0, apart = 0, due = 0;
    for (const p of people) {
      const own = BEGUN.some((t) => db.all(`SELECT 1 FROM ${t} WHERE owner=? LIMIT 1`, p.id).length > 0); if (own) begun++;
      const used = new Map(db.all<{ origin: string; id: string }>(`SELECT origin, id FROM topic WHERE owner=? AND origin<>''`, p.id).map((t) => [t.origin, t.id]));
      const n = await take(db, p.id, p.tz, (table, columns, rows) => {
        const sql = statement(table, columns, `(${columns.map(() => '?').join(',')})`), changed = rows.filter((r) => db.run(sql, ...r) > 0); if (own && table === 'answer') joined += changed.length;
        if (changed.length) { wrote[table] = (wrote[table] ?? 0) + changed.length; for (const s of script(table, columns, changed)) out(s); }
      }, used);
      if (own) {
        // Both versions taught them something. The log has all of it now, so whatever they answered in both is worked out from both, by the only thing that ever does.
        const ctx = { db: d1(db, out), owner: p.id, tz: p.tz, now: Date.now() } as Ctx, unheard = Map.groupBy(db.all<Omit<Said, 'help' | 'already' | 'main'>>(UNHEARD, p.id), (a) => a.idea);
        for (const [, said] of unheard) await settle(ctx, said.map((a) => ({ ...a, tz: a.tz || p.tz, help: 0, already: 0, main: true }))); if (unheard.size) wrote.memory = (wrote.memory ?? 0) + unheard.size;
        // What they first learned over there is not new to them here.
        const met = `UPDATE idea SET taught_at=(SELECT COALESCE((SELECT MIN(a.at) FROM answer a WHERE a.idea=m.idea AND a.counts=1 AND a.void=0),m.at) FROM memory m WHERE m.idea=idea.id) WHERE owner=${p.id} AND taught_at=0 AND origin GLOB 'v1:*' AND id IN (SELECT idea FROM memory WHERE owner=${p.id})`; if (db.run(met)) out(`${met};`);
      }
      for (const [k, v] of Object.entries(n)) total[k as keyof Took] = (total[k as keyof Took] ?? 0) + v;
      const has = (sql: string) => db.all<{ n: number }>(sql, p.id)[0]!.n, same = (what: string, a: number, b: number) => { if (a !== b) stop('count', `${what} for person ${p.id}`, [`${a} before, ${b} after`]); };
      same('Cards', n.cards, n.ideas + n.kept); same('Cards here', n.ideas, has(`SELECT COUNT(*) n FROM v1_number v JOIN idea i ON i.id=v.id WHERE v.owner=? AND v.kind='card' AND i.origin='v1:'||v.n`));
      same('Reviews', n.reviews, n.answers); same('Reviews here', n.answers, has(`SELECT COUNT(*) n FROM v1_number v JOIN answer a ON a.id=v.id WHERE v.owner=? AND v.kind='review' AND a.key='v1:'||v.n`));
      const before = db.all<{ n: number; due: number }>(DUE_BEFORE, p.id), after = db.all<{ n: number; due: number }>(DUE_AFTER, p.id);
      if (own) { same('Answers nobody has listened to', 0, db.all(UNHEARD, p.id).length); const here = new Map(after.map((a) => [a.n, a.due])); apart += before.filter((b) => here.get(b.n) !== b.due).length; continue; }
      const odd = before.filter((b, k) => after[k]?.n !== b.n || after[k]?.due !== b.due); same('Things to be asked again', before.length, after.length); if (odd.length) stop('due', `Dates that moved, for person ${p.id}`, odd.slice(0, 5).map((o) => String(o.n)), odd.length); due += before.length;
    }
    // They chose when to be reminded. Here a time nobody chose follows their habits, so say that this one was chosen.
    const chosen = `UPDATE reminder_settings SET chosen=1 WHERE chosen=0 AND ${BEGUN.map((t) => `NOT EXISTS (SELECT 1 FROM ${t} b WHERE b.owner=reminder_settings.user_id)`).join(' AND ')}`; if (db.run(chosen)) out(`${chosen};`);
    const loose = db.all<{ table: string }>('SELECT "table" FROM pragma_foreign_key_check'); if (loose.length && !accept.has('broken_reference')) stop('loose', 'New rows that point to something that is not there', [...new Set(loose.map((l) => l.table))], loose.length);
    const moved = marks.filter((m) => db.mark(m.ask) !== m.was).map((m) => m.name); if (moved.length) stop('touched', 'Old tables that are not as they were', moved, moved.length);
    db.exec('COMMIT'); return { people: people.length, counts: total as Took, wrote, begun, joined, apart, due, tables: old.length };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

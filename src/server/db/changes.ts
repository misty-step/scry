import { Fault, type Ctx } from '../env.ts';
import type { Did } from '../../shared/types.ts';

type Value = string | number | null | ArrayBuffer;
type Row = Record<string, Value>;
interface Put { table: string; id: Value; set: Row; fresh: boolean }
interface Back { table: string; id: Value; set?: Row; gone?: true }

/** Tables a person's changes may touch, with the column that names a row. */
const KEY: Record<string, string> = { topic: 'id', idea: 'id', question: 'id', lesson: 'id', source: 'id', memory: 'idea', base: 'idea', prefs: 'owner', answer: 'id' };
const quote = (name: string) => { if (!/^[a-z_]+$/.test(name)) throw new Error('column ' + name); return `"${name}"`; };

export const insert = (db: D1Database, table: string, row: Row, or = '') => db.prepare(`INSERT ${or} INTO ${quote(table)} (${Object.keys(row).map(quote).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).bind(...Object.values(row));

/**
 * Collects writes, makes them all at once, and remembers how to put things back.
 *   const c = new Changes(ctx, 'archive'); c.update('idea', id, { archived_at: now }); await c.commit('Archived "…"', id);
 */
export class Changes {
  private puts: Put[] = [];
  private extra: D1PreparedStatement[] = [];
  constructor(private ctx: Ctx, private op: string) {}
  insert(table: string, row: Row) { this.puts.push({ table, id: row[KEY[table] ?? 'id']!, set: row, fresh: true }); return this; }
  update(table: string, id: Value, set: Row) { if (Object.keys(set).length) this.puts.push({ table, id, set, fresh: false }); return this; }
  /** Writes that belong in the same transaction but are not undone (links, counters). */
  also(statement: D1PreparedStatement) { this.extra.push(statement); return this; }
  get size() { return this.puts.length; }

  async commit(say: string, ref = ''): Promise<Did> {
    const { db, owner, now, actor } = this.ctx, back: Back[] = [];
    const changed = this.puts.filter((p) => !p.fresh);
    if (changed.length) {
      const before = await db.batch<Row>(changed.map((p) => db.prepare(`SELECT ${Object.keys(p.set).map(quote).join(',')} FROM ${quote(p.table)} WHERE ${quote(KEY[p.table]!)}=? AND owner=?`).bind(p.id, owner)));
      changed.forEach((p, i) => { const row = before[i]!.results[0]; if (!row) throw new Fault('not_found', 'That is no longer here.', 'Reload and try again.'); back.push({ table: p.table, id: p.id, set: row }); });
    }
    this.puts.filter((p) => p.fresh).forEach((p) => back.push({ table: p.table, id: p.id, gone: true }));
    const statements = this.puts.map((p) => p.fresh
      ? insert(db, p.table, p.set)
      : db.prepare(`UPDATE ${quote(p.table)} SET ${Object.keys(p.set).map((k) => quote(k) + '=?').join(',')} WHERE ${quote(KEY[p.table]!)}=? AND owner=?`).bind(...Object.values(p.set), p.id, owner));
    const done = await db.batch([...statements, ...this.extra, db.prepare('INSERT INTO event(owner,at,actor,op,ref,say,undo) VALUES(?,?,?,?,?,?,?) RETURNING seq').bind(owner, now, actor, this.op, ref, say, JSON.stringify(back.reverse()))]);
    return { event: (done.at(-1)!.results[0] as { seq: number }).seq, say };
  }
}

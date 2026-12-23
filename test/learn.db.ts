/** The learning code against a database in this process. The same SQL and the same schema as the real one, a hundred times quicker, so that thousands of days can be tried. */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { migrate } from '../scripts/host.mjs';
import type { Ctx, Env } from '../src/server/env.ts';
import type { Body, IdeaKind, Part, TopicKind } from '../src/shared/types.ts';

/** As much of D1 as is used here, over nothing yet or over a file. */
export function database(file = ':memory:'): D1Database {
  const db = new DatabaseSync(file); db.exec('PRAGMA foreign_keys=ON');
  const cache = new Map<string, ReturnType<DatabaseSync['prepare']>>(), ready = (sql: string, lists = false) => { const key = `${lists} ${sql}`; let s = cache.get(key); if (!s) { cache.set(key, (s = db.prepare(sql))); s.setReturnArrays(lists); } return s; };
  const make = (sql: string, values: SQLInputValue[] = []) => {
    const rows = () => ready(sql).all(...values) as Record<string, unknown>[];
    return { bind: (...v: SQLInputValue[]) => make(sql, v), now: rows, all: async () => ({ results: rows(), success: true, meta: {} }), run: async () => ({ results: rows(), success: true, meta: {} }), raw: async () => ready(sql, true).all(...values), first: async (name?: string) => { const r = rows()[0]; return r ? (name ? r[name] : { ...r }) : null; } };
  };
  return { prepare: (sql: string) => make(sql), batch: async (list: ReturnType<typeof make>[]) => { db.exec('BEGIN'); try { const out = list.map((s) => ({ results: s.now(), success: true, meta: {} })); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } }, exec: async (sql: string) => { db.exec(sql); return { count: 0, duration: 0 }; } } as unknown as D1Database;
}

/** Puts topics, ideas and questions straight into somebody's library. */
export interface Shelf {
  topic(id: string, o?: { kind?: TopicKind; keep?: number; state?: string; by?: number; position?: number; title?: string }): Promise<string>;
  idea(id: string, topic: string, o?: { kind?: IdeaKind; position?: number; title?: string; claim?: string; text?: string; taught?: number }): Promise<string>;
  question(id: string, idea: string, body: Body, o?: { rung?: number; parts?: Part[]; origin?: string; prompt?: string; answer?: string; why?: string }): Promise<string>;
}
export function shelf(db: D1Database, owner: number, born: number): Shelf {
  const put = async (table: string, row: Record<string, unknown>) => { await db.prepare(`INSERT INTO ${table}(${Object.keys(row).join(',')}) VALUES(${Object.keys(row).map(() => '?').join(',')})`).bind(...(Object.values(row) as SQLInputValue[])).run(); }, at = { created_at: born, updated_at: born };
  return {
    async topic(id, o = {}) { await put('topic', { id, owner, title: o.title ?? id, kind: o.kind ?? 'subject', state: o.state ?? 'learning', keep: o.keep ?? 0.9, by: o.by ?? 0, position: o.position ?? 0, ...at }); return id; },
    async idea(id, topic, o = {}) { await put('idea', { id, owner, topic, title: o.title ?? id, claim: o.claim ?? `${id} is so.`, text: o.text ?? '', kind: o.kind ?? 'fact', position: o.position ?? 0, taught_at: o.taught ?? 0, ...at }); return id; },
    async question(id, idea, body, o = {}) { await put('question', { id, owner, idea, kind: body.kind, rung: o.rung ?? 3, prompt: o.prompt ?? `Ask ${id}`, body: JSON.stringify(body), answer: o.answer ?? 'yes', why: o.why ?? '', parts: JSON.stringify(o.parts ?? []), origin: o.origin ?? '', ...at }); return id; },
  };
}

export interface Desk extends Shelf { db: D1Database; owner: number; ctx(now: number, o?: Partial<Ctx>): Ctx; /** Work that would have gone on after the reply. */ later: Promise<unknown>[] }
export const BORN = Date.UTC(2026, 0, 1, 12);
/** One person at a desk, with nothing learned yet. */
export async function desk(tz = 'America/Chicago'): Promise<Desk> {
  const db = database(); await migrate(db); const later: Promise<unknown>[] = [];
  await db.prepare(`INSERT INTO users(id,email,auth_subject,created_at) VALUES(1,'one@example.test','one',0)`).run();
  return { db, owner: 1, later, ctx: (now, o = {}) => ({ env: {} as Env, db, now, owner: 1, email: 'one@example.test', tz, actor: 'you', later: (p) => void later.push(p), home: 'http://localhost/', ...o }), ...shelf(db, 1, BORN) };
}
export const CHOOSE: Body = { kind: 'choose', options: [{ text: 'this', note: '' }, { text: 'that', note: '' }], right: 0 };

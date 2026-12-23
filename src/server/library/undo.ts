/**
 * Taking a change back without trampling on what happened since. Each event remembers the values it replaced, so the value it set
 * is whatever the next event on the same field replaced. If there is one, that field has moved on and is left as it is.
 */
import type { Did } from '../../shared/types.ts';
import { Fault, json, type Ctx } from '../env.ts';
import { settle } from '../learn/log.ts';

type Value = string | number | null;
/** `table: 'event'` is a change this one set off, taken back with it. */
interface Back { table: string; id: Value; set?: Record<string, Value>; gone?: true }
interface Event { seq: number; say: string; undo: string; undone_at: number }

const KEY: Record<string, string> = { memory: 'idea', base: 'idea', prefs: 'owner' }, SOFT = new Set(['topic', 'idea', 'question', 'lesson', 'source']);
/** Bookkeeping on every change. Going back is a change too, so these go forward. */
const COUNTS: Record<string, (now: number) => string> = { updated_at: (now) => `updated_at=${Math.floor(now)}`, version: () => 'version=version+1' };
const name = (word: string) => { if (!/^[a-z_]+$/.test(word)) throw new Error('column ' + word); return `"${word}"`; };
const place = (b: Back, field: string) => `${b.table}/${b.id}/${field}`;

export async function takeBack(ctx: Ctx, seq: number): Promise<Did> {
  const { db, owner, now } = ctx;
  const event = await db.prepare('SELECT seq, say, undo, undone_at FROM event WHERE seq=? AND owner=?').bind(seq, owner).first<Event>();
  if (!event?.undo) throw new Fault('not_found', `There is no change ${seq} to undo.`, 'Every change returns its number as did.event. Use one of those.');
  if (event.undone_at) return { event: seq, say: 'Already undone' };

  const later = await db.prepare(`SELECT seq, say, undo FROM event WHERE owner=? AND seq>? AND undone_at=0 AND undo<>'' ORDER BY seq`).bind(owner, seq).all<Event>(), since = new Map<string, Event>();
  for (const e of later.results) for (const b of json<Back[]>(e.undo, [])) for (const f of Object.keys(b.set ?? {})) if (!since.has(place(b, f))) since.set(place(b, f), e);

  const all = json<Back[]>(event.undo, []), theirs = all.filter((b) => b.table === 'event').map((b) => Number(b.id)), statements: D1PreparedStatement[] = [], moved: { b: Back; fields: string[] }[] = [];
  for (const b of all) {
    if (b.table === 'event') continue;
    const table = name(b.table), key = name(KEY[b.table] ?? 'id');
    if (b.gone) { statements.push(SOFT.has(b.table) ? db.prepare(`UPDATE ${table} SET deleted_at=? WHERE ${key}=? AND owner=?`).bind(now, b.id, owner) : db.prepare(`DELETE FROM ${table} WHERE ${key}=? AND owner=?`).bind(b.id, owner)); continue; }
    const fields = Object.keys(b.set!).filter((f) => !COUNTS[f]), open = fields.filter((f) => !since.has(place(b, f))), shut = fields.filter((f) => !open.includes(f));
    if (shut.length) moved.push({ b, fields: shut });
    if (open.length) statements.push(db.prepare(`UPDATE ${table} SET ${[...open.map((f) => name(f) + '=?'), ...Object.keys(b.set!).flatMap((f) => COUNTS[f]?.(now) ?? [])].join(',')} WHERE ${key}=? AND owner=?`).bind(...open.map((f) => b.set![f]!), b.id, owner));
  }
  // Something changed since may be back where it was already. Then there is nothing left to take back, and nothing to report.
  const is = moved.length ? await db.batch<Record<string, Value>>(moved.map(({ b, fields }) => db.prepare(`SELECT ${fields.map(name).join(',')} FROM ${name(b.table)} WHERE ${name(KEY[b.table] ?? 'id')}=? AND owner=?`).bind(b.id, owner))) : [];
  const left = moved.filter(({ b, fields }, i) => fields.some((f) => is[i]!.results[0]?.[f] !== b.set![f]));
  if (left.length && !statements.length && !theirs.length) {
    const last = Math.max(...left.flatMap(({ b, fields }) => fields.map((f) => since.get(place(b, f))!.seq)));
    throw new Fault('clash', 'That has been changed again since.', `Undo the later change first: ${last} (${later.results.find((e) => e.seq === last)!.say}).`);
  }
  for (const one of theirs) await takeBack(ctx, one);
  await db.batch([...statements, db.prepare('UPDATE event SET undone_at=? WHERE seq=?').bind(now, seq)]);
  // Where a memory begins has moved back, and there may be answers since: made again from the log it has all of them.
  const begun = all.filter((b) => b.table === 'base').map((b) => String(b.id)); if (begun.length) await settle(ctx, [], [], begun);
  return { event: seq, say: left.length ? `Undone, except ${left.length === 1 ? 'one thing' : `${left.length} things`} changed again since` : 'Undone' };
}

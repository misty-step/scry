/** The last turn: put the days in order, open the topics, and write it down where it can be undone. */
import { nameIn } from '../../shared/bring.ts';
import { DAY, dayOf, recallAt, startOf } from '../../shared/memory.ts';
import { insert } from '../db/changes.ts';
import type { AgainPlan } from './again.ts';
import { MOST, type Hand } from './hand.ts';
import { pieces } from './many.ts';

/** Answers a minute, until someone's own pace is known. The planner counts the same way. */
export const ASKS = 4;
interface Due { idea: string; s: number; f: number; d: number; at: number; reps: number; due: number }

export async function finish(h: Hand): Promise<void> {
  if (h.b.kind === 'readwise') return fetched(h); if (h.b.kind === 'hard') return looked(h as Hand<AgainPlan>);
  const { db, owner, plan, tally, ctx, b } = h, shown = (plan.shown ?? {}) as Record<string, number>, topics = JSON.stringify([...new Set([...plan.made, ...(plan.into ? [plan.into] : []), ...((plan.topics as string[] | undefined) ?? [])])]), today = dayOf(plan.now, ctx.tz), back = b.kind === 'scry';
  // What was theirs here before keeps its days and its place. Only what is new to Scry is fitted in.
  if (!back && tally.ideas) await spread(h, topics, today);
  // A topic someone was already learning goes on. One they had never begun waits its turn, unless there is nothing else to do.
  const mine = (await db.prepare(`SELECT t.id, EXISTS(SELECT 1 FROM idea i JOIN memory m ON m.idea=i.id WHERE i.topic=t.id AND i.deleted_at=0 AND i.archived_at=0) begun, (SELECT COUNT(*) FROM idea i WHERE i.topic=t.id AND i.deleted_at=0) ideas, EXISTS(SELECT 1 FROM covered c WHERE c.topic=t.id) covered FROM topic t WHERE t.id IN (SELECT value FROM json_each(?)) ORDER BY t.position`).bind(JSON.stringify(plan.made)).all<{ id: string; begun: number; ideas: number; covered: number }>()).results;
  let busy = (await db.prepare(`SELECT COUNT(*) n FROM topic WHERE owner=? AND state='learning' AND archived_at=0 AND deleted_at=0`).bind(owner).first<number>('n')) ?? 0; const open: string[] = [], bare = mine.filter((t) => !t.ideas), empty = back ? [] : bare.filter((t) => !t.covered).map((t) => t.id), unread = bare.filter((t) => t.covered).map((t) => t.id);
  if (!back) for (const t of mine) if (t.ideas && (t.begun || busy < 2)) { open.push(t.id); busy++; }
  plan.made = plan.made.filter((t) => !empty.includes(t));
  // A topic with nothing in it but pictures nobody has read is out of sight until somebody asks for them. The day it came is how it is known.
  const undo = [...plan.made.map((id) => (shown[id] ? { table: 'topic', id, set: { deleted_at: shown[id] } } : { table: 'topic', id, gone: true })), ...plan.added.map((id) => ({ table: 'idea', id, gone: true }))], n = tally.ideas || tally.back, say = n ? `Brought ${tally.ideas ? 'in' : 'back'} ${n.toLocaleString('en-US')} ${n === 1 ? 'idea' : 'ideas'} from ${nameIn(b.name)}` : `Looked through ${nameIn(b.name)} again`;
  b.doing = '';
  await h.save([
    db.prepare(`UPDATE topic SET state='learning' WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(open)), db.prepare('DELETE FROM topic WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(empty)),
    ...(unread.length ? [db.prepare('UPDATE covered SET at=? WHERE topic IN (SELECT value FROM json_each(?))').bind(plan.now, JSON.stringify(unread)), db.prepare('UPDATE topic SET deleted_at=? WHERE id IN (SELECT value FROM json_each(?))').bind(plan.now, JSON.stringify(unread))] : []),
    insert(db, 'event', { owner, at: plan.now, actor: plan.actor, op: 'import', ref: b.id, say, undo: undo.length && undo.length <= 2 * MOST ? JSON.stringify(undo) : '' }),
    db.prepare(`UPDATE brought SET state='done', ended_at=?, event=(SELECT MAX(seq) FROM event WHERE owner=? AND op='import' AND ref=?) WHERE id=?`).bind(Date.now(), owner, b.id, b.id), db.prepare('DELETE FROM file WHERE id=?').bind(b.file),
  ]);
  await ctx.env.FILES.delete([`files/${b.file}`, `import/${b.id}/collection`]);
}

/** New questions stand beside their own. One undo takes all of them away again. */
async function looked(h: Hand<AgainPlan>): Promise<void> {
  const { db, owner, plan, tally, b } = h, n = tally.ideas, undo = plan.questions.map((id) => ({ table: 'question', id, gone: true })); b.doing = '';
  await h.save([insert(db, 'event', { owner, at: plan.now, actor: plan.actor, op: 'look_over', ref: b.id, say: `Looked over ${n} ${n === 1 ? 'idea' : 'ideas'} you keep missing`, undo: undo.length ? JSON.stringify(undo) : '' }),
    db.prepare(`UPDATE brought SET state='done', ended_at=?, event=(SELECT MAX(seq) FROM event WHERE owner=? AND op='look_over' AND ref=?) WHERE id=?`).bind(Date.now(), owner, b.id, b.id)]);
}

/** Highlights came, or nothing had been marked since. A daily look that found nothing leaves no trace. */
async function fetched(h: Hand): Promise<void> {
  const { db, owner, plan, tally, b } = h, n = tally.newer; if (!n && plan.quiet) { await db.prepare('DELETE FROM brought WHERE id=?').bind(b.id).run(); return; }
  b.doing = ''; await h.save([db.prepare(`UPDATE brought SET state='done', ended_at=? WHERE id=?`).bind(Date.now(), b.id), ...(n ? [insert(db, 'event', { owner, at: plan.now, actor: plan.actor, op: 'sync_readwise', ref: b.id, say: `Fetched ${n.toLocaleString('en-US')} ${n === 1 ? 'highlight' : 'highlights'} from Readwise`, undo: '' })] : [])]);
}

/**
 * What was overdue comes back over the days ahead, best remembered first, as many a day as fit beside what is due anyway, with room left to learn something new.
 * Left where it was, a pile from a year ago would stand in front of everything else until it was gone.
 */
async function spread(h: Hand, topics: string, today: number): Promise<void> {
  const { db, owner, ctx, tally, plan } = h, tz = ctx.tz, begin = startOf(today, tz), minutes = (await db.prepare('SELECT minutes FROM prefs WHERE owner=?').bind(owner).first<number>('minutes')) ?? 10;
  const late = (await db.prepare(`SELECT m.idea, m.s, m.f, m.d, m.at, m.reps, m.due FROM memory m JOIN idea i ON i.id=m.idea WHERE m.owner=?1 AND m.due<?2 AND i.updated_at=?3 AND i.archived_at=0 AND i.deleted_at=0 AND i.topic IN (SELECT value FROM json_each(?4))`).bind(owner, begin, plan.now, topics).all<Due>()).results;
  tally.kept = (await db.prepare(`SELECT COUNT(*) n FROM memory m JOIN idea i ON i.id=m.idea WHERE m.owner=?1 AND m.due>=?2 AND i.updated_at=?3 AND i.archived_at=0 AND i.deleted_at=0 AND i.topic IN (SELECT value FROM json_each(?4))`).bind(owner, begin, plan.now, topics).first<number>('n')) ?? 0;
  tally.overdue = late.length; if (!late.length) return;
  const load = new Map<number, number>(); for (const r of (await db.prepare('SELECT m.due FROM memory m JOIN idea i ON i.id=m.idea WHERE m.owner=? AND m.due>=? AND m.due<? AND i.archived_at=0 AND i.deleted_at=0').bind(owner, begin, begin + 400 * DAY).all<{ due: number }>()).results) { const d = dayOf(r.due, tz); load.set(d, (load.get(d) ?? 0) + 1); }
  const room = Math.max(4, Math.floor(minutes * ASKS * 0.7)), least = Math.max(2, Math.ceil(late.length / 180)), order = late.map((m) => ({ ...m, now: recallAt(m, plan.now) })).sort((a, b) => b.now - a.now), moves: [string, number][] = []; let day = today, free = Math.max(least, room - (load.get(day) ?? 0));
  for (const m of order) { while (free <= 0) { day++; free = Math.max(least, room - (load.get(day) ?? 0)); } moves.push([m.idea, startOf(day, tz)]); free--; }
  tally.days = day - today + 1;
  await db.batch(pieces(moves).map((p) => db.prepare(`UPDATE memory SET due=json_extract(j.value,'$[1]') FROM json_each(?1) j WHERE memory.idea=json_extract(j.value,'$[0]')`).bind(p)));
}

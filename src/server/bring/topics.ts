/** The topics an import fills: made new, or found again from last time. */
import { INKS, type TopicKind } from '../../shared/types.ts';
import { newId } from '../env.ts';
import type { Hand } from './hand.ts';
import { among, pour } from './many.ts';

export interface Wanted { origin: string; title: string; kind?: TopicKind; keep?: number; about?: string; /** Someone was already learning it. */ begun?: boolean }

/** One topic for each, in order. One that was deleted here comes back, with what was in it: they are asking for it again. */
export async function topicsFor(h: Hand, wanted: Wanted[]): Promise<string[]> {
  const { db, owner, plan } = h, old = new Map((await among<{ id: string; origin: string; deleted_at: number }>(db, 'SELECT id, origin, deleted_at FROM topic WHERE owner=?2 AND origin IN (SELECT value FROM json_each(?1))', wanted.map((w) => w.origin), owner)).map((t) => [t.origin, t]));
  const at = (await db.prepare('SELECT COALESCE(MAX(position),0) top, COUNT(*) n FROM topic WHERE owner=? AND deleted_at=0').bind(owner).first<{ top: number; n: number }>())!, rows: unknown[][] = [], back: string[] = [], ids: string[] = []; let n = 0;
  // What someone had begun comes before what they had not.
  for (const { w, i } of wanted.map((w, i) => ({ w, i })).sort((a, b) => Number(!!b.w.begun) - Number(!!a.w.begun) || a.i - b.i)) {
    const was = old.get(w.origin), id = (ids[i] = was?.id ?? newId('t'));
    if (!was) { rows.push([id, owner, w.title, w.about ?? '', w.kind ?? 'subject', 'queued', w.keep ?? 0.9, at.top + 1 + n, INKS[(at.n + n) % INKS.length], w.origin, 'you', plan.now, plan.now]); plan.made.push(id); n++; }
    else if (was.deleted_at) { back.push(id); plan.made.push(id); }
  }
  const gone = JSON.stringify(back), theirs = 'topic IN (SELECT value FROM json_each(?1)) AND deleted_at>=(SELECT t.deleted_at FROM topic t WHERE t.id=idea.topic)';
  if (back.length) h.tally.back += (await db.prepare(`SELECT COUNT(*) n FROM idea WHERE ${theirs} OR (topic IN (SELECT value FROM json_each(?1)) AND deleted_at=0)`).bind(gone).first<number>('n')) ?? 0;
  await h.save([...pour(db, 'topic', ['id', 'owner', 'title', 'about', 'kind', 'state', 'keep', 'position', 'ink', 'origin', 'made_by', 'created_at', 'updated_at'], rows), ...(back.length ? [db.prepare(`UPDATE idea SET deleted_at=0 WHERE ${theirs}`).bind(gone), db.prepare(`UPDATE topic SET deleted_at=0, archived_at=0, state='queued', updated_at=?2 WHERE id IN (SELECT value FROM json_each(?1))`).bind(gone, plan.now)] : [])]);
  return ids;
}

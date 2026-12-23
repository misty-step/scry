import type { LessonBody } from '../../shared/types.ts';
import { Changes, insert } from '../db/changes.ts';
import type { IdeaRow } from '../db/rows.ts';
import { newId, type Ctx } from '../env.ts';
import type { Purpose } from './check.ts';

/** Stores a lesson. One that somebody asked for takes the place of the one before, and can be undone. */
export async function put(ctx: Ctx, idea: IdeaRow, body: LessonBody, { id = newId('l'), purpose = 'teach', model = '', wanted = false, by = 'scry' }: { id?: string; purpose?: Purpose; model?: string; wanted?: boolean; by?: string }) {
  const row = { id, owner: ctx.owner, idea: idea.id, purpose, kind: body.kind, body: JSON.stringify(body), made_by: by, model, created_at: Date.now() };
  if (!wanted) { await insert(ctx.db, 'lesson', row).run(); return { lesson: row.id }; }
  const change = new Changes(ctx, 'make_lesson').insert('lesson', row), old = await ctx.db.prepare('SELECT id FROM lesson WHERE idea=? AND owner=? AND kind=? AND purpose=? AND deleted_at=0').bind(idea.id, ctx.owner, body.kind, purpose).all<{ id: string }>();
  for (const l of old.results) change.update('lesson', l.id, { deleted_at: ctx.now });
  return { lesson: row.id, did: await change.commit(body.kind === 'play' ? `Made something to play with for “${idea.title}”.` : `Drew “${idea.title}”.`, idea.id) };
}

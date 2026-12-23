import { dayStart, nextDay } from '../../shared/memory.ts';
import { isAgent, type Ctx } from '../env.ts';

/**
 * Tells which ideas an agent may not be told about yet, because it is the one who asks: whatever is due today, and whatever `study` has
 * just given it a question about. An answer moves what is due to tomorrow at the earliest, and with that everything is open. Never so for a person.
 */
export async function waiting(ctx: Ctx): Promise<(idea: { id: string; reps?: number | null; due?: number | null }) => boolean> {
  if (!isAgent(ctx)) return () => false;
  const end = nextDay(ctx.now, ctx.tz), put = new Set((await ctx.db.prepare('SELECT idea FROM unanswered WHERE owner=? AND at>=?').bind(ctx.owner, dayStart(ctx.now, ctx.tz)).all<{ idea: string }>()).results.map((r) => r.idea));
  return (i) => put.has(i.id) || (!!i.reps && i.due! < end);
}

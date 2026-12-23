/**
 * How each person remembers. Everyone starts with the average of ten thousand people; once someone's own answers say more, their own
 * weights are used wherever recall is predicted or a day is chosen. kinds.ts learns them, morning.ts says when to try.
 */
import { EVERYONE, nextDay, type Mind } from '../../shared/memory.ts';
import type { Ctx } from '../env.ts';

export interface MindRow { weights: string | null; far: number }
export const MIND = 'SELECT weights, far FROM mind WHERE owner=?';
const seen = new Map<string, Mind>();
/** The same mind is always the same object, so that its model is built once. */
export function mindFrom(row: MindRow | null | undefined): Mind {
  if (!row?.weights) return EVERYONE;
  const key = `${row.far} ${row.weights}`; let mind = seen.get(key); if (!mind) { if (seen.size > 500) seen.clear(); seen.set(key, (mind = { weights: JSON.parse(row.weights) as number[], far: row.far })); }
  return mind;
}
export const mindOf = async (ctx: Pick<Ctx, 'db' | 'owner'>): Promise<Mind> => mindFrom(await ctx.db.prepare(MIND).bind(ctx.owner).first<MindRow>());

/** Goes with every answer: have another look once this day is over. */
export const lookAgain = (ctx: Ctx) => ctx.db.prepare('INSERT INTO mind(owner,due) VALUES(?1,?2) ON CONFLICT(owner) DO UPDATE SET due=?2 WHERE due=0').bind(ctx.owner, nextDay(ctx.now, ctx.tz));

/** What has been learned about someone, for them to read. Null while they are taken to remember like everyone. */
export async function learned(ctx: Ctx): Promise<{ answers: number; at: number } | null> {
  return ctx.db.prepare('SELECT answers, at FROM mind WHERE owner=? AND weights IS NOT NULL').bind(ctx.owner).first<{ answers: number; at: number }>();
}

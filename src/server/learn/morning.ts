import type { Env } from '../env.ts';
import { backstage, start } from '../make/jobs.ts';
import { LEAST } from './fit.ts';

/** Fewer new answers than this would hardly change anything. */
const NEWS = 50;
/** Every minute: whoever has answered something, and whose day is over. */
export async function minds(env: Env, now: number): Promise<void> {
  const { results } = await env.DB.prepare('SELECT owner, tried FROM mind WHERE due>0 AND due<=? ORDER BY due LIMIT 20').bind(now).all<{ owner: number; tried: number }>();
  for (const { owner, tried } of results) {
    const n = (await env.DB.prepare('UPDATE mind SET due=0 WHERE owner=? RETURNING (SELECT COUNT(*) FROM answer WHERE owner=mind.owner AND counts=1 AND void=0) n').bind(owner).first<number>('n')) ?? 0;
    if (n < Math.max(LEAST, tried + NEWS, tried * 1.1)) continue;
    const later: Promise<unknown>[] = [], ctx = await backstage(env, owner, later); if (ctx) await start(ctx, 'mind', null, {}); await Promise.all(later);
  }
}

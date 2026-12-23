import type { Env } from '../env.ts';
import { backstage, start } from '../make/jobs.ts';
import { begin, kinds, next } from './kinds.ts';
import { sweep } from './pieces.ts';

const MINUTE = 60_000, HOUR = 3_600_000;
/** Called every minute. Fetch new highlights for people who connected Readwise, about once a day each, and go on with what Readwise asked us to wait for. */
export async function sync(env: Env, now: number): Promise<void> {
  const later: Promise<unknown>[] = [];
  await mend(env, now, later); await sweep(env, now);
  const [waiting, due] = await env.DB.batch<{ id: string; owner: number }>([
    env.DB.prepare(`SELECT id, owner FROM brought WHERE state='waiting' AND kind='readwise' AND json_extract(plan,'$.until')<=? LIMIT 20`).bind(now),
    env.DB.prepare(`SELECT '' id, user_id owner FROM readwise_connections c WHERE sealed IS NOT NULL AND (synced_at IS NULL OR synced_at<?) AND NOT EXISTS (SELECT 1 FROM brought b WHERE b.owner=c.user_id AND b.kind='readwise' AND (b.state IN ('waiting','running') OR b.created_at>?)) ORDER BY synced_at LIMIT 10`).bind(new Date(now - 23 * HOUR).toISOString(), now - 6 * HOUR),
  ]);
  for (const { id, owner } of waiting!.results) { const ctx = await backstage(env, owner, later); if (ctx) { await env.DB.prepare(`UPDATE brought SET state='running' WHERE id=? AND state='waiting'`).bind(id).run(); await start(ctx, 'import', null, { brought: id, turn: now }, 1, 'Fetching highlights'); } }
  for (const { owner } of due!.results) { const ctx = await backstage(env, owner, later); if (ctx) await begin(ctx, 'readwise', 'Readwise', '', { quiet: true }); }
  await Promise.all(later);
}

/** An import whose last try died without a word is ended properly, and one that is waiting behind nothing goes on. */
async function mend(env: Env, now: number, later: Promise<unknown>[]): Promise<void> {
  const [dead, idle] = await env.DB.batch<{ id: string; owner: number }>([
    env.DB.prepare(`SELECT b.id, b.owner FROM brought b JOIN job j ON j.id=b.job WHERE b.state IN ('waiting','running') AND j.state='failed' AND j.ended_at<? LIMIT 20`).bind(now - MINUTE),
    env.DB.prepare(`SELECT DISTINCT '' id, b.owner FROM brought b WHERE b.state='waiting' AND b.kind<>'readwise' AND b.job IN ('','next') AND b.created_at<? LIMIT 20`).bind(now - MINUTE),
  ]);
  for (const { id, owner } of dead!.results) { const ctx = await backstage(env, owner, later); if (ctx) await kinds.import!.gaveUp!(ctx, { input: { brought: id } } as never, 'It stopped before it was finished.'); }
  if (idle!.results.length) await env.DB.prepare(`UPDATE brought SET job='' WHERE state='waiting' AND kind<>'readwise' AND job='next' AND created_at<?`).bind(now - MINUTE).run();
  for (const { owner } of idle!.results) { const ctx = await backstage(env, owner, later); if (ctx) await next(ctx); }
}

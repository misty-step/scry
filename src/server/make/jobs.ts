import { worked } from '../counts.ts';
import { Fault, json, newId, type Ctx, type Env } from '../env.ts';
import { allowance } from '../models/meter.ts';
import { broke, report } from '../telemetry.ts';
import { kinds } from './kinds.ts';

/** Work longer than a request. One row each; the queue only carries the id, so a lost message or a crash loses nothing. */
export interface Job { id: string; owner: number; topic: string | null; kind: string; input: string; state: string; done: number; of: number; doing: string; tries: number; error: string; created_at: number; started_at: number; ended_at: number; kept: string }
export interface Work<I = Record<string, unknown>> { job: Job; input: I; /** Tell whoever is watching how far along this is. Ends the work there and then if its topic has been deleted, or the change it belongs to undone. */ say(doing: string, done?: number, of?: number): Promise<void>; /** What an earlier try already worked out. */ kept: Record<string, unknown>; /** Add to that, so a crash after this point costs nothing twice. */ keep(more: Record<string, unknown>): Promise<void> }
/** A job may be run again after a crash, so `run` begins by looking at what is already there. */
export type Kind = { run(ctx: Ctx, work: Work<never>): Promise<void>; /** After the last try fails, in words for a person. */ gaveUp?(ctx: Ctx, work: Work<never>, why: string): Promise<void> };

const TRIES = 3, BEAT = 12_000, SILENT = 60_000;
/** Kinds that come in crowds. So many of them run at once for one person; the others wait, and whichever finishes takes up the next. */
const BULK = `('write','picture','cite')`, AT_ONCE = 8;
/** What this was for went away while it was under way. Not a failure. If it was the topic, and the topic comes back, the work goes on; a change once undone stays so. */
class Gone extends Error { constructor(readonly undone: boolean) { super('gone'); } }
const GONE = 'the topic was deleted';
class Silent extends Error {}

/** Hand work to the background. The same work already waiting or under way is not started twice. */
export async function start(ctx: Ctx, kind: string, topic: string | null, input: unknown, of = 1, doing = ''): Promise<string> {
  const id = newId('j'), body = JSON.stringify(input), now = Date.now();
  const made = await ctx.db.prepare(`INSERT INTO job(id,owner,topic,kind,input,"of",doing,created_at) SELECT ?1,?2,?3,?4,?5,?6,?7,?8 WHERE NOT EXISTS (SELECT 1 FROM job WHERE owner=?2 AND topic IS ?3 AND kind=?4 AND input=?5 AND state IN ('waiting','running')) RETURNING id`).bind(id, ctx.owner, topic, kind, body, of, doing, now).first();
  if (!made) return (await ctx.db.prepare(`SELECT id FROM job WHERE owner=?1 AND topic IS ?2 AND kind=?3 AND input=?4 ORDER BY created_at DESC`).bind(ctx.owner, topic, kind, body).first<string>('id')) ?? id;
  await hand(ctx, [id]);
  return id;
}

/** Work that one job hands out on this machine, run beside it. */
const beside = new WeakMap<Ctx, Promise<void>[]>();
/**
 * Set waiting jobs going. The local queue delivers nothing new until everything it delivered before is done, so on one machine a job starts right here, beside whatever asked for it.
 * Everywhere else each delivery has a worker of its own.
 */
export async function hand(ctx: Ctx, ids: string[]): Promise<void> {
  if (ctx.env.LOCAL !== '1') { for (const job of ids) await ctx.env.JOBS.send({ job }); return; }
  for (const id of ids) { const run = runJob(ctx.env, id).catch((e) => console.error('job', id, e)), jobs = beside.get(ctx); if (jobs) jobs.push(run); else ctx.later(run); }
}

/** Take up again whatever failed for this topic, each from where it had got to. Says how many. */
export async function reopen(ctx: Ctx, topic: string): Promise<number> {
  const { results } = await ctx.db.prepare(`UPDATE job SET state='waiting', tries=0, error='', started_at=0, ended_at=0, created_at=? WHERE owner=? AND topic=? AND state='failed' RETURNING id`).bind(Date.now(), ctx.owner, topic).all<{ id: string }>();
  await hand(ctx, results.map((j) => j.id)); return results.length;
}

/** Someone working in the background on an owner's behalf. */
export async function backstage(env: Env, owner: number, later: Promise<unknown>[]): Promise<Ctx | null> {
  const person = await env.DB.prepare('SELECT id, email, tz FROM users WHERE id=?').bind(owner).first<{ id: number; email: string; tz: string }>();
  const ctx: Ctx | null = person && { env, db: env.DB, now: Date.now(), owner, email: person.email, tz: person.tz, actor: 'scry', home: env.MOUNTS.split(',')[0]!.trim(), later: (p) => { later.push(p.catch((e) => { console.error('later', e); return broke(ctx!, e, { route: 'job/later', part: 'job' }); })); } };
  return ctx;
}

/** Run one job, then whatever of its kind has been waiting for room. `aside` takes what nobody needs to wait for. */
export async function runJob(env: Env, id: string, aside?: (work: Promise<void>) => void): Promise<void> {
  const jobs: Promise<void>[] = [];
  for (let next: string | null = id; next;) next = await one(env, next, jobs, aside ?? ((p) => jobs.push(p)));
  // What a job hands out may hand out more.
  while (jobs.length) await jobs.pop();
}

/** Is there money left that is only put aside for work still under way? Then this waits its turn. */
async function tied(ctx: Ctx): Promise<boolean> {
  const a = await allowance(ctx), held = (await ctx.db.prepare('SELECT COALESCE(SUM(amount),0) held FROM reservations WHERE user_id=? AND created_at>?').bind(ctx.owner, Math.floor(ctx.now / 1000) - 600).first<number>('held')) ?? 0;
  return a.open && held > 0 && a.left + held > 100_000;
}

async function one(env: Env, id: string, jobs: Promise<void>[], aside: (work: Promise<void>) => void): Promise<string | null> {
  const db = env.DB, job = await db.prepare(`UPDATE job SET state='running', started_at=?1, beat=?1, tries=tries+1 WHERE id=?2 AND state='waiting' AND (kind NOT IN ${BULK} OR (SELECT COUNT(*) FROM job j WHERE j.owner=job.owner AND j.kind IN ${BULK} AND j.state='running')<${AT_ONCE}) RETURNING *`).bind(Date.now(), id).first<Job>();
  if (!job) return null;                                                 // finished already, someone else has it, or there is no room yet
  const later: Promise<unknown>[] = [], ctx = await backstage(env, job.owner, later), kind = (kinds as Record<string, Kind>)[job.kind], end = (state: string, error = '') => db.prepare('UPDATE job SET state=?, error=?, ended_at=? WHERE id=?').bind(state, error, Date.now(), id).run();
  const next = () => db.prepare(`SELECT id FROM job WHERE owner=? AND state='waiting' AND kind IN ${BULK} AND (tries=0 OR ended_at<?-tries*2000) ORDER BY created_at, id LIMIT 1`).bind(job.owner, Date.now()).first<string>('id');
  if (!ctx || !kind) { await end('failed', 'unknown'); return next(); }
  beside.set(ctx, jobs); const broken = (ctx.broken = [] as NonNullable<Ctx['broken']>), tell = () => aside(Promise.all(broken.map(([e, at]) => report(env, e, at))).then(() => {}));
  const say = async (doing: string, done?: number, of?: number) => {
    const r = await db.prepare(`UPDATE job SET doing=?, done=COALESCE(?,done), "of"=COALESCE(?,"of") WHERE id=? RETURNING (SELECT deleted_at FROM topic WHERE id=job.topic) gone, (SELECT undone_at FROM event WHERE seq=json_extract(job.input,'$.event')) undone`).bind(doing, done ?? null, of ?? null, id).first<{ gone: number | null; undone: number | null }>();
    if (!r || r.gone || r.undone) throw new Gone(!!r && !r.gone);
  };
  const kept = json<Record<string, unknown>>(job.kept, {}), keep = async (more: Record<string, unknown>) => { Object.assign(kept, more); await db.prepare('UPDATE job SET kept=? WHERE id=?').bind(JSON.stringify(kept), id).run(); };
  const work: Work<never> = { job, input: json(job.input, {}) as never, say, kept, keep };
  const beat = setInterval(() => void db.prepare('UPDATE job SET beat=? WHERE id=?').bind(Date.now(), id).run().catch(() => {}), BEAT);
  try {
    await say(job.doing); await kind.run(ctx, work); await Promise.all(later);
    // Once more at the end: work that outlived its topic did not finish, or what is cleared away below would be missed when the topic comes back.
    await say(job.doing); await db.prepare('UPDATE job SET done="of" WHERE id=?').bind(id).run(); await end('done'); tell(); aside(worked(env, job, true));
  } catch (e) {
    aside(Promise.all(later).then(() => {}));                               // what it had begun by the way, a word about what broke included
    if (e instanceof Gone) {
      // An idea on its way at that moment did not go with the rest.
      if (e.undone) await db.prepare(`UPDATE idea SET deleted_at=? WHERE topic=? AND deleted_at=0 AND id IN (SELECT json_extract(j.value,'$.id') FROM event e, json_each(e.undo) j WHERE e.seq=json_extract(?,'$.event'))`).bind(Date.now(), job.topic, job.input).run();
      else await db.prepare('DELETE FROM idea WHERE topic=?1 AND deleted_at=0 AND created_at>(SELECT deleted_at FROM topic WHERE id=?1 AND deleted_at>0)-5000').bind(job.topic).run();
      await end('done', e.undone ? '' : GONE); return next();
    }
    if (e instanceof Fault && e.code === 'plan' && (await tied(ctx))) { await db.prepare(`UPDATE job SET state='waiting', tries=tries-1, ended_at=? WHERE id=?`).bind(Date.now(), id).run(); await env.JOBS.send({ job: id }, { delaySeconds: 5 }); return null; }
    const why = e instanceof Fault ? [e.message, e.fix].filter(Boolean).join(' ') : 'Something broke while making this. Try again.', final = job.tries >= TRIES || (e instanceof Fault && !['model', 'busy', 'slow_down'].includes(e.code));
    if (!(e instanceof Fault)) console.error('job', job.kind, id, e);
    await end(final ? 'failed' : 'waiting', String(e instanceof Error ? e.message : e).slice(0, 400));
    if (final) { tell(); aside(report(env, e, { route: 'job/' + job.kind, part: 'job' })); aside(worked(env, job, false)); await kind.gaveUp?.(ctx, work, why); } else await env.JOBS.send({ job: id }, { delaySeconds: job.tries * 2 });
  } finally { clearInterval(beat); }
  return next();
}

/** Called every minute: anything dropped or gone silent is handed out again, and so is work whose topic was deleted and brought back. A topic nobody is working on any more says so. */
export async function rescue(env: Env, now: number): Promise<void> {
  const stuck = await env.DB.prepare(`UPDATE job SET state=CASE WHEN tries>=${TRIES} THEN 'failed' ELSE 'waiting' END WHERE (state='running' AND MAX(started_at,beat)<?1) OR (state='waiting' AND created_at<?1 AND started_at<?1 AND ended_at<?1) RETURNING id, state, kind`).bind(now - SILENT).all<{ id: string; state: string; kind: string }>();
  // The worker died under it each time, so nothing was thrown that anybody could have caught.
  await Promise.all(stuck.results.filter((j) => j.state === 'failed').map((j) => report(env, new Silent(), { route: 'job/' + j.kind, part: 'job' })));
  const back = await env.DB.prepare(`UPDATE job SET state='waiting', tries=0, error='', started_at=0, ended_at=0, created_at=?1 WHERE error='${GONE}' AND state='done' AND EXISTS(SELECT 1 FROM topic t WHERE t.id=job.topic AND t.deleted_at=0) RETURNING id, state`).bind(now).all<{ id: string; state: string }>();
  for (const j of [...stuck.results, ...back.results]) if (j.state === 'waiting') await env.JOBS.send({ job: j.id });
  await env.DB.prepare(`UPDATE topic SET note=CASE WHEN note='' THEN 'This stopped before it was finished. Try again.' ELSE note END, state=CASE WHEN EXISTS(SELECT 1 FROM idea i JOIN question q ON q.idea=i.id WHERE i.topic=topic.id AND i.deleted_at=0 AND q.state='ready' AND q.deleted_at=0) THEN 'learning' ELSE 'failed' END
    WHERE state='making' AND deleted_at=0 AND updated_at<?1 AND NOT EXISTS(SELECT 1 FROM job WHERE job.topic=topic.id AND job.state IN ('waiting','running'))`).bind(now - SILENT).run();
}

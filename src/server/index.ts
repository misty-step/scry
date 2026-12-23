import { mountOf } from './account/auth.ts';
import { app } from './app.ts';
import { shut } from './door.ts';
import type { Env } from './env.ts';
import { runJob } from './make/jobs.ts';
import { report } from './telemetry.ts';
import { tick } from './tick.ts';

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url), closed = shut(env, request as unknown as Request, url); if (closed) return closed;
    // Mounted under a path, a proxy may or may not have removed that path already.
    const base = mountOf(env, request as unknown as Request).pathname;
    const inside = base !== '/' && (url.pathname + '/').startsWith(base) ? new Request(Object.assign(url, { pathname: url.pathname.slice(base.length - 1) || '/' }), request) : request;
    return app.fetch(inside as Request, env, ctx);
  },
  async queue(batch, env, ctx) {
    // On one machine the queue hands over one job at a time, so let them overlap. In production each delivery has its own worker.
    if (env.LOCAL === '1') { for (const m of batch.messages) { ctx.waitUntil(runJob(env, m.body.job).catch((e) => console.error('job', m.body.job, e))); m.ack(); } return; }
    for (const m of batch.messages) { try { await runJob(env, m.body.job, (p) => ctx.waitUntil(p)); m.ack(); } catch (e) { console.error('job', m.body.job, e); ctx.waitUntil(report(env, e, { route: 'job', part: 'job' })); m.retry(); } }
  },
  scheduled(event, env, ctx) { ctx.waitUntil(tick(env, event.scheduledTime)); },
} satisfies ExportedHandler<Env, { job: string }>;

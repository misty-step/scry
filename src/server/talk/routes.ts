import type { Hono } from 'hono';
import { Asked, type Said } from '../../shared/types.ts';
import { who, type App } from '../app.ts';
import { Fault } from '../env.ts';
import { allowance } from '../models/meter.ts';
import { report } from '../telemetry.ts';
import { converse } from './ask.ts';
import { play } from './speech.ts';

export function routes(app: Hono<App>) {
  /** The one box: takes `Asked`, streams `Said`, one JSON object a line. */
  app.post('/api/v2/ask', async (c) => {
    const ctx = await who(c), asked = Asked.safeParse(await c.req.json().catch(() => ({})));
    if (!asked.success) throw new Fault('bad_input', asked.error.issues.map((i) => i.message).join(' '), 'Send {"say": "…"}.');
    if (!(await allowance(ctx)).open) throw new Fault('plan', 'Your plan has ended.', 'Everything you have can still be exported. Open Settings, then Plan, to go on.');
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>(), out = writable.getWriter(), line = new TextEncoder(), gone = new AbortController();
    const tell = (it: Said) => { out.write(line.encode(JSON.stringify(it) + '\n')).catch(() => gone.abort()); };
    // It goes on after the last word is read, or when nobody is listening any more: a change that was begun is finished.
    ctx.later(converse(ctx, asked.data, tell, gone.signal).catch((e) => { if (gone.signal.aborted) return; if (!(e instanceof Fault)) { console.error('ask', e); ctx.later(report(ctx.env, e, { route: '/api/v2/ask', part: 'request' })); } tell({ problem: e instanceof Fault ? `${e.message} ${e.fix}`.trim() : 'Something broke on our side. Try again.' }); }).finally(() => out.close().catch(() => {})));
    return new Response(readable, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
  });
  /** A recording made by `say`, for whoever asked for it. */
  app.get('/speech/:file', async (c) => play(await who(c), c.req.param('file').replace(/\.mp3$/, ''), c.req.header('range')));
}

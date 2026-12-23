import type { Hono } from 'hono';
import { who, type App } from '../app.ts';
import * as pieces from './pieces.ts';
import { everything } from './scry/out.ts';
import * as v1 from './v1/api.ts';
import { streamed, zipped } from './zip.ts';

export function routes(app: Hono<App>) {
  /** Everything, in one file, whether or not a plan is running. It is written as it is read, so it starts at once and holds almost nothing. */
  app.get('/api/v2/export.zip', async (c) => {
    const ctx = await who(c), on = new Date(ctx.now);
    return c.body(streamed(zipped(everything(ctx), on)), 200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="scry-${on.toISOString().slice(0, 10)}.zip"`, 'cache-control': 'no-store' });
  });
  pieces.routes(app); v1.routes(app);
}

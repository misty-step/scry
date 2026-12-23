/** Large files, a piece at a time. One request carries at most 100 MB, and a phone that loses its connection should lose only the piece it was on. */
import type { Hono } from 'hono';
import { z } from 'zod';
import type { Arriving } from '../../shared/bring.ts';
import { who, type App } from '../app.ts';
import { insert } from '../db/changes.ts';
import { Fault, newId, type Env } from '../env.ts';

const PIECE = 5 << 20, MOST = 5_000_000_000, DAY = 86_400_000;
const Wanted = z.object({ name: z.string().trim().min(1).max(200), type: z.string().max(100).default('application/octet-stream'), size: z.number().int().min(1) });
interface Row { id: string; upload: string; name: string; type: string; size: number }
const gone = () => new Fault('not_found', 'That upload is over.', 'Send the file again.');

export function routes(app: Hono<App>) {
  const mine = async (c: Parameters<typeof who>[0]) => { const ctx = await who(c); if (!ctx.writes) throw new Fault('read_only', 'This token can read but not write.'); const row = await ctx.db.prepare('SELECT id, upload, name, type, size FROM arriving WHERE id=? AND owner=?').bind(c.req.param('id') ?? '', ctx.owner).first<Row>(); if (!row) throw gone(); return { ctx, row }; };
  app.post('/api/v2/files/pieces', async (c) => {
    const ctx = await who(c), asked = Wanted.safeParse(await c.req.json().catch(() => ({}))); if (!ctx.writes) throw new Fault('read_only', 'This token can read but not write.');
    if (!asked.success) throw new Fault('bad_input', 'Say what the file is called and how large it is.', 'Send { "name", "size" }.'); const { name, type, size } = asked.data;
    if (size > MOST) throw new Fault('too_much', 'That file is over 5 GB.', 'Export it without its pictures and sounds, or a part of it at a time.');
    const id = newId('f'), { uploadId } = await ctx.env.FILES.createMultipartUpload(`files/${id}`, { httpMetadata: { contentType: type } });
    await insert(ctx.db, 'arriving', { id, owner: ctx.owner, upload: uploadId, name, type, size, created_at: Date.now() }).run();
    return c.json({ id, piece: PIECE, pieces: Math.ceil(size / PIECE) } satisfies Arriving);
  });
  app.put('/api/v2/files/pieces/:id/:n', async (c) => {
    const { ctx, row } = await mine(c), n = Number(c.req.param('n')), last = Math.ceil(row.size / PIECE), body = await c.req.arrayBuffer();
    if (!Number.isInteger(n) || n < 1 || n > last || body.byteLength !== (n < last ? PIECE : row.size - (last - 1) * PIECE)) throw new Fault('bad_input', 'That piece is not the size it should be.', 'Send it again.');
    const { etag } = await ctx.env.FILES.resumeMultipartUpload(`files/${row.id}`, row.upload).uploadPart(n, body);
    await insert(ctx.db, 'arrived', { id: row.id, n, etag }, 'OR REPLACE').run(); return c.json({ n });
  });
  /** All of it is here: from now on it is a file like any other. */
  app.post('/api/v2/files/pieces/:id', async (c) => {
    const { ctx, row: { id, upload, name, type, size } } = await mine(c), parts = (await ctx.db.prepare('SELECT n, etag FROM arrived WHERE id=? ORDER BY n').bind(id).all<{ n: number; etag: string }>()).results;
    if (parts.length !== Math.ceil(size / PIECE)) throw new Fault('bad_input', 'Some of that file is missing.', 'Send the pieces that did not arrive.');
    await ctx.env.FILES.resumeMultipartUpload(`files/${id}`, upload).complete(parts.map((p) => ({ partNumber: p.n, etag: p.etag })));
    await ctx.db.batch([insert(ctx.db, 'file', { id, owner: ctx.owner, name, type, size, created_at: ctx.now }), ctx.db.prepare('DELETE FROM arriving WHERE id=?').bind(id)]);
    return c.json({ id, name, type, size });
  });
}

/** What was never finished is thrown away after a day. */
export async function sweep(env: Env, now: number): Promise<void> {
  const { results } = await env.DB.prepare('SELECT id, upload FROM arriving WHERE created_at<? LIMIT 20').bind(now - DAY).all<{ id: string; upload: string }>();
  for (const { id, upload } of results) { await env.FILES.resumeMultipartUpload(`files/${id}`, upload).abort().catch(() => {}); await env.DB.prepare('DELETE FROM arriving WHERE id=?').bind(id).run(); }
}

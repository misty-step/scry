import type { Hono } from 'hono';
import { who, type App } from '../app.ts';
import { insert } from '../db/changes.ts';
import { Fault, newId, type Env } from '../env.ts';
import { typeOf } from './read/type.ts';
import { GRAINS } from './stipple.ts';

const FOREVER = 'private, max-age=31536000, immutable';
/** Most that one request may carry. Larger files come a piece at a time (bring/pieces.ts). */
const MOST = 100_000_000;

/** A picture's grains: from someone's storage, or from the app itself for the ones that ship with Scry. */
async function stored(env: Env, files: string, mode: string, bytes: number): Promise<Uint8Array> {
  if (files.startsWith('starter:')) { const r = await env.ASSETS?.fetch(new Request(`https://scry/starters/${files.slice(8)}.${mode}`)); return r?.ok ? new Uint8Array(await r.arrayBuffer()).slice(0, bytes) : new Uint8Array(); }
  const o = await env.FILES.get(`${files}.${mode}`, { range: { offset: 0, length: bytes } }); return o ? new Uint8Array(await o.arrayBuffer()) : new Uint8Array();
}

export function routes(app: Hono<App>) {
  /** Pictures as grains, many at once: for each id in order, a 4-byte count and that many 6-byte grains. A picture that is not yours has none. */
  app.get('/api/v2/grains', async (c) => {
    const ctx = await who(c), ids = (c.req.query('ids') ?? '').split(',').filter((i) => /^p_[0-9a-z]+$/.test(i)).slice(0, 60), mode = c.req.query('mode') === 'glow' ? 'glow' : 'ink', n = Math.min(GRAINS, Math.max(1, Number(c.req.query('n')) || GRAINS));
    if (!ids.length) throw new Fault('bad_input', 'Say which pictures.');
    const rows = await ctx.db.prepare(`SELECT id, files FROM picture WHERE id IN (${ids.map(() => '?').join(',')}) AND (owner=? OR owner IS NULL)`).bind(...ids, ctx.owner).all<{ id: string; files: string }>(), at = new Map(rows.results.map((r) => [r.id, r.files]));
    const parts = await Promise.all(ids.map(async (id) => { const f = at.get(id); return f ? stored(ctx.env, f, mode, n * 6) : new Uint8Array(); }));
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length + 4, 0)), view = new DataView(out.buffer); let w = 0;
    for (const p of parts) { view.setUint32(w, p.length / 6, true); out.set(p, w + 4); w += 4 + p.length; }
    return c.body(out as unknown as ArrayBuffer, 200, { 'content-type': 'application/octet-stream', 'cache-control': parts.every((p) => p.length) ? FOREVER : 'no-store' });
  });
  /** Anything someone attaches: the body is the file, `name` its name. Give the ID to `add` or `import`. */
  app.post('/api/v2/files', async (c) => {
    const ctx = await who(c), type = (c.req.header('content-type') ?? 'application/octet-stream').split(';')[0]!.slice(0, 100), said = Number(c.req.header('content-length') ?? 0); if (!ctx.writes) throw new Fault('read_only', 'This token can read but not write.');
    // Straight on to storage: held here, a large one would fill the worker. Only one that does not say how long it is has to be taken in first.
    const held = said ? null : await c.req.arrayBuffer(), size = held?.byteLength ?? said; if (!size) throw new Fault('bad_input', 'That file is empty.');
    if (size > MOST) throw new Fault('too_much', 'That file is over 100 MB.', 'Send a smaller part of it.');
    const id = newId('f'), name = (c.req.query('name') ?? 'file').slice(0, 200); await ctx.env.FILES.put(`files/${id}`, held ?? c.req.raw.body, { httpMetadata: { contentType: type } });
    await insert(ctx.db, 'file', { id, owner: ctx.owner, name, type, size, created_at: ctx.now }).run(); return c.json({ id, name, type, size });
  });
  /**
   * Someone's own photo, recording or video, to look at or listen to. What it is comes from its bytes, never from what it was called: only pictures and sound that
   * a browser cannot run are sent, and even those may load nothing and do nothing. Phones ask for sound and video a piece at a time.
   */
  app.get('/media/file/:id', async (c) => {
    const ctx = await who(c), id = c.req.param('id'), row = /^f_[0-9a-z]+$/.test(id) ? await ctx.db.prepare('SELECT size FROM file WHERE id=? AND owner=?').bind(id, ctx.owner).first() : null, files = ctx.env.FILES;
    // Our own copy of a photo with its labels covered is a drawing around it (label.ts). Nobody else can put one there.
    const ours = row && (await files.head(`covers/${id}`)), key = ours ? `covers/${id}` : `files/${id}`, head = row && !ours ? await files.get(key, { range: { offset: 0, length: 9000 } }) : null;
    const { type, sort } = ours ? { type: 'image/svg+xml', sort: 'image' } : head ? typeOf(new Uint8Array(await head.arrayBuffer())) : { type: '', sort: '' }, size = (ours ?? head)?.size ?? 0;
    if (!row || !size) throw new Fault('not_found', 'There is no such file.');
    if (!['image', 'audio', 'video'].includes(sort)) throw new Fault('bad_input', 'That file is not a picture, a recording or a video.', 'What it says is under the topic’s sources.');
    const safe = { 'content-type': type, 'cache-control': FOREVER, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; img-src data:; media-src 'self'; sandbox", 'content-disposition': 'inline', 'cross-origin-resource-policy': 'same-origin', 'accept-ranges': 'bytes' };
    const asked = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? ''), from = asked ? (asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2]))) : 0, to = asked?.[1] && asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1;
    if (asked && (asked[1] || asked[2]) && (from >= size || from > to)) return c.body(null, 416, { ...safe, 'content-range': `bytes */${size}` });
    const part = !!asked && !!(asked[1] || asked[2]), o = await files.get(key, part ? { range: { offset: from, length: to - from + 1 } } : {}); if (!o) throw new Fault('not_found', 'There is no such file.');
    return c.body(o.body as unknown as ReadableStream, part ? 206 : 200, { ...safe, 'content-length': String(to - from + 1), ...(part ? { 'content-range': `bytes ${from}-${to}/${size}` } : {}) });
  });
  /** The engraving itself. */
  app.get('/media/picture/:id', async (c) => {
    const ctx = await who(c), row = await ctx.db.prepare('SELECT files FROM picture WHERE id=? AND (owner=? OR owner IS NULL)').bind(c.req.param('id'), ctx.owner).first<{ files: string }>(), o = row && (await ctx.env.FILES.get(row.files + '.png'));
    if (!o) throw new Fault('not_found', 'There is no such picture.');
    return c.body(await o.arrayBuffer(), 200, { 'content-type': 'image/png', 'cache-control': FOREVER });
  });
}

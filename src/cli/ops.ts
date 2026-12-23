/** What this Scry can do. It says so itself, and what it says is kept for a day, so that help is instant and works without a connection. */
import { answered, bytes, type Api } from './api.ts';
import { cacheDir, readJson, writeJson } from './files.ts';
import type { Io } from './terminal.ts';

export interface Schema { type?: string; description?: string; default?: unknown; enum?: unknown[]; const?: unknown; items?: Schema; properties?: Record<string, Schema>; required?: string[]; anyOf?: Schema[]; oneOf?: Schema[]; minimum?: number; maximum?: number; maxItems?: number; [more: string]: unknown }
export interface Op { name: string; summary: string; detail: string; writes: boolean; /** Used every day */ core: boolean; input: Schema }
const DAY = 86_400_000;

interface Document { paths: Record<string, { post: { operationId: string; tags?: string[]; summary: string; description?: string; 'x-writes'?: boolean; requestBody: { content: Record<string, { schema: Schema }> } } }> }
const read = (d: Document): Op[] => Object.values(d.paths).map(({ post: p }) => ({ name: p.operationId, summary: p.summary, detail: p.description ?? '', writes: !!p['x-writes'], core: !!p.tags?.includes('core'), input: p.requestBody.content['application/json']!.schema }));

export async function operations(io: Io, api: Api, fresh = false): Promise<Op[]> {
  const dir = cacheDir(io.env), file = `operations-${new URL(api.url).host.replace(/[^\w.-]/g, '_')}.json`, kept = readJson<{ url: string; at: number; ops: Op[] }>(dir, file), mine = kept?.url === api.url ? kept : null;
  if (mine && !fresh && Date.now() - mine.at < DAY) return mine.ops;
  try {
    const r = await api.send('GET', 'openapi.json'), ops = read(answered<Document>(r, (await bytes(r)).toString('utf8'), !!api.token));
    try { writeJson(dir, file, { url: api.url, at: Date.now(), ops }); } catch { /* nowhere to keep it */ } return ops;
  } catch (e) { if (mine) return mine.ops; throw e; }
}

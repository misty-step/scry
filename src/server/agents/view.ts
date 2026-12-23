/**
 * One question with its picture, for programs that can show a page inside a conversation (the MCP Apps extension). They answer in the page,
 * the picture comes together there, and the model hears how it went. The page asks for nothing from the web: it draws with the program the
 * app draws with, which is written into it, and everything it does goes through the tools the model has.
 */
import { FRAGMENT, UNIFORMS, VERTEX } from '../../web/grains/shader.ts';
import { GRAIN_BYTES, readGrains, seedOf } from '../../web/grains/set.ts';
import { VERSION } from '../../shared/agents.ts';
import { waiting } from '../learn/waiting.ts';
import type { Ctx } from '../env.ts';
import page from './view.html';

/** What the extension is called, the kind of page it shows, and ours. */
export const APPS = 'io.modelcontextprotocol/ui', MIME = 'text/html;profile=mcp-app', VIEW = 'ui://scry/question';
/** Whether a program says that it can show one. */
export const canShow = (capabilities: unknown): boolean => { const types = (capabilities as { extensions?: Record<string, { mimeTypes?: unknown }> } | undefined)?.extensions?.[APPS]?.mimeTypes; return Array.isArray(types) && types.includes(MIME); };

export const view = (home: string) => ({ uri: VIEW, mimeType: MIME, text: page.replace('/*SCRY*/', () => `const SCRY = ${JSON.stringify({ home, version: VERSION, vertex: VERTEX, fragment: FRAGMENT, uniforms: UNIFORMS }).replaceAll('<', '\\u003c')};`), _meta: { ui: { prefersBorder: true } } });

/** As many as fill two hundred pixels well. */
const GRAINS = 6000, ONE = 8;
interface Row { id: string; glyph: string; reps: number | null; at: number | null; due: number | null; ink: string; files: string | null }
/**
 * An idea's picture: `scry://picture/<idea>/<ink or glow>`. Its grains take eight bytes each, so that the page can hand them to the screen as they are:
 * x, y, size, colour, and when it lets go. The letter of an idea without a picture can be the answer to its question, so that waits until it was answered.
 */
export async function picture(ctx: Ctx, uri: string): Promise<{ uri: string; mimeType: string; text: string } | null> {
  const [, id, mode] = /^scry:\/\/picture\/(i_[0-9a-z]+)\/(ink|glow)$/.exec(uri) ?? []; if (!id || !mode) return null;
  const row = await ctx.db.prepare('SELECT i.id, i.glyph, m.reps, m.at, m.due, t.ink, p.files FROM idea i JOIN topic t ON t.id=i.topic LEFT JOIN memory m ON m.idea=i.id LEFT JOIN picture p ON p.id=i.picture WHERE i.id=? AND i.owner=? AND i.deleted_at=0').bind(id, ctx.owner).first<Row>(); if (!row) return null;
  const bytes = row.files ? await stored(ctx, `${row.files}.${mode}`) : null, shut = bytes?.byteLength ? false : (await waiting(ctx))(row);
  return { uri, mimeType: 'application/json', text: JSON.stringify({ ink: row.ink, ...(bytes?.byteLength ? { grains: packed(bytes, id) } : shut ? {} : { letter: row.glyph }) }) };
}
/** From someone's storage, or from the app itself for the pictures that ship with it. */
async function stored({ env }: Ctx, name: string): Promise<ArrayBuffer | null> {
  if (name.startsWith('starter:')) { const r = await env.ASSETS?.fetch(new Request(`https://scry/starters/${name.slice(8)}`)); return r?.ok ? (await r.arrayBuffer()).slice(0, GRAINS * GRAIN_BYTES) : null; }
  return (await env.FILES.get(name, { range: { offset: 0, length: GRAINS * GRAIN_BYTES } }))?.arrayBuffer() ?? null;
}
function packed(bytes: ArrayBuffer, id: string): string {
  const { count, letsGo } = readGrains(bytes, GRAINS, seedOf(id)), from = new Uint8Array(bytes), out = new Uint8Array(count * ONE), at = new DataView(out.buffer);
  for (let i = 0; i < count; i++) { out.set(from.subarray(i * GRAIN_BYTES, (i + 1) * GRAIN_BYTES), i * ONE); at.setUint16(i * ONE + GRAIN_BYTES, letsGo[i]! * 65535, true); }
  let text = ''; for (let i = 0; i < out.length; i += 8192) text += String.fromCharCode(...out.subarray(i, i + 8192)); return btoa(text);
}

/** Highlights from Readwise: what someone marked while reading, kept by book and article. Nothing is made of them until someone asks. */
import { z } from 'zod';
import { Declined, Fault, type Ctx } from '../env.ts';
import type { Hand, Plan } from './hand.ts';
import { among, pour } from './many.ts';
import { sameId } from './file.ts';

const bytes = new TextEncoder(), API = 'https://readwise.io/api/';
/** Where Readwise is. Tests point it at a stand-in. */
const base = (ctx: Ctx) => (ctx.env as { READWISE_API?: string }).READWISE_API || API;

// ── The token ────────────────────────────────────────────────────────────────

/** Sealed with a key that belongs to one account, exactly as the live version seals it, so connections made there go on working here. */
async function vault(ctx: Ctx) {
  const root = await crypto.subtle.importKey('raw', bytes.encode(ctx.env.AUTH_SECRET), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: bytes.encode('scry/readwise/v1'), info: bytes.encode(String(ctx.owner)) }, root, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return {
    async seal(token: string) { const iv = crypto.getRandomValues(new Uint8Array(12)), data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes.encode(token)); return btoa(String.fromCharCode(...iv, ...new Uint8Array(data))); },
    async open(sealed: string) { const data = Uint8Array.from(atob(sealed), (v) => v.charCodeAt(0)); return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, key, data.slice(12))); },
  };
}

class Refused extends Declined { constructor(status: number, /** Seconds to wait, when it said so. */ readonly wait: number) { super('Readwise', status); } }
async function call(ctx: Ctx, token: string, path: string, expects = 200): Promise<Response> {
  const r = await fetch(new URL(path, base(ctx)), { headers: { authorization: `Token ${token}` }, redirect: 'manual', signal: AbortSignal.timeout(20_000) }); if (r.status === expects) return r;
  const said = r.headers.get('retry-after') ?? '', wait = /^\d+$/.test(said) ? Number(said) : Math.ceil((Date.parse(said) - Date.now()) / 1000); await r.body?.cancel(); throw new Refused(r.status, Number.isSafeInteger(wait) && wait >= 0 ? Math.min(wait, 3600) : 60);
}
const BAD = () => new Fault('bad_input', 'Readwise did not accept that token.', 'Copy it again from readwise.io/access_token.');
const DOWN = (why?: unknown) => new Fault('busy', 'Readwise did not answer. Nothing has changed.', 'Try again in a few minutes.', why);

export async function connect(ctx: Ctx, token: string): Promise<void> {
  if (!/^\S{10,512}$/.test(token)) throw new Fault('bad_input', 'That does not look like a Readwise token.', 'Copy it from readwise.io/access_token.');
  try { await call(ctx, token, 'v2/auth/', 204); } catch (e) { if (e instanceof Refused && [401, 403].includes(e.status)) throw BAD(); if (e instanceof Refused && e.status === 429) throw new Fault('slow_down', 'Readwise is taking no more requests just now.', `Try again in ${e.wait} seconds.`); throw DOWN(e); }
  // A new token may be another account's, so reading begins again from the start. What is here already stays as it is.
  await ctx.db.prepare('INSERT INTO readwise_connections(user_id,sealed,revision) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET sealed=excluded.sealed, revision=excluded.revision, cursor=NULL').bind(ctx.owner, await (await vault(ctx)).seal(token), crypto.randomUUID()).run();
}
export const disconnect = (ctx: Ctx) => ctx.db.batch([ctx.db.prepare('DELETE FROM readwise_connections WHERE user_id=?').bind(ctx.owner), ctx.db.prepare(`UPDATE brought SET state='done', ended_at=? WHERE owner=? AND kind='readwise' AND state IN ('waiting','running')`).bind(Date.now(), ctx.owner)]);

export interface Connection { sealed: string | null; revision: string; cursor: string | null; synced_at: string | null }
export const connection = (ctx: Ctx) => ctx.db.prepare('SELECT sealed, revision, cursor, synced_at FROM readwise_connections WHERE user_id=?').bind(ctx.owner).first<Connection>();
export const connected = (c: Connection | null): Connection & { sealed: string } => { if (!c) throw new Fault('bad_input', 'Readwise is not connected.', 'Connect it first, with a token from readwise.io/access_token.'); if (!c.sealed) throw new Fault('bad_input', 'Readwise no longer accepts the token Scry had.', 'Connect it again with a new one.'); return c as Connection & { sealed: string }; };

// ── Fetching ─────────────────────────────────────────────────────────────────

const words = z.string().nullish().transform((s) => (s ?? '').trim()), id = z.number().int().positive();
const Book = z.object({
  user_book_id: id, title: words, author: words, category: words, source_url: words, readwise_url: words, is_deleted: z.boolean().nullish(),
  highlights: z.array(z.object({ id, text: words, note: words, location: z.number().nullish(), highlighted_at: words, created_at: words, is_deleted: z.boolean().nullish(), is_discard: z.boolean().nullish() })),
});
const Page = z.object({ nextPageCursor: z.union([z.string(), z.number()]).nullish().transform((v) => (v === null || v === undefined ? '' : String(v))), results: z.array(Book) });
type Book = z.infer<typeof Book>;
const link = (...urls: string[]) => urls.map((u) => (URL.canParse(u) ? new URL(u) : null)).find((u) => u && /^https?:$/.test(u.protocol))?.href ?? '';

export interface ReadwisePlan extends Plan { /** Read everything changed since this was. */ since: string | null; page: string; seen: string[]; began: string; revision: string; until?: number; quiet?: boolean; books: string[] }

/** One turn: a page at a time, each written as it comes. True when it is all here, or the time to go on from. */
export async function bringHighlights(h: Hand<ReadwisePlan>): Promise<boolean | number> {
  const { ctx, plan, b } = h, c = connected(await connection(ctx)); let token: string;
  try { token = await (await vault(ctx)).open(c.sealed); } catch { throw await ended(ctx, c.revision); }
  // Where to go on from next time is when this began, not when it ended: what changes meanwhile is seen on the next visit.
  if (!plan.phase) Object.assign(plan, { phase: 'pages', since: c.cursor, page: '', seen: [], books: [], began: new Date().toISOString(), revision: c.revision });
  if (plan.revision !== c.revision) throw new Fault('clash', 'The connection to Readwise changed while this was under way.', 'Fetch them again.');
  for (;;) {
    const ask = new URLSearchParams({ ...(plan.since ? { updatedAfter: plan.since } : {}), ...(plan.page ? { pageCursor: plan.page } : {}) }); let text: string;
    try { text = await (await call(ctx, token, `v2/export/${ask.size ? `?${ask}` : ''}`)).text(); }
    catch (e) { if (!(e instanceof Refused)) throw DOWN(e); if ([401, 403].includes(e.status)) throw await ended(ctx, c.revision); if (e.status !== 429) throw DOWN(e); await h.say('Readwise asks for a short wait'); return Date.now() + e.wait * 1000; }
    if (text.includes(token)) throw DOWN();                                 // a token sent back to us must never reach the library
    const page = Page.safeParse(parsed(text)); if (!page.success) throw new Fault('busy', 'Readwise sent something Scry could not read.', 'Try again tomorrow.');
    const next = page.data.nextPageCursor; if (next && plan.seen.includes(next)) throw DOWN();
    b.doing = plan.books.length ? `Fetching highlights, ${plan.books.length.toLocaleString('en-US')} books and articles so far` : 'Fetching highlights';
    const writes = await keep(h, page.data.results); plan.page = next; if (next) plan.seen.push(next); await h.save(writes); if (!next) break; if (h.late) return false;
  }
  await gather(h); await ctx.db.prepare('UPDATE readwise_connections SET synced_at=?2, cursor=?2, revision=?3 WHERE user_id=?1 AND revision=?4').bind(ctx.owner, plan.began, crypto.randomUUID(), c.revision).run();
  return true;
}
const parsed = (text: string): unknown => { try { return JSON.parse(text); } catch { return null; } };
/** Readwise turned the token down. Keep the connection, and say it needs a new one. */
async function ended(ctx: Ctx, revision: string): Promise<Fault> { await ctx.db.prepare('UPDATE readwise_connections SET sealed=NULL, revision=? WHERE user_id=? AND revision=?').bind(crypto.randomUUID(), ctx.owner, revision).run(); return new Fault('bad_input', 'Readwise no longer accepts the token Scry had.', 'Connect it again with a new one.'); }

const kindOf = (category: string) => (category === 'books' ? 'book' : category === 'podcasts' ? 'audio' : 'highlight');
async function keep(h: Hand<ReadwisePlan>, books: Book[]): Promise<D1PreparedStatement[]> {
  const { db, owner, tally, plan } = h, now = plan.now, sources: unknown[][] = [], marks: unknown[][] = [], gone: string[] = [];
  for (const k of books) {
    const live = k.is_deleted ? [] : k.highlights.filter((x) => x.text && !x.is_deleted && !x.is_discard); gone.push(...k.highlights.filter((x) => !live.includes(x)).map((x) => `readwise:${x.id}`)); if (!live.length) continue;
    const origin = `readwise:${k.user_book_id}`, sid = await sameId('s', owner, origin); if (!plan.books.includes(sid)) plan.books.push(sid);
    sources.push([sid, owner, kindOf(k.category), k.title.slice(0, 300) || 'Untitled', k.author.slice(0, 200), link(k.source_url, k.readwise_url, `https://readwise.io/bookreview/${k.user_book_id}`), origin, now]);
    for (const x of live) marks.push([owner, `readwise:${x.id}`, sid, x.text.slice(0, 8000), x.note.slice(0, 4000), x.location ?? x.id, Date.parse(x.highlighted_at || x.created_at) || now]);
  }
  const had = new Set((await among<{ key: string }>(db, 'SELECT key FROM highlight WHERE owner=?2 AND key IN (SELECT value FROM json_each(?1))', marks.map((m) => m[1]), owner)).map((x) => x.key)); tally.newer += marks.filter((m) => !had.has(m[1] as string)).length;
  return [
    ...pour(db, 'source', ['id', 'owner', 'kind', 'title', 'author', 'url', 'origin', 'added_at'], sources),
    ...sources.length ? [db.prepare(`UPDATE source SET title=j.value->>3, author=j.value->>4, deleted_at=0 FROM json_each(?1) j WHERE source.id=j.value->>0 AND (title<>j.value->>3 OR author<>j.value->>4 OR deleted_at>0)`).bind(JSON.stringify(sources))] : [],
    ...pour(db, 'highlight', ['owner', 'key', 'source', 'text', 'note', 'place', 'at'], marks),
    ...marks.length ? [db.prepare(`UPDATE highlight SET text=j.value->>3, note=j.value->>4 FROM json_each(?1) j WHERE highlight.owner=?2 AND highlight.key=j.value->>1 AND (text<>j.value->>3 OR note<>j.value->>4)`).bind(JSON.stringify(marks), owner)] : [],
    // Something they deleted in Readwise goes, unless they have learned from it.
    ...gone.length ? [db.prepare('DELETE FROM highlight WHERE owner=?2 AND used_at=0 AND key IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(gone), owner)] : [],
  ];
}
/** The words of each book in one place, in reading order, so that they can be searched and learned from. */
async function gather(h: Hand<ReadwisePlan>): Promise<void> {
  h.tally.sources = h.plan.books.length;
  for (let i = 0; i < h.plan.books.length; i += 200) await h.db.prepare(`UPDATE source SET text=COALESCE((SELECT substr(group_concat(x.text, char(10)||char(10)),1,1000000) FROM (SELECT text FROM highlight WHERE highlight.source=source.id ORDER BY place, key) x),'') WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(h.plan.books.slice(i, i + 200))).run();
}

/** What someone has read and nothing has been made of yet, and making a topic of it. */
import { INKS } from '../../shared/types.ts';
import { insert } from '../db/changes.ts';
import { Fault, newId, type Ctx } from '../env.ts';
import { start } from '../make/jobs.ts';
import { connection } from './readwise.ts';

export interface Reading { id: string; title: string; author: string; count: number; /** Marked since a topic was made of it. */ fresh: number; latest: number; topic: string | null; highlights?: { text: string; note: string; at: number }[] }
export interface Shelf { sources: Reading[]; /** How Readwise is doing. */ readwise: { connected: boolean; needsToken: boolean; syncedAt: number; job: string | null } }
const LIST = `SELECT s.id, s.title, s.author, s.kind, s.origin, COUNT(h.key) count, COALESCE(SUM(h.used_at=0),0) fresh, COALESCE(MAX(h.at),s.added_at) latest, (SELECT t.id FROM topic t WHERE t.owner=s.owner AND t.origin=s.origin AND t.deleted_at=0) topic
  FROM source s LEFT JOIN highlight h ON h.source=s.id WHERE s.owner=? AND s.deleted_at=0 AND (s.origin LIKE 'readwise:%' OR s.origin LIKE 'page:%')`;
type Row = Reading & { kind: string; origin: string };

export async function shelf(ctx: Ctx, source?: string): Promise<Shelf> {
  const [rows, c, job] = await Promise.all([
    ctx.db.prepare(`${LIST} ${source ? 'AND s.id=?' : ''} GROUP BY s.id ORDER BY latest DESC LIMIT 1000`).bind(ctx.owner, ...(source ? [source] : [])).all<Row>(), connection(ctx),
    ctx.db.prepare(`SELECT id FROM brought WHERE owner=? AND kind='readwise' AND state IN ('waiting','running')`).bind(ctx.owner).first<string>('id'),
  ]);
  if (source && !rows.results.length) throw new Fault('not_found', 'There is no such book or article.', '`highlights` lists them.');
  const marks = source ? await passages(ctx, source) : null;
  return { sources: rows.results.map(({ kind: _, origin: __, ...r }) => ({ ...r, ...(marks ? { highlights: marks } : {}) })), readwise: { connected: !!c?.sealed, needsToken: !!c && !c.sealed, syncedAt: c?.synced_at ? Date.parse(c.synced_at) || 0 : 0, job } };
}
/** Its highlights in reading order. Prose has none, so its paragraphs stand in for them. */
async function passages(ctx: Ctx, source: string): Promise<{ text: string; note: string; at: number }[]> {
  const marks = (await ctx.db.prepare('SELECT text, note, at FROM highlight WHERE source=? AND owner=? ORDER BY place, key').bind(source, ctx.owner).all<{ text: string; note: string; at: number }>()).results; if (marks.length) return marks;
  const s = await ctx.db.prepare('SELECT substr(text,1,20000) text, added_at at FROM source WHERE id=? AND owner=?').bind(source, ctx.owner).first<{ text: string; at: number }>();
  return (s?.text ?? '').split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean).slice(0, 40).map((text) => ({ text, note: '', at: s!.at }));
}

/** Hand a book's highlights to the same maker that reads links and photos, as a source it has already read. If a topic was made of it before, only what is new since then is added. */
export async function learnFrom(ctx: Ctx, source: string, now: boolean): Promise<{ topic: string }> {
  const { db, owner } = ctx, s = await db.prepare(`${LIST} AND s.id=? GROUP BY s.id`).bind(owner, source).first<Row>(); if (!s) throw new Fault('not_found', 'There is no such book or article.', '`highlights` lists them.');
  const marked = s.count > 0, marks = marked ? (await db.prepare('SELECT key, text, note FROM highlight WHERE source=? AND owner=? AND (used_at=0 OR ?) ORDER BY place, key').bind(source, owner, s.topic ? 0 : 1).all<{ key: string; text: string; note: string }>()).results : [];
  if (s.topic && !marks.length) return { topic: s.topic };
  const text = marked ? marks.map((m) => m.text).join('\n\n') : (await db.prepare('SELECT text FROM source WHERE id=?').bind(source).first<string>('text')) ?? ''; if (!text.trim()) throw new Fault('bad_input', 'There is nothing in that to learn from.');
  const by = s.author ? ` by ${s.author}` : '', notes = marks.filter((m) => m.note).map((m) => `“${m.text.slice(0, 80)}${m.text.length > 80 ? '…' : ''}”: ${m.note}`).join('\n').slice(0, 4000);
  const wish = marked ? `What I highlighted in “${s.title}”${by}: one idea for each highlight that says something worth knowing.${notes ? `\n\nWhat I noted beside them:\n${notes}` : ''}` : `What “${s.title}” says`;
  const file = newId('f'), topic = s.topic ?? newId('t'), at = await db.prepare('SELECT COALESCE(MAX(position),0) top, COALESCE(MIN(position),0) low, COUNT(*) n FROM topic WHERE owner=? AND deleted_at=0').bind(owner).first<{ top: number; low: number; n: number }>(); await ctx.env.FILES.put(`files/${file}`, text, { httpMetadata: { contentType: 'text/plain' } });
  await db.batch([
    // One that was deleted keeps its origin, and an origin belongs to one topic.
    ...(s.topic ? [] : [db.prepare(`UPDATE topic SET origin='' WHERE owner=? AND origin=? AND deleted_at>0`).bind(owner, s.origin), insert(db, 'topic', { id: topic, owner, title: s.title.slice(0, 120), wish, state: 'making', kind: s.kind === 'book' ? 'book' : 'subject', origin: s.origin, ink: INKS[at!.n % INKS.length]!, position: now ? Math.min(-1, at!.low - 1) : at!.top + 1, made_by: ctx.actor, created_at: ctx.now, updated_at: ctx.now })]),
    insert(db, 'file', { id: file, owner, name: `${s.title.slice(0, 180)}.txt`, type: 'text/plain', size: text.length, created_at: ctx.now }),
    db.prepare(`INSERT INTO source(id,owner,topic,kind,title,author,url,text,file,origin,added_at) SELECT ?,owner,?,kind,title,author,url,?,?,?,? FROM source WHERE id=?`).bind(newId('s'), topic, text, file, `given:${topic}:${file}`, ctx.now, source),
    db.prepare('UPDATE highlight SET used_at=? WHERE owner=? AND source=?').bind(ctx.now, owner, source),
    insert(db, 'event', { owner, at: ctx.now, actor: ctx.actor, op: 'learn_highlights', ref: topic, say: s.topic ? `Added to “${s.title}”` : `Added “${s.title}”`, undo: s.topic ? '' : JSON.stringify([{ table: 'topic', id: topic, gone: true }]) }),
  ]);
  await start(ctx, 'outline', topic, { files: [file], ...(s.topic ? { more: wish } : {}) }, 1, 'Reading what you marked'); return { topic };
}

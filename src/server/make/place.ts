/** Putting made things into a topic. Every step looks at what is already there, so work that stopped halfway can simply be run again. */
import type { IdeaKind, LessonBody } from '../../shared/types.ts';
import { insert } from '../db/changes.ts';
import { Glyphs } from '../db/glyph.ts';
import { glyphFor, type TopicRow } from '../db/rows.ts';
import { newId, type Ctx } from '../env.ts';
import { ensureLessons } from '../lesson/ahead.ts';
import { ROUTES } from '../models/routes.ts';
import { start } from './jobs.ts';

export interface NewIdea { title: string; claim: string; kind: IdeaKind; section?: string; scene?: string; text?: string; why?: string; glyph?: string; needs?: string[]; like?: string[]; cite?: { source: string; quote: string; where: string }; clip?: Extract<LessonBody, { kind: 'clip' }>; model?: string }

/** Adds ideas to one topic, in order, for one job. When the job came from someone adding to a topic they have, each idea joins that change, so Undo takes them all back. */
export class Placer {
  /** Every idea of the topic in order, those there before included. */
  readonly ids: string[] = [];
  private marks = new Glyphs();
  private last = -1;
  private constructor(private ctx: Ctx, readonly topic: TopicRow, private event: number) {}
  static async in(ctx: Ctx, topic: TopicRow, event = 0): Promise<Placer> {
    const p = new Placer(ctx, topic, event), had = await ctx.db.prepare('SELECT id, position, glyph FROM idea WHERE topic=? AND owner=? AND deleted_at=0 ORDER BY position, created_at').bind(topic.id, ctx.owner).all<{ id: string; position: number; glyph: string }>();
    for (const row of had.results) p.marks.reserve(row.glyph);
    p.ids.push(...had.results.map((i) => i.id)); p.last = had.results.at(-1)?.position ?? -1; return p;
  }

  async add(i: NewIdea, also: D1PreparedStatement[] = [], id = newId('i')): Promise<string> {
    const { ctx, topic } = this, { db, owner } = ctx, at = Date.now(), position = ++this.last;
    // A generated line number or symbol is a suggestion, just like a title initial.
    const glyph = this.marks.take(i.glyph || glyphFor(i.kind, i.title, i.claim, { topic: topic.title }), i.title);
    await db.batch([
      insert(db, 'idea', { id, owner, topic: topic.id, title: i.title.trim().slice(0, 120), claim: i.claim.trim(), why: i.why ?? '', text: i.text ?? '', kind: i.kind, scene: i.scene?.trim() ?? '', section: i.section?.trim().slice(0, 120) ?? '', glyph, auto_glyph: 1, position, made_by: 'scry', model: i.model ?? ROUTES.outline.model, created_at: at + position, updated_at: at + position }),
      ...[...(i.needs ?? []).map((b) => [b, 'needs'] as const), ...(i.like ?? []).map((b) => [b, 'like'] as const)].filter(([b]) => b !== id).map(([b, how]) => insert(db, 'link', { owner, a: id, b, how, created_at: at }, 'OR IGNORE')),
      ...(i.cite ? [insert(db, 'cite', { idea: id, source: i.cite.source, quote: i.cite.quote, place: i.cite.where }, 'OR IGNORE')] : []),
      ...(i.clip ? [insert(db, 'lesson', { id: newId('l'), owner, idea: id, kind: 'clip', body: JSON.stringify(i.clip), created_at: at })] : []),
      ...(this.event ? [db.prepare(`UPDATE event SET undo=json_insert(CASE WHEN undo='' THEN '[]' ELSE undo END,'$[#]',json(?)) WHERE seq=? AND owner=?`).bind(JSON.stringify({ table: 'idea', id, gone: true }), this.event, owner)] : []),
      ...also,
    ]);
    this.ids.push(id); return id;
  }
}

/** The first idea that can be asked about opens the topic. Safe to call at any time. What the topic has to say for itself stays. */
export async function openTopic(ctx: Ctx, topic: string): Promise<void> {
  const opened = await ctx.db.prepare(`UPDATE topic SET state=CASE WHEN position<0 OR (SELECT COUNT(*) FROM topic t WHERE t.owner=topic.owner AND t.state='learning' AND t.deleted_at=0 AND t.archived_at=0)<2 THEN 'learning' ELSE 'queued' END, updated_at=?1
    WHERE id=?2 AND state='making' AND EXISTS(SELECT 1 FROM idea i JOIN question q ON q.idea=i.id WHERE i.topic=?2 AND i.text<>'' AND i.deleted_at=0 AND q.state='ready' AND q.deleted_at=0) RETURNING state`).bind(Date.now(), topic).first<{ state: string }>();
  // What they will be taught first is drawn while the rest is still being written.
  if (opened?.state === 'learning') ctx.later(ensureLessons(ctx, (await ctx.db.prepare(`SELECT id FROM idea WHERE topic=? AND text<>'' AND deleted_at=0 ORDER BY position LIMIT 2`).bind(topic).all<{ id: string }>()).results.map((i) => i.id)));
}

const ASKABLE = `EXISTS(SELECT 1 FROM idea i JOIN question q ON q.idea=i.id WHERE i.topic=topic.id AND i.deleted_at=0 AND q.state='ready' AND q.deleted_at=0)`;
/** What making a topic came to when it had to stop: usable if anything can be asked or is still being written, otherwise failed. Either way it says why. */
export async function stopTopic(ctx: Ctx, topic: string, why: string): Promise<void> {
  await openTopic(ctx, topic);
  await ctx.db.prepare(`UPDATE topic SET note=CASE WHEN ${ASKABLE} THEN 'Some of this is not written yet. ' ELSE '' END||?1, updated_at=?2, state=CASE WHEN state='making' AND NOT EXISTS(SELECT 1 FROM job j WHERE j.topic=?3 AND j.kind IN ('outline','write') AND j.state IN ('waiting','running')) THEN 'failed' ELSE state END WHERE id=?3 AND owner=?4`).bind(why, Date.now(), topic, ctx.owner).run();
}

/** Ideas that somebody is already at work on, whatever else they were told. */
const under = async (ctx: Ctx, topic: string, kind: string) => new Set((await ctx.db.prepare(`SELECT e.value id FROM job, json_each(job.input,'$.ideas') e WHERE job.topic=? AND job.kind=? AND job.state IN ('waiting','running')`).bind(topic, kind).all<{ id: string }>()).results.map((r) => r.id));

/** Have words and questions written for every idea that still lacks them, and the next few sheets of pictures drawn. While more ideas are on their way, `full` sheets only. */
export async function fillIn(ctx: Ctx, topic: string, o: { from?: Map<string, string>; not?: string; full?: boolean } = {}): Promise<void> {
  const [{ results }, writing] = await Promise.all([ctx.db.prepare(`SELECT i.id, i.title, i.text, (SELECT COUNT(*) FROM question q WHERE q.idea=i.id AND q.deleted_at=0 AND q.state='ready') asks FROM idea i WHERE i.topic=? AND i.owner=? AND i.deleted_at=0 AND i.archived_at=0 ORDER BY i.position`).bind(topic, ctx.owner).all<{ id: string; title: string; text: string; asks: number }>(), under(ctx, topic, 'write')]);
  for (const i of results) if ((!i.text || i.asks < 2) && i.id !== o.not && !writing.has(i.id)) await start(ctx, 'write', topic, { ideas: [i.id], ...(o.from?.has(i.id) ? { from: o.from.get(i.id) } : {}) }, 1, `Writing ${i.title}`);
  await draw(ctx, topic, { full: o.full });
}

const SHEET = 9;
/** Pictures for ideas that lack one, nine to a sheet, the next to be learned first. A long book is drawn as it is learned, not all at once: only the first `within` of what comes next are looked at, or with `ahead`, one sheet of whatever comes next without a picture. */
export async function draw(ctx: Ctx, topic: string, o: { within?: number; ahead?: boolean; full?: boolean } = {}): Promise<void> {
  const [drawing, { results }] = await Promise.all([under(ctx, topic, 'picture'), ctx.db.prepare(`SELECT id, (scene<>'' AND picture IS NULL) bare FROM idea WHERE topic=? AND owner=? AND deleted_at=0 AND archived_at=0 ORDER BY taught_at>0, position, created_at`).bind(topic, ctx.owner).all<{ id: string; bare: number }>()]);
  const bare = (o.ahead ? results : results.slice(0, o.within ?? 2 * SHEET)).filter((i) => i.bare && !drawing.has(i.id)), some = bare.slice(0, o.ahead ? SHEET : o.full ? bare.length - (bare.length % SHEET) : bare.length);
  for (let n = 0; n < some.length; n += SHEET) { const nine = some.slice(n, n + SHEET); await start(ctx, 'picture', topic, { ideas: nine.map((i) => i.id) }, nine.length, 'Drawing'); }
}

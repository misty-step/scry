/** Notes made into ideas and questions, a batch of rows at a time. */
import { Glyphs } from '../db/glyph.ts';
import { among, pour } from './many.ts';
import type { Asked, Look, MadeNote } from './anki/note.ts';

const IDEA = ['id', 'owner', 'topic', 'title', 'claim', 'text', 'kind', 'glyph', 'auto_glyph', 'section', 'position', 'taught_at', 'made_by', 'origin', 'created_at', 'updated_at', 'archived_at'];
const QUESTION = ['id', 'owner', 'idea', 'kind', 'rung', 'prompt', 'body', 'answer', 'parts', 'why', 'media', 'state', 'asked', 'asked_at', 'made_by', 'origin', 'created_at', 'updated_at'];
/** Ideas that went when an import was taken out, put back as they were. */
export const returned = (db: D1Database, ids: string[]): D1PreparedStatement[] => (ids.length ? [db.prepare('UPDATE idea SET deleted_at=0 WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids))] : []);
/** Room for this many ideas in a section before the next one starts. */
export const STRIDE = 1_000_000;

export class Rows {
  private ideas: { topic: string; made: Pick<MadeNote, 'kind' | 'glyph' | 'title' | 'said'>; row: unknown[] }[] = []; private questions: unknown[][] = []; private cut: unknown[][] = [];
  constructor(private readonly owner: number, private readonly now: number) {}
  idea(id: string, topic: string, made: Pick<MadeNote, 'title' | 'claim' | 'text' | 'kind' | 'glyph' | 'said'>, x: { section: string; position: number; origin: string; taught?: number; born?: number; archived?: boolean }): void {
    this.ideas.push({ topic, made, row: [id, this.owner, topic, made.title, made.claim, made.text, made.kind, made.glyph, Number(made.kind !== 'line'), x.section, x.position, x.taught ?? 0, 'you', x.origin, x.born ?? this.now, this.now, x.archived ? this.now : 0] });
  }
  /** `look` and `after` are pictures already in storage. What is shown only after answering rides in the body, which agents are never given before they answer. */
  question(id: string, idea: string, q: Pick<Asked, 'rung' | 'prompt' | 'body' | 'answer' | 'parts' | 'why' | 'cut'>, x: { origin: string; look?: Look | null; after?: Look | null; retired?: boolean; asked?: number; askedAt?: number; born?: number }): void {
    this.questions.push([id, this.owner, idea, q.body.kind, q.rung, q.prompt, JSON.stringify(x.after ? { ...q.body, shows: x.after } : q.body), q.answer, JSON.stringify(q.parts), q.why, x.look ? JSON.stringify(x.look) : '', x.retired ? 'retired' : 'ready', x.asked ?? 0, x.askedAt ?? 0, 'you', x.origin, x.born ?? this.now, this.now]);
    if (q.cut && !x.retired) this.cut.push([id, this.owner, this.now, q.cut.slice(0, 4000)]);
  }
  async writes(db: D1Database): Promise<D1PreparedStatement[]> {
    // Files can merge into one topic, and an earlier chunk may already own a mark.
    const groups = Map.groupBy(this.ideas, (i) => i.topic);
    const existing = await among<{ topic: string; glyph: string }>(db, 'SELECT topic, glyph FROM idea WHERE owner=?2 AND topic IN (SELECT value FROM json_each(?1)) AND deleted_at=0', [...groups.keys()], this.owner);
    const byTopic = Map.groupBy(existing, (i) => i.topic);
    for (const [topic, ideas] of groups) {
      const used = new Glyphs();
      for (const i of byTopic.get(topic) ?? []) used.reserve(i.glyph);
      for (const { made, row } of ideas) {
        if (made.kind === 'line') used.reserve(made.glyph);
        else row[IDEA.indexOf('glyph')] = used.take(made.glyph, made.said ?? made.title);
      }
    }
    return [...pour(db, 'idea', IDEA, this.ideas.map((i) => i.row)), ...pour(db, 'question', QUESTION, this.questions), ...pour(db, 'cut', ['question', 'owner', 'at', 'whole'], this.cut)];
  }
}

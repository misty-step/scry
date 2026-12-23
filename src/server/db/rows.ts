/** Rows in, the shapes of src/shared/types.ts out. The only place column names meet the rest of the code. */
import { bare } from '../../shared/rich.ts';
import type { AnswerRow, Body, IdeaCard, IdeaKind, Ink, Judgement, Lesson, LessonBody, Memory, Part, Question, Reply, Rung, Source, TopicCard, TopicKind, TopicState } from '../../shared/types.ts';
import { json, type Ctx } from '../env.ts';
import type { Held } from '../learn/schedule.ts';

export interface TopicRow { id: string; owner: number; title: string; wish: string; about: string; kind: TopicKind; state: TopicState; keep: number; by: number; position: number; ink: Ink; note: string; made_by: string; origin: string; created_at: number; updated_at: number; archived_at: number; deleted_at: number }
export interface MemoryRow { s: number; f: number; d: number; state: number; step: number; at: number; due: number; reps: number; lapses: number; misses: number; solid: number; rung: number }
export interface IdeaRow extends Partial<MemoryRow> { id: string; owner: number; topic: string; title: string; claim: string; why: string; text: string; kind: IdeaKind; glyph: string; picture: string | null; scene: string; alt: string | null; spot: string | null; section: string; position: number; taught_at: number; made_by: string; created_at: number; updated_at: number; archived_at: number; deleted_at: number }
export interface QuestionRow { id: string; idea: string; kind: string; rung: number; prompt: string; body: string; answer: string; parts: string; why: string; media: string; state: string; asked: number; asked_at: number; made_by: string; created_at: number }

export const memoryOf = (r: Partial<MemoryRow>): Held | null => r.reps === null || r.reps === undefined ? null : { s: r.s!, f: r.f!, d: r.d!, at: r.at!, due: r.due!, reps: r.reps, lapses: r.lapses!, misses: r.misses!, solid: !!r.solid, rung: r.rung as Rung, state: r.state!, step: r.step! };
export const memoryRow = (idea: string, owner: number, m: Held) => ({ idea, owner, s: m.s, f: m.f, d: m.d, state: m.state, step: m.step, at: m.at, due: m.due, reps: m.reps, lapses: m.lapses, misses: m.misses, solid: m.solid ? 1 : 0, rung: m.rung });
export const shown = (m: Held | null): Memory | null => m && { s: m.s, f: m.f, d: m.d, at: m.at, due: m.due, reps: m.reps, lapses: m.lapses, misses: m.misses, solid: m.solid, rung: m.rung };

/** Something to draw before there is a picture: the symbol itself, a number, or the first letter. */
export const glyphFor = (kind: IdeaKind, title: string, answer = '') => {
  if (kind === 'symbol') return title.trim().slice(0, 3);
  const number = kind === 'number' ? /\d[\d.,:°%]{0,3}/.exec(answer + ' ' + title)?.[0] : undefined;
  return number ?? [...title.replace(/^(a|an|the) /i, '').trim()][0]?.toUpperCase() ?? '·';
};
/** A title is plain by the time anyone sees it: it stands in lists, on the map, in notifications and in the names of buttons. Everything else keeps its marks (shared/rich.ts). */
export const ideaCard = (r: IdeaRow): IdeaCard => ({ id: r.id, topic: r.topic, title: bare(r.title), claim: r.claim, kind: r.kind, section: r.section, position: r.position, glyph: r.glyph || glyphFor(r.kind, r.title), picture: r.picture, alt: r.alt ?? '', ...(r.spot && !r.picture ? { where: json(r.spot, undefined) } : {}), taught: r.taught_at > 0, memory: shown(memoryOf(r)), archived: r.archived_at > 0 });
export const topicCard = (r: TopicRow, ideas: IdeaCard[], making: TopicCard['making']): TopicCard => ({ id: r.id, title: bare(r.title), ink: r.ink, kind: r.kind, keep: r.keep, about: r.about, state: r.state, note: r.note, by: r.by, position: r.position, madeBy: r.made_by, createdAt: r.created_at, ideas, making });
export const question = (r: QuestionRow): Question => ({ id: r.id, idea: r.idea, rung: r.rung as Rung, prompt: r.prompt, body: json<Body>(r.body, { kind: 'recall', accept: [], long: false }), answer: r.answer, parts: json<Part[]>(r.parts, []), why: r.why, ...(r.media ? { media: json(r.media, undefined) } : {}), madeBy: r.made_by, createdAt: r.created_at });
export const lesson = (r: { id: string; idea: string; purpose: 'teach' | 'help'; body: string; made_by: string; created_at: number }): Lesson => ({ id: r.id, idea: r.idea, purpose: r.purpose, body: json<LessonBody>(r.body, { kind: 'steps', steps: [] }), madeBy: r.made_by, createdAt: r.created_at });
export const answerRow = (r: { id: string; at: number; asked: string; reply: string; outcome: AnswerRow['outcome']; judged: string; expected: number | null; help: number }): AnswerRow => {
  const reply = json<Partial<Reply>>(r.reply, {}), asked = json<Partial<Question>>(r.asked, {}), body = asked.body;
  const said = body?.kind === 'choose' && reply.pick ? body.options[reply.pick[0]!]?.text ?? '' : body?.kind === 'order' && reply.pick ? reply.pick.map((i) => body.items[i]).join(', ') : body?.kind === 'estimate' && reply.pick ? String(reply.pick[0]) : reply.how === 'gave_up' ? '' : reply.text ?? '';
  return { id: r.id, at: r.at, prompt: asked.prompt ?? '', said, outcome: r.outcome, by: json<Partial<Judgement>>(r.judged, {}).by ?? 'exact', expected: r.expected, helped: r.help > 0 };
};
export const source = (r: { id: string; kind: Source['kind']; title: string; author: string; url: string; note: string; added_at: number }): Source => ({ id: r.id, kind: r.kind, title: r.title, author: r.author, url: r.url, note: r.note, addedAt: r.added_at });

/** Where a place lies, from its question on the world map: its picture is then a dot on its country. */
export const SPOT = `CASE WHEN i.kind='place' THEN (SELECT json_object('in', json_extract(q.body,'$.shape'), 'at', json_extract(q.body,'$.at')) FROM question q WHERE q.idea=i.id AND q.kind='place' AND q.deleted_at=0 AND json_extract(q.body,'$.on')='world' LIMIT 1) END spot`;
/** Idea rows with their memory and picture words attached. `where` is trusted SQL; bind its values. */
export const ideaRows = (ctx: Ctx, where: string, ...values: unknown[]) => ctx.db.prepare(`SELECT i.*, p.alt, m.s, m.f, m.d, m.state, m.step, m.at, m.due, m.reps, m.lapses, m.misses, m.solid, m.rung,
  ${SPOT}
  FROM idea i LEFT JOIN memory m ON m.idea=i.id LEFT JOIN picture p ON p.id=i.picture WHERE i.owner=? AND i.deleted_at=0 AND ${where}`).bind(ctx.owner, ...values).all<IdeaRow>().then((r) => r.results);

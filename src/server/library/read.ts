/** Looking at a library: all of it, one topic, one idea, or whatever matches some words. */
import { z } from 'zod';
import type { Found, IdeaCard, IdeaFull, TopicCard } from '../../shared/types.ts';
import { answerRow, ideaCard, ideaRows, lesson, question, source, topicCard, type IdeaRow, type QuestionRow, type TopicRow, SPOT } from '../db/rows.ts';
import { Fault, isAgent, type Ctx } from '../env.ts';
import { waiting } from '../learn/waiting.ts';
import { op } from '../ops/define.ts';
import { find } from '../talk/alike.ts';
import { isPut, quiet, sameDay, withoutKey } from './veil.ts';

export async function topicRow(ctx: Ctx, id: string) {
  const row = await ctx.db.prepare('SELECT * FROM topic WHERE id=? AND owner=? AND deleted_at=0').bind(id, ctx.owner).first<TopicRow>();
  if (!row) throw new Fault('not_found', `There is no topic ${id}.`, 'Use `library` or `search` to find its ID. Topic IDs start with t_.');
  return row;
}
export async function ideaRow(ctx: Ctx, id: string) {
  const row = (await ideaRows(ctx, 'i.id=?', id))[0];
  if (!row) throw new Fault('not_found', `There is no idea ${id}.`, 'Use `search` to find its ID. Idea IDs start with i_.');
  return row;
}
const working = async (ctx: Ctx) => new Map((await ctx.db.prepare(`SELECT topic, SUM(done) done, SUM("of") total, MAX(doing) doing FROM job WHERE owner=? AND state IN ('waiting','running') AND topic IS NOT NULL GROUP BY topic`).bind(ctx.owner).all<{ topic: string; done: number; total: number; doing: string }>()).results.map((j) => [j.topic, { done: j.done, of: j.total, doing: j.doing }]));

/** What a card shows. An idea's lesson and picture brief are most of its weight, and no list shows them. */
const CARD = 'i.id,i.topic,i.title,i.claim,i.kind,i.glyph,i.picture,i.section,i.position,i.taught_at,i.archived_at,i.created_at'.split(','), MEMORY = 'm.s,m.f,m.d,m.state,m.step,m.at,m.due,m.reps,m.lapses,m.misses,m.solid,m.rung'.split(',');
async function cardRows(ctx: Ctx, archived: boolean, brief: boolean): Promise<IdeaRow[]> {
  const pick = [...CARD.map((c) => (brief && c === 'i.claim' ? `'' claim` : c)), ...(brief ? [] : ['p.alt']), ...MEMORY, SPOT], names = pick.map((c) => c.split(/[. ]/).at(-1)!);
  const rows = await ctx.db.prepare(`SELECT ${pick.join(',')} FROM idea i LEFT JOIN memory m ON m.idea=i.id ${brief ? '' : 'LEFT JOIN picture p ON p.id=i.picture'} WHERE i.owner=? AND i.deleted_at=0 ${archived ? '' : 'AND i.archived_at=0'}`).bind(ctx.owner).raw<unknown[]>();
  return rows.map((r) => { const o: Record<string, unknown> = {}; for (let k = 0; k < names.length; k++) o[names[k]!] = r[k]; return o as unknown as IdeaRow; });
}
/** Three figures say as much about a memory as seventeen, in a third of the room. */
const round = (n: number) => Number(n.toPrecision(3));
const light = (c: IdeaCard): IdeaCard => (c.memory ? { ...c, memory: { ...c.memory, s: round(c.memory.s), f: round(c.memory.f), d: round(c.memory.d) } } : c);

const library = op({
  name: 'library', summary: 'Everything someone wants to know, by topic, with how well they know each idea.', reach: 'core', writes: false, free: true,
  detail: 'Topics come in learning order, each with its ideas in order. An idea that has been asked before has a `memory`: how strong it is, and when it is `due` again. For the chance of recalling something now, use `know`. For one topic, `topic` is lighter. `waiting: true` marks an idea about to be asked: its claim is left out so that you cannot give it away.',
  input: z.object({ archived: z.boolean().default(false).describe('Include what was put away'), brief: z.boolean().default(false).describe('Leave out claims and picture descriptions, which is much lighter for a large library') }),
  async run(ctx, { archived, brief }) {
    const [topics, ideas, jobs] = await Promise.all([
      ctx.db.prepare(`SELECT * FROM topic WHERE owner=? AND deleted_at=0 ${archived ? '' : 'AND archived_at=0'} ORDER BY position, created_at`).bind(ctx.owner).all<TopicRow>().then((r) => r.results),
      cardRows(ctx, archived, brief), working(ctx),
    ]);
    const by = Map.groupBy(ideas, (i) => i.topic), waits = await waiting(ctx);
    const cards = (id: string) => (by.get(id) ?? []).sort((a, b) => a.position - b.position || a.created_at - b.created_at || (a.id < b.id ? -1 : 1)).map((i) => { const c = light(ideaCard(i)); return waits(i) ? quiet(c) : c; });
    return { now: ctx.now, topics: topics.map((t): TopicCard => topicCard(t, cards(t.id), jobs.get(t.id) ?? null)) };
  },
});

const topic = op({
  name: 'topic', summary: 'One topic: its ideas with their lessons, its sources, and how making it is going.', reach: 'core', writes: false, free: true,
  detail: '`making` is there while Scry is still writing: ask again every few seconds until it is null. `state` failed means it stopped, and `note` says why. `waiting: true` marks an idea about to be asked: its words are left out so that you cannot give it away.',
  input: z.object({ id: z.string().describe('Topic ID, like t_8k2m4x1q0z') }),
  async run(ctx, { id }) {
    const row = await topicRow(ctx, id), all = <T>(sql: string) => ctx.db.prepare(sql).bind(id, ctx.owner).all<T>().then((r) => r.results);
    const [ideas, sources, jobs, cites, lessons] = await Promise.all([
      ideaRows(ctx, 'i.topic=? ORDER BY i.position, i.created_at, i.id', id), all<Parameters<typeof source>[0]>('SELECT * FROM source WHERE topic=? AND owner=? AND deleted_at=0 ORDER BY added_at'), working(ctx),
      all<{ idea: string; source: string; quote: string; where: string }>('SELECT c.idea, c.source, c.quote, c.place AS "where" FROM cite c JOIN idea i ON i.id=c.idea JOIN source s ON s.id=c.source WHERE i.topic=? AND i.owner=? AND i.deleted_at=0 AND s.deleted_at=0'),
      all<{ id: string; idea: string; kind: 'steps' | 'play' | 'clip'; purpose: 'teach' | 'help' }>(`SELECT l.id, l.idea, l.kind, l.purpose FROM lesson l JOIN idea i ON i.id=l.idea WHERE i.topic=? AND i.owner=? AND l.deleted_at=0 AND l.state='ready' ORDER BY l.created_at`)]);
    const waits = await waiting(ctx), shut = new Set(ideas.filter((i) => waits(i)).map((i) => i.id));
    return {
      ...topicCard(row, ideas.map((i) => { const c = light(ideaCard(i)); return shut.has(i.id) ? quiet(c) : c; }), jobs.get(id) ?? null), wish: row.wish, sources: sources.map(source),
      text: ideas.map((i) => (shut.has(i.id) ? { idea: i.id, why: '', text: '' } : { idea: i.id, why: i.why, text: i.text })), cites: cites.map((c) => (shut.has(c.idea) ? { ...c, quote: '' } : c)), lessons,
    };
  },
});

const DUE = 'This is about to be asked, so its words are left out until it has been answered. Ask it with `study`. If they would rather read it than be asked, call `idea` again with peek.';
const PUT = 'They have been asked about this and have not answered yet, so its words are left out, also with peek. `hint` gives a nudge. If they would rather see the answer than try, send `answer` with reply.how: "gave_up": it tells you the answer, and from then on this is open.';
const KEYS = 'The answers to its questions are left out until they have been asked. `answer` returns them.';
const idea = op({
  name: 'idea', summary: 'One idea in full: its lesson, questions, sources, neighbours and past answers.', reach: 'core', writes: false, free: true,
  detail: 'Questions come without their answers until they have been answered today, and an idea that is due comes without its words too, so that you can ask about it without spoiling it. `hidden` says so when that is the case.',
  input: z.object({ id: z.string().describe('Idea ID, like i_3f9x2abc7d'), practice: z.boolean().optional().describe('Only ready questions testing this idea alone, with the time of its latest lesson'), peek: z.boolean().default(false).describe('Show its words even though it is due, when the person asks to read it instead of being asked. Not while a question about it waits for their answer') }),
  async run(ctx, { id, peek, practice }): Promise<IdeaFull & { hidden?: string; lastLessonAt?: number }> {
    const row = await ideaRow(ctx, id), t = await topicRow(ctx, row.topic), all = <T>(sql: string, ...v: unknown[]) => ctx.db.prepare(sql).bind(...v).all<T>().then((r) => r.results);
    const [lessons, questions, cites, answers, links, lastLessonAt] = await Promise.all([
      all<Parameters<typeof lesson>[0]>(`SELECT * FROM lesson WHERE idea=? AND deleted_at=0 AND state='ready' ORDER BY created_at`, id),
      all<QuestionRow>(`SELECT * FROM question WHERE idea=? AND deleted_at=0 AND ${practice ? `state='ready' AND origin NOT LIKE 'apart:%'
        AND kind<>'spell' AND NOT EXISTS (SELECT 1 FROM json_each(question.parts) WHERE value->>'idea'<>question.idea)` : `state<>'retired'`} ORDER BY rung, created_at`, id),
      all<Parameters<typeof source>[0] & { quote: string; place: string }>('SELECT s.*, c.quote, c.place FROM cite c JOIN source s ON s.id=c.source WHERE c.idea=? AND s.deleted_at=0', id),
      all<Parameters<typeof answerRow>[0] & { question: string }>('SELECT * FROM answer WHERE idea=? AND void=0 ORDER BY at DESC LIMIT 60', id),
      all<{ a: string; b: string; how: 'needs' | 'like' }>('SELECT a,b,how FROM link WHERE a=?1 OR b=?1', id),
      practice ? ctx.db.prepare('SELECT MAX(at) latest FROM taught WHERE idea=? AND owner=?').bind(id, ctx.owner).first<number>('latest') : null,
    ]);
    const waits = await waiting(ctx), card = (r: IdeaRow) => { const c = ideaCard(r); return waits(r) ? quiet(c) : c; };
    const near = new Map((links.length ? await ideaRows(ctx, 'i.id IN (SELECT value FROM json_each(?))', JSON.stringify(links.map((l) => (l.a === id ? l.b : l.a)))) : []).map((r) => [r.id, card(r)]));
    // Someone may read a lesson again before they are asked, but not once they have been: otherwise “look it up for me” would do instead of an answer. The answer to the question itself comes only after it either way.
    const soon = waits(row), put = soon && (await isPut(ctx, id)), shut = soon && (put || !peek), tried = new Set(soon ? [] : answers.filter((a) => sameDay(ctx, a.at)).map((a) => a.question)), keyless = isAgent(ctx) && questions.some((q) => !tried.has(q.id));
    return {
      ...(shut ? { ...quiet(ideaCard(row)), title: '', glyph: '', picture: null } : ideaCard(row)), why: shut ? '' : row.why, text: shut ? '' : row.text, topicRef: { id: t.id, title: t.title, ink: t.ink, kind: t.kind, keep: t.keep }, lessons: shut ? [] : lessons.map(lesson),
      ...(lastLessonAt ? { lastLessonAt } : {}),
      questions: questions.map((q) => (isAgent(ctx) && !tried.has(q.id) ? withoutKey(question(q)) : question(q))),
      cites: cites.map((c) => ({ source: source(c), quote: shut ? '' : c.quote, where: c.place })), answers: answers.map((a) => (soon ? { ...answerRow(a), said: '' } : answerRow(a))),
      near: links.flatMap((l) => { const o = near.get(l.a === id ? l.b : l.a); return o ? [{ idea: o, how: l.how === 'like' ? ('like' as const) : l.a === id ? ('needs' as const) : ('needed_by' as const) }] : []; }),
      madeBy: row.made_by, createdAt: row.created_at, updatedAt: row.updated_at, ...(shut || keyless ? { hidden: put ? PUT : shut ? DUE : KEYS } : {}),
    };
  },
});

const search = op({
  name: 'search', summary: 'Find ideas, topics and sources by words or meaning.', reach: 'core', writes: false, free: true,
  detail: 'Best match first, each with its ID: use `topic` or `idea` to open it. Look here before adding something, in case they have it already.',
  input: z.object({ q: z.string().trim().min(1).max(300).describe('A few words, or a whole question'), limit: z.number().int().min(1).max(50).default(12) }),
  async run(ctx, { q, limit }): Promise<{ found: (Found & { waiting?: true })[] }> {
    const found = await find(ctx, q, limit), ids = found.filter((f) => f.kind === 'idea').map((f) => f.id), waits = await waiting(ctx);
    if (!isAgent(ctx) || !ids.length) return { found };
    const held = new Map((await ctx.db.prepare('SELECT idea, reps, at, due FROM memory WHERE owner=? AND idea IN (SELECT value FROM json_each(?))').bind(ctx.owner, JSON.stringify(ids)).all<{ idea: string; reps: number; at: number; due: number }>()).results.map((m) => [m.idea, m]));
    return { found: found.map((f) => (waits({ ...held.get(f.id), id: f.id }) ? { ...f, text: '', waiting: true as const } : f)) };
  },
});

export const reading = { library, topic, idea, search };

/** Changing what is there. Every change is one event, and one undo. */
import { z } from 'zod';
import { plain } from '../../shared/judge.ts';
import { Body, Part, type Did, type LessonBody } from '../../shared/types.ts';
import { Changes } from '../db/changes.ts';
import { Glyphs, inUse, makeRoom } from '../db/glyph.ts';
import type { IdeaRow, QuestionRow } from '../db/rows.ts';
import { Fault, isAgent, json, type Ctx } from '../env.ts';
import { doubtsAbout } from '../make/check.ts';
import { op } from '../ops/define.ts';
import { remember } from '../talk/alike.ts';
import { fits } from './fits.ts';
import { ideaRow, topicRow } from './read.ts';
import { takeBack } from './undo.ts';
import { discreet } from './veil.ts';
import { requote, versesOf } from './verse.ts';
import { follows, type Doubt } from './write.ts';

export const Keep = z.number().min(0.5).max(0.99);
const day = (ms: number, tz: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: tz || 'UTC' }).format(ms);

const set_topic = op({
  name: 'set_topic', summary: 'Change a topic: its title, how well to keep it, by when, its place in the queue, or whether it is being learned.', reach: 'core', writes: true,
  detail: 'Send only what changes. To add to it use `add` or `write_idea`; to put it away use `archive`.',
  input: z.object({ id: z.string().describe('Topic ID, like t_8k2m4x1q0z'), title: z.string().trim().min(1).max(120).optional(), about: z.string().max(300).optional().describe('One sentence: what they will be able to do or explain'), keep: z.union([z.literal(0.8), z.literal(0.9), z.literal(0.95)]).optional().describe('0.80 lightly, 0.90 normally, 0.95 must not forget'), by: z.number().int().min(0).optional().describe('Date to know it by, Unix ms. 0 clears it'), state: z.enum(['learning', 'queued', 'paused']).optional().describe('learning: now. queued: when there is room. paused: ask nothing about it'), position: z.number().optional().describe('Lower is learned sooner'), ink: z.enum(['vermilion', 'ultramarine', 'viridian', 'ochre', 'magenta', 'violet']).optional() }),
  async run(ctx, { id, ...set }): Promise<{ did: Did }> {
    const row = await topicRow(ctx, id), early = set.state && (row.state === 'making' || row.state === 'failed');
    if (early) delete set.state;                       // it starts by itself once there is something to learn
    const say = set.title && set.title !== row.title ? `Renamed “${row.title}” to “${set.title}”` : early ? `“${row.title}” is still being made`
      : set.state === 'paused' ? `Paused “${row.title}”` : set.state === 'learning' ? `Started “${row.title}”` : set.state === 'queued' ? `“${row.title}” waits its turn`
      : set.keep ? `“${row.title}” is kept at ${Math.round(set.keep * 100)}%` : set.by ? `“${row.title}” by ${day(set.by, ctx.tz)}` : set.by === 0 ? `“${row.title}” has no date` : `Changed “${row.title}”`;
    // Several things may change at once. The line names them all, or whoever reads it thinks the rest was lost.
    const led = (set.title && set.title !== row.title) || early || set.state, also = [led && set.keep && `kept at ${Math.round(set.keep * 100)}%`, (led || set.keep) && set.by && `by ${day(set.by, ctx.tz)}`, (led || set.keep || set.by) && set.position !== undefined && set.position !== row.position && 'in a new place'].filter(Boolean);
    return { did: await new Changes(ctx, 'set_topic').update('topic', id, { ...set, updated_at: ctx.now }).commit([say, ...also].join(', '), id) };
  },
});

const Ids = z.array(z.string()).min(1).max(200);
const archive = op({
  name: 'archive', summary: 'Put ideas or topics away. They are kept, but no longer asked about.', reach: 'core', writes: true,
  detail: 'Use this when someone says “drop”, “stop asking about” or “I don’t need this any more”. `restore` brings them back with everything they remembered.',
  input: z.object({ ids: Ids.describe('IDs of ideas (i_…) and topics (t_…)') }),
  run: (ctx, { ids }) => mark(ctx, 'archive', ids, { archived_at: ctx.now }, 'Put away'),
});
const restore = op({
  name: 'restore', summary: 'Bring ideas or topics back that were put away.', reach: 'core', writes: true,
  detail: '`library` with archived: true shows what was put away.',
  input: z.object({ ids: Ids.describe('IDs of ideas (i_…) and topics (t_…)') }),
  run: (ctx, { ids }) => mark(ctx, 'restore', ids, { archived_at: 0 }, 'Brought back'),
});
const remove = op({
  name: 'remove', summary: 'Delete ideas, topics, questions, lessons or sources.', reach: 'more', writes: true, destroys: true,
  detail: 'Only when someone clearly asks to delete. To stop being asked about something, `archive` keeps it. Deleting a topic deletes its ideas. `undo` brings it all back.',
  input: z.object({ ids: Ids.describe('IDs of anything: t_…, i_…, q_…, l_… or s_…') }),
  run: (ctx, { ids }) => mark(ctx, 'remove', ids, { deleted_at: ctx.now }, 'Deleted'),
});

const TABLE: Record<string, string> = { t: 'topic', i: 'idea', q: 'question', l: 'lesson', s: 'source' };
async function mark(ctx: Ctx, name: string, given: string[], set: Record<string, number>, verb: string): Promise<{ did: Did }> {
  const ids = [...new Set(given)], c = new Changes(ctx, name), names = new Map<string, string>();
  for (const id of ids) if (!TABLE[id[0]!] || id[1] !== '_' || (name !== 'remove' && !['t', 'i'].includes(id[0]!))) throw new Fault('bad_input', `${id} cannot be ${verb.toLowerCase()}.`, name === 'remove' ? 'Send IDs that start with t_, i_, q_, l_ or s_.' : 'Send IDs of ideas (i_…) or topics (t_…).');
  for (const [kind, some] of Map.groupBy(ids, (id) => id[0]!)) {
    const title = kind === 't' || kind === 'i' || kind === 's' ? 'title' : `(SELECT 'a ${kind === 'q' ? 'question' : 'lesson'} about “' || title || '”' FROM idea WHERE idea.id=x.idea)`;
    for (const r of (await ctx.db.prepare(`SELECT id, ${title} title FROM ${TABLE[kind]} x WHERE owner=? AND deleted_at=0 AND id IN (SELECT value FROM json_each(?))`).bind(ctx.owner, JSON.stringify(some)).all<{ id: string; title: string }>()).results) names.set(r.id, kind === 'q' || kind === 'l' ? r.title : `“${r.title}”`);
  }
  const missing = ids.filter((id) => !names.has(id));
  if (missing.length) throw new Fault('not_found', `There is no ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''}.`, 'Nothing was changed. Use `library` or `search` to find the right IDs.');
  for (const id of ids) c.update(TABLE[id[0]!]!, id, set);
  // A deleted topic takes its ideas with it, so nothing counts, finds or asks them any more.
  const topics = ids.filter((id) => id[0] === 't');
  if (name === 'remove' && topics.length) for (const i of (await ctx.db.prepare('SELECT id FROM idea WHERE owner=? AND deleted_at=0 AND topic IN (SELECT value FROM json_each(?))').bind(ctx.owner, JSON.stringify(topics)).all<{ id: string }>()).results) if (!names.has(i.id)) c.update('idea', i.id, set);
  const all = ids.map((id) => names.get(id)!);
  return { did: await c.commit(`${verb} ${all.length < 4 ? all.join(' and ') : `${all[0]} and ${all.length - 1} more`}`, ids[0]!) };
}

const undo = op({
  name: 'undo', summary: 'Take back one change, by the number it returned as did.event.', reach: 'core', writes: true, free: true,
  detail: 'Puts back exactly what that change changed. What has been changed again since is left as it is, and the answer says so. Undoing twice does nothing.',
  input: z.object({ event: z.number().int().describe('The number in did.event') }),
  async run(ctx, { event }): Promise<{ did: Did }> { return { did: await takeBack(ctx, event) }; },
});

// ── Words ────────────────────────────────────────────────────────────────────

const ofIdea = ['title', 'claim', 'text', 'why', 'section', 'position', 'glyph', 'topic'] as const, ofQuestion = ['prompt', 'answer', 'parts', 'why', 'body'] as const, ofLesson = ['text'] as const;
const edit = op({
  name: 'edit', summary: 'Change the words of an idea, a question or a lesson, or move an idea to another topic.', reach: 'core', writes: true,
  detail: 'Send the ID and only what changes. What someone remembers is kept. An idea takes title, claim, text (its lesson), why, section, position, glyph, topic. A question takes prompt, answer, parts, why, body. A drawn lesson takes text: what each step says, steps separated by an empty line. `doubts` lists what no longer fits, such as a question that still gives the old answer.',
  input: z.object({
    id: z.string().describe('An idea (i_…), a question (q_…) or a lesson (l_…)'), title: z.string().trim().min(1).max(120).optional(), claim: z.string().max(500).optional(), text: z.string().max(4000).optional(), why: z.string().max(400).optional(), section: z.string().max(120).optional(), glyph: z.string().trim().max(16).optional().describe('What stands for it while it has no picture. Empty: choose a distinctive mark from the title'),
    prompt: z.string().min(1).max(600).optional(), answer: z.string().min(1).max(2000).optional(), parts: z.array(Part).max(40).optional().describe('All of them; this replaces the old ones'), body: Body.optional(), position: z.number().optional().describe('Its place in the topic. Between 2 and 3 is 2.5'), topic: z.string().optional().describe('Move an idea to this topic'),
  }),
  async run(ctx, { id, ...set }): Promise<{ did: Did; doubts: Doubt[] }> {
    const kind = id.slice(0, 2), takes: readonly string[] = kind === 'i_' ? ofIdea : kind === 'q_' ? ofQuestion : kind === 'l_' ? ofLesson : [], given = Object.keys(set).filter((k) => set[k as keyof typeof set] !== undefined), wrong = given.filter((k) => !takes.includes(k));
    if (!takes.length) throw new Fault('bad_input', `${id} is not something \`edit\` can change.`, kind === 't_' ? 'Use `set_topic` for a topic.' : 'Send the ID of an idea (i_…), a question (q_…) or a lesson (l_…).');
    if (wrong.length) throw new Fault('bad_input', `${kind === 'i_' ? 'An idea' : kind === 'q_' ? 'A question' : 'A lesson'} has no ${wrong.join(' or ')}.`, `It takes ${takes.join(', ')}.`);
    if (!given.length) throw new Fault('bad_input', 'Nothing to change was given.', `Send one or more of ${takes.join(', ')}.`);
    return kind === 'i_' ? editIdea(ctx, id, set) : kind === 'q_' ? editQuestion(ctx, id, set) : editLesson(ctx, id, set.text ?? '');
  },
});
type Words = Omit<z.output<typeof edit.input>, 'id'>;

/** Its live questions that say something about the old words that is no longer so. `known` has those somebody has judged; for the others the words are compared. */
export function outdated(ctx: Ctx, questions: QuestionRow[], known: Map<string, boolean>, before: Pick<IdeaRow, 'title' | 'claim' | 'text'>, after: Pick<IdeaRow, 'title' | 'claim' | 'text'>): Doubt[] {
  const old = plain(`${before.title} ${before.claim}`), now = plain(`${after.title} ${after.claim}`), figures = (s: string): string[] => s.match(/\p{N}+/gu) ?? []; if (old === now) return [];
  return questions.flatMap((q) => {
    const answer = plain(q.answer), gone = known.has(q.id) ? !known.get(q.id) : answer && (` ${old} `.includes(` ${answer} `) && !` ${now} `.includes(` ${answer} `) || figures(answer).some((n) => figures(old).includes(n) && !figures(now).includes(n)));
    const was = new Set(doubtsOf(q, before)), fresh = doubtsOf(q, after).filter((d) => !was.has(d));
    return [...(gone ? [`“${q.prompt}” still has the old answer${isAgent(ctx) ? '' : `, “${q.answer}”`}. Change it with \`edit\` (${q.id}).`] : []), ...fresh.map((d) => `“${q.prompt}” (${q.id}): ${discreet(ctx, d, q.answer + q.body)}`)].map((say) => ({ idea: q.idea, say }));
  });
}
const doubtsOf = (q: Pick<QuestionRow, 'prompt' | 'answer' | 'parts' | 'rung' | 'body'>, i: Pick<IdeaRow, 'title' | 'claim' | 'text'>) => doubtsAbout({ prompt: q.prompt, answer: q.answer, parts: json<Part[]>(q.parts, []), rung: q.rung, body: json<Body>(q.body, { kind: 'recall', accept: [], long: false }) }, i);
export const questionsOf = (ctx: Ctx, ideas: string[]) => ctx.db.prepare(`SELECT * FROM question WHERE owner=? AND deleted_at=0 AND state<>'retired' AND idea IN (SELECT value FROM json_each(?)) ORDER BY rung, created_at`).bind(ctx.owner, JSON.stringify(ideas)).all<QuestionRow>().then((r) => r.results);

async function editIdea(ctx: Ctx, id: string, { topic: to, ...set }: Words) {
  const row = await ideaRow(ctx, id), moves = to !== undefined && to !== row.topic, target = moves ? await topicRow(ctx, to) : null, now = { ...row, ...set } as IdeaRow;
  const topicTitle = (target ?? await topicRow(ctx, row.topic)).title;
  const last = target ? await ctx.db.prepare('SELECT COALESCE(MAX(position),-1) n FROM idea WHERE topic=? AND deleted_at=0').bind(target.id).first<{ n: number }>() : null;
  const put: Record<string, string | number | null> = { ...(Object.fromEntries(Object.entries(set).filter(([, v]) => v !== undefined)) as Record<string, string | number>), ...(target ? { topic: target.id, position: set.position ?? last!.n + 1, section: set.section ?? '' } : {}) };
  const say = target ? `Moved “${now.title}” to “${target.title}”` : now.title !== row.title ? `Renamed “${row.title}” to “${now.title}”` : `Changed “${row.title}”`;
  const reset = set.glyph === '' || (moves && !!row.auto_glyph && !set.glyph);
  const c = new Changes(ctx, 'edit');
  const chosen = set.glyph ?? (moves && !row.auto_glyph ? row.glyph : '');
  if (chosen) await makeRoom(ctx, c, to ?? row.topic, [chosen], id);
  if (set.glyph !== undefined) put.auto_glyph = Number(!set.glyph);
  if (!set.glyph) {
    const marks = reset || row.auto_glyph ? await inUse(ctx.db, ctx.owner, to ?? row.topic, id) : new Glyphs();
    if (reset) delete put.glyph;
    Object.assign(put, follows(row, now, topicTitle, marks, reset));
  }
  c.update('idea', id, { ...put, version: await versionOf(ctx, id), updated_at: ctx.now });
  const verse = row.kind === 'line' && now.claim !== row.claim;
  // A corrected line is quoted by the questions about it and about the next one.
  if (verse) { const { lines, questions } = await versesOf(ctx, row.topic); for (const { id: q, ...set } of requote(questions, lines, lines.map((l) => (l.idea === id ? { ...l, line: now.claim } : l)))) c.update('question', q, { ...set, updated_at: ctx.now }); }
  const did = await c.commit(say, id);
  if (now.title !== row.title || now.claim !== row.claim || now.text !== row.text) ctx.later(remember(ctx, [id]));
  if (verse || (now.title === row.title && now.claim === row.claim)) return { did, doubts: [] };
  const questions = await questionsOf(ctx, [id]); return { did, doubts: outdated(ctx, questions, await fits(ctx, [{ before: row, after: now, questions }]), row, now) };
}
const versionOf = async (ctx: Ctx, id: string) => ((await ctx.db.prepare('SELECT version FROM idea WHERE id=? AND owner=?').bind(id, ctx.owner).first<{ version: number }>())?.version ?? 0) + 1;

/** What the answer is checked against has to say the same as the answer. Where that can be worked out, it is. */
function agree(body: Body, before: string, after: string): Body {
  if (body.kind === 'choose' && body.options[body.right]?.text === before) return { ...body, options: body.options.map((o, i) => (i === body.right ? { ...o, text: after } : o)) };
  if (body.kind === 'recite' && body.line === before) return { ...body, line: after };
  return body;
}
async function editQuestion(ctx: Ctx, id: string, set: Words) {
  const row = await ctx.db.prepare('SELECT * FROM question WHERE id=? AND owner=? AND deleted_at=0').bind(id, ctx.owner).first<QuestionRow>();
  if (!row) throw new Fault('not_found', `There is no question ${id}.`, 'Use `idea` to see the questions about it.');
  const i = await ideaRow(ctx, row.idea), answer = set.answer ?? row.answer, new_ = answer !== row.answer, parts = json<Part[]>(row.parts, []), was = json<Body>(row.body, { kind: 'recall', accept: [], long: false }), body = set.body ?? agree(was, row.answer, answer), doubts: string[] = [];
  const derived = parts.length === 1 && parts[0]!.says === row.answer.slice(0, 240), next = set.parts?.length ? set.parts : derived || set.parts ? [{ ...(parts[0] ?? {}), says: answer.slice(0, 240), core: true }] : parts;
  if (new_ && !set.parts && !derived && body.kind === 'recall') doubts.push(`An answer is still judged by the old parts: ${parts.map((p) => `“${p.says}”`).join(', ')}. Send parts as well if they no longer fit.`);
  if (new_ && !set.body && ['estimate', 'place', 'order', 'spell'].includes(body.kind)) doubts.push(`An answer is still checked against the old ${{ estimate: 'value', place: 'place', order: 'order', spell: 'word' }[body.kind as 'order']}. Send body as well.`);
  if (body.kind === 'choose' && body.options[body.right]?.text !== answer) doubts.push('The answer and the right choice do not say the same.');
  const q = { prompt: set.prompt ?? row.prompt, answer, parts: JSON.stringify(next), body: JSON.stringify(body), kind: body.kind, why: set.why ?? row.why };
  const did = await new Changes(ctx, 'edit').update('question', id, { ...q, updated_at: ctx.now, ...(row.state === 'doubted' ? { state: 'ready' } : {}) }).update('idea', i.id, { version: await versionOf(ctx, i.id), updated_at: ctx.now }).commit(`Changed a question about “${i.title}”`, id);
  const kept = [set.answer ? '' : row.answer, set.parts ? '' : row.parts, set.body ? '' : row.body].join(' ');                    // what whoever changed this did not say themselves
  return { did, doubts: [...doubts, ...doubtsOf({ ...q, rung: row.rung }, i)].map((say) => ({ idea: i.id, say: discreet(ctx, say, kept) })) };
}
async function editLesson(ctx: Ctx, id: string, text: string) {
  const row = await ctx.db.prepare('SELECT id, idea, body FROM lesson WHERE id=? AND owner=? AND deleted_at=0').bind(id, ctx.owner).first<{ id: string; idea: string; body: string }>();
  if (!row) throw new Fault('not_found', `There is no lesson ${id}.`, 'Use `idea` to see the lessons it has.');
  const i = await ideaRow(ctx, row.idea), body = json<LessonBody>(row.body, { kind: 'steps', steps: [] }), says = text.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  if (body.kind !== 'steps') throw new Fault('bad_input', 'Only a drawn lesson has words to change.', 'Use `make_lesson` to make another.');
  if (says.length !== body.steps.length) throw new Fault('bad_input', `That lesson has ${body.steps.length} steps and ${says.length} came.`, 'Send what every step says, in order, with an empty line between steps.');
  const did = await new Changes(ctx, 'edit').update('lesson', id, { body: JSON.stringify({ ...body, steps: body.steps.map((s, n) => ({ ...s, say: says[n]! })) }) }).update('idea', i.id, { version: await versionOf(ctx, i.id), updated_at: ctx.now }).commit(`Changed the lesson about “${i.title}”`, id);
  return { did, doubts: [] };
}

export const changing = { set_topic, archive, restore, remove, undo, edit };

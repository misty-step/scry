/** Writing one idea: its lesson, then a question on every rung, each stored the moment it is whole so that study need not wait for the rest. */
import { z } from 'zod';
import { plain, shuffled } from '../../shared/judge.ts';
import type { Body, Part } from '../../shared/types.ts';
import { insert } from '../db/changes.ts';
import { ideaRows, type IdeaRow, type QuestionRow, type TopicRow } from '../db/rows.ts';
import { json, newId, type Ctx } from '../env.ts';
import { stream, write as call } from '../models/openrouter.ts';
import { ROUTES } from '../models/routes.ts';
import { Asked, BEGIN, draft, type Draft } from './ask.ts';
import { doubtsAbout, same, type Asks } from './check.ts';
import { cold } from './cold.ts';
import { field, Partial } from './partial.ts';
import { twins } from './twins.ts';

const WRITE = `You write for an app that teaches one idea at a time and then asks about it for years. You are given a topic, its ideas in order, and the one idea to write now. Write in the language of its claim. English is spelled the American way, unless the titles and the claim are spelled the British way.

"text" is the lesson, 60 to 110 words. Open with a concrete case the reader can picture. Then the principle it shows. Then the nearest thing people confuse it with, and what tells the two apart. Plain words, short sentences. No heading, no "imagine", no throat-clearing, no summing up. Everything in it is true: leave out a name or number you are not sure of. When you are given what a source says, use only what it says.
"why" is one sentence: what knowing this lets someone do, notice or avoid.

"questions" are five, one on each rung, each a different way into the same idea:
1. ask "choose": three choices, the right one first. The other two are what a thoughtful beginner really believes instead. All three have the same grammar and about the same length, and none contains or overlaps another. A telling word of the question is in all three or in none. Each has a "note": one short sentence that adds something true about that choice: a reason for the right one, what it really is or why people think it for the others. A note never starts with a verdict.
2. A question with a cue: a concrete situation or a telling detail that points to the name, term or fact. The cue is about meaning, never about letters.
3. The bare fact, term or name, answered in a few words.
4. Why or how it is so.
5. A fresh, specific situation that the lesson does not mention, in which someone has to use the idea to decide, predict or explain.

How a question is answered, "ask":
- "say": in their own words. This is the usual one.
- "choose": rung 1 only.
- "order": three to six steps to put in order, given here in the right order. Only when the idea is itself a sequence, a procedure or a ranking. A step never says where it goes.
- "number": a value to set on a scale. Only when the size or the year is worth having a feel for. "unit" is short ("km", "%", "°C", or "year" for a calendar year). "within" is how far off still shows they know it.
- "map": a spot to point to on a world map. Only when where it is matters. The prompt names the place and nothing else gives it away. "is" says how large it is: "country" for a whole independent country; "wide" for anything else far larger than a city, such as a river, a range, a desert, a sea or a region; otherwise "spot". For what is wide, "along" is 3 to 8 points [longitude, latitude] spread over all of it, in order along a river, a coast or a range, and "within" is how many km from the nearest of them is still on it, or so near that they clearly know it. Otherwise "along" is [] and "within" 0.
- "draw": something to sketch in a few lines. Only when a drawing shows understanding better than words: the shape of a curve, a structure, a direction. "shows" says what a right sketch must contain, "answer" says it in words.
Use anything but "say" on rungs 2 to 5 only where it is clearly the better question. For most ideas that is once or never.
"hear": for an idea about words in another language, the exact foreign words to be played aloud with the question, which then asks what they mean and does not spell them. Otherwise "".

Every question:
- asks one thing. Never two questions joined by "and", "or" or a comma.
- asks for what is new in this idea. What learned_before says is asked about there: an answer may build on it, but is never just that.
- makes sense to someone who has never seen the lesson, months later, among questions about other subjects. It names what it is about. It never says "the text", "this idea", "the example" or "according to".
- never contains its answer, a key word of its answer, or its first letter, and never offers it as one of two: "X or Y?" is a coin toss.
- has one defensible answer. If an expert could fairly say something else, make it narrower.
- cannot be answered yes or no, and is not about trivia, wording or the source.
"answer" is the shortest complete right answer. "parts" are one to three short statements a right answer must convey. Mark a part "core" when an answer without it is wrong; leave merely good detail unmarked. "accept" lists other short wordings that are exactly as right, such as an abbreviation or a synonym. "why" is one short sentence worth reading after answering: a reason, a number or a picture that the answer did not give.

Turned down before, and what was asked instead:
"What is the pretesting effect, and why does it work even when the first guess is wrong?" asked two things. Instead: "Why does guessing before you are told help you remember, even when the guess is wrong?"
"What does the passage say air does to blue light?" leaned on the lesson. Instead: "Which color of sunlight does air scatter most?"
"Why is glass transparent?" had many fair answers. Instead: "Why do the electrons in glass leave visible light alone?"
"What is osmosis?" with the answer "The movement of water across a membrane from low to high solute concentration" had no use in it. Instead, on rung 5: "You salt slices of eggplant and beads of liquid appear on them. Where did the water come from?"`;

const Written = z.object({ ideas: z.array(z.object({ text: z.string(), why: z.string(), questions: z.array(Asked) })) });

export interface Brief { topic: TopicRow; idea: IdeaRow; about: Record<string, unknown> }
/** What a writer should know about an idea before touching it. */
export async function briefOf(ctx: Ctx, id: string): Promise<Brief | null> {
  const [idea] = await ideaRows(ctx, 'i.id=?', id); if (!idea) return null;
  const [topic, others, near] = await Promise.all([
    ctx.db.prepare('SELECT * FROM topic WHERE id=? AND deleted_at=0').bind(idea.topic).first<TopicRow>(),
    ctx.db.prepare('SELECT id, title, claim FROM idea WHERE topic=? AND deleted_at=0 ORDER BY position LIMIT 70').bind(idea.topic).all<{ id: string; title: string; claim: string }>(),
    ctx.db.prepare(`SELECT i.title, i.claim, l.how FROM link l JOIN idea i ON i.id=CASE WHEN l.a=?1 THEN l.b ELSE l.a END WHERE ((l.a=?1) OR (l.b=?1 AND l.how='like')) AND i.deleted_at=0 LIMIT 6`).bind(id).all<{ title: string; claim: string; how: string }>(),
  ]);
  if (!topic) return null;
  const said = (n: { title: string; claim: string }) => `${n.title}: ${n.claim}`, pick = (how: string) => near.results.filter((n) => n.how === how).map(said), at = others.results.findIndex((o) => o.id === id);
  return { topic, idea, about: { topic: topic.title, they_asked: topic.wish.slice(0, 600), all_ideas: others.results.map((o) => o.title), learned_before: [...new Set([...pick('needs'), ...others.results.slice(Math.max(0, at - 10), Math.max(0, at)).map(said)])], easily_confused_with: pick('like') } };
}

/** The same long instructions every time, so the provider reads them once and remembers them. */
const instructions = [{ type: 'text', text: WRITE, cache_control: { type: 'ephemeral' } }], SAME = { provider: { order: ['anthropic'] } };
const shown = (d: Pick<Draft, 'rung' | 'prompt' | 'answer' | 'body'>) => ({ rung: d.rung, ask: d.body.kind, prompt: d.prompt, answer: d.answer, ...(d.body.kind === 'choose' ? { choices: d.body.options } : d.body.kind === 'order' ? { steps: d.body.items } : {}) });

/** Questions for an idea, written to order: more of them, better ones, or ones that tell two things apart. Returned in the order asked for. */
export async function compose(ctx: Ctx, b: Brief, wanted: string, extra: Record<string, unknown>, route: 'check' | 'reword' = 'check', lesson = b.idea.text): Promise<(Draft | null)[]> {
  const user = JSON.stringify({ ...b.about, write_these: [{ title: b.idea.title, claim: b.idea.claim, lesson }], ...extra, now: `${wanted} Return only "questions"; leave "text" and "why" of the idea empty.` });
  const made = await call(ctx, route, instructions, user, Written, { name: 'questions', body: SAME });
  return (made.ideas[0]?.questions ?? []).map(draft);
}

export const doubts = (d: Draft, idea: Pick<IdeaRow, 'title' | 'claim' | 'text'>) => doubtsAbout(d, idea);
/** The right choice is written first. Kept that way, whoever reads the choices as they are stored, an agent for one, could tell it by its place. */
const dealt = (d: Draft): Body => { if (d.body.kind !== 'choose') return d.body; const { options, right } = d.body, turn = shuffled(options.length, d.prompt); return { ...d.body, options: turn.map((i) => options[i]!), right: turn.indexOf(right) }; };
export const row = (ctx: Ctx, idea: string, d: Draft, origin = '', at = Date.now()) => ({ id: newId('q'), owner: ctx.owner, idea, kind: d.body.kind, rung: d.rung, prompt: d.prompt, body: JSON.stringify(dealt(d)), answer: d.answer, parts: JSON.stringify(d.parts), why: d.why, media: d.media ? JSON.stringify(d.media) : '', made_by: 'scry', model: ROUTES.write.model, origin, created_at: at, updated_at: at });
export const drafted = (r: Pick<QuestionRow, 'rung' | 'prompt' | 'answer' | 'parts' | 'why' | 'body' | 'media'>): Draft => ({ rung: r.rung, prompt: r.prompt, answer: r.answer, parts: json<Part[]>(r.parts, []), why: r.why, body: json<Body>(r.body, { kind: 'recall', accept: [], long: false }), ...(r.media ? { media: json(r.media, undefined) } : {}) });

/** Fewer than this and an idea cannot be kept fresh. However poor they are, the last few are kept. */
const ENOUGH = 3, FEW = 2;
/** One rewrite with the reasons, then whatever still has a fault is let go. */
export async function mend(ctx: Ctx, b: Brief, faulty: { draft: Draft; wrong: string[] }[]): Promise<(Draft | null)[]> {
  if (!faulty.length) return [];
  const made = await compose(ctx, b, 'These questions have faults, listed with each. For each, in the same order, write one better question on the same rung that has none of them. If the idea cannot fairly be asked about that way, return its prompt empty.', { faulty: faulty.map((f) => ({ ...shown(f.draft), wrong_with_it: f.wrong })) }).catch(() => []);
  return faulty.map((f, i) => { const d = made[i]; return d && !doubts({ ...d, rung: f.draft.rung }, b.idea).length ? { ...d, rung: f.draft.rung } : null; });
}

/**
 * Write the lesson and questions of one idea. Looks first at what is there, so running it twice, or after a crash, only fills what is missing;
 * a lesson that somebody else wrote is kept and asked about. `opened` is called once the idea can be studied.
 */
export async function writeIdea(ctx: Ctx, id: string, passage = '', opened: () => Promise<void> = async () => {}): Promise<void> {
  const b = await briefOf(ctx, id); if (!b) return;
  const { idea } = b, had = (await ctx.db.prepare(`SELECT * FROM question WHERE idea=? AND deleted_at=0 AND state='ready'`).bind(id).all<QuestionRow>()).results, seen = new Set(had.map((q) => plain(q.prompt))), rungs = new Set(had.map((q) => q.rung));
  let ready = !!idea.text && had.length > 0; if (ready) await opened(); if (ready && had.length >= ENOUGH) return;
  const kept: { id: string; draft: Draft }[] = [], held: { draft: Draft; wrong: string[] }[] = []; let all = '', text = idea.text, why = idea.why;
  const save = async (d: Draft) => {
    if (seen.has(plain(d.prompt)) || rungs.has(d.rung)) return;
    const r = row(ctx, id, d, '', Date.now() + kept.length); seen.add(plain(d.prompt)); kept.push({ id: r.id, draft: d });
    await insert(ctx.db, 'question', r).run(); if (!ready && text) { ready = true; await opened(); }
  };
  const reader = new Partial<unknown>('questions'), user = JSON.stringify({ ...b.about, ...(passage ? { the_source_says: passage } : {}), write_these: [{ title: idea.title, claim: idea.claim, ...(idea.text ? { lesson: idea.text } : {}) }], now: `${idea.text ? `The lesson is written: leave "text"${why ? ' and "why"' : ''} empty, and write its questions.` : 'Write the lesson and its five questions.'} ${BEGIN}` });
  for await (const { text: more } of stream(ctx, 'write', [{ role: 'system', content: instructions }, { role: 'user', content: user }], { schema: Written, body: SAME })) {
    if (!more) continue; all += more;
    if (!text) { const t = field(all, 'text'); if (t) { text = t; await ctx.db.prepare(`UPDATE idea SET text=?, updated_at=? WHERE id=? AND text=''`).bind(t, Date.now(), id).run(); } }
    if (!why) { const w = field(all, 'why'); if (w) { why = w; await ctx.db.prepare(`UPDATE idea SET why=?, updated_at=? WHERE id=? AND why=''`).bind(w, Date.now(), id).run(); } }
    for (const raw of reader.push(more)) { const d = draft(raw); if (!d) continue; const wrong = doubts(d, { ...idea, text }); if (wrong.length) held.push({ draft: d, wrong }); else await save(d); }
  }
  b.idea = { ...idea, text, why };
  for (const d of await mend(ctx, b, held)) if (d) await save(d);
  // Better an imperfect question than an idea that can never be asked.
  for (const h of held.sort((a, b) => a.wrong.length - b.wrong.length)) if (had.length + kept.length < FEW) await save(h.draft);
  await prove(ctx, b, kept, passage);
}

interface Theirs extends Asks { id: string; at: number }
/** What is asked about the other ideas here, and where each stands. */
const elsewhere = async (ctx: Ctx, b: Brief) => (await ctx.db.prepare(`SELECT q.id, q.prompt, q.answer, i.position at FROM idea i JOIN question q ON q.idea=i.id WHERE i.topic=? AND i.id<>? AND i.deleted_at=0 AND q.deleted_at=0 AND q.state='ready' LIMIT 600`).bind(b.idea.topic, b.idea.id).all<Theirs>()).results;
/** The same thing asked about an idea that comes later, which happened to be written first: that one goes, unless it is needed there or has been asked. */
const letGo = (ctx: Ctx, q: Theirs) => ctx.db.prepare(`UPDATE question SET state='retired', updated_at=? WHERE id=? AND owner=? AND asked=0 AND (SELECT COUNT(*) FROM question o WHERE o.idea=question.idea AND o.state='ready' AND o.deleted_at=0)>${FEW}`).bind(Date.now(), q.id, ctx.owner).run();
/** Someone who has not seen the lesson answers. What they cannot answer fairly, or what was asked about an earlier idea, is written again once, with the reason, then dropped. */
export async function prove(ctx: Ctx, b: Brief, asked: { id: string; draft: Draft }[], passage = ''): Promise<void> {
  const failed = await cold(ctx, asked.map((a) => a.draft), passage).catch(() => []), others = await elsewhere(ctx, b), twin = await twins(ctx, asked.map((a) => a.draft), others);
  for (const [n, t] of twin.entries()) if (t && t.at > b.idea.position) { twin[n] = undefined; await letGo(ctx, t); }
  const wrong = asked.flatMap((a, n) => {
    const f = failed.find((x) => x.n === n), t = twin[n], why = [...(f ? [`Someone who knows the subject but has not seen the lesson answered: “${f.said}”. A fair judge would not accept that. Either the question allows other answers, or its own answer is mistaken.`] : []), ...(t ? [`Nearly the same is asked about an idea they learned before this one: “${t.prompt}” Ask about what is new here, in another situation.`] : [])];
    return why.length ? [{ ...a, wrong: why }] : [];
  }); if (!wrong.length) return;
  const better = await mend(ctx, b, wrong), again = better.flatMap((d, n) => (d ? [{ n, d }] : [])), kept = asked.filter((a) => !wrong.some((w) => w.id === a.id)).map((a) => a.draft);
  const [cannot, repeats] = await Promise.all([cold(ctx, again.map((a) => a.d), passage).catch(() => []), twins(ctx, again.map((a) => a.d), others)]), still = new Set(cannot.map((f) => again[f.n]!.n));
  for (const [k, { n, d }] of again.entries()) if (still.has(n)) continue; else if (repeats[k] || kept.some((o) => same(o, d))) still.add(n); else kept.push(d);
  let left = (await ctx.db.prepare(`SELECT COUNT(*) n FROM question WHERE idea=? AND deleted_at=0 AND state='ready'`).bind(b.idea.id).first<number>('n')) ?? 0;
  for (const [n, w] of wrong.entries()) {
    const d = better[n];
    if (d && !still.has(n)) await replace(ctx, b.idea.id, w.id, d);
    else if (left > FEW) { left--; await ctx.db.prepare(`UPDATE question SET state='retired', updated_at=? WHERE id=? AND owner=?`).bind(Date.now(), w.id, ctx.owner).run(); }
  }
}
/** A better question in the place of one nobody has been asked yet. One that has been asked stays as it was, for the record, and makes way. */
export async function replace(ctx: Ctx, idea: string, old: string, d: Draft): Promise<void> {
  const r = row(ctx, idea, d), changed = await ctx.db.prepare(`UPDATE question SET kind=?, prompt=?, body=?, answer=?, parts=?, why=?, media=?, state='ready', updated_at=? WHERE id=? AND owner=? AND asked=0 RETURNING id`).bind(r.kind, r.prompt, r.body, r.answer, r.parts, r.why, r.media, r.updated_at, old, ctx.owner).first();
  if (!changed) await ctx.db.batch([ctx.db.prepare(`UPDATE question SET state='retired', updated_at=? WHERE id=? AND owner=?`).bind(r.updated_at, old, ctx.owner), insert(ctx.db, 'question', r)]);
}

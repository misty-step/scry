/**
 * Ideas someone keeps missing, some of them for years. Asking the same way again has not helped, so Scry looks at what makes each hard and puts another way in beside theirs.
 * Their own questions stay exactly as they are, and it is only ever done when they ask.
 */
import { z } from 'zod';
import { insert } from '../db/changes.ts';
import { json } from '../env.ts';
import { AMERICAN, draft, type Draft } from '../make/ask.ts';
import { doubtsAbout } from '../make/check.ts';
import { row } from '../make/write.ts';
import { write } from '../models/openrouter.ts';
import { ROUTES } from '../models/routes.ts';
import type { Hand, Plan } from './hand.ts';
import { among } from './many.ts';

/** What was found out about one of them, in words for whoever keeps missing it. */
export interface Looked { id: string; says: string }
export interface AgainPlan extends Plan { ideas: string[]; looked: Looked[]; questions: string[] }
const SOME = 5;

const AGAIN = `Someone keeps missing these questions from their own notes, some of them for years. Asking the same way again will not help. For each one, find what makes it hard to keep, and give it another way in. Write in the language of its question. ${AMERICAN}

For each, by its number n:
- hard: what makes it hard to keep, said to them, in 3 to 10 words, exact and without blame. "It asks for five things at once." "Nothing says which of the two wars." "It sounds like the word for bread."
- hold: one or two short sentences that make it stick, read right after answering: the reason behind it, where a word comes from, a picture to hold in mind, or the one thing that tells it from what it is mixed up with. True as far as the best knowledge goes. Never a remark about memory or studying.
- say: a question with a cue that leads to the answer by its meaning, never by its letters. It asks one thing, makes sense months later with nothing around it, and does not contain its answer. Where theirs asks for a whole list, ask for the one piece the rest hangs on. "answer" is the shortest complete right answer, "parts" are one to three short statements a right answer must convey, "accept" are other short wordings exactly as right.
- choose: the same thing with three choices, the right one first. The other two are what someone really would mix it up with. All three have the same grammar and about the same length. Each has a "note": one short sentence that adds something true about that choice, without saying that it is right or wrong.
- like: the number of another one in this list that it is easily mixed up with, or 0.`;
const Found = z.object({ ideas: z.array(z.object({
  n: z.number().int(), hard: z.string(), hold: z.string(), like: z.number().int(),
  say: z.object({ prompt: z.string(), answer: z.string(), parts: z.array(z.object({ says: z.string(), core: z.boolean() })), accept: z.array(z.string()) }), choose: z.object({ prompt: z.string(), choices: z.array(z.object({ text: z.string(), note: z.string() })) }),
})) });
interface Hard { id: string; title: string; claim: string; text: string; missed: number; asked: string }

export async function lookOver(h: Hand<AgainPlan>): Promise<boolean> {
  const { plan, b } = h; if (!plan.phase) { Object.assign(plan, { phase: 'hard', looked: [], questions: [] }); await h.say('Seeing what makes them hard', 0, plan.ideas.length); }
  const left = plan.ideas.filter((id) => !plan.looked.some((l) => l.id === id)), groups = Array.from({ length: Math.ceil(left.length / SOME) }, (_, i) => left.slice(i * SOME, (i + 1) * SOME));
  // Each group is written down as soon as it is done, so one that fails costs only itself.
  const went = await Promise.allSettled(groups.map(async (ids) => { const { writes, looked, questions } = await some(h, ids); plan.looked.push(...looked); plan.questions.push(...questions); b.done = plan.looked.length; b.doing = `Looking them over, ${b.done} of ${b.of}`; await h.save(writes); })), bad = went.find((w) => w.status === 'rejected'); if (bad) throw bad.reason;
  return true;
}

async function some(h: Hand<AgainPlan>, ids: string[]): Promise<{ writes: D1PreparedStatement[]; looked: Looked[]; questions: string[] }> {
  const { ctx, db, owner, tally, b } = h, list = await among<Hard>(db, `SELECT i.id, i.title, i.claim, substr(i.text,1,800) text, COALESCE(m.lapses,0) missed, (SELECT json_group_array(json_object('question', substr(q.prompt,1,600), 'answer', substr(q.answer,1,800), 'kind', q.kind)) FROM (SELECT * FROM question WHERE idea=i.id AND deleted_at=0 AND state='ready' ORDER BY asked DESC, created_at LIMIT 3) q) asked
    FROM idea i LEFT JOIN memory m ON m.idea=i.id WHERE i.owner=?2 AND i.deleted_at=0 AND i.kind<>'line' AND i.id IN (SELECT value FROM json_each(?1))`, ids, owner), looked: Looked[] = ids.filter((id) => !list.some((i) => i.id === id)).map((id) => ({ id, says: '' })), questions: string[] = [], writes: D1PreparedStatement[] = []; if (!list.length) return { writes, looked, questions };
  const { ideas } = await write(ctx, 'check', AGAIN, JSON.stringify({ missed: list.map((i, n) => ({ n: n + 1, times_missed: i.missed, asked: json<unknown[]>(i.asked, []), ...(i.text ? { their_note: i.text } : {}) })) }), Found, { name: 'again' });
  for (const [n, i] of list.entries()) {
    const f = ideas.find((x) => x.n === n + 1), hold = f?.hold.trim() ?? '', good = f ? [draft({ ask: 'say', rung: 2, ...f.say, why: hold }), draft({ ask: 'choose', rung: 1, ...f.choose, why: hold })].filter((d): d is Draft => !!d && !doubtsAbout(d, i).length) : [];
    looked.push({ id: i.id, says: good.length ? f!.hard.trim().slice(0, 160) : '' }); if (!good.length) continue; tally.ideas++; tally.questions += good.length;
    for (const [k, d] of good.entries()) { const q = { ...row(ctx, i.id, d, `again:${b.id}`, Date.now() + k), model: ROUTES.check.model }; questions.push(q.id); writes.push(insert(db, 'question', q)); }
    const other = f!.like && f!.like !== n + 1 ? list[f!.like - 1] : undefined; if (other) { const [x, y] = [i.id, other.id].sort(); writes.push(insert(db, 'link', { owner, a: x!, b: y!, how: 'like', made_by: 'scry', created_at: Date.now() }, 'OR IGNORE')); }
  }
  return { writes, looked, questions };
}

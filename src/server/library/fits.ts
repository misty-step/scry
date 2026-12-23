/** Whether a question still has the right answer once its idea says something else. "Raises" became "lowers", and no word of the answer "It goes up" stood in either. */
import type { Ctx } from '../env.ts';
import { decide } from '../models/openrouter.ts';

type Says = { title: string; claim: string };
interface Asked { id: string; prompt: string; answer: string }
/** Nobody waits longer than this for it. A call reads one idea with at most so many questions, and one change asks about at most so many ideas. */
const PATIENCE = 1500, EACH = 20, MOST = 24;

/** The questions whose answer is right, and those whose answer is not. What could not be settled in time is in neither, and then words are compared. */
export async function fits(ctx: Ctx, changed: { before: Says; after: Says; questions: Asked[] }[]): Promise<Map<string, boolean>> {
  const found = new Map<string, boolean>(); if (!ctx.env.OPENROUTER_API_KEY) return found;
  const asked = Promise.all(changed.filter((c) => c.questions.length && (c.before.claim !== c.after.claim || c.before.title !== c.after.title)).slice(0, MOST).map(async ({ before, after, questions }) => {
    const some = questions.slice(0, EACH), said = await decide(ctx, 'sort', { note_before: says(before), note_now: says(after), ...Object.fromEntries(some.map((q, n) => ['card_' + n, { question: q.prompt.slice(0, 600), answer: q.answer.slice(0, 600) }])) },
      Object.fromEntries(some.map((_, n) => ['card_' + n, { instructions: `Someone changed their note from note_before to note_now. Look only at card_${n}, which was written from note_before. Take note_now as the truth. Is the answer on the card still right?`, criteria: RIGHT }])));
    some.forEach((q, n) => { const s = said['card_' + n]; if (s && s.confidence >= 0.6) found.set(q.id, s.choice !== 'wrong'); });
  })).catch(() => { /* words are compared instead */ });
  ctx.later(asked); let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([asked, new Promise((r) => { timer = setTimeout(r, PATIENCE); })]); clearTimeout(timer);
  return new Map(found);
}
const RIGHT = { right: 'Yes: note_now agrees with the answer, or only says the same in other words, or says nothing about it', wrong: 'No: by note_now the answer is wrong or out of date' };
const says = ({ title, claim }: Says) => ({ title, says: claim });

/**
 * What an agent may see. It asks the questions, so it must not be able to read the answers first: not from the question, and not
 * from the idea's own words when a question about it is about to be asked. After an attempt today, everything is open.
 */
import { hideAnswer, plain } from '../../shared/judge.ts';
import { dayStart } from '../../shared/memory.ts';
import type { Body, IdeaCard, Question } from '../../shared/types.ts';
import { isAgent, type Ctx } from '../env.ts';

/** Whether someone was asked about an idea today and has not answered yet. */
export const isPut = async (ctx: Ctx, idea: string): Promise<boolean> => !!(await ctx.db.prepare('SELECT 1 FROM unanswered WHERE owner=? AND idea=? AND at>=?').bind(ctx.owner, idea, dayStart(ctx.now, ctx.tz)).first());
/** A card in a list: findable by its title, without what would answer the question. That is its sentence, the figure drawn for a number, and where a place is. */
export const quiet = ({ where: _, ...card }: IdeaCard): IdeaCard & { waiting: true } => ({ ...card, claim: '', alt: '', ...(card.kind === 'number' ? { glyph: '' } : {}), waiting: true });

/** A question as an agent sees it before today's attempt. */
export const withoutKey = (q: Question): Question => ({ ...q, body: hideAnswer(q.body) as Body, answer: '', parts: [], why: '' });
/** What is wrong with a question, as an agent may hear it: without quoting a word or a number of an answer it has not been told. */
export function discreet(ctx: Ctx, say: string, key: string): string {
  if (!isAgent(ctx)) return say;
  const words = (s: string) => plain(s).split(' ').filter(Boolean), unsaid = new Set(words(key.replace(/["\\{}[\],:]/g, ' ')));
  const quoted = [...say.matchAll(/“([^”]+)”|(\d[\d.,]*)/g)].flatMap((m) => words(m[1] ?? m[2]!));
  return quoted.some((w) => unsaid.has(w)) ? 'It no longer fits what an answer is checked against. Send prompt, answer, parts and body together.' : say;
}

export const sameDay = (ctx: Ctx, at: number) => at >= dayStart(ctx.now, ctx.tz);

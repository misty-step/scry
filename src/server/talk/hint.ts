/** The smallest useful push towards an answer. Never the answer, nor a word of it. */
import { amount, compare, judgeHere } from '../../shared/judge.ts';
import { amountIn } from '../../shared/numbers.ts';
import type { Question } from '../../shared/types.ts';
import { insert } from '../db/changes.ts';
import { question as questionOf, type QuestionRow } from '../db/rows.ts';
import { Fault, type Ctx } from '../env.ts';
import { say } from '../models/openrouter.ts';
import { quotes, reveals, telling, tells } from './leak.ts';
import { curly } from './prose.ts';

const ASK = `Someone is trying to recall the answer to a study question and has asked for a hint. Give the smallest push that would let them get there themselves.
Point at a way in: what kind of thing to think of, what it is like, where to look, what happens just before. If they have said something already, build on it and point at what is still missing.
Never give the answer, a synonym of it, a rhyme or its letters, and use none of the words that would give it away, in any form. Never say whether what they said is right.
One plain sentence, at most 15 words. No quotation marks, no greeting, no praise.`;

/** What must not be said. */
const secretsOf = (q: Question) => [q.answer, ...(q.body.kind === 'recall' ? q.body.accept : q.body.kind === 'place' ? [q.body.shape] : []), ...q.parts.filter((p) => p.core).map((p) => p.says)];
const wordsIn = (s: string) => s.trim().split(/\s+/).filter(Boolean);
const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];

/** Kinds whose best hint is a matter of fact need no model. */
function known(q: Question, soFar: string): string | null {
  const b = q.body;
  switch (b.kind) {
    case 'choose': { const wrong = b.options.filter((_, i) => i !== b.right); return wrong.length > 1 ? `It is not “${wrong[q.prompt.length % wrong.length]!.text}”.` : null; }
    case 'order': return `“${b.items[0]!}” comes first.`;
    case 'recite': {
      // The first word they have not said yet: the start of it is enough to bring a line back.
      const { diff } = compare(b.line, soFar), last = diff.findLastIndex((d) => d.is === 'same'), next = diff.slice(last + 1).find((d) => d.is === 'missing') ?? diff.find((d) => d.is === 'missing');
      return next ? `${last < 0 ? 'It begins' : 'Then a word that begins'} with “${/[\p{L}\p{N}]/u.exec(next.text)?.[0]?.toUpperCase() ?? next.text[0]!}”.` : 'You have every word.';
    }
    case 'spell': {
      const had = soFar ? judgeHere(q, { text: soFar, how: 'typed' })?.parts : undefined, next = b.units[Math.max(0, had?.findIndex((p) => p.got !== 'yes') ?? 0)]!;
      return /\p{L}/u.test(next.says) ? `“${next.unit}” is a word that begins with “${next.says.slice(0, 2)}”.` : `“${next.unit}” is ${(COUNT[[...next.says].length] ?? 'several').toLowerCase()} ${[...next.says].length === 1 ? 'sign' : 'signs'} long.`;
    }
    case 'estimate': {
      const tried = soFar ? amountIn(soFar, b.unit, b.scale === 'log') : null; if (tried !== null && Math.abs(tried - b.value) > b.within) return tried < b.value ? 'More than that.' : 'Less than that.';
      const n = (x: number) => (b.scale === 'year' ? String(x) : amount(x)), upTo = (x: number) => (b.scale === 'year' ? String(x) : amount(x, b.unit)), tidy = (x: number) => { const step = 10 ** Math.floor(Math.log10(Math.abs(x) || 1)); return Math.round(x / step) * step; };
      if (b.scale === 'log' && b.value > 0) { const step = 10 ** Math.floor(Math.log10(b.value)); return `Between ${n(step)} and ${upTo(step * 10)}.`; }
      // A third of the range, set so that the answer is not in the middle of it.
      const wide = (b.high - b.low) / 3, from = b.low + Math.floor((b.value - b.low) / wide) * wide, by = b.scale === 'year' ? 10 : 10 ** Math.floor(Math.log10(wide / 2 || 1));
      return `Between ${n(Math.max(b.low, Math.floor(from / by) * by))} and ${upTo(Math.min(b.high, Math.ceil((from + wide) / by) * by || tidy(from + wide)))}.`;
    }
    case 'place': return b.on === 'world' ? null : `Look ${b.at[1] < 0.38 ? 'near the top' : b.at[1] > 0.62 ? 'near the bottom' : 'around the middle'}, ${b.at[0] < 0.38 ? 'on the left' : b.at[0] > 0.62 ? 'on the right' : 'in the centre'}.`;
    default: return null;
  }
}

/** True of any answer, for when no better hint can be had. */
function harmless(q: Question): string {
  const all = wordsIn(q.answer), core = q.parts.filter((p) => p.core);
  if (all.length <= 3) return `${COUNT[all.length]} ${all.length === 1 ? 'word, beginning' : 'words, beginning'} with ${all.map((w) => `“${/[\p{L}\p{N}]/u.exec(w)?.[0]?.toUpperCase() ?? w[0]}”`).join(' and ')}.`;
  return core.length > 1 ? `${COUNT[core.length]} things belong in the answer.` : 'One short sentence is enough.';
}

export async function hintFor(ctx: Ctx, id: string, soFar: string): Promise<string> {
  const row = await ctx.db.prepare('SELECT * FROM question WHERE id=? AND owner=? AND deleted_at=0').bind(id, ctx.owner).first<QuestionRow>();
  if (!row) throw new Fault('not_found', 'That question is gone.', 'Call `study` for the next one.');
  const q = questionOf(row), tried = soFar.trim(), quick = known(q, tried); if (quick) return quick;
  const of = `${q.prompt}\n${q.answer}`, kept = await ctx.db.prepare('SELECT hint FROM hint WHERE question=? AND of=?').bind(id, of).first<string>('hint');
  if (kept && !tried) return kept;
  const about = await ctx.db.prepare('SELECT claim FROM idea WHERE id=?').bind(q.idea).first<string>('claim'), secrets = secretsOf(q);
  // Said from the start which words would give it away, it needs a second try half as often.
  const avoid = telling(secrets, [q.prompt, tried]).join(' '); let last: object = {};
  for (let go = 0; go < 2; go++) {
    const made = await say(ctx, 'hint', ASK, JSON.stringify({ question: q.prompt, answer: q.answer, idea: about, they_have_said: tried || undefined, words_that_would_give_it_away: avoid, ...last })).catch(() => null);
    if (made === null) break;                                                  // no model, or no answer from it: something true will do
    const one = curly(made.replace(/^["“]|["”]$/g, '').trim()), open = [q.prompt, tried], fits = !!one && wordsIn(one).length <= 24;
    const slip = quotes(one, secrets, open), gives = fits && (!!slip || (await reveals(ctx, q, one, tried).catch(() => !!tells(one, secrets, open))));
    if (fits && !gives) {
      if (!tried) await insert(ctx.db, 'hint', { question: id, owner: ctx.owner, of, hint: one, created_at: ctx.now }, 'OR REPLACE').run();
      return one;
    }
    last = { your_last_try: one, what_was_wrong_with_it: !fits ? 'it was too long' : `it gave the answer away${slip ? ` by saying “${slip}”` : ''}` };
  }
  return kept ?? harmless(q);
}

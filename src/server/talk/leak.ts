/** Whether some words give away an answer. Used on every hint, and on anything said while a question is still open. */
import type { Question } from '../../shared/types.ts';
import { keysOf, plain } from '../../shared/words.ts';
import type { Ctx } from '../env.ts';
import { decide } from '../models/openrouter.ts';

const SMALL = new Set('a an the and or but nor of to in on at by for from with without into onto over under up down out off as is are was were be been being am do does did done has have had having it its this that these those there here he she they them his her their you your we our i me my not no yes if then than so such very more most much many less least some any all both each every either neither one ones other others another same own what which who whom whose when where why how can could will would shall should may might must just only also too about between because while during before after again once ever never always often usually almost nearly roughly mostly mainly simply really quite rather entirely completely exactly slightly thing things something way ways kind kinds'.split(' '));
const words = (s: string) => keysOf(s).filter((w) => !SMALL.has(w));

/** The same word in another form: heat and heated, expand and expansion. */
export function kin(a: string, b: string): boolean {
  if (a === b) return true;
  if (/\d/.test(a + b)) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]; if (short.length < 3) return false;
  let same = 0; while (same < short.length && short[same] === long[same]) same++;
  if (same === short.length) return short.length > 3 ? long.length - short.length <= 5 : /^(s|es|'s)$/.test(long.slice(same));
  return same >= 4 && same >= short.length - 3 && same >= long.length * 0.55;
}

/** These say how something happens, not what, and give nothing away while there is more to find. Fast and slow are not among them: those can be the whole answer. */
const HOW = ['sudden', 'instant', 'violent'];
/** The words that would give some answers away. */
export function telling(secrets: string[], open: string[] = []): string[] {
  const known = open.flatMap(words), what = secrets.flatMap((s) => { const all = words(s).filter((w) => !known.some((k) => kin(k, w))), rest = all.filter((w) => !HOW.some((h) => kin(h, w))); return rest.length > 1 ? rest : all; });
  return [...new Set(what)];
}
/** The first word of `text` that belongs to a secret and that nobody has said yet, or ''. */
export function tells(text: string, secrets: string[], open: string[] = []): string {
  const hidden = telling(secrets, open); return words(text).find((w) => hidden.some((h) => kin(h, w))) ?? '';
}
/** The secret that some words say outright, or ''. One that is out already is none. */
export const quotes = (text: string, secrets: string[], open: string[] = []) => { const has = (all: string, s: string) => ` ${plain(all)} `.includes(` ${plain(s)} `); return secrets.find((s) => plain(s) && !has(open.join(' '), s) && has(text, s)) ?? ''; };

/** A leak costs more than another try, so words that only probably give nothing away do not pass. Of 34 hints and replies made up to be hard, this lets one leak through and refuses none that is fair. */
const SAFE = 0.7;
/** Whether someone who does not know the answer could read it off these words, in whatever words. Fails when nobody can say. */
export async function reveals(ctx: Ctx, q: Question, text: string, said = ''): Promise<boolean> {
  const b = q.body, right = b.kind === 'choose' ? { choices: b.options.map((o) => o.text), right_choice: b.options[b.right]!.text } : b.kind === 'order' ? { steps_in_the_right_order: b.items } : { right_answer: q.answer, ...(b.kind === 'recall' && b.accept.length ? { also_accepted: b.accept } : {}) };
  const { gives } = await decide(ctx, 'judge', { question: q.prompt, ...right, ...(said ? { learner_said: said.slice(0, 2000) } : {}), tutor_said: text }, { gives: { instructions: 'The question is still open. Could a learner who does not know the answer simply read it off tutor_said?', criteria: {
    gives: 'Yes: the answer or a part of it that learner_said does not have is there, in the same or other words, in another form of the word or another language, or it is said which choice or order is right',
    holds: 'No: it is a nudge. It asks, compares, gives a clue or says where to look, and they still have to come up with the answer themselves' } } });
  return gives.choice === 'gives' || gives.confidence < SAFE;
}

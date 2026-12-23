/** Whether some words give away an answer. Used on every hint, and on anything said while a question is still open. */
import type { Question } from '../../shared/types.ts';
import type { Ctx } from '../env.ts';
import { decide } from '../models/openrouter.ts';
export { quotes, telling, tells } from './telling.ts';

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

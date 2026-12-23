/** The first things worth asking about a question just answered, made from what happened there. Pure. */
import type { IdeaKind, Outcome, Question } from '../../shared/types';

export interface Situation {
  question?: Pick<Question, 'body' | 'answer'>; kind: IdeaKind;
  /** What they answered. '' when they gave up, or nobody knows yet. */ said: string; outcome?: Outcome;
  /** The idea this one is most easily confused with. */ like?: string;
}
/** What they say when the explanation itself did not work. It gets a different one, not another sentence. */
export const LOST = 'I don’t get this';

/** Things to know by heart need something to hold on to. The rest needs a case, a reason, or what it leads to. */
const MORE: Record<IdeaKind, [missed: string, had: string]> = {
  concept: ['Another example', 'Another example'], fact: ['How can I remember this?', 'Why is that?'], number: ['How can I remember this?', 'What can I compare it with?'], word: ['Use it in a sentence', 'Where does the word come from?'],
  line: ['What does this line mean?', 'What does this line mean?'], symbol: ['How can I remember this?', 'Where is it used?'], place: ['How can I remember where it is?', 'What is it known for?'],
};
const quoted = (s: string) => `“${s.trim().replace(/[.\s]+$/, '')}”`;

export function openers({ question, kind, said, outcome, like }: Situation): string[] {
  const theirs = said.trim(), named = ['choose', 'recall'].includes(question?.body.kind ?? ''), short = theirs.length <= 64 && theirs.split(/\s+/).length <= 12, missed = outcome === 'miss';
  const first = theirs && missed ? (named && short ? `Why isn’t it ${quoted(theirs)}?` : 'Where did I go wrong?') : theirs && outcome === 'close' ? 'What did I leave out?' : like ? `How is it different from ${quoted(like)}?` : kind === 'concept' ? 'What follows from it?' : '';
  return [first, MORE[kind][missed ? 0 : 1], LOST].filter(Boolean);
}

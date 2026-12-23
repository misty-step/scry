/**
 * What someone wants who said something aloud while a question was open. The app knows the usual requests by heart and settles those itself.
 * This is for “one sec, I have to cross the road”, which is nobody's answer, and “not the first one”, which is.
 */
import { question as questionOf, type QuestionRow } from '../db/rows.ts';
import { Fault, type Ctx } from '../env.ts';
import { decide } from '../models/openrouter.ts';

const MEANS = {
  answer: 'An answer to the question or an attempt at one: unsure, wrong, partial, said as a question (“is it because …?”), or ruling something out',
  repeat: 'To hear the question or its choices again, or they did not hear all of it',
  hint: 'A hint, a clue, a first letter or a little help',
  wait: 'A moment: to think, or because something else needs them right now',
  skip: 'To leave this question and go on to another, or come back to it another time',
  unknown: 'Nothing comes to mind or they give up, and they offer no answer at all',
  ask: 'To ask about it: what a word in the question means, to have it explained or put another way, or something else they want to know',
  stop: 'To finish now: they have had enough, have arrived, or have to go',
  other: 'Nothing from this app: they are talking to somebody else, or it is a voice from somewhere around them',
};
export interface Meant { means: keyof typeof MEANS; /** The place of the choice they settle on, in the order they were read out. */ pick: number | null }
const PLACE = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
/** Below this it is a guess, and what they said is an answer like any other. */
const SURE = 0.4;

/** `order`: the choices by their number, in the order they were read out. Which one is right is not told, so that it cannot lean that way. */
export async function meant(ctx: Ctx, id: string, said: string, order: number[]): Promise<Meant> {
  const row = await ctx.db.prepare('SELECT * FROM question WHERE id=? AND owner=? AND deleted_at=0').bind(id, ctx.owner).first<QuestionRow>(); if (!row) throw new Fault('not_found', 'That question is gone.', 'Call `study` for the next one.');
  const { prompt, body } = questionOf(row), choices = body.kind === 'choose' ? Object.fromEntries(order.flatMap((i) => body.options[i]?.text ?? []).slice(0, PLACE.length).map((c, i) => [PLACE[i]!, c])) : {}, any = Object.keys(choices).length > 0;
  const { means, option } = await decide(ctx, 'judge', { voice_app_asked: prompt, ...(body.kind === 'recite' && body.before ? { after_this_line: body.before } : {}), ...(any ? { choices_read_out: choices } : {}), they_said: said }, {
    means: { instructions: 'A voice app asked someone a study question and is waiting for the answer. A microphone heard they_said, and a machine wrote it down. What do they want?', criteria: MEANS },
    ...(any ? { option: { instructions: 'Which one of the choices do they settle on? They may name it, describe it, give its place, or rule out the others. One they reject is not the one they mean.', criteria: { ...choices, unclear: 'It cannot be told: none, several, or one ruled out while more than one is left' } } } : {}),
  } as Record<string, { instructions: string; criteria: Record<string, string> }>);
  const place = option && option.confidence >= SURE ? PLACE.indexOf(option.choice) : -1;
  return { means: means && means.confidence >= SURE ? (means.choice as Meant['means']) : 'answer', pick: place < 0 ? null : place };
}

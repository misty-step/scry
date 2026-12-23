/** What someone is really asking for. Code settles what it can; a small model settles the rest in a third of a second. */
import type { Ctx } from '../env.ts';
import { decide } from '../models/openrouter.ts';

export type Asked = 'subject' | 'set' | 'heart' | 'book' | 'nothing';
export interface Sorted { what: Asked; /** Too new or too little known to write from memory. */ look: boolean }

/** Without a single letter or number there is nothing to go on. */
export const empty = (wish: string) => !/[\p{L}\p{N}]/u.test(wish);
export const linesOf = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
/** Verse is laid out in short lines. */
export const isVerse = (text: string) => { const lines = linesOf(text); return lines.length >= 3 && lines.filter((l) => l.length <= 75).length >= lines.length * 0.85; };
/** One half, a mark, the other half: “la casa	the house”, “1789 – the Bastille falls”, “Mitosis: one cell becomes two”. A time at the beginning is a recording’s. */
const PAIR = /^(?:\d{1,3}[.)] *|[-*•|] *)?(?!\[?\d{1,2}:\d{2})(\S.{0,69}?)(?:\t+| +(?:[-–—=:|→]|->|=>) +|: +|[;,](?=\S))\S.{0,239}$/u;
/** Words and what they mean, years and what happened: a pair to each line. The same few beginnings again and again are people talking. */
export const isPairs = (text: string) => { const lines = linesOf(text), firsts = lines.flatMap((l) => PAIR.exec(l)?.[1] ?? []); return lines.length >= 4 && firsts.length >= lines.length * 0.8 && new Set(firsts).size >= firsts.length * 0.8; };
/** Only the words themselves, one to a line. */
export const isNames = (text: string) => { const lines = linesOf(text); return lines.length >= 8 && lines.filter((l) => l.length <= 30 && l.split(/\s+/).length <= 3).length >= lines.length * 0.85; };

const WHAT = {
  subject: 'Something to understand or be able to do: a subject, a question, a skill, a person, an event, or what one word or term means',
  set: 'A list whose members are learned one by one: an alphabet or code, days or numbers in another language, vocabulary, capitals, presidents, flags, elements, notes on a staff',
  heart: 'Exact words to be able to say from memory: a particular poem, prayer, speech, oath, song or passage, either named or written out here',
  book: 'What one particular book says, asked for by its title',
  nothing: 'Nothing anyone could learn from: random letters, a test of the text box, or words that name no subject at all',
};
const LOOK = { no: 'It is well established: an expert could teach it from memory', yes: 'It turns on the last two years, on who or what is current, or on something only a few people have written about' };

export async function sort(ctx: Ctx, wish: string): Promise<Sorted> {
  const { what, look } = await decide(ctx, 'sort', { they_wrote: wish.slice(0, 1500) }, {
    what: { instructions: 'Someone types what they want to learn into a study app. What are they asking for? They may misspell it and may write in any language. The bare name of a short poem, prayer or speech means knowing it by heart; the bare title of a book means the book. When two fit, take the plainer reading.', criteria: WHAT },
    look: { instructions: 'Would someone writing lessons about this have to look it up first?', criteria: LOOK },
  });
  // A wrong guess here costs more than a plain topic would, so only a clear answer changes the road.
  return { what: what.confidence >= 0.55 ? (what.choice as Asked) : 'subject', look: look.choice === 'yes' && look.confidence >= 0.75 };
}
/** Words pasted into the box: to know by heart, to learn from, or simply a long way of asking. */
export async function sortPasted(ctx: Ctx, wish: string): Promise<'heart' | 'material' | 'wish'> {
  const { how } = await decide(ctx, 'sort', { they_pasted: wish.length > 3000 ? `${wish.slice(0, 1800)}\n…\n${wish.slice(-1000)}` : wish }, {
    how: { instructions: 'Someone pasted this into a study app. What is it to them?', criteria: { wish: 'Their own request, describing what they want to learn', heart: 'A poem, prayer, song, speech, oath or scripture, whose exact words are worth knowing by heart', material: 'Notes, an article or a document, to learn what it says' } },
  });
  return how.choice as 'heart' | 'material' | 'wish';
}

import type { IdeaRow } from '../db/rows.ts';
import type { Ctx } from '../env.ts';
import { decide } from '../models/openrouter.ts';

/** What drawings of an idea would show that its words cannot. Nothing: leave it to the words. */
export type Shows = '' | 'mechanism' | 'process' | 'structure' | 'comparison' | 'argument';
/** Who draws it. A language model writes diagrams exactly and people badly; an engraver the other way round. */
export type Hand = 'engraving' | 'diagram';
export interface Need { shows: Shows; hand: Hand; /** There is a cause to turn up and down, and its effect can be seen. */ varies: boolean }

/**
 * A word, a date or a line of a poem is learned by heart, and a drawing would only decorate it. A symbol is already its own drawing. A place belongs on
 * a real map, which a model draws wrong. The kind of idea says that much for nothing. What a concept or a fact would gain is asked of the small judge,
 * for a thousandth of a cent, before anything dear is written.
 */
export const mightShow = (i: Pick<IdeaRow, 'kind'>) => i.kind === 'concept' || i.kind === 'fact';

const SHOWS = {
  mechanism: 'Parts act on each other. One thing pushes, blocks, heats, pulls, feeds or triggers another, and a drawing can show how.',
  process: 'Something changes in stages over time. It forms, grows, moves, spreads, reacts or breaks down.',
  structure: 'How something is built. Its parts sit inside, beside or around each other, and where they sit matters.',
  comparison: 'Two things people confuse, or a before and an after, whose difference can be seen when they stand side by side.',
  argument: 'A proof, a rule or a chain of causes that can be acted out with things: shapes, amounts, words, people, a map.',
  nothing: 'A name, a date, a definition, a quotation, an opinion, a habit or one fact to remember. Drawings would only decorate it.',
};
const HANDS = {
  engraving: 'People, animals, plants, everyday objects, buildings or places, and something that happens among them. Someone could have stood there and watched it, and would understand it without any labels or numbers.',
  diagram: 'Things that must be counted, measured, named or moved exactly: a graph, geometry, a proof, a formula, letters or words, a circuit, atoms and molecules, cells and organs, forces, a map, or the inside of a mechanism whose parts have names.',
};
export async function sortOut(ctx: Ctx, i: IdeaRow, about = ''): Promise<Need> {
  if (!mightShow(i)) return { shows: '', hand: 'diagram', varies: false };
  const { shows, hand, varies } = await decide(ctx, 'sort', { idea: i.title, claim: i.claim, lesson: i.text.slice(0, 900), ...(about ? { asked_for: about } : {}) }, {
    shows: { instructions: 'What would a few simple line drawings of one scene, moving from one to the next, show about this idea that its words alone do not?', criteria: SHOWS },
    hand: { instructions: 'The idea is taught with a few pictures of one scene. Which kind of picture explains it best?', criteria: HANDS },
    varies: { instructions: 'Is there a cause in this idea that someone could turn up and down by hand and see the effect change at once?', criteria: { yes: 'A quantity such as speed, heat, price, angle, size, number or distance drives a result that can be drawn.', no: 'There is nothing to vary, or its effect could not be seen.' } },
  });
  const what = shows.choice in SHOWS && shows.choice !== 'nothing' ? (shows.choice as Shows) : '';
  // Something to play with needs a mechanism behind it, not only a number that could change.
  return { shows: what, hand: hand.choice === 'engraving' ? 'engraving' : 'diagram', varies: varies.choice === 'yes' && varies.confidence >= 0.6 && (what === 'mechanism' || what === 'process' || what === 'argument') };
}

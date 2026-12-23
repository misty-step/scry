/** What the row of a topic shows. */
import type { IdeaCard, TopicCard } from '../../shared/types';
import { seedOf } from '../grains/set';

/** Whether something is being written into it. For a moment after asking, nothing more than that is known. */
export const isMade = (t: Pick<TopicCard, 'making' | 'state'>) => !!t.making || t.state === 'making';

/**
 * Of a topic too large for its row, with room for one that says how many more there are: some of what was learned, and what comes next.
 * As much of it crumbles as of the whole topic, so it is a true picture. Chance chose which, once and for all, so it is the same row tomorrow.
 */
export function some<I extends Pick<IdeaCard, 'id' | 'memory'>>(ideas: I[], most: number): I[] {
  if (ideas.length <= most) return ideas;
  const room = most - 1, had = ideas.filter((i) => i.memory), next = ideas.filter((i) => !i.memory), known = Math.min(had.length, Math.max(Math.round(room * (2 / 3)), Math.round((room * had.length) / ideas.length)), next.length ? room - 1 : room);
  const lot = new Map(had.map((i) => [i, seedOf(i.id)])), chosen = new Set([...had.sort((a, b) => lot.get(a)! - lot.get(b)!).slice(0, known), ...next.slice(0, room - known)]);
  return ideas.filter((i) => chosen.has(i));
}

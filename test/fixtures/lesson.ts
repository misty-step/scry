/** What the stand-in models draw: the same lesson and the same plaything for every idea, good enough to look at. */
import { BOOK, LOCK, PENDULUM } from '../../src/server/lesson/example.ts';

type Body = { response_format?: { json_schema?: { name?: string } } };
export function chat(body: Body): unknown {
  const name = body.response_format?.json_schema?.name;
  if (name === 'steps') return { plan: LOCK.plan, steps: LOCK.steps };
  if (name === 'scenes') return { steps: BOOK.steps };
  if (name === 'repair') return { steps: [] };
  if (name === 'play') return { plan: 'A pendulum that leaves its path on a strip of paper.', code: PENDULUM };
  if (name === 'help') return {
    picture: 'Teeth of the key pushing the pins out of the way.', scene: 'A door lock cut open, with four pins on springs and a key.',
    says: ['You may be picturing the key as something that pushes the pins out of the way.', 'Any key would do that, and any key would open the door.', 'What counts is how far. Each cut has to stop exactly at the gap.', 'The right key lifts every pin to that one line, and then the cylinder turns.'],
  };
  if (name === 'help_draw') return { plan: LOCK.plan, drawings: [0, 2, 3, 4].map((n, i) => ({ draw: (i === 1 ? LOCK.steps[1]!.draw : '') + LOCK.steps[n]!.draw, gone: i === 1 ? ['name'] : i === 2 ? ['gapname'] : [] })) };
  return undefined;
}

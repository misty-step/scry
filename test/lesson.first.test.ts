import { afterAll, beforeAll, expect, test } from 'vitest';
import { world, type Person, type World } from './world.ts';

let w: World, you: Person;
beforeAll(async () => { w = await world(); you = await w.person(); }, 60_000);
afterAll(() => w.stop());

test('the first idea of a new topic is drawn before anyone comes to it', async () => {
  const { topic: id } = await you.call('add', { wish: 'why is the sky blue', start: true }); await w.settled(60_000);
  const first = (await you.call('topic', { id })).ideas[0]!;
  expect((await you.call('idea', { id: first.id })).lessons.map((l) => [l.body.kind, l.purpose])).toContainEqual(['steps', 'teach']);
}, 90_000);

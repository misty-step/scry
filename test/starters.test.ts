/** Every topic that ships with Scry, taken once by someone new. */
import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { askedSoon, doubtsAbout, unsaid } from '../src/server/make/check.ts';
import list from '../src/starters/index.ts';
import { world, type Person, type World } from './world.ts';

let w: World, you: Person;
beforeAll(async () => { w = await world(); you = await w.person(); });
afterAll(() => w.stop());
const count = async (sql: string, ...v: unknown[]) => (await w.db.prepare(sql).bind(...v).first<number>('n')) ?? 0;

describe.each(list.map((s) => [s.title, s] as const))('%s', (_, s) => {
  test('arrives whole, and has nothing made for it', async () => {
    const before = w.models.calls.length, { topic } = await you.call('start_with', { slug: s.slug }), t = await you.call('topic', { id: topic });
    expect(t.ideas.map((i) => i.title)).toEqual(s.ideas.map((i) => i.title)); expect(t).toMatchObject({ title: s.title, about: s.about, kind: s.kind });
    expect(await count('SELECT COUNT(*) n FROM question q JOIN idea i ON i.id=q.idea WHERE i.topic=?', topic)).toBe(s.ideas.reduce((n, i) => n + i.questions.length, 0));
    expect(await count('SELECT COUNT(*) n FROM lesson l JOIN idea i ON i.id=l.idea WHERE i.topic=?', topic)).toBe(s.ideas.reduce((n, i) => n + (i.lessons?.length ?? 0), 0));
    expect(await count('SELECT COUNT(*) n FROM link l JOIN idea i ON i.id=l.a WHERE i.topic=?', topic)).toBe(s.ideas.reduce((n, i) => n + new Set(i.needs).size + new Set(i.like).size, 0));
    await you.call('study', { topic, n: 5 }); await w.settled(); expect(w.models.calls.slice(before).map((c) => c.path).filter((p) => p !== '/v1/embeddings')).toEqual([]);
  });
  test('says that Scry made it, and shows its cover first', async () => {
    const { topic } = await you.call('start_with', { slug: s.slug }), t = await you.call('topic', { id: topic }), i = await you.call('idea', { id: t.ideas[0]!.id });
    expect([t.madeBy, i.madeBy, i.questions[0]!.madeBy]).toEqual(['scry', 'scry', 'scry']);
    const first = (await you.call('starters', {})).starters.find((x) => x.slug === s.slug)!.pictures; expect(first[0]!.title).toBe(s.cover ?? s.ideas[0]!.title); expect(first).toHaveLength(s.ideas.length);
  });
  test('can be thrown away and taken again', async () => {
    const { topic } = await you.call('start_with', { slug: s.slug }); await you.call('remove', { ids: [topic] });
    const again = await you.call('start_with', { slug: s.slug }); expect(again.topic).not.toBe(topic); expect((await you.call('topic', { id: again.topic })).ideas).toHaveLength(s.ideas.length);
  });
  test('has nothing in it that its own rules doubt, and every picture it names', () => {
    expect(s.ideas.flatMap((i) => i.questions.flatMap((q) => doubtsAbout({ prompt: q.prompt, answer: q.answer, parts: q.parts, rung: q.rung, body: q.body ?? { kind: 'recall', accept: [], long: q.rung >= 4 } }, i).map((d) => `${i.title}, “${q.prompt}”: ${d}`)))).toEqual([]);
    expect(s.ideas.flatMap((i) => (i.lessons ?? []).flatMap((l) => (l.kind === 'steps' ? unsaid(askedSoon(i.questions), i.title, l.steps).map((q) => `${i.title}: “${q.prompt}” asks for “${q.answer}”, which no drawn step says`) : [])))).toEqual([]);
    expect(s.pictures.flatMap((p, n) => ['ink', 'glow'].map((m) => `${n}.${m}`).filter((f) => !p.alt || !existsSync(new URL(`../src/web/public/starters/${s.slug}/${f}`, import.meta.url))))).toEqual([]);
    expect(s.ideas.filter((i) => i.picture && !s.pictures.some((p) => p.id === i.picture)).map((i) => i.title)).toEqual([]);
  });
});

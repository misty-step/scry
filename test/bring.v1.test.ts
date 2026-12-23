/** The first version's API over the new library. The tools people already use must not notice the difference. */
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { run } from '../scripts/takeover.mjs';
import { DAY, FOREVER, handedOver, LAPTOP, live, NOW, people, READER, type Known } from './fixtures/bring/live.ts';
import { world, type World } from './world.ts';

let w: World, k: Known, dir: string; const at = (name: string) => join(dir, name);
beforeAll(async () => {
  dir = mkdtempSync(join(homedir(), '.cache/tmp/scry-v1-')); const l = live(at('live.sqlite')); k = people(l); l.db.close(); copyFileSync(at('live.sqlite'), at('day.sqlite'));
  await run(at('day.sqlite'), { sql: at('day.sql') }); w = await world(); await handedOver(w, at('live.sqlite'), at('day.sql'));
}, 120_000);
afterAll(async () => { await w.stop(); rmSync(dir, { recursive: true, force: true }); });

/** One tool with one key. Says the status and what came back. */
const tool = (token: string) => async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any; headers: Headers }> => {
  const r = await fetch(new URL('/api/v1' + path, w.url), { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), text = await r.text(); return { status: r.status, headers: r.headers, body: r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
};

describe('a tool someone already uses', () => {
  test('a first card, from adding it to bringing it back', async () => {
    const p = await w.person(), call = tool((await p.agent()).token), get = async (path: string) => (await call('GET', path)).body;
    const made = await call('POST', '/items', { items: [{ question: 'Recite a Delphic maxim', answer: 'Know thyself', idea: 'Wisdom', exact: true, relatedTags: ['Greek'] }] }), [id] = made.body.ids; expect(made.status).toBe(201); expect(made.body).toEqual({ added: 1, ids: [id], status: 'in the library' });
    expect(made.headers.get('link')).toBe(`<${w.url}api/v2>; rel="successor-version"`);
    expect((await get(`/items/scry%23${id}`)).item).toMatchObject({ id, ref: `scry#${id}`, question: 'Recite a Delphic maxim', answer: 'Know thyself', exact: true, idea: 'Wisdom', created_by: 'agent:test agent', schedule: { new: true, state: 'new', due: 'due today' } });
    expect((await get('/items?q=delphic')).total).toBe(1); expect((await get('/ideas')).ideas[0]).toMatchObject({ title: 'Wisdom', items: 1, due: 1, level: 0, state: 'Queued', number: '1' });
    const due = await get('/due'); expect(due.current).toMatchObject({ id, question: 'Recite a Delphic maxim', new: true, exact: true, position: 1 }); expect(JSON.stringify(due)).not.toContain('Know thyself'); expect(due.session).toMatchObject({ total: 1, reviewed: 0, remaining: 1, done: false });

    const r = await call('POST', '/reviews', { item_id: id, answer: 'Know thyself' }); expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ review: { item_id: id, verdict: 'correct', judged_by: 'exact', practice: false }, expected: 'Know thyself', question: 'Recite a Delphic maxim', schedule: { new: false, reps: 1, due: 'due tomorrow' }, already_reviewed: false, next: null, session: { reviewed: 1, remaining: 0, done: true }, again: { item_id: id } });
    // Scry has thought of more ways to ask by now. The card is still the card.
    await w.settled(); expect((await get(`/items/${id}`)).item).toMatchObject({ question: 'Recite a Delphic maxim', exact: true });
    // Sent twice is one answer; again is practice, and moves nothing.
    const twice = await call('POST', '/reviews', { item_id: id, answer: 'something else' }); expect(twice.status).toBe(200); expect(twice.body).toMatchObject({ already_reviewed: true, review: { id: r.body.review.id, answer: 'Know thyself' } });
    const again = await call('POST', `/items/${id}/again`, { answer: 'Know no one' }); expect(again.body).toMatchObject({ review: { practice: true, verdict: 'incorrect' }, schedule: { due_at: r.body.schedule.due_at, reps: 1 } });
    expect((await get('/stats')).reviews.all).toEqual({ total: 1, correct: 1, almost: 0, incorrect: 0, practice: 1 }); expect((await get(`/history?item_id=${id}`)).events.some((e: { review_id: number }) => e.review_id === r.body.review.id)).toBe(true);
    expect((await call('GET', `/reviews/${r.body.review.id}`)).body.review.verdict).toBe('correct'); expect((await call('POST', `/reviews/${r.body.review.id}/explain`)).body).toMatchObject({ review_id: r.body.review.id, fallback: true });

    expect((await call('DELETE', `/items/${id}`)).body).toEqual({ removed: true, id, restorable_days: 30 }); expect((await get('/removed')).removed[0]).toMatchObject({ kind: 'card', id, title: 'Recite a Delphic maxim', detail: 'Wisdom' }); expect((await call('GET', `/items/${id}`)).status).toBe(404);
    expect((await call('POST', `/items/${id}/restore`)).body).toMatchObject({ restored: true, item: { id, schedule: { reps: 1 } } }); expect((await get('/stats')).library).toEqual({ items: 1, new: 0, due_today: 0, reviews_due_today: 0, ideas: 1 });
  });

  test('changing a card changes what is asked, and leaves what is known alone', async () => {
    const p = await w.person(), call = tool((await p.agent()).token), add = async (question: string, answer: string, idea: string) => (await call('POST', '/agent/cards', { question, answer, idea })).body.item.id as number;
    const one = await add('Why does ice float?', 'It is lighter', 'Water'), two = await add('What is steam?', 'Water as a gas', 'water'), three = await add('Capital of Peru?', 'Lima', 'Capitals'); expect((await call('GET', '/ideas')).body.ideas.map((i: { title: string; items: number }) => [i.title, i.items])).toEqual([['Water', 2], ['Capitals', 1]]);
    await call('POST', '/reviews', { item_id: one, answer: 'It is lighter' }); const before = (await call('GET', `/items/${one}`)).body.item.schedule;
    const changed = await call('PATCH', `/items/${one}`, { answer: 'Ice is less dense than water', idea: 'Capitals' }); expect(changed.body).toMatchObject({ saved: true, item: { question: 'Why does ice float?', answer: 'Ice is less dense than water', idea: 'Capitals', schedule: before } });
    const { topics } = await p.call('library', {}), held = await p.call('topic', { id: topics.find((t) => t.title === 'Capitals')!.id }); expect(JSON.stringify(held)).toContain('Ice is less dense than water');
    expect((await call('PATCH', `/items/${one}`, {})).status).toBe(422); expect((await call('PATCH', `/items/${one}`, { mood: 'low' })).body).toEqual({ error: 'Send a valid JSON object. Omit optional fields; null is not a value.' }); expect((await call('POST', '/items', { items: [{ question: ' ', answer: 'x', idea: 'y' }] })).body).toEqual({ error: 'A card needs a question.', field: 'question' });

    // Put off, put away, and back exactly as it was.
    const snoozed = await call('POST', '/triage', { ids: [two, three], snooze_days: 3 }); expect(snoozed.body).toEqual({ changed: 2, previous: [{ id: two, until: 0 }, { id: three, until: 0 }] }); expect((await call('GET', `/items/${two}`)).body.item).toMatchObject({ snoozed: true, archived: false, schedule: { due: 'in 3 days' } });
    const away = await call('POST', '/triage', { ids: [one, three], archive: true }); expect(away.body.previous[0]).toEqual({ id: one, until: 0 }); expect(away.body.previous[1].until).toBeGreaterThan(Date.now() / 1000); const q = (await call('GET', '/queue')).body; expect([q.due.total, q.snoozed.total, q.archived.total]).toEqual([0, 1, 2]); expect(q.archived.cards.every((c: { back: string }) => c.back === '')).toBe(true);
    await call('POST', '/triage', { restore: away.body.previous }); await call('POST', '/triage', { restore: snoozed.body.previous }); expect((await call('GET', `/items/${one}`)).body.item.schedule).toEqual(before); expect((await call('GET', '/queue')).body.snoozed.total).toBe(0);
    const topic = (await call('GET', '/ideas')).body.ideas.find((i: { title: string }) => i.title === 'Capitals').id; expect((await call('PATCH', `/ideas/${topic}`, { pinned: true })).body).toEqual({ saved: true, pinned: true }); expect((await call('GET', '/due')).body.current).toMatchObject({ idea: 'Capitals', pinned: true });
    expect((await call('DELETE', `/ideas/${topic}`)).body.removed).toBe(true); expect((await call('GET', '/items')).body.total).toBe(1); expect((await call('POST', `/ideas/${topic}/restore`)).body).toEqual({ restored: true, id: topic }); expect((await call('GET', '/items')).body.total).toBe(3);
  });
});

describe('the day after the first version handed over', () => {
  test('every number still means the same card, with the same dates', async () => {
    const call = tool(LAPTOP), get = async (path: string) => (await call('GET', path)).body, france = await get(`/items/${k.france}`);
    expect(france.item).toMatchObject({ question: 'Capital of France?', answer: 'Paris', idea: 'Capitals', idea_id: k.capitals, created_by: 'learner', schedule: { new: false, reps: 4, stability_days: expect.closeTo(30, 0), due_at: new Date((NOW + 20 * DAY + 17) * 1000).toISOString().replace('.000Z', 'Z') } });
    expect(france.reviews).toEqual({ total: 4, correct: 2, almost: 1, incorrect: 1, practice: 1 }); expect(france.history.at(-1)).toMatchObject({ answer: 'Lyon', reason: 'Lyon is its third city.', verdict: 'incorrect', item_id: k.france });
    const { ideas } = await get('/ideas'), of = (n: number) => ideas.find((i: { id: number }) => i.id === n); expect(of(k.asia!)).toMatchObject({ title: 'Asia', parent_id: k.capitals }); expect(of(k.water!)).toMatchObject({ pinned: true }); expect(of(k.gone!)).toBeUndefined();
    const ice = await get(`/items/${k.ice}`); expect(ice.item).toMatchObject({ source: 'https://example.test/ice', created_by: 'agent:laptop' }); expect(ice.resources.map((r: { title: string }) => r.title)).toEqual(expect.arrayContaining(['Remember it', 'Ice, slowly'])); expect((await get(`/ideas/${k.water}`)).related_ideas.map((r: { id: number }) => r.id).toSorted()).toEqual([k.capitals, k.tides].toSorted());
    expect((await get(`/items/${k.archived}`)).item).toMatchObject({ archived: true, schedule: { due: 'archived' } }); expect((await get(`/items/${k.snoozed}`)).item).toMatchObject({ snoozed: true }); expect((await call('GET', `/items/${k.deleted}`)).status).toBe(404);

    // The list they would have seen, in the old order, and nothing they had asked it to leave alone.
    const queue = await get('/queue'), ids = queue.due.cards.map((c: { id: number }) => c.id); expect(ids).toEqual(expect.arrayContaining([k.mongolia, k.japan, k.ocean, k.new])); expect(ids).not.toContain(k.moon); expect(ids).not.toContain(k.peru); expect(queue.snoozed.cards.map((c: { id: number }) => c.id).toSorted()).toEqual([k.snoozed, k.later].toSorted()); expect(queue.archived.cards[0]).toMatchObject({ id: k.archived, back: '' });
    // What it says happened goes on from the same place.
    const first = await get('/history?limit=5'); expect(first.events[0].sequence).toBe(1); expect(first.next_after).toBe(5); expect(new Set((await get(`/history?item_id=${k.france}`)).events.map((e: { kind: string }) => e.kind))).toEqual(new Set(['review']));
  });

  test('an answer sent before the change and again after it is one answer', async () => {
    const call = tool(LAPTOP), sent = { card_id: k.ice, rating: 'correct', response_text: 'Water expands as it freezes, so ice is less dense than the water around it.', notes: 'Hesitated', duration_ms: 4200, idempotency_key: 'once' };
    const replay = await call('POST', '/study/reviews', sent); expect(replay.status).toBe(200); expect(replay.body.review).toMatchObject({ card_id: k.ice, replayed: true, rating: 'correct', schedule: { reps: 3, stability_days: 4.5 } }); expect((await call('POST', '/study/reviews', { ...sent, rating: 'incorrect' })).status).toBe(409);

    const { cards } = (await call('GET', '/study/batch?limit=2')).body; expect(cards).toHaveLength(2); expect(cards[0]).toMatchObject({ voice: { spoken_prompt: cards[0].question } }); const calls = w.models.calls.length;
    const reviews = cards.map((c: { id: number }) => ({ card_id: c.id, grade: 'almost', response_text: 'something close', idempotency_key: `new-${c.id}` })), first = await call('POST', '/study/reviews/batch', { reviews }); expect(first.status).toBe(200); expect(first.body.reviews.map((r: { rating: string; replayed: boolean }) => [r.rating, r.replayed])).toEqual([['almost', false], ['almost', false]]);
    expect(w.models.calls.length).toBe(calls);                                                                 // the agent judged. Nothing was spent
    const second = await call('POST', '/study/reviews/batch', { reviews }); expect(second.body.reviews.map((r: { review_id: number }) => r.review_id)).toEqual(first.body.reviews.map((r: { review_id: number }) => r.review_id)); expect(second.body.reviews.every((r: { replayed: boolean }) => r.replayed)).toBe(true); expect(second.body.reviews[0].schedule).toEqual(first.body.reviews[0].schedule);
    const { item, reviews: tally } = (await call('GET', `/items/${cards[0].id}`)).body; expect(item.schedule.due).not.toBe('due today'); expect(tally.almost).toBeGreaterThan(0); expect((await call('POST', '/study/reviews', { card_id: k.france, rating: 'good' })).status).toBe(409);
  });

  test('says no the way it always did', async () => {
    const reads = tool(READER), ada = tool(LAPTOP); expect((await reads('GET', '/items')).status).toBe(200); expect(await reads('DELETE', `/items/${k.france}`)).toMatchObject({ status: 403, body: { error: 'This API key does not allow that action.' } }); expect(await reads('GET', '/due')).toMatchObject({ status: 403, body: { error: 'This key is read-only.' } });
    expect(await tool('')('GET', '/stats')).toMatchObject({ status: 401, body: { error: 'Sign in or provide a valid API key.' } }); expect(await tool('scry_nobody')('GET', '/due')).toMatchObject({ status: 401, body: { error: 'Please sign in.' } }); expect(await ada('GET', '/items/99999')).toMatchObject({ status: 404, body: { error: "That isn't in your library." } });
    expect((await ada('GET', '/items?limit=x')).body).toEqual({ error: 'Check the card filters.' }); expect((await ada('GET', '/history?limit=900')).status).toBe(400); expect((await ada('GET', '/export?format=xml')).status).toBe(400); expect((await ada('GET', '/plan')).status).toBe(404); expect((await ada('GET', '/plan')).headers.get('link')).toContain('/api/v2');
    // Somebody whose plan has ended can still count what they have and take it with them.
    const ben = await w.person('ben@example.test'), get = async (path: string) => { const r = await ben.raw('/api/v1' + path); return { status: r.status, text: await r.text() }; }; expect((await get('/items')).status).toBe(402); expect(JSON.parse((await get('/stats')).text)).toMatchObject({ library: { items: 2 }, plan: { access: false, status: 'ended' } }); expect((await get('/export?format=csv')).text).toContain('"Two by two?"');
  });

  test('the export has what it had, and says where the whole of it is', async () => {
    const { body } = await tool(LAPTOP)('GET', '/export'), t = body.tables, france = t.items.find((i: { id: number }) => i.id === k.france); expect(body).toMatchObject({ email: 'ada@example.test', complete: `${w.url}api/v2/export.zip` });
    expect(france).toMatchObject({ idea_id: k.capitals, prompt: 'Capital of France?', answer: 'Paris', reps: 4, due_at: NOW + 20 * DAY + 17 }); expect(t.items.find((i: { id: number }) => i.id === k.archived).snoozed_until).toBe(FOREVER); expect(t.reviews.filter((r: { item_id: number }) => r.item_id === k.france)).toHaveLength(5);
    expect(t.item_tags).toEqual(expect.arrayContaining([{ item_id: k.ice, tag: 'physics' }])); expect(t.interactions[0].sequence).toBe(1); expect(JSON.stringify(t.agent_tokens)).not.toContain('hash'); expect((await tool(LAPTOP)('GET', '/export?format=md')).body).toContain('## Capitals\n\nCapital of France?\n\nParis');
  });
});

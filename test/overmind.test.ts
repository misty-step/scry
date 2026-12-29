import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { render, review } from '../scripts/overmind/brief.ts';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sunday from '../scripts/overmind/sunday.json';
import { Curriculum } from '../src/shared/overmind.ts';
import { world, type World } from './world.ts';

const week = Curriculum.parse({ sunday: sunday.sunday, topics: sunday.topics });
let w: World;
beforeAll(async () => { w = await world({ OPENROUTER_API_KEY: '' }); });
afterAll(async () => w?.stop());

test('private, transactional, owner-scoped curriculum with a real question, revision and undo', async () => {
  const p = await w.person(), agent = await p.agent(), other = await w.person();
  const first = await agent.call('sync_overmind', week);
  expect(first.topics.map(t => t.state)).toEqual(['queued', 'queued', 'queued']);
  expect(first.cards).toHaveLength(8);
  expect(first.cards.every(c => c.status === 'created')).toBe(true);
  const replay = await agent.call('sync_overmind', week);
  expect(replay.did).toBeNull();
  expect(replay.cards.map(c => c.idea)).toEqual(first.cards.map(c => c.idea));
  expect(replay.cards.every(c => c.status === 'unchanged')).toBe(true);
  const topic = first.topics[0]!.topic, id = first.cards[0]!.idea, card = week.topics[0]!.cards[0]!;
  await expect(other.call('idea', { id })).rejects.toMatchObject({ code: 'not_found' });
  expect((await other.call('sync_overmind', week)).cards[0]!.idea).not.toBe(id);
  for (const [n, t] of first.topics.entries()) {
    const material = await p.call('topic', { id: t.topic });
    expect(material.ideas).toHaveLength(week.topics[n]!.cards.length);
    expect(material.cites).toHaveLength(material.ideas.length);
    expect(material.sources).toHaveLength(material.ideas.length);
  }
  const before = await p.call('idea', { id });
  expect(before.text).toContain(card.framing!.before);
  expect(before.text).toContain(card.framing!.after);
  expect(before.text).toContain(card.example);
  expect(before.text).toContain(card.counterfactual);
  expect(before.cites[0]!.source.title).toBe(card.source);
  expect(before.questions).toMatchObject([{ prompt: card.prompt, answer: card.answer, body: { kind: 'recall' } }]);
  expect(w.models.calls).toHaveLength(0);

  await p.call('set_topic', { id: topic, state: 'learning' });
  expect((await p.call('study', { topic, n: 1 })).steps[0]).toMatchObject({ do: 'learn', idea: { id } });
  await p.call('learned', { idea: id });
  const [ask] = (await agent.call('study', { topic, n: 1 })).steps;
  expect(ask).toMatchObject({ do: 'ask', question: { prompt: card.prompt } });
  const revised = structuredClone(week);
  revised.sunday = '2027-01-10';
  revised.topics[0]!.title = 'Commissioning work';
  Object.assign(revised.topics[0]!.cards[0]!, { title: 'Protect the invariant', answer: 'Preserve the idea ID and compare its history on replay.', source: 'Scry 1ad3227 · learning.sql' });
  await expect(agent.call('sync_overmind', revised)).rejects.toMatchObject({ code: 'clash' });
  expect((await p.call('topic', { id: topic })).title).toBe(week.topics[0]!.title);
  await p.call('answer', { question: before.questions[0]!.id, reply: { text: card.answer, how: 'typed' }, took: 5000 });
  await w.settled();
  const studied = await p.call('idea', { id });
  expect(studied.questions).toHaveLength(1);
  expect(studied.memory).toBeTruthy();
  const updated = await agent.call('sync_overmind', revised);
  expect(updated.cards[0]).toMatchObject({ idea: id, status: 'updated', introduced: week.sunday });
  expect(updated.topics[0]).toMatchObject({ topic, state: 'learning', status: 'updated' });
  const after = await p.call('idea', { id });
  expect(after.memory).toEqual(studied.memory);
  expect(after.answers).toEqual(studied.answers);
  expect(after.questions).toMatchObject([{ id: before.questions[0]!.id, answer: revised.topics[0]!.cards[0]!.answer }]);
  expect(after.cites[0]!.source.title).toBe(revised.topics[0]!.cards[0]!.source);
  expect((await agent.call('sync_overmind', revised)).did).toBeNull();
  await p.call('undo', { event: updated.did!.event });
  expect((await p.call('idea', { id })).questions).toEqual(studied.questions);
  expect((await p.call('topic', { id: topic })).title).toBe(week.topics[0]!.title);
});

test('reject bad batches before writing any row or echoing rejected text', async () => {
  const p = await w.person(), read = await p.agent(false);
  expect((await fetch(w.url + 'api/v2/sync_overmind', { method: 'POST', body: '{}' })).status).toBe(401);
  await expect(read.call('sync_overmind', week)).rejects.toMatchObject({ code: 'read_only' });
  for (const patch of [
    { key: 'protected-behavior' }, { example: '' }, { answer: 'r-90' }, { title: 'BRANDT' },
    { claim: 'Bearer authentication is required.' }, { source: 'Uncited claim' },
    { prompt: 'Enter the password:' }, { raw: 'unreviewed prose' }, { 'unexpected field': true },
  ]) {
    const bad = structuredClone(week);
    Object.assign(bad.topics.at(-1)!.cards[0]!, patch);
    const r = await p.raw('api/v2/sync_overmind', { method: 'POST', body: JSON.stringify(bad) });
    expect(r.status).toBe(400);
    const response = await r.text();
    for (const value of Object.values(patch)) {
      if (typeof value === 'string' && value) expect(response).not.toContain(value);
    }
    expect(response).not.toContain('unexpected field');
  }
  expect(await w.db.prepare('SELECT count(*) n FROM topic WHERE owner=?').bind(p.id).first('n')).toBe(0);
});

test('the weekly CLI writes a private brief from the receipt and replays it exactly', async () => {
  const p = await w.person(), agent = await p.agent();
  const dir = mkdtempSync(join(tmpdir(), 'scry-sunday-'));
  const run = async (out: string) => {
    const path = join(dir, out + '.html');
    const { stdout } = await promisify(execFile)(process.execPath,
      ['scripts/overmind-curriculum.mjs', 'sync', 'scripts/overmind/sunday.json', path],
      { env: { SCRY_URL: w.url, SCRY_TOKEN: agent.token } });
    expect(statSync(path).mode & 0o777).toBe(0o600);
    return { receipt: JSON.parse(stdout), html: readFileSync(path, 'utf8') };
  };
  const first = await run('first'), again = await run('second');
  expect(first.receipt.did.event).toBeGreaterThan(0);
  expect(again.receipt.did).toBeNull();
  expect(again.html).toEqual(first.html);
  expect(first.html).toContain('8 cards');
  expect(first.html).not.toContain(agent.token);
  expect(first.html).not.toMatch(/<(script|iframe)\b/i);
  expect(w.models.calls).toHaveLength(0);
});

test('receipt limits the list to this Sunday, while framing stays paired and escaped', () => {
  const week = structuredClone(sunday);
  week.wins[0]!.result = '<script>untrusted & "quoted"</script>';
  const html = render(review(week), new Set(['atomic-switch']));
  expect(html).toContain('&lt;script&gt;untrusted &amp; &quot;quoted&quot;&lt;/script&gt;');
  expect(html).toContain('<summary>Atomic symlink hot-swap</summary>');
  expect(html).not.toContain('<summary>Protocol invariants</summary>');
  expect(html).toContain('Yes execute all, both scry options');
  expect(() => review({ ...sunday, wins: [] })).toThrow();
  week.wins[1]!.framing = 'Enter the API key:';
  expect(() => review(week)).toThrow(/wins.1.framing/);
  expect(() => review({ ...sunday, topics: sunday.topics.slice(1) })).toThrow();
});

test('a later Sunday can append a new card without duplicating or moving prior ones', async () => {
  const p = await w.person(), topic = week.topics[1]!;
  const earlier = await p.call('sync_overmind', { ...week, topics: [{ ...topic, cards: topic.cards.slice(0, 2) }] });
  const next = { sunday: '2027-01-10', topics: [topic] };
  const after = await p.call('sync_overmind', next);
  expect(after.cards.map(c => c.status)).toEqual(['unchanged', 'unchanged', 'created', 'created']);
  expect(after.cards.map(c => c.introduced)).toEqual([week.sunday, week.sunday, next.sunday, next.sunday]);
  expect((await p.call('topic', { id: earlier.topics[0]!.topic })).ideas.map(i => i.id)).toEqual(after.cards.map(c => c.idea));
  await p.call('archive', { ids: [after.cards[2]!.idea] });
  await expect(p.call('sync_overmind', next)).rejects.toMatchObject({ code: 'clash' });
});

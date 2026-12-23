import type { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Brought } from '../src/shared/bring.ts';
import { invented, readwise, type Readwise } from './fixtures/bring/readwise.ts';
import { world, type Person, type World } from './world.ts';

/** The runtime itself, so that a minute can pass when the test says so. */
let mf: Miniflare; vi.mock('../scripts/host.mjs', async (original) => { const m = await original<typeof import('../scripts/host.mjs')>(); return { ...m, host: async (o: Parameters<typeof m.host>[0]) => { const h = await m.host(o); mf = h.mf as Miniflare; return h; } }; });
let w: World, rw: Readwise; beforeAll(async () => { rw = await readwise(invented()); w = await world({ READWISE_API: rw.url }); }, 60_000); afterAll(async () => { await w.stop(); await rw.stop(); });
const done = async (p: Person, job: string): Promise<Brought> => { await w.settled(30_000); return p.call('receipt', { job }); };
const say = (r: Brought) => Object.fromEntries(r.brought.map((b) => [b.say, b.n])), titles = async (p: Person) => (await p.call('highlights', {})).sources.map((s) => [s.title, s.count, s.fresh]);
const tick = async () => { await (await mf.getWorker()).scheduled({ cron: '* * * * *' }); await w.settled(30_000); };

describe('Readwise', () => {
  it('connects, fetches everything page by page, and shows the newest reading first', async () => {
    const p = await w.person(), { job } = await p.call('connect_readwise', { token: rw.token }), r = await done(p, job); expect(r).toMatchObject({ state: 'done', error: '' }); expect(say(r)).toEqual({ 'new highlights': 5, 'books and articles with something new in them': 3 });
    expect(await titles(p)).toEqual([['Why bridges hum', 1, 1], ['The Tide Book', 3, 3], ['Lamps', 1, 1]]);
    const shelf = await p.call('highlights', {}); expect(shelf.readwise).toMatchObject({ connected: true, needsToken: false, job: null }); expect(Date.now() - shelf.readwise.syncedAt).toBeLessThan(60_000);
    const one = await p.call('highlights', { source: shelf.sources[1]!.id }); expect(one.sources[0]!.highlights!.map((h) => [h.text.slice(0, 20), h.note])).toEqual([['The highest water in', ''], ['A wall built from a ', 'why records beat instinct'], ['Nobody drowned who h', '']]);
    // The token is sealed, and nothing that leaves Scry holds it.
    const held = await w.db.prepare('SELECT sealed, cursor FROM readwise_connections WHERE user_id=?').bind(p.id).first<{ sealed: string; cursor: string }>(); expect(held!.sealed).not.toContain(rw.token); expect(Date.parse(held!.cursor)).toBeGreaterThan(0); expect(JSON.stringify(shelf)).not.toContain(rw.token);
  });
  it('asks only for what is new the next time, and keeps up with changes', async () => {
    const p = await w.person(); await done(p, (await p.call('connect_readwise', { token: rw.token })).job); const at = new Date(Date.now() + 5000).toISOString(); rw.asked.length = 0;
    rw.books[1]!.highlights.push({ id: 7, text: 'Steel cables are wrapped so that they shed no two eddies at once.', updated: at }); rw.books[0]!.highlights[2]!.is_deleted = true; rw.books[0]!.highlights[2]!.updated = at; rw.books[2]!.highlights[0]!.text = 'Trim the wick square, or a corner will smoke.'; rw.books[2]!.highlights[0]!.updated = at;
    const r = await done(p, (await p.call('sync_readwise', {})).job); expect(say(r)['new highlight']).toBe(1); expect(rw.asked[0]).toMatch(/^v2\/export\/\?updatedAfter=20/);
    expect((await titles(p)).toSorted()).toEqual([['Lamps', 1, 1], ['The Tide Book', 2, 2], ['Why bridges hum', 2, 2]]);
    expect((await w.db.prepare("SELECT text FROM source WHERE owner=? AND title='Lamps'").bind(p.id).first<string>('text'))).toBe('Trim the wick square, or a corner will smoke.');
  });
  it('refuses a wrong token, and says so when a good one stops working', async () => {
    const p = await w.person(); await expect(p.call('connect_readwise', { token: 'not-the-right-one' })).rejects.toMatchObject({ code: 'bad_input', message: 'Readwise did not accept that token.' }); await expect(p.call('sync_readwise', {})).rejects.toMatchObject({ message: 'Readwise is not connected.' });
    await done(p, (await p.call('connect_readwise', { token: rw.token })).job); rw.next.push({ status: 401 }); const r = await done(p, (await p.call('sync_readwise', {})).job);
    expect(r).toMatchObject({ state: 'failed', error: 'Readwise no longer accepts the token Scry had. Connect it again with a new one.' }); expect((await p.call('highlights', {})).readwise).toMatchObject({ connected: false, needsToken: true }); expect((await titles(p)).length).toBe(3);
  });
  it('waits when it is asked to, then goes on where it was', async () => {
    const p = await w.person(); rw.next.push({ status: 204 }, { status: 429, after: '0' }); const { job } = await p.call('connect_readwise', { token: rw.token }); await w.settled();
    expect(await p.call('receipt', { job })).toMatchObject({ state: 'waiting', doing: 'Readwise asks for a short wait' }); expect((await p.call('highlights', {})).readwise.job).toBe(job);
    await tick(); expect(await p.call('receipt', { job })).toMatchObject({ state: 'done' }); expect((await titles(p)).length).toBe(3);
  });
  it('never takes in an answer that holds the token, or one it cannot read', async () => {
    const p = await w.person(); rw.next.push({ status: 204 }, { body: JSON.stringify({ nextPageCursor: null, results: [{ user_book_id: 9, title: rw.token, highlights: [{ id: 9, text: 'x' }] }] }) });
    const { job } = await p.call('connect_readwise', { token: rw.token }); for (let i = 0; i < 40 && (await p.call('receipt', { job })).state !== 'done' && (await p.call('receipt', { job })).state !== 'failed'; i++) await new Promise((r) => setTimeout(r, 250));
    expect(JSON.stringify((await w.db.prepare('SELECT title FROM source WHERE owner=?').bind(p.id).all()).results)).not.toContain(rw.token);
  }, 20_000);
  it('looks again by itself after a day, and leaves no trace when there is nothing new', async () => {
    const p = await w.person(); await done(p, (await p.call('connect_readwise', { token: rw.token })).job); await w.db.prepare('UPDATE readwise_connections SET synced_at=? WHERE user_id=?').bind('2026-01-01T00:00:00.000Z', p.id).run(); await w.db.prepare('UPDATE brought SET created_at=0 WHERE owner=?').bind(p.id).run();
    await tick(); expect(await w.db.prepare("SELECT COUNT(*) n FROM brought WHERE owner=? AND kind='readwise'").bind(p.id).first('n')).toBe(1); expect((await p.call('highlights', {})).readwise.syncedAt).toBeGreaterThan(Date.now() - 60_000);
  });
  it('stops when told to, and leaves what is here', async () => { const p = await w.person(); await done(p, (await p.call('connect_readwise', { token: rw.token })).job); await p.call('disconnect_readwise', {}); expect((await p.call('highlights', {})).readwise.connected).toBe(false); expect((await titles(p)).length).toBe(3); });
});

describe('learning from what was marked', () => {
  it('makes a topic whose ideas quote the highlights, and adds only what is new the second time', async () => {
    const p = await w.person(); await done(p, (await p.call('connect_readwise', { token: rw.token })).job); const { sources } = await p.call('highlights', {}), book = sources.find((s) => s.title === 'The Tide Book')!;
    const { topic } = await p.call('learn_highlights', { source: book.id, start: true }); await w.settled(60_000);
    const cites = (await w.db.prepare('SELECT c.quote, s.title, s.author, i.title idea FROM cite c JOIN source s ON s.id=c.source JOIN idea i ON i.id=c.idea WHERE i.topic=?').bind(topic).all<{ quote: string; title: string; author: string }>()).results;
    expect(cites.length).toBeGreaterThan(0); for (const c of cites) { expect(c).toMatchObject({ title: 'The Tide Book', author: 'Ondine Farrow' }); expect(invented()[0]!.highlights.some((h) => h.text.includes(c.quote))).toBe(true); }
    expect((await p.call('highlights', {})).sources.find((s) => s.id === book.id)).toMatchObject({ topic, fresh: 0 }); expect(await p.call('learn_highlights', { source: book.id })).toEqual({ topic });
    expect(await w.db.prepare("SELECT COUNT(*) n FROM job WHERE topic=? AND kind='outline'").bind(topic).first('n')).toBe(1);
  }, 90_000);
});

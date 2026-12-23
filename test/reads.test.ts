import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

/** A browser's shelf, as far as it is used here. */
class Shelf { all = new Map<string, Response>(); async match(k: string) { return this.all.get(k)?.clone(); } async put(k: string, r: Response) { this.all.delete(k); this.all.set(k, r); } async delete(k: string | { url: string }) { return this.all.delete(typeof k === 'string' ? k : k.url); } async keys() { return [...this.all.keys()].map((url) => ({ url })); } }
let shelf: Shelf, answer: () => Promise<Response>, script = 'https://scry.test/assets/index-AAAA.js';
const store = new Map<string, string>(), as = (email: string) => store.set('scry.me', JSON.stringify({ email })), json = (v: unknown, status = 200) => async () => Response.json(v, { status }), nobody = async () => { throw new TypeError('Failed to fetch'); };
const page = { querySelector: (what: string) => (what === 'base' ? null : { src: script }), addEventListener: () => {}, hidden: false, baseURI: 'https://scry.test/' };
async function fresh() { vi.resetModules(); return import('../src/web/lib/reads'); }
const settle = () => vi.advanceTimersByTimeAsync(1300);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); shelf = new Shelf(); script = 'https://scry.test/assets/index-AAAA.js'; store.clear(); as('ada@example.test');
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null }); vi.stubGlobal('caches', { open: async () => shelf }); vi.stubGlobal('window', { caches: true }); vi.stubGlobal('document', page); vi.stubGlobal('location', { href: 'https://scry.test/', origin: 'https://scry.test', pathname: '/' }); vi.stubGlobal('navigator', { onLine: false }); vi.stubGlobal('fetch', () => answer());
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('what was read stays on the device', () => {
  const old = { topics: [{ id: 't_1' }] }, now = { topics: [{ id: 't_2' }] }, brief = { brief: true };
  test('without a connection it is given again, and what was never read says why it is not there', async () => {
    const { read } = await fresh(); answer = json(old); await read('library', brief); await settle(); answer = nobody;
    expect(await read('library', brief)).toEqual(old);
    await expect(read('topic', { id: 't_9' })).rejects.toMatchObject({ code: 'offline', message: 'You are offline.' });
  });
  test('it is shown first, and what the server says comes after', async () => {
    const { read } = await fresh(); answer = json(old); await read('library', brief); await settle();
    const shown: unknown[] = []; answer = async () => { await vi.advanceTimersByTimeAsync(50); return Response.json(now); };
    expect(await read('library', brief, { before: (k) => shown.push(k) })).toEqual(now); expect(shown).toEqual([old]);
  });
  test('nobody else on this device sees it, and neither does another version of the app', async () => {
    const { read } = await fresh(); answer = json(old); await read('library', brief); await settle(); answer = nobody;
    as('eve@example.test'); await expect(read('library', brief)).rejects.toMatchObject({ code: 'offline' });
    as('ada@example.test'); script = 'https://scry.test/assets/index-BBBB.js'; await expect(read('library', brief)).rejects.toMatchObject({ code: 'offline' });
  });
  test('signing out before it is written leaves nothing behind', async () => {
    const { read, forgetReads } = await fresh(); answer = json(old); await read('library', brief); store.clear(); forgetReads(); await settle(); expect(shelf.all.size).toBe(0);
    as('ada@example.test'); await read('library', brief); store.clear(); await settle(); expect(shelf.all.size).toBe(0);
  });
  test('something removed elsewhere is taken off the shelf', async () => {
    const { read } = await fresh(); answer = json({ id: 't_1' }); await read('topic', { id: 't_1' }); await settle(); expect(shelf.all.size).toBe(1);
    answer = json({ error: { code: 'not_found', message: 'That topic is not here.', fix: '' } }, 404); let gone = 0; await expect(read('topic', { id: 't_1' }, { gone: () => gone++ })).rejects.toMatchObject({ status: 404 }); await settle(); expect([gone, shelf.all.size]).toEqual([1, 0]);
  });
  test('what an older version kept is cleared away with the first new page', async () => {
    const { read } = await fresh(); answer = json(old); await read('library', brief); await settle(); script = 'https://scry.test/assets/index-BBBB.js';
    const next = await fresh(); await next.read('library', brief); await settle(); expect([...shelf.all.keys()].map((k) => k.includes('BBBB'))).toEqual([true]);
  });
});

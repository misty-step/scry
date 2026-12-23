/** The service worker, run against a small stand-in for the browser: what another app gives is kept once, and a version of the app is told by its files. */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';

const HOME = 'https://home.example.test/scry/';
function worker(web: (url: string) => Response) {
  const shelves = new Map<string, Map<string, Response>>(), puts: string[] = [], on: Record<string, (e: unknown) => void> = {};
  const key = (r: string | { url: string }) => (typeof r === 'string' ? r : r.url);
  const shelf = (name: string) => { const m = shelves.get(name) ?? new Map<string, Response>(); shelves.set(name, m); return { match: async (r: string | { url: string }) => m.get(key(r))?.clone(), put: async (r: string | { url: string }, v: Response) => { puts.push(`${name} ${key(r)}`); m.set(key(r), v); }, delete: async (r: string | { url: string }) => m.delete(key(r)), keys: async () => [...m.keys()].map((url) => ({ url })) }; };
  const caches = { open: async (name: string) => shelf(name), match: async (r: string, { cacheName }: { cacheName: string }) => shelf(cacheName).match(r) };
  const self = { registration: { scope: HOME }, addEventListener: (what: string, f: (e: unknown) => void) => { on[what] = f; }, skipWaiting: () => {}, clients: {}, Notification: {} };
  runInNewContext(readFileSync(new URL('../src/web/public/sw.js', import.meta.url), 'utf8'), { self, caches, fetch: async (r: string | { url: string }) => web(key(r)), Response, URL, File, FormData, Promise, Set, setTimeout, encodeURIComponent, String });
  const wait = async (what: string, e: object) => { const waits: Promise<unknown>[] = []; let answer: Promise<Response> | undefined; on[what]!({ ...e, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Response>) => { answer = p; } }); const r = await answer; await Promise.all(waits); return r; };
  return { shelves, puts, wait };
}
/** What the browser sends when Scry is chosen in a share sheet. */
const shared = (fields: Record<string, string | File[]>) => { const form = new FormData(); for (const [k, v] of Object.entries(fields)) for (const x of typeof v === 'string' ? [v] : v) form.append(k, x); return { request: { method: 'POST', url: HOME + 'share', formData: async () => form } }; };

test('what another app gives waits for the page that opens', async () => {
  const w = worker(() => new Response('')), given = async (fields: Record<string, string | File[]>) => { const r = await w.wait('fetch', shared(fields)), on = w.shelves.get('scry-given')!; expect([r!.status, r!.headers.get('location')]).toEqual([303, HOME + 'library?add']); return { words: await on.get(HOME + 'given/words')?.text(), files: [...on.keys()].filter((k) => /\d$/.test(k)).map((k) => decodeURIComponent(on.get(k)!.headers.get('x-name')!)) }; };
  expect(await given({ title: 'Tide', text: 'Tide', url: 'https://example.org/tide' })).toEqual({ words: 'Tide\nhttps://example.org/tide', files: [] });
  expect(await given({ text: 'See https://example.org/tide', url: 'https://example.org/tide' })).toEqual({ words: 'See https://example.org/tide', files: [] });
  expect(await given({ title: 'Montessori' })).toEqual({ words: 'Montessori', files: [] });
  // What was given before and never taken is gone, and the name of a photograph is not something to say.
  expect(await given({ title: 'IMG_1.jpg', files: [new File(['a'], '漢字 1.jpg', { type: 'image/jpeg' }), new File([], 'empty.txt')] })).toEqual({ words: undefined, files: ['漢字 1.jpg'] });
});

test('a page that differs only in its word is the same version of the app', async () => {
  let files = 'a-12345678', n = 0; const page = () => new Response(`<head><script nonce="${++n}" type="module" src="./assets/${files}.js"></script>`, { headers: { 'content-type': 'text/html' } });
  const w = worker((url) => (url.endsWith('.js') ? new Response('1', { headers: { 'content-type': 'text/javascript' } }) : page())), open = () => w.wait('fetch', { request: { method: 'GET', mode: 'navigate', url: HOME } }), kept = () => w.puts.filter((p) => p === `scry-page ${HOME}`).length;
  await open(); expect(kept()).toBe(1); await open(); expect(kept()).toBe(1);
  files = 'b-12345678'; await open(); expect(kept()).toBe(2); expect(await w.shelves.get('scry-page')!.get(HOME)!.clone().text()).toContain('b-12345678');
});

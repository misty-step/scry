/** A stand-in for Readwise with invented books, and the ways the real one misbehaves. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeMark { id: number; text: string; note?: string; location?: number; highlighted_at?: string; is_deleted?: boolean; is_discard?: boolean; updated: string }
export interface FakeBook { user_book_id: number; title: string; author: string; category?: string; source_url?: string; highlights: FakeMark[] }
export interface Readwise { url: string; token: string; books: FakeBook[]; /** Every request it was sent, path and query. */ asked: string[]; /** Answer the next requests like this instead. */ next: ({ status: number; after?: string } | { body: string })[]; page: number; stop(): Promise<void> }

export async function readwise(books: FakeBook[], port = 0): Promise<Readwise> {
  const self: Readwise = { url: '', token: 'rw_' + 'a1'.repeat(20), books, asked: [], next: [], page: 2, stop: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) };
  const server = createServer((req, res) => {
    const u = new URL(req.url!, 'http://x'); self.asked.push(u.pathname.replace('/api/', '') + u.search); const odd = self.next.shift();
    if (odd) { if ('status' in odd) { res.writeHead(odd.status, odd.after === undefined ? {} : { 'retry-after': odd.after }).end(); } else res.writeHead(200, { 'content-type': 'application/json' }).end(odd.body); return; }
    if (req.headers.authorization !== `Token ${self.token}`) { res.writeHead(401).end(); return; }
    if (u.pathname === '/api/v2/auth/') { res.writeHead(204).end(); return; }
    if (u.pathname !== '/api/v2/export/') { res.writeHead(404).end(); return; }
    const since = u.searchParams.get('updatedAfter') ?? '', from = Number(u.searchParams.get('pageCursor') ?? 0), all = self.books.map((b) => ({ category: 'books', source_url: null, readwise_url: `https://readwise.io/bookreview/${b.user_book_id}`, is_deleted: false, ...b, highlights: b.highlights.filter((h) => !since || h.updated > since).map((h) => ({ note: '', location: h.id, highlighted_at: h.updated, created_at: h.updated, is_deleted: false, is_discard: false, ...h })) })).filter((b) => b.highlights.length), some = all.slice(from, from + self.page);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ count: all.length, nextPageCursor: from + self.page < all.length ? from + self.page : null, results: some }));
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r)); self.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/`; return self;
}

/** Books nobody has written. */
export const invented = (): FakeBook[] => [
  { user_book_id: 101, title: 'The Tide Book', author: 'Ondine Farrow', highlights: [
    { id: 1, location: 40, text: 'A wall built from a guess fails on the day it is needed; a wall built from forty years of measurements fails on a day you already know.', note: 'why records beat instinct', updated: '2026-11-02T09:00:00Z' },
    { id: 2, location: 12, text: 'The highest water in Marrow Bay comes two days after the full moon, not on the night itself.', updated: '2026-11-01T09:00:00Z' },
    { id: 3, location: 77, text: 'Nobody drowned who had read the book.', updated: '2026-11-03T09:00:00Z' }] },
  { user_book_id: 102, title: 'Why bridges hum', author: 'P. Okoro', category: 'articles', source_url: 'https://example.org/bridges', highlights: [{ id: 4, text: 'A bridge hums when the wind sheds eddies from its deck at a steady rate.', updated: '2026-12-01T09:00:00Z' }] },
  { user_book_id: 103, title: 'Lamps', author: '', highlights: [{ id: 5, text: 'Trim the wick square, or one corner will smoke.', updated: '2026-10-01T09:00:00Z' }, { id: 6, text: 'thrown away', is_discard: true, updated: '2026-10-01T09:00:00Z' }] },
];

/** What the page says about something brought in, and how it sends it, in a browser made of a few lines. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nameIn, nameOf, type Brought, type Came } from '../src/shared/bring.ts';

const page = new EventTarget(), wire: { sends: { method: string; url: string; size: number }[]; answer: (url: string, n: number) => { status: number; body: unknown } | 'lost' } = { sends: [], answer: () => ({ status: 200, body: {} }) };
/** A request that ends the way `wire.answer` says. */
class Request {
  upload: { onprogress?: (e: { loaded: number }) => void } = {}; responseType = ''; status = 0; response: unknown; onload?: () => void; onerror?: () => void; onabort?: () => void; onloadend?: () => void; private method = ''; private url = '';
  open(method: string, url: string) { this.method = method; this.url = url; } setRequestHeader() {} abort() { this.onabort?.(); this.onloadend?.(); }
  send(body: Blob) { wire.sends.push({ method: this.method, url: this.url, size: body.size }); setTimeout(() => { const a = wire.answer(this.url, wire.sends.length); if (a === 'lost') this.onerror?.(); else { this.upload.onprogress?.({ loaded: body.size }); this.status = a.status; this.response = a.body; this.onload?.(); } this.onloadend?.(); }); }
}
Object.assign(globalThis, {
  window: globalThis, location: { origin: 'http://scry.test', pathname: '/bring', search: '' }, XMLHttpRequest: Request, addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page),
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, document: Object.assign(new EventTarget(), { hidden: false, querySelector: () => null }),
});
const { arrived, headline, howLong } = await import('../src/web/bring/words.ts'), { pasted, sent, sorted } = await import('../src/web/bring/files.ts');

const DAY = 86_400_000, AT = Date.UTC(2026, 11, 22);
const receipt = (over: Partial<Brought>, counts: Partial<Record<Came, number>> = {}): Brought => ({ id: 'j', state: 'done', doing: '', error: '', topics: [], name: 'collection-2026-12-22.colpkg', kind: 'anki', at: AT, done: 0, of: 0, share: 1, event: 1, undone: false, ideas: 0, since: 0, knows: null, minutes: null, hard: null, covered: null, pages: { n: 0, list: [] }, looked: [], left: [], brought: Object.entries(counts).map(([is, n]) => ({ is: is as Came, n, say: is })), ...over });
const says = (r: Brought) => { const h = headline(r); return [h.n, h.says, h.then].filter((x) => x !== '').join(' | '); };

describe('what a receipt opens with', () => {
  it('says how much came and how much of it is known', () => {
    expect(says(receipt({ ideas: 20_000, since: AT - 8.2 * 365.25 * DAY, knows: { now: 15_145, of: 18_000 } }))).toBe('20000 | ideas, with eight years of reviews | You know 15,145 of them today.');
    expect(says(receipt({ ideas: 2, since: AT - 90 * DAY, knows: { now: 2, of: 2 } }))).toBe('2 | ideas, with two months of reviews | You know all of them today.');
    expect(says(receipt({ ideas: 1, knows: { now: 1, of: 1 } }))).toBe('1 | idea | You know it today.'); expect(says(receipt({ ideas: 3, kind: 'cards' }))).toBe('3 | ideas to learn'); expect(says(receipt({ ideas: 40, kind: 'scry' }))).toBe('40 | ideas, and all you knew about them');
  });
  it('says so when nothing in it was new, or nothing was there', () => {
    expect(says(receipt({}, { here: 500 }))).toBe('500 | ideas, all here already | Nothing in it is new.'); expect(says(receipt({}, { here: 500, newer: 1 }))).toBe('500 | ideas brought up to date | 1 review made since last time.'); expect(says(receipt({}))).toBe('0 | There was nothing in it to ask about');
    expect(says(receipt({ pages: { n: 1, list: [] } }))).toBe('1 | page of notes to learn from'); expect(says(receipt({ covered: { n: 4, micros: 1 } }))).toBe('4 | pictures with covered labels | There is nothing else in it to ask about.');
  });
  it('says what is back after it had been taken out', () => { expect(says(receipt({ knows: { now: 1, of: 2 } }, { back: 494 }))).toBe('494 | ideas, back in your library | They are as you left them.'); expect(says(receipt({}, { back: 1, newer: 3 }))).toBe('1 | idea, back in your library | 3 reviews made since came with it.'); expect(arrived(receipt({}, { back: 494 }))).toBe('494 ideas from your Anki collection are back'); });
  it('says when it was taken out again', () => { expect(says(receipt({ ideas: 9, undone: true }))).toBe('9 | Taken out of your library | Bring the same file again and all of it is back, as it was.'); });
  it('tells someone who had gone on to something else', () => {
    expect(arrived(receipt({ ideas: 20_000 }))).toBe('20,000 ideas from your Anki collection are here'); expect(arrived(receipt({ ideas: 1, name: 'verbs.csv', kind: 'cards' }))).toBe('1 idea from Verbs is here'); expect(arrived(receipt({}, { here: 3 }))).toBe('Your Anki collection is in');
    expect(arrived(receipt({ state: 'failed' }))).toBe('Your Anki collection did not come in'); expect(arrived(receipt({ kind: 'readwise', name: 'Readwise' }, { marks: 12 }))).toBe('12 new highlights from Readwise'); expect(arrived(receipt({ kind: 'covered', name: 'the pictures in your Anki collection', ideas: 8 }))).toBe('8 ideas from the pictures in your Anki collection are here');
  });
  it('never makes a span longer than it was', () => { expect([800, 364, 61, 60, 20, 13, 5000].map((d) => howLong(d * DAY))).toEqual(['two years', 'eleven months', 'two months', 'eight weeks', 'two weeks', '', '13 years']); });
});

describe('what a file is called', () => {
  it('leaves out what only a computer needs', () => {
    expect(['collection-2026-12-22@09-10-11.colpkg', 'collection.apkg', 'scry-2026-12-22.zip', 'Core_2000__Japanese.apkg', 'notes/cell_biology.md', 'collection of poems.txt', '.apkg'].map(nameOf)).toEqual(['Your Anki collection', 'Your Anki collection', 'Your Scry library', 'Core 2000 Japanese', 'Cell biology', 'Collection of poems', 'Your file']);
    expect(nameIn('collection.colpkg')).toBe('your Anki collection'); expect(nameIn('verbs.csv')).toBe('Verbs');
  });
  it('is its first line when it was copied from somewhere', () => {
    expect([pasted('photosynthesis\tsugar from light\nstomata\tpores').name, pasted('What is a cell?').name, pasted('# My notes\nQ: a?\nA: b').name, pasted('***\n').name]).toEqual(['photosynthesis and more.txt', 'What is a cell.txt', 'My notes.txt', 'Pasted.txt']);
    // A row of column names says nothing about the cards, and neither does the letter in front of a question.
    expect(['term\tdefinition\nla casa\tthe house\nel perro\tthe dog', 'Front,Back\nMitosis,Division', 'Question;Answer;Tags\nWho?;Me;x', 'Q: What does ATP stand for?\nA: Adenosine triphosphate', 'terms of trade\tprices\nquota\tlimit', 'front\tdelante\nback\tdetrás'].map((t) => pasted(t).name)).toEqual(['la casa and more.txt', 'Mitosis and more.txt', 'Who and more.txt', 'What does ATP stand for.txt', 'terms of trade and more.txt', 'front and more.txt']);
  });
});

describe('what is let go of over the page', () => {
  const given = (...paths: string[]) => paths.map((path) => ({ path, file: new File(['x'], path.split('/').pop()!) })), names = (s: ReturnType<typeof sorted>) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, (v as (File | { path: string })[]).map((x) => ('path' in x ? x.path : x.name))]));
  it('is sorted into what comes in as it is and what is made into questions', () => {
    expect(names(sorted(given('a.apkg', 'b.colpkg', 'c.zip')))).toEqual({ packs: ['a.apkg', 'b.colpkg', 'c.zip'], notes: [], material: [], odd: [] });
    expect(names(sorted(given('notes/a.md', 'notes/img/a.png', 'notes/.obsidian/x.json', 'notes/paper.pdf')))).toEqual({ packs: [], notes: ['notes/a.md', 'notes/img/a.png'], material: ['paper.pdf'], odd: [] });
    expect(names(sorted(given('page.jpg')))).toEqual({ packs: [], notes: [], material: ['page.jpg'], odd: [] }); expect(names(sorted(given('thing.xyz')))).toEqual({ packs: [], notes: [], material: [], odd: ['thing.xyz'] });
  });
});

describe('sending', () => {
  const fetched = globalThis.fetch; beforeEach(() => { wire.sends = []; }); afterEach(() => { globalThis.fetch = fetched; });
  it('waits for the connection to come back, and then goes on', async () => {
    const said: unknown[] = []; wire.answer = (_, n) => (n === 1 ? 'lost' : { status: 200, body: { id: 'f_1' } });
    const id = await sent(new File(['small'], 'a.csv'), (s) => { said.push(s); if (s === 'lost') setTimeout(() => page.dispatchEvent(new Event('online'))); }, new AbortController().signal); expect(id).toBe('f_1'); expect(said).toEqual(['lost', 1]);
  });
  it('sends a large file in pieces, and only the lost one again', async () => {
    const piece = 5 << 20, size = 12 << 20, posts: string[] = []; globalThis.fetch = (async (url: string) => { posts.push(url); return new Response(JSON.stringify({ id: 'f_2', piece, pieces: 3 }), { headers: { 'content-type': 'application/json' } }); }) as typeof fetch;
    let once = true; wire.answer = (url) => { if (url.endsWith('/2') && once) { once = false; return 'lost'; } return { status: 200, body: {} }; };
    expect(await sent(new File([new Uint8Array(size)], 'big.apkg'), (s) => { if (s === 'lost') setTimeout(() => page.dispatchEvent(new Event('online'))); }, new AbortController().signal)).toBe('f_2');
    expect(wire.sends.map((s) => [s.url.split('/').pop(), s.size]).sort()).toEqual([['1', piece], ['2', piece], ['2', piece], ['3', size - 2 * piece]]); expect(posts.map((u) => u.split('/').slice(-2).join('/'))).toEqual(['files/pieces', 'pieces/f_2']);
  });
  it('does not try again what was refused', async () => {
    wire.answer = () => ({ status: 413, body: { error: { code: 'too_much', message: 'That file is too large.', fix: 'Send less.' } } }); await expect(sent(new File(['x'], 'a.csv'), () => {}, new AbortController().signal)).rejects.toMatchObject({ code: 'too_much' }); expect(wire.sends).toHaveLength(1);
  });
  it('stops when asked to', async () => { const stop = new AbortController(); wire.answer = () => 'lost'; await expect(sent(new File(['x'], 'a.csv'), () => stop.abort(), stop.signal)).rejects.toMatchObject({ name: 'AbortError' }); });
});

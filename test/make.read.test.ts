/** Reading what people give: only the public web, only what the bytes say they are, and quotes that are really there. */
import { strToU8, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Env } from '../src/server/env.ts';
import { readEpub, readOffice, unwrap } from '../src/server/make/read/book.ts';
import { amid, fit, linksIn, youtube } from '../src/server/make/read/given.ts';
import { allowed, isPublic, open } from '../src/server/make/read/open.ts';
import { homeOf, readPage, refused, unescaped } from '../src/server/make/read/page.ts';
import { tellApart, Text } from '../src/server/make/read/text.ts';
import { typeOf } from '../src/server/make/read/type.ts';
import { isNames, isPairs, isVerse } from '../src/server/make/sort.ts';
import { models, type Models } from './models.ts';

let m: Models, env: Env;
beforeAll(async () => { m = await models(); env = { MODEL_API: m.url } as Env; });
afterAll(() => m.stop());

describe('only the public web is opened', () => {
  test.each(['10.0.0.1', '172.16.5.4', '172.31.255.255', '192.168.1.1', '127.0.0.1', '0.0.0.0', '169.254.169.254', '100.64.0.1', '100.127.0.9', '224.0.0.1', '255.255.255.255', '192.0.2.7', '198.18.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd7a:115c:a1e0::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', '64:ff9b::a00:1', '2002:a00:1::', '2001:db8::1', '2001:0:1::', 'ff02::1', 'not an address', '1.2.3', '300.1.1.1'])('%s is private', (ip) => expect(isPublic(ip)).toBe(false));
  test.each(['93.184.215.14', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '2a00:1450:4001::200e'])('%s is public', (ip) => expect(isPublic(ip)).toBe(true));
  test.each(['http://localhost/', 'http://localhost:3000/', 'http://router/', 'http://printer.local/', 'http://box.tail1234.ts.net/', 'http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f000001/', 'http://0177.0.0.1/', 'http://[::1]/', 'http://[::ffff:7f00:1]/', 'http://192.168.0.1/admin', 'https://example.org:8443/', 'http://user:secret@example.org/', 'file:///etc/passwd', 'ftp://example.org/x', 'gopher://example.org/', 'javascript:alert(1)', 'http://db.internal/', 'http://service.home.arpa/', 'http://a.localhost/'])('%s is refused', (url) => expect(() => allowed(url)).toThrow());

  test('a name that points inside is refused, and so is a public page that sends us there', async () => {
    const calls = () => m.calls.filter((c) => c.path.startsWith('/web')).map((c) => new URL(c.path, m.url).searchParams.get('url'));
    await expect(open(env, 'https://private.example.org/')).rejects.toMatchObject({ code: 'bad_input', message: 'That address is not on the public web.' });
    for (const to of ['https://private.example.org/', 'http://169.254.169.254/latest/meta-data/', 'http://localhost:8080/', 'file:///etc/passwd']) await expect(open(env, `https://example.org/moved?to=${encodeURIComponent(to)}`)).rejects.toMatchObject({ code: 'bad_input' });
    expect(calls().every((u) => u!.startsWith('https://example.org/moved'))).toBe(true);
    expect((await open(env, 'https://example.org/moved')).url).toBe('https://example.org/tides');
  });
  test('a page that is too large, or not there, says so', async () => {
    await expect(open(env, 'https://example.org/tides', 200)).rejects.toMatchObject({ message: 'That is too large to read in one go.' });
    await expect(open(env, 'https://gone.example.net/')).rejects.toMatchObject({ message: 'There is no page at that address any more.' });
  });
});

describe('a web page', () => {
  test('is its article, with its headings, without the furniture', () => {
    const p = readPage(`<!doctype html><html><head><title>Tides - Example</title><meta property="og:title" content="Tides"><meta name="author" content="R. Carson"><script>var x = "Most shores"</script><style>p{}</style></head><body><nav><a href="/">Home</a><a href="/x">Shop</a></nav><main><article><h1>Tides</h1><p>The sea rises &amp; falls twice a&nbsp;day.<sup>[1]</sup></p><h2>Why two?</h2><p>The Moon pulls the near side <b>more</b> than the Earth.</p><ul><li>Spring tides</li><li>Neap tides</li></ul></article></main><aside>Subscribe to our newsletter</aside><footer>Cookies</footer></body></html>`);
    expect(p).toMatchObject({ title: 'Tides', author: 'R. Carson' });
    expect(p.text).toContain('The sea rises & falls twice a day.'); expect(p.text).toContain('## Why two?'); expect(p.text).toContain('The Moon pulls the near side more than the Earth.'); expect(p.text).toContain('Spring tides');
    for (const no of ['Home', 'Shop', 'newsletter', 'Cookies', 'var x', '<']) expect(p.text).not.toContain(no);
  });
  test('ends where its list of references begins, even if a heading like that came early', () => {
    const say = '<p>The tide comes in twice a day, and it goes out twice a day.</p>'.repeat(30), p = readPage(`<body><article><h1>Tides</h1><h2>Notes</h2>${say}<h2>References</h2><p>1. Another page, 2019.</p></article></body>`); expect(p.text).toMatch(/^## Notes/); expect(p.text).not.toMatch(/References|2019/);
  });
  test('that holds a whole book, or never closes a tag, is read as quickly as any other', () => {
    const from = performance.now(), line = 'The tide comes in twice a day, and it goes out twice a day.', count = (html: string) => readPage(`<title>Tides</title><body>${html}`).text.split(line).length - 1;
    expect(count(`<p>${line}</p>\n`.repeat(30_000))).toBe(30_000); expect(count(`${line}<br>\n`.repeat(30_000))).toBe(30_000); expect(count(`<font size=2>${line}<br>`.repeat(10_000))).toBe(10_000); expect(count('<b>'.repeat(20_000) + '</i>'.repeat(100_000) + `<p>${line}</p>`)).toBe(1);
    expect(performance.now() - from).toBeLessThan(8000);
  });
  test('is kept under its own address, not the one we were sent through', () => {
    const at = (head: string, opened: string) => homeOf(readPage(`<html><head>${head}</head><body><p>Words.</p></body></html>`), opened);
    expect(at('<link rel="canonical" href="https://www.example.org/tides">', 'https://example.org/tides?error=cookies_not_supported&code=1f2')).toBe('https://www.example.org/tides');
    expect(at('<link rel="canonical" href="/tides">', 'https://example.org/t/42')).toBe('https://example.org/tides');
    for (const own of ['https://elsewhere.example.net/tides', 'https://example.org/', 'javascript:alert(1)']) expect(at(`<link rel="canonical" href="${own}">`, 'https://example.org/tides?page=2&utm_source=x')).toBe('https://example.org/tides?page=2');
  });
  test('is called what it is about, without the name of its site', () => {
    const called = (title: string, at = 'https://www.britannica.com/science/tide') => readPage(`<html><head><title>${title}</title><link rel="canonical" href="${at}"></head><body><p>Words.</p></body></html>`).title;
    expect(called('Tide - Causes, Types | Britannica')).toBe('Tide - Causes, Types'); expect(called('Moby Dick | A study')).toBe('Moby Dick | A study'); expect(called('Full text of "The Tides"', 'https://archive.org/stream/tides')).toBe('The Tides');
  });
  test('that only checks whether we are a robot is not taken for the article', () => expect(refused(readPage('<html><head><title>Just a moment...</title></head><body><p>Checking your browser before accessing the site. Enable JavaScript and cookies to continue.</p></body></html>'))).toBe(true));
});

describe('a quote', () => {
  const page = new Text('Before it begins.\n\n## Page 1? No\n\nThe tide “turns” — twice a day, more or less.\n\n### Page 2\nWater follows\nthe Moon. It lags behind by about fifty minutes each day.');
  test('is found however its marks and spaces were typed, and given back as the source has it', () => {
    expect(page.find('the tide "turns" - twice a day')).toMatchObject({ quote: 'The tide “turns” — twice a day' });
    expect(page.find('Water follows the Moon.')?.quote).toBe('Water follows the Moon.');
  });
  test('that is not there is not found', () => { expect(page.find('The tide turns three times a day')).toBeNull(); expect(page.find('')).toBeNull(); });
  test('knows its page, its heading or its minute', () => {
    expect(page.where(page.find('about fifty minutes')!.at)).toBe('page 2');
    const talk = new Text('[0:00] Hello there, everyone.\n[0:42] The second bulge is on the far side.\n[1:30] That is all.'), at = talk.find('second bulge')!.at; expect(talk.where(at)).toBe('0:42'); expect(talk.minutes(at)).toMatchObject({ from: 42, to: 90 });
    const web = new Text('Intro words here.\n\n## Why two?\n\nBecause of the far side.'); expect(web.where(web.find('Because of the far side')!.at)).toBe('Why two?');
  });
  test('put slightly differently leads to the sentence that says it', () => expect(page.nearest('It lags behind the Moon by fifty minutes each day')?.quote).toContain('It lags behind by about fifty minutes each day.'));
});

test('an EPUB is read in the order of the book, with its chapters, however its files are named', () => {
  const ch = (t: string, p: string) => strToU8(`<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${t}</title></head><body><h1>${t}</h1><p>${p}</p></body></html>`);
  const book = zipSync({ mimetype: strToU8('application/epub+zip'), 'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>'), 'OPS/book.opf': strToU8('<package><metadata><dc:title>The Harbour</dc:title><dc:creator>A. Writer</dc:creator></metadata><manifest><item id="b" href="two.xhtml" media-type="application/xhtml+xml"/><item id="a" href="up%20100%.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>'), 'OPS/two.xhtml': ch('Ebb', 'Then the water left.'), 'OPS/up%20100%.xhtml': ch('Flood', 'First the water came.') }, { level: 0 });
  expect(typeOf(book).sort).toBe('book'); const b = readEpub(book); expect(b).toMatchObject({ title: 'The Harbour', author: 'A. Writer' }); expect(b.text.indexOf('First the water came')).toBeGreaterThan(b.text.indexOf('Flood')); expect(b.text.indexOf('Ebb')).toBeGreaterThan(b.text.indexOf('First the water came'));
});
describe('a real book', () => {
  /** A book as a free library sends it: a notice, a contents list, chapters, an index over two pages, a licence. */
  const page = (body: string, type = '') => strToU8(`<html xmlns:epub="x"><body${type && ` epub:type="${type}"`}>${body}</body></html>`);
  const files: [string, string, Uint8Array][] = [
    ['notice', 'The Harbour', page('<h2>The Project Gutenberg eBook of The Harbour</h2><p>You may give it away.</p><p>Title: The Harbour<br/>Or, a Year of Tides</p><p>Author: A. Writer</p><p>*** START OF THE PROJECT GUTENBERG EBOOK THE HARBOUR ***</p>')],
    ['list', '', page('<p>I. Flood, 1</p><p>II. Ebb, 90</p>', 'frontmatter toc')], ['one', 'I. Flood', page('<h2>I. Flood</h2><p>First the water came, and it came for six hours without a sound.</p>')], ['two', 'II. Ebb', page('<h2>II. Ebb</h2><p>Then the water left, and the boats lay down on their sides.</p>')],
    ['index', 'INDEX.', page('<h2>INDEX.</h2>')], ['index2', '', page('<p>Boats, 91. Water, 1, 90.</p>')], ['licence', 'THE FULL LICENSE', page('<h2>THE FULL LICENSE</h2><p>*** END OF THE PROJECT GUTENBERG EBOOK THE HARBOUR ***</p><p>You must cease using it.</p>')],
  ];
  const book = readEpub(zipSync({ mimetype: strToU8('application/epub+zip'), 'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>'), 'toc.ncx': strToU8(`<ncx><navMap>${files.filter(([, name]) => name).map(([id, name]) => `<navPoint><navLabel><text>${name}</text></navLabel><content src="${id}.html"/></navPoint>`).join('')}</navMap></ncx>`), 'book.opf': strToU8(`<package><metadata><dc:title>The Harbour / Or, a Year of Tides</dc:title></metadata><manifest>${files.map(([id]) => `<item id="${id}" href="${id}.html"/>`).join('')}</manifest><spine>${files.map(([id]) => `<itemref idref="${id}"/>`).join('')}</spine></package>`), ...Object.fromEntries(files.map(([id, , body]) => [`${id}.html`, body])) }, { level: 0 }));
  test('is its chapters, without what a library, a printer and an index put around them', () => expect(unwrap(book.text)).toEqual({ title: 'The Harbour', author: 'A. Writer', text: '## I. Flood\n\nFirst the water came, and it came for six hours without a sound.\n\n## II. Ebb\n\nThen the water left, and the boats lay down on their sides.' }));
  test('that came in no wrapping is left as it is', () => expect(unwrap('## One\n\nSome *** stars *** in it.')).toBeNull());
  test('is read in even pieces: whole chapters together, a long one cut between sentences under its own name', () => {
    const say = (what: string, n: number) => Array.from({ length: n }, (_, i) => `Sentence ${i + 1} ${what}.`).join(' '), all = `## Short\n\n${say('is brief', 10)}\n\n## Long\n\n${say('goes on and on', 400)}\n\n## Last\n\n${say('ends it', 4)}`, parts = new Text(all).parts(6000);
    expect(parts.map((p) => p.match(/^## .+/gm))).toEqual([['## Short', '## Long'], ['## Long'], ['## Long', '## Last']]); for (const p of parts) { expect(p.length).toBeGreaterThan(3500); expect(p.length).toBeLessThan(6900); expect(p.endsWith('.')).toBe(true); }
    expect(parts.join(' ').match(/Sentence \d+ [^.]+\./g)).toEqual(all.match(/Sentence \d+ [^.]+\./g));
  });
  test('says which “Chapter I” it means', () => {
    const text = new Text(tellApart('## Book One: 1805\n\n### Chapter I\n\nPrince Vasili came early to the evening party.\n\n### Chapter II\n\nThe rooms were slowly filling with people.\n\n## Book Two: 1805\n\n### Chapter I\n\nThe army was camped around a small old town.'));
    expect(['Prince Vasili came early', 'The rooms were slowly filling', 'The army was camped around'].map((q) => text.where(text.find(q)!.at))).toEqual(['Book One: 1805, Chapter I', 'Chapter II', 'Book Two: 1805, Chapter I']);
  });
  test('is kept up to what a row can hold, whatever its script', () => { expect(fit('a'.repeat(1_700_000))).toHaveLength(1_700_000); const long = fit('я'.repeat(1_000_000)); expect(long).toHaveLength(900_000); expect(long).not.toContain('\ufffd'); });
});
test('a Word file gives its paragraphs', () => {
  const doc = zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8('<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Knots</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">A bowline </w:t></w:r><w:r><w:t>never slips.</w:t></w:r></w:p></w:body></w:document>') });
  expect(typeOf(doc).sort).toBe('office'); expect(readOffice(doc).text).toContain('A bowline never slips.');
});

test('a file is what its bytes say, whatever it is called', () => {
  const of = (s: string) => typeOf(strToU8(s, true));
  expect(of('\x89PNG\r\n\x1a\n').type).toBe('image/png'); expect(of('\xff\xd8\xff\xe0').type).toBe('image/jpeg'); expect(of('%PDF-1.7').sort).toBe('pdf'); expect(of('ID3\x03').sort).toBe('audio');
  expect(of('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').sort).not.toBe('image'); expect(of('<!DOCTYPE html><script>alert(1)</script>').sort).toBe('page'); expect(of('MZ\x00\x00\x00').sort).toBe('other'); expect(of('Just words.').sort).toBe('text');
});

describe('a list of pairs', () => {
  const list = (by: string, before = '') => [['la casa', 'the house'], ['el perro', 'the dog'], ['correr', 'to run (away)'], ['de vez en cuando', 'from time to time'], ['1789', 'the Bastille falls']].map(([a, b], i) => `${before.replace('1', String(i + 1))}${a}${by}${b}`).join('\n');
  test.each([['\t'], [' - '], [' – '], [' = '], [': '], [' : '], [' → '], [','], [';'], [' | ', '| '], [' - ', '1. '], [': ', '- ']])('is known by the mark between its halves: %j %j', (by, before = '') => expect(isPairs(list(by, before))).toBe(true));
  test('is not verse, prose, talk, a recording or a list of links', () => {
    const verse = 'He clasps the crag with crooked hands;\nClose to the sun in lonely lands,\nRing’d with the azure world, he stands.\nThe wrinkled sea beneath him crawls;\nHe watches from his mountain walls,\nAnd like a thunderbolt he falls.', talk = 'Romeo: But, soft!\nJuliet: Ay me!\nRomeo: She speaks.\nJuliet: O Romeo, Romeo!\nRomeo: Shall I hear more?\nJuliet: What’s in a name?';
    for (const no of [verse, talk, '0:05 - So today we look at tides\n0:20 - The Moon pulls\n0:45 - and the water rises\n1:10 - twice a day', 'https://example.org/a\nhttps://example.org/b\nhttps://example.org/c\nhttps://example.org/d', 'Dear Ann,\nThe tide was high today: we could not cross.\nWe walked home instead.\nWrite soon.\nBen', 'casa: house\nperro: dog']) expect(isPairs(no)).toBe(false);
    expect(isVerse(verse)).toBe(true); expect(isNames(verse)).toBe(false); expect(isNames('obdurate\nlaconic\nen masse\nephemeral\nquixotic\nad hoc\ntacit\nwry')).toBe(true);
  });
});

test('links are found in what someone wrote, and the rest is kept', () => {
  expect(unescaped('caf%C3%A9')).toBe('café'); expect(unescaped('save-50%')).toBe('save-50%');
  // An address in a long text is part of it. A list of links with their titles is a list of links.
  const link = 'https://example.org/tides', prose = 'The sea rises and falls twice a day, and nobody who lives beside it is ever surprised. '.repeat(8), list = Array.from({ length: 8 }, (_, i) => `${i + 1}. Why the sea rises and falls: a longer title, by A. Writer\n${link}/${i}`).join('\n');
  for (const [text, is] of [[`${prose}(${link})`, true], [`Teach me this: ${link}`, false], [list, false]] as const) { const { links, rest } = linksIn(text); expect(amid(links, rest)).toBe(is); }
  expect(linksIn('the part on spring tides https://example.org/tides_(sea), please')).toEqual({ links: ['https://example.org/tides_(sea)'], rest: 'the part on spring tides please' });
  expect(linksIn('youtu.be/dQw4w9WgXcQ').links).toEqual(['https://youtu.be/dQw4w9WgXcQ']); expect(linksIn('why is the sky blue')).toEqual({ links: [], rest: 'why is the sky blue' });
  expect(linksIn('en.wikipedia.org/wiki/Tide and www.example.org').links).toEqual(['https://en.wikipedia.org/wiki/Tide', 'https://www.example.org']); for (const no of ['and/or', 'TCP/IP over node.js/express at 90 km/h', '3.5/5 in the U.S./Canada', 'write to ann@example.org', 'what is example.com']) expect(linksIn(no).links).toEqual([]);
  expect(youtube('https://www.youtube.com/watch?t=3&v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ'); expect(youtube('https://youtube.com.evil.example.org/watch?v=dQw4w9WgXcQ')).toBeNull();
});

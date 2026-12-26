/** Reading whatever someone gives: a link, a page, a book, a photo, a recording. Each becomes one source with its exact words, which ideas can then quote. */
import { z } from 'zod';
import type { Source } from '../../../shared/types.ts';
import { insert } from '../../db/changes.ts';
import { Fault, json, newId, type Ctx } from '../../env.ts';
import { Attached, pdf, write } from '../../models/openrouter.ts';
import { readEpub, readOffice, unwrap } from './book.ts';
import { open } from './open.ts';
import { homeOf, readPage, refused, unescaped } from './page.ts';
import { clock, tellApart } from './text.ts';
import { plainText, typeOf, type Sort } from './type.ts';

/** A name printed on a picture, and the spot it belongs to. Shares of the picture's width and height. */
export interface Label { name: string; box: [number, number, number, number]; at: [number, number] }
export interface Given { id: string; kind: Source['kind']; title: string; author: string; url: string; file: string; text: string; /** page: words to read · diagram or map: things with names on them · scene: a picture of something */ shows?: 'page' | 'diagram' | 'map' | 'scene'; labels?: Label[]; /** That it was too long to take in whole, for a person. */ short?: string }
type Read = Omit<Given, 'id' | 'url' | 'file'> & { url?: string };

/** Most that is read at once, in bytes, and most of a book or document, which is largely its pictures: a worker has 128 MB for everything. */
const HAND = 20_000_000, ROOM = 60_000_000;
/** What a model has to look at or listen to, and what to do about one that is too large. */
const HANDED: Partial<Record<Sort, [what: string, todo: string, fix: string]>> = { image: ['picture', 'look at', 'Send a smaller copy.'], pdf: ['PDF', 'read in one go', 'Send the chapters you want to learn.'], audio: ['recording', 'hear in one go', 'Send a shorter part of it.'], video: ['video', 'watch in one go', 'Send a shorter part of it.'] };
function fits(sort: Sort, size: number): void {
  const [what, todo, fix] = HANDED[sort] ?? ['file', 'read in one go', 'Send the part you want to learn.'];
  if (size > (['book', 'office', 'other'].includes(sort) ? ROOM : HAND)) throw new Fault('too_much', `That ${what} is ${Math.round(size / 1e6)} MB, too large to ${todo}.`, fix);
}
const nameless = (name: string) => /^(?:file|image|img|photo|video|audio|recording|scan|document|untitled|blob)?[\s_\-()\d.]*$/i.test(name.replace(/\.\w{1,5}$/, ''));
/** The name a file was given by a person, or '' when a camera or a program made it up. */
export const called = (name: string) => (nameless(name) ? '' : name.replace(/\.\w{1,5}$/, '').replace(/[_]+/g, ' ').trim());

/** An address, or one that was typed the way it is said: `www.example.org`, `en.wikipedia.org/wiki/Tide`. */
const LINK = /\bhttps?:\/\/[^\s<>"'“”]+|\b(?:www\.|(?:[a-z0-9-]{1,63}\.){1,4}(?:com|org|net|edu|gov|int|io|info|dev|app|blog|wiki|page|site|ai|me|tv|be|co|uk|ie|us|ca|au|nz|de|at|ch|fr|es|pt|br|mx|ar|it|nl|se|dk|fi|pl|cz|eu|in|jp)\/)[^\s<>"'“”]+/gi;
/** The addresses in what someone wrote, and what they wrote around them. */
export function linksIn(wish: string): { links: string[]; rest: string } {
  const links = [...new Set((wish.match(LINK) ?? []).map((l) => { let u = l.replace(/[.,;:!?…]+$/, ''); while (/[)\]]$/.test(u) && (u.match(/[([]/g)?.length ?? 0) < (u.match(/[)\]]/g)?.length ?? 0)) u = u.slice(0, -1); return /^https?:/i.test(u) ? u : 'https://' + u; }))];
  return { links, rest: wish.replace(LINK, ' ').replace(/[ \t]+/g, ' ').trim() };
}
/** So much is written around the addresses that they may only be part of a text. Links under their titles are not. */
export const amid = (links: string[], rest: string) => rest.length > Math.max(500, links.length * 120);
/** A text without the lines that are only an address. They say where it is from, not what it says. */
export const without = (text: string) => text.split('\n').filter((l) => !l.trim() || l.replace(LINK, '').trim()).join('\n').trim();
export const youtube = (url: string) => /^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})/i.exec(url)?.[1] ?? null;

// ── Looking and listening ────────────────────────────────────────────────────

const SEEN = `Someone photographed this to learn from it. Write down exactly what is there, so that a person who cannot see it could learn the same thing.
- kind: "page" when it is mostly words to read (a page, notes, a whiteboard, a sign, a menu). "diagram" when names are printed on or beside the parts of a drawing. "map" when names are printed on places. "scene" when it shows a thing, a place, an artwork or a living being with few or no words. "nothing" when it is blank, too dark or too blurred to make out.
- title: what it is, in 2 to 6 words, in the language of its words.
- text: every readable word in reading order, exactly as written, keeping lines, headings (as "## Heading") and list items. Mark a word you cannot read as [?]. Never guess and never add.
- shows: what the picture itself shows and how its parts relate, in one to six plain sentences. For a scene, name the thing as precisely as you can be sure of.
- labels: for a diagram or map only, one for each printed name: "name" exactly as printed; "box", the printed words themselves; "at", the middle of the thing the name belongs to, following its line or arrow to the end. Both in thousandths of the picture: box is [left, top, right, bottom], at is [across, down].`;
const Seen = z.object({ kind: z.enum(['page', 'diagram', 'map', 'scene', 'nothing']), title: z.string(), text: z.string(), shows: z.string(), labels: z.array(z.object({ name: z.string(), box: z.array(z.number()), at: z.array(z.number()) })) });
const share = (n: number | undefined) => Math.min(1, Math.max(0, (n ?? -1) / 1000));

async function look(ctx: Ctx, type: string, bytes: Uint8Array, name: string): Promise<Read> {
  const seen = await write(ctx, 'read', SEEN, [{ type: 'image_url', image_url: { url: new Attached(type, bytes) } }], Seen, { name: 'photo' });
  if (seen.kind === 'nothing' || !(seen.text + seen.shows).trim()) throw new Fault('bad_input', 'Nothing can be made out in that picture.', 'Take it again in better light, straight on, or say what it shows.');
  const labels = seen.labels.filter((l) => l.name.trim() && l.box.length === 4 && l.at.length === 2 && l.box[2]! > l.box[0]! && l.box[3]! > l.box[1]!).map((l): Label => ({ name: l.name.trim(), box: l.box.map(share) as Label['box'], at: [share(l.at[0]), share(l.at[1])] }));
  const shows = seen.kind === 'diagram' || seen.kind === 'map' ? (labels.length >= 2 ? seen.kind : 'page') : seen.kind;
  return { kind: 'image', title: seen.title || called(name) || 'A photo', author: '', text: [seen.text.trim(), seen.shows.trim()].filter(Boolean).join('\n\n'), shows, labels };
}

const HEARD = `Someone wants to learn from this recording without playing it again. Write down what is said, word for word, in the language it is said in.
- title: what it is about, in 2 to 8 words. author: who is speaking, if it is said or shown, else "".
- pieces: in order, each 10 to 40 seconds long, ending where a sentence ends. "from" is when it begins, as m:ss. "says" is the words spoken, exactly; leave out only stumbles and greetings. "shows" is what is on screen, only where the words need it to make sense, else "".
If nobody speaks, describe in "shows" what can be learned from what happens, and leave "says" empty.`;
const Heard = z.object({ title: z.string(), author: z.string(), pieces: z.array(z.object({ from: z.string(), says: z.string(), shows: z.string() })) });
/** Allow room for longer transcripts after four minutes. */
const LONG = 240, LONGEST = 95 * 60;
async function listen(ctx: Ctx, part: Record<string, unknown>, seconds: number, body?: object): Promise<{ title: string; author: string; text: string }> {
  // About sixty cents per hour. Hold the estimate until the provider reports the actual cost.
  const reserve = Math.ceil(seconds * 600_000 / 3600);
  const heard = await write(ctx, seconds > LONG ? 'watch' : 'read', HEARD, [part], Heard, { name: 'recording', body, reserve });
  const text = heard.pieces.filter((p) => (p.says + p.shows).trim()).map((p) => `[${/^(?:\d+:)?\d{1,2}:\d{2}$/.test(p.from) ? p.from : clock(Number(p.from) || 0)}] ${[p.says.trim(), p.shows.trim() && `(On screen: ${p.shows.trim()})`].filter(Boolean).join(' ')}`).join('\n');
  if (text.length < 40) throw new Fault('bad_input', 'Nothing could be heard in that.', 'Send a clearer recording, or say what it is about.');
  return { title: heard.title.trim(), author: heard.author.trim(), text };
}

// ── What it is ───────────────────────────────────────────────────────────────

async function readPdf(ctx: Ctx, bytes: Uint8Array, name: string): Promise<Read> {
  const file = new Attached('application/pdf', bytes), first = await pdf(ctx, file), pages = first.text.match(/^### Page \d+/gm)?.length ?? 0;
  const thin = (t: string) => t.replace(/^### Page \d+$/gm, '').trim().length < Math.max(200, pages * 80);
  let read = first;
  if (thin(first.text)) {                                               // its pages are pictures of pages
    if (pages > 60) throw new Fault('too_much', `That PDF is ${pages} pages of pictures, too many to read at once.`, 'Send up to 60 pages at a time.');
    read = await pdf(ctx, file, true); if (read.text.trim().length < 80) throw new Fault('bad_input', 'There are no words to be found in that PDF.', 'Send a clearer copy, or paste its text.');
  }
  const title = read.title.replace(/^["“]|["”]$/g, '').slice(0, 200) || called(name) || 'A document';
  return { kind: pages > 90 ? 'book' : 'pdf', title, author: read.author.slice(0, 200), text: read.text };
}

async function readBytes(ctx: Ctx, bytes: Uint8Array, name: string, url = '', declared = ''): Promise<Read> {
  const read = await readAs(ctx, bytes, name, url, declared); if (read.kind === 'image') return read;
  const inside = unwrap(read.text); return { ...read, title: inside?.title || read.title, author: inside?.author || read.author, text: tellApart(inside?.text ?? read.text) };
}
async function readAs(ctx: Ctx, bytes: Uint8Array, name: string, url: string, declared: string): Promise<Read> {
  const { type, sort } = typeOf(bytes); fits(sort, bytes.length);
  if (sort === 'image') return look(ctx, type, bytes, name);
  if (sort === 'pdf') return readPdf(ctx, bytes, name);
  if (sort === 'book' || sort === 'office') { const b = sort === 'book' ? readEpub(bytes) : readOffice(bytes); if (b.text.length < 80) throw new Fault('bad_input', 'There are hardly any words in that file.', 'Paste the text you want to learn.'); return { kind: sort === 'book' ? 'book' : 'text', title: b.title || called(name) || 'A document', author: b.author, text: b.text }; }
  if (sort === 'audio' || sort === 'video') {
    // A minute of speech is about half a megabyte, a minute of phone video about ten.
    const seconds = bytes.length / (sort === 'audio' ? 8000 : 80_000), h = await listen(ctx, sort === 'audio' ? { type: 'input_audio', input_audio: { data: new Attached(type, bytes, true), format: ({ 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a' } as Record<string, string>)[type] ?? type.slice(6) } } : { type: 'video_url', video_url: { url: new Attached(type === 'video/quicktime' ? 'video/mov' : type, bytes) } }, seconds);
    return { kind: sort, ...h, title: h.title || called(name) || 'A recording' };
  }
  const text = sort === 'page' || sort === 'text' ? (plainText(bytes) ?? '') : '';
  if (sort === 'page' || /html/.test(declared)) {
    const page = readPage(text); if (refused(page)) throw new Fault('bad_input', 'That page does not let itself be read from here.', 'Paste its text instead.');
    if (page.text.length < 200) throw new Fault('bad_input', 'There was hardly anything to read on that page.', 'Paste the part you want to learn.');
    return { kind: 'web', title: page.title || (url && new URL(url).hostname) || called(name), author: page.author, text: page.text, ...(url ? { url: homeOf(page, url) } : {}) };
  }
  if (sort === 'text' && text.trim().length > 20) return { kind: url ? 'web' : 'text', title: called(name) || /^#* *(.{3,80})$/m.exec(text)?.[1]?.trim() || 'A text', author: '', text: text.replace(/\r\n?/g, '\n').trim() };
  throw new Fault('bad_input', name && name !== 'file' ? `“${name}” is not something Scry can read.` : 'That is not something Scry can read.', 'It reads web pages, PDFs, books (EPUB), Word files, photos, recordings and videos.');
}

async function watch(ctx: Ctx, id: string): Promise<Read> {
  const url = `https://www.youtube.com/watch?v=${id}`, text = async (u: string) => { try { return new TextDecoder().decode((await open(ctx.env, u, 6_000_000, 8000)).bytes); } catch { return ''; } };
  const [card, page] = await Promise.all([text(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`), text(url)]);
  const about = ((): { title?: string; author_name?: string } => { try { return JSON.parse(card) as object; } catch { return {}; } })(), length = Number(/"lengthSeconds":"(\d+)"/.exec(page)?.[1] ?? 0);
  if (!card && !page) throw new Fault('bad_input', 'That video would not open.', 'Check that it is public, or paste what it says.');
  if (length > LONGEST) throw new Fault('too_much', `That video is ${clock(length)} long, too much to take in at once.`, 'Send one under an hour and a half.');
  const h = await listen(ctx, { type: 'video_url', video_url: { url } }, length || LONGEST, { provider: { only: ['google-ai-studio'] } });
  return { kind: 'video', url, title: about.title || h.title, author: about.author_name || h.author, text: h.text };
}

/** A row holds two million bytes, which is fewer letters in most of the world's scripts than in ours. */
const ROW = 1_800_000;
/** As much of a text as can be kept. */
export function fit(text: string): string {
  if (text.length * 3 <= ROW) return text;
  const bytes = new TextEncoder().encode(text); return bytes.length <= ROW ? text : new TextDecoder().decode(bytes.subarray(0, ROW)).replace(/\ufffd+$/, '');
}

/** Keep words as a source of this topic. The same words are the same source, however often the work is begun; other words, given later, are another. */
export async function keepWords(ctx: Ctx, topic: string, s: Pick<Given, 'kind' | 'title' | 'author' | 'url' | 'text'>): Promise<string> {
  const mark = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s.text))).subarray(0, 10).reduce((hex, b) => hex + b.toString(16).padStart(2, '0'), ''), origin = `given:${topic}:words:${mark}`;
  await insert(ctx.db, 'source', { id: newId('s'), owner: ctx.owner, topic, kind: s.kind, title: s.title, author: s.author, url: s.url, text: s.text, origin, added_at: Date.now() }, 'OR IGNORE').run();
  return (await ctx.db.prepare('SELECT id FROM source WHERE owner=? AND origin=?').bind(ctx.owner, origin).first<string>('id'))!;
}

/** What a page of its kind is called while it is being read. */
const doing = (it: { link?: string; type?: string }) => (it.link ? (youtube(it.link) ? 'Watching the video' : 'Reading the page') : /^image\//.test(it.type!) ? 'Looking at the picture' : /^audio\//.test(it.type!) ? 'Listening' : /^video\//.test(it.type!) ? 'Watching the video' : /epub/.test(it.type!) ? 'Reading the book' : 'Reading the file');

/**
 * Read every link and file into a source of this topic. Something read before is not read again. One that will not open does not stop the others;
 * if none do, that is the answer. `notes` is what a person should know about what was not read.
 */
export async function readAll(ctx: Ctx, topic: string, links: string[], files: string[], say: (doing: string) => Promise<void>): Promise<{ given: Given[]; notes: string[] }> {
  const rows = new Map(files.length ? (await ctx.db.prepare(`SELECT id, name, type, size FROM file WHERE owner=? AND id IN (${files.map(() => '?').join(',')})`).bind(ctx.owner, ...files).all<{ id: string; name: string; type: string; size: number }>()).results.map((r) => [r.id, r]) : []);
  const wanted = [...links.map((link) => ({ key: link, link, file: undefined })), ...files.flatMap((f) => (rows.has(f) ? [{ key: f, link: undefined, file: rows.get(f)! }] : []))]; if (!wanted.length) return { given: [], notes: [] };
  const had = new Map((await ctx.db.prepare(`SELECT id, kind, title, author, url, file, text, labels, origin FROM source WHERE owner=? AND topic=? AND origin LIKE 'given:%' AND deleted_at=0`).bind(ctx.owner, topic).all<Omit<Given, 'labels'> & { labels: string; origin: string }>()).results.map(({ origin, labels, ...s }) => [origin, { ...s, ...json<Pick<Given, 'shows' | 'labels'>>(labels, {}) }]));
  await say(doing({ link: wanted[0]!.link, type: wanted[0]!.file?.type }));
  const take = async ({ key, link, file }: (typeof wanted)[number]): Promise<Given> => {
    const origin = `given:${topic}:${key}`.slice(0, 500), old = had.get(origin); if (old) return old;
    let read: Read;
    if (link) { const video = youtube(link); if (video) read = await watch(ctx, video); else { const o = await open(ctx.env, link); read = { url: o.url, ...(await readBytes(ctx, o.bytes, unescaped(new URL(o.url).pathname.split('/').at(-1)!), o.url, o.type)) }; } }
    else {
      const get = async (some?: R2GetOptions) => { const o = await ctx.env.FILES.get(`files/${file!.id}`, some ?? {}); if (!o) throw new Fault('not_found', 'That file is gone.', 'Attach it again.'); return new Uint8Array(await o.arrayBuffer()); };
      // How it begins says what it is, and so whether there is any use in fetching the rest.
      if (file!.size > HAND) fits(typeOf(await get({ range: { offset: 0, length: 9000 } })).sort, file!.size);
      read = await readBytes(ctx, await get(), file!.name);
    }
    const id = newId('s'), text = fit(read.text), given: Given = { id, ...read, text, url: read.url ?? '', file: file?.id ?? '', ...(text.length < read.text.length ? { short: `“${read.title}” is too long to read to its end. This comes from the first ${Math.round((100 * text.length) / read.text.length)}% of it.` } : {}) };
    await insert(ctx.db, 'source', { id, owner: ctx.owner, topic, kind: read.kind, title: read.title, author: read.author, url: given.url, text, file: given.file, labels: read.shows ? JSON.stringify({ shows: read.shows, labels: read.labels }) : '', origin, added_at: Date.now() }, 'OR IGNORE').run();
    return given;
  };
  // Side by side, but never more in hand at once than there is room for.
  const loads: (typeof wanted)[] = []; let load = Infinity; for (const it of wanted) { const size = it.file?.size ?? 2_000_000; if ((load += size) > ROOM) { loads.push([]); load = size; } loads.at(-1)!.push(it); }
  const done: PromiseSettledResult<Given>[] = []; for (const some of loads) done.push(...(await Promise.allSettled(some.map(take))));
  const given = done.flatMap((d) => (d.status === 'fulfilled' ? [d.value] : [])), faults = done.flatMap((d) => (d.status === 'rejected' ? [d.reason as unknown] : []));
  if (!given.length) throw faults[0];
  return { given, notes: [...faults.map((e) => `One thing you gave could not be read. ${e instanceof Fault ? e.message : 'It would not open.'}`), ...given.flatMap((g) => (g.short ? [g.short] : []))] };
}

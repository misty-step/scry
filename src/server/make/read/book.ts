/** Files that are a zip of pages: EPUB books, Word documents, slides. Read in order, with their chapters as headings. */
import { unzipSync } from 'fflate';
import { Fault } from '../../env.ts';
import { all, parse, raw, unescaped, words, type Node } from './page.ts';

export interface Book { title: string; author: string; text: string }

const MOST = 40_000_000;
/** Only the parts wanted, and never more than a book's worth: a small zip can claim to hold a very large one. */
function unzip(bytes: Uint8Array, wanted: RegExp): Map<string, string> {
  let size = 0;
  try { return new Map(Object.entries(unzipSync(bytes, { filter: (f) => wanted.test(f.name) && (size += f.originalSize) < MOST })).map(([name, b]) => [name, new TextDecoder().decode(b)])); }
  catch { throw new Fault('bad_input', 'That file is damaged and would not open.', 'Try exporting it again, or paste its text.'); }
}
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
/** What a printer, a shop or a library puts around a book, by name and by how its page is marked. Nobody learns it, and a stretch of nothing else would still be asked for its ideas. */
const AROUND = /^(?:(?:table of |detailed )?contents|index|copyright(?: page| notice)?|licen[cs]e|title(?: page)?|cover|half title|dedication|acknowledge?ments?|about the (?:author|publisher)|also by .+|bibliography|references|(?:end ?)?notes|colophon|(?:list of )?(?:illustrations|figures|tables|plates)|inhalt(?:sverzeichnis)?|impressum|table des matières|sommaire|índice|indice)$/i;
const BESIDE = /\b(?:cover|titlepage|halftitlepage|copyright-page|toc|index|landmarks|loi|lot|dedication|acknowledgments|colophon|bibliography|endnotes|rearnotes)\b/;
const role = (body: Node) => { const kids = body.kids.filter((k) => typeof k !== 'string'); return `${body.at['epub:type'] ?? ''} ${kids.length === 1 ? (kids[0]!.at['epub:type'] ?? '') : ''}`.trim(); };
/** A free library wraps its books in a notice and a licence, which are not the book. What is inside, and what the wrapping says it is; null when there is none. */
export function unwrap(text: string): Book | null {
  const start = /\*{3} ?START OF (?:THE|THIS) PROJECT GUTENBERG[^*]{0,300}\*{3}/i.exec(text); if (!start) return null;
  const rest = text.slice(start.index + start[0].length), end = rest.search(/\*{3} ?END OF (?:THE|THIS) PROJECT GUTENBERG/i), said = (what: string) => new RegExp(`^${what}: *(.{2,200})$`, 'm').exec(text.slice(0, start.index))?.[1]?.trim() ?? '';
  return { title: said('Title'), author: said('Author'), text: (end < 0 ? rest : rest.slice(0, end)).replace(/(?:\n#{2,3} [^\n]*\s*?)+$/, '').trim() };
}
const locked = () => new Fault('bad_input', 'That book is locked by its shop, so its words cannot be read.', 'Attach a copy without a lock, or say its title and Scry works from what is known about it.');

export function readEpub(bytes: Uint8Array): Book {
  const files = unzip(bytes, /\.(?:x?html?|xml|opf|ncx)$/i), at = /full-path\s*=\s*["']([^"']+)/i.exec(files.get('META-INF/container.xml') ?? '')?.[1] ?? [...files.keys()].find((f) => f.endsWith('.opf')), opf = at && files.get(at);
  if (!at || !opf) throw new Fault('bad_input', 'That does not look like a book.', 'Attach an EPUB or a PDF, or paste the text.');
  const root = parse(opf), nodes = [...all(root)], folder = at.includes('/') ? at.slice(0, at.lastIndexOf('/') + 1) : '', first = (tag: string) => tidy(raw(nodes.find((n) => n.tag === tag || n.tag.endsWith(':' + tag))));
  const path = (href: string) => { const out: string[] = []; for (const p of (folder + unescaped(href.split('#')[0]!)).split('/')) if (p === '..') out.pop(); else if (p !== '.') out.push(p); return out.join('/'); };
  const items = new Map(nodes.filter((n) => n.tag.endsWith('item') && n.at.href).map((n) => [n.at.id, { file: path(n.at.href!), properties: n.at.properties ?? '' }]));
  // The contents page knows the names of chapters whose own pages only say "7".
  const names = new Map<string, string[]>(), toc = [...items.values()].find((i) => /\bnav\b/.test(i.properties))?.file ?? [...files.keys()].find((f) => f.endsWith('.ncx')), contents = toc && files.get(toc);
  if (contents) { const base = toc.includes('/') ? toc.slice(0, toc.lastIndexOf('/') + 1) : ''; for (const n of all(parse(contents))) { const href = n.tag === 'a' ? n.at.href : n.tag.endsWith('navpoint') ? [...all(n)].find((c) => c.tag.endsWith('content'))?.at.src : undefined, name = n.tag === 'a' ? tidy(raw(n)) : tidy(raw([...all(n)].find((c) => c.tag.endsWith('navlabel')))); if (href && name) { const file = (base + unescaped(href.split('#')[0]!)).replace(/[^/]+\/\.\.\//g, ''); names.set(file, [...(names.get(file) ?? []), name]); } } }
  const chapters = nodes.filter((n) => n.tag.endsWith('itemref') && n.at.linear !== 'no').flatMap((n) => { const i = items.get(n.at.idref!); return i && files.has(i.file) && !/\bnav\b/.test(i.properties) ? [i.file] : []; });
  let beside = false;
  const pages = chapters.flatMap((file) => {
    const body = [...all(parse(files.get(file)!))].find((n) => n.tag === 'body'), text = body ? words(body, true) : ''; if (!body || !text) return [];
    const listed = names.get(file), name = listed?.[0], called = listed ?? [...text.matchAll(/^#{2,3} (.+)$/gm)].map((m) => m[1]!), is = role(body);
    // A page that says nothing of itself goes on from the one before.
    if (called.length || is) beside = BESIDE.test(is) || (called.length > 0 && called.every((c) => AROUND.test(c.replace(/[^\p{L}\s]/gu, '').trim())));
    // One heading to a chapter: its name from the contents. Whatever headings the page has are below that.
    return [{ beside, text: name ? `## ${name}\n\n${text.replace(/^## /gm, '### ').replace(new RegExp(`^### ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n+`, 'i'), '')}` : text }];
  });
  const join = (some: typeof pages) => some.map((p) => p.text).join('\n\n'), inside = join(pages.filter((p) => !p.beside)), text = inside.length > 80 ? inside : join(pages);
  if (files.has('META-INF/encryption.xml') && (text.match(/[\ufffd\u0000-\u0008]/g)?.length ?? 0) > text.length / 50) throw locked();
  return { title: first('title'), author: tidy(nodes.filter((n) => n.tag.endsWith('creator')).map(raw).join(', ')), text };
}

/** Word documents and slides. */
export function readOffice(bytes: Uint8Array): Book {
  const files = unzip(bytes, /^(?:word\/document|ppt\/slides\/slide\d+|docProps\/core)\.xml$/), core = [...all(parse(files.get('docProps/core.xml') ?? ''))], meta = (tag: string) => tidy(raw(core.find((n) => n.tag === tag)));
  const said = (n: Node) => [...all(n)].map((k) => (k.tag === 'w:t' || k.tag === 'a:t' ? raw(k) : k.tag === 'w:tab' ? ' ' : k.tag === 'w:br' || k.tag === 'a:br' ? '\n' : '')).join('');
  const paragraphs = (xml: string, tag: string) => [...all(parse(xml))].filter((n) => n.tag === tag).map((n) => { const text = said(n).trim(), style = [...all(n)].find((k) => k.tag === 'w:pstyle')?.at['w:val'] ?? ''; return text && /^(?:heading|title|überschrift|título|titre)/i.test(style) ? `${/[3-9]$/.test(style) ? '###' : '##'} ${text}` : text; }).filter(Boolean);
  const doc = files.get('word/document.xml'), slides = [...files.keys()].filter((f) => f.startsWith('ppt/')).sort((a, b) => Number(/\d+/.exec(a)![0]) - Number(/\d+/.exec(b)![0]));
  const text = doc ? paragraphs(doc, 'w:p').join('\n\n') : slides.map((f, n) => { const p = paragraphs(files.get(f)!, 'a:p'); return p.length ? `## Slide ${n + 1}: ${p[0]}\n\n${p.slice(1).join('\n')}` : ''; }).filter(Boolean).join('\n\n');
  return { title: meta('dc:title'), author: meta('dc:creator'), text };
}

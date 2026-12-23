/** Everything in a file or a folder of notes, read the way each part was written: rows, question files, notes with questions in them, prose. */
import type { Field } from '../../shared/bring.ts';
import { units } from '../make/cut.ts';
import { folder, named, type Folder } from './folder.ts';
import type { Bytes } from './bytes.ts';
import { draft, markdown, questions, rows, titled, type Draft, type Group, type Item, type Page, type Read } from './notes.ts';
import type { Media } from './pictures.ts';
import { table, type Table } from './table.ts';
import { lose } from './tally.ts';

/** What someone settled after seeing it: what each column is, whether the first line names them, what to call it. */
export interface Choices { title?: string; columns?: Field[]; heading?: boolean }
export interface Library extends Read { title: string; media: Map<string, Media>; /** The one table, when that is all there is. */ table: Table | null; words: number }

const count = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
/** Too little to learn anything from: a heading, a line or two. */
const LEAST = 60;

export async function library(file: Bytes, name: string, zip: boolean, choices: Choices = {}): Promise<Library> {
  const f = await folder(file, name, zip), title = choices.title?.trim() || (f.many ? titled(f.title) : ''), has = (n: string) => f.media.has(named(n));
  if (f.sheets.length === 1 && !f.sheets[0]!.path.includes('/')) return one(f, title, choices, has);
  const drafts: Draft[] = [], groups = new Map<string, Group>(), pages: Page[] = [], left = f.left, into = (key: string, name: string) => { const g = groups.get(key) ?? { key, title: name, kind: 'subject' as const, items: [] as Item[] }; groups.set(key, g); return g; };
  const add = (r: Read) => { for (const [w, l] of Object.entries(r.left.lost)) { const was = (left.lost[w as keyof typeof left.lost] ??= { n: 0, examples: [] }); was.n += l.n; was.examples = [...was.examples, ...l.examples].slice(0, 5); } };
  const read = f.sheets.flatMap(({ path, text }) => {
    if (/\.(csv|tsv|tab)$/i.test(path)) { const t = table(text); if (!t) { lose(left, 'unread', path); return []; } const r = rows(t, titled(path)); add(r); return [{ path, title: titled(path), items: r.groups[0]?.items ?? [] }]; }
    const d = draft(text, path); if (d) { drafts.push(d); return []; }
    const m = markdown(text, path, has), dir = path.split('/').slice(0, -1).map(titled).join(' · '); if (count(m.prose) >= LEAST) pages.push({ key: path, title: m.title, text: m.prose, section: dir });
    return m.items.length ? [{ path, title: m.title, items: m.items }] : [];
  });
  if (drafts.length) { const r = questions(drafts, title, units); add(r); for (const g of r.groups) groups.set(g.key, g); }
  // Subfolders that hold questions are topics of their own, once there are two of them. Within a topic, each file is a section.
  const tops = new Set(read.map((r) => (r.path.includes('/') ? r.path.split('/')[0]! : ''))), apart = tops.size > 1;
  for (const r of read) { const top = apart && r.path.includes('/') ? r.path.split('/')[0]! : '', g = into(top ? `folder ${top.toLowerCase()}` : title.toLowerCase(), top ? titled(top) : title); for (const i of r.items) g.items.push({ ...i, section: [read.length > 1 ? r.title : '', i.section].filter(Boolean).join(' · ').slice(0, 120), ref: [...i.ref, r.title] }); }
  return { title, groups: [...groups.values()].filter((g) => g.items.length || g.verse), pages, left, media: f.media, table: null, words: pages.reduce((n, p) => n + count(p.text), 0) };
}

function one(f: Folder, given: string, choices: Choices, has: (name: string) => boolean): Library {
  const { path, text } = f.sheets[0]!, title = given || titled(path), base = { title, left: f.left, media: f.media, words: count(text) }, marked = /\.(md|markdown|mdown)$/i.test(path), rowed = /\.(csv|tsv|tab)$/i.test(path);
  const d = draft(text, path); if (d) { const r = questions([d], title, units); return { ...base, ...r, table: null }; }
  const t = marked ? null : table(text, choices.heading), m = rowed ? null : markdown(text, path, has);
  if (t && (rowed || choices.columns || !m!.items.length || /^#(separator|html|columns|notetype)/m.test(text) || (text.includes('\t') && t.rows.length > m!.items.length))) {
    if (choices.columns) t.columns.forEach((c, i) => { c.is = choices.columns![i] ?? 'none'; });
    if (rowed || choices.columns || t.sure >= 0.45) return { ...base, ...rows(t, title), table: t };
  }
  const name = given || m?.title || title; if (!m) return { ...base, groups: [], pages: [], table: null };
  return { ...base, title: name, groups: m.items.length ? [{ key: name.toLowerCase(), title: name, kind: 'subject', items: m.items }] : [], pages: count(m.prose) >= LEAST ? [{ key: path, title: name, text: m.prose, section: '' }] : [], table: null };
}

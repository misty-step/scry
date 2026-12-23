/** What a file is, before anything is done with it. */
import type { Inside } from '../../shared/bring.ts';
import { Fault, type Ctx } from '../env.ts';
import { typeOf } from '../make/read/type.ts';
import { isPackage } from './anki/collection.ts';
import { inStorage, type Bytes } from './bytes.ts';
import { library, type Choices } from './library.ts';
import { titled } from './notes.ts';
import { leftOut, none } from './tally.ts';
import { contents } from './zip.ts';

export interface FileRow { id: string; name: string; type: string; size: number }
/** `material`: something to learn from, which `add` reads. The others hold questions already, or a library. */
export type Sort = 'anki' | 'scry' | 'cards' | 'folder' | 'material';
/** The first thing in a zip Scry made itself. */
export const MARK = 'scry/library.json';

export async function inside(ctx: Ctx, file: string): Promise<{ row: FileRow; sort: Sort; bytes: Bytes }> {
  const row = await ctx.db.prepare('SELECT id, name, type, size FROM file WHERE id=? AND owner=?').bind(file, ctx.owner).first<FileRow>(); if (!row) throw new Fault('not_found', 'That file is not here.', 'Upload it first with POST /api/v2/files.');
  const bytes = await inStorage(ctx.env.FILES, `files/${file}`), head = await bytes.read(0, 9000), is = typeOf(head), at = (sort: Sort) => ({ row, sort, bytes });
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const zip = await contents(bytes); if (isPackage(zip)) return at('anki'); if (zip.has(MARK)) return at('scry');
    if (is.sort === 'book' || zip.has('word/document.xml') || [...zip.keys()].some((n) => n.startsWith('ppt/slides/'))) return at('material');
    const nested = [...zip.keys()].filter((n) => /\.(apkg|colpkg)$/i.test(n)); if (nested.length) throw new Fault('bad_input', 'There is an Anki package inside that zip.', `Unpack it, then send ${nested[0]!.split('/').at(-1)}.`);
    return at('folder');
  }
  if (new TextDecoder().decode(head.subarray(0, 15)) === 'SQLite format 3') throw new Fault('bad_input', 'That is the database Anki works in, not a package made for sharing.', 'In Anki choose File, then Export, and send the file it makes.');
  if (is.sort === 'text') return at('cards');
  if (['pdf', 'image', 'audio', 'video', 'page', 'book', 'office'].includes(is.sort)) return at('material');
  throw new Fault('bad_input', 'Scry cannot read that file.', 'Send an Anki package, a CSV, Markdown or text file, or a Scry export.');
}

export async function preview(ctx: Ctx, file: string, choices: Choices): Promise<Inside> {
  const { row, sort, bytes } = await inside(ctx, file), nothing = { columns: [], heading: false, examples: [], left: [], pages: 0 };
  if (sort === 'anki' || sort === 'scry') return { kind: sort, title: titled(row.name), count: 0, ...nothing };
  if (sort === 'material') return { kind: 'prose', title: titled(row.name), count: 0, ...nothing };
  const lib = await library(bytes, row.name, sort === 'folder', choices), items = lib.groups.flatMap((g) => g.items.map((item) => ({ item, group: g.title }))), n = items.reduce((k, { item }) => k + item.questions.length, 0) + lib.groups.reduce((k, g) => k + (g.verse?.all.length ?? 0), 0);
  // Three from different places say more about a file than its first three.
  const some = [0, Math.floor(items.length / 2), items.length - 1].filter((i, k, all) => i >= 0 && i < items.length && all.indexOf(i) === k).map((i) => items[i]!), examples = some.flatMap(({ item, group }) => (item.questions[0] ? [{ prompt: item.questions[0].prompt, answer: item.questions[0].answer, section: item.section || (lib.groups.length > 1 ? group : '') }] : []));
  if (!examples.length) for (const g of lib.groups) if (g.verse) examples.push({ prompt: g.title, answer: g.verse.all.slice(0, 2).map((u) => u.text).join('\n'), section: '' });
  return { kind: n ? 'cards' : lib.pages.length || lib.words ? 'prose' : 'unknown', title: lib.title, count: n || lib.words, columns: lib.table?.columns ?? [], heading: !!lib.table?.heading, examples, left: leftOut({ ...none(), lost: lib.left.lost }), pages: lib.pages.length };
}

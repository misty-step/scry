/** What someone keeps in files: one of them, or a folder that arrives as a zip. Words are read, pictures and sounds are found by name, and nothing is ever run. */
import { Fault } from '../env.ts';
import { plainText } from '../make/read/type.ts';
import type { Bytes } from './bytes.ts';
import { whole } from './bytes.ts';
import type { Media } from './pictures.ts';
import { none, lose, type Tally } from './tally.ts';
import { contents, unpack } from './zip.ts';

export interface Sheet { /** Folders and name, without the folder everything is in. */ path: string; text: string }
export interface Folder { title: string; sheets: Sheet[]; media: Map<string, Media>; left: Tally; /** Many files, not one. */ many: boolean }

const TEXT = /\.(md|markdown|mdown|txt|text|csv|tsv|tab)$/i, MEDIA = /\.(png|jpe?g|gif|webp|avif|mp3|m4a|ogg|oga|opus|wav|flac|aac)$/i, HIDDEN = /(^|\/)(\.[^/]+|node_modules)(\/|$)/;
const ONE = 8 << 20, ALL = 48 << 20, FILES = 20_000;
/** The name a file is known by when a note mentions it. */
export const named = (path: string) => decodeURIComponentSafe(path).split('/').at(-1)!.normalize('NFC').toLowerCase();
const decodeURIComponentSafe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

export async function folder(file: Bytes, name: string, zip: boolean): Promise<Folder> {
  const title = name.replace(/\.[a-z0-9]{1,8}$/i, ''), left = none(), media = new Map<string, Media>(), sheets: Sheet[] = [];
  if (!zip) {
    if (file.size > 24 << 20) throw new Fault('too_much', 'That is a very large text file.', 'Split it into parts under 24 MB.');
    const text = plainText(await whole(file.pull(0, file.size), 24 << 20)); if (text === null) throw new Fault('bad_input', 'Scry cannot read that file.', 'Send an Anki package, a CSV, Markdown or text file, or a Scry export.');
    return { title, sheets: [{ path: name, text }], media, left, many: false };
  }
  const list = [...(await contents(file)).values()].filter((e) => !HIDDEN.test(e.name)), top = list[0]?.name.split('/')[0] ?? '', inside = list.length > 0 && list.every((e) => e.name.startsWith(top + '/')); let size = 0;
  if (list.length > FILES) throw new Fault('too_much', `There are ${list.length.toLocaleString('en-US')} files in that folder.`, 'Bring one part of it at a time.');
  for (const e of list) {
    const path = inside ? e.name.slice(top.length + 1) : e.name;
    if (MEDIA.test(path)) { const key = named(path); if (!media.has(key)) media.set(key, { name: path.split('/').at(-1)!, size: e.size, packed: e.packed, mark: `${e.sum} ${e.size}`, bytes: (most) => whole(unpack(file, e), most) }); continue; }
    if (!TEXT.test(path)) { lose(left, 'unread', path); continue; }
    size += e.size; if (e.size > ONE || size > ALL) { lose(left, 'unread', path); continue; }
    const text = plainText(await whole(unpack(file, e), ONE)); if (text === null) lose(left, 'unread', path); else if (text.trim()) sheets.push({ path, text });
  }
  return { title: inside && /^(archive|folder|notes|files?)(\s*\d*)?$/i.test(title) ? top : title, sheets: sheets.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true })), media, left, many: true };
}

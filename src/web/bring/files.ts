/** Getting things from someone's device to Scry: what each file is, a folder folded into one, a large file in pieces that survive a lost connection. */
import type { Arriving } from '../../shared/bring';
import { Problem, send, tz } from '../lib/api';
import { at } from '../lib/mount';

/** A file, and where it was in the folder it came from. */
export interface Given { file: File; path: string }
const PACK = /\.(apkg|colpkg|zip)$/i, NOTE = /\.(md|markdown|mdown|txt|text|csv|tsv|tab)$/i, SEEN = /\.(png|jpe?g|gif|webp|avif|mp3|m4a|ogg|oga|opus|wav|flac|aac)$/i, READ = /\.(pdf|docx|pptx|xlsx|epub|html?|heic|heif|mp4|mov|webm|m4v)$/i, HIDDEN = /(^|\/)(\.[^/]+|node_modules|__MACOSX)(\/|$)/;

/** `packs` hold questions already and come in whole. `notes` may. `material` is something to make questions from. `odd` is left to the server, which says why it cannot be read. */
export interface Sorted { packs: File[]; notes: Given[]; material: File[]; odd: File[] }
export function sorted(given: Given[]): Sorted {
  const seen = given.filter((g) => !HIDDEN.test(g.path)), of = (is: RegExp) => seen.filter((g) => is.test(g.path)), written = of(NOTE), pictures = of(SEEN), files = (l: Given[]) => l.map((g) => g.file);
  // A picture beside some notes belongs to them. By itself it is something to learn from.
  const beside = written.length > 0, odd = seen.filter((g) => ![PACK, NOTE, SEEN, READ].some((is) => is.test(g.path)));
  return { packs: files(of(PACK)), notes: beside ? [...written, ...pictures] : [], material: files([...(beside ? [] : pictures), ...of(READ)]), odd: beside || seen.length > odd.length ? [] : files(odd) };
}

export const picked = (list: FileList | File[]): Given[] => [...list].map((file) => ({ file, path: file.webkitRelativePath || file.name }));
/** What was let go of over the page, folders opened. The browser forgets what was dropped as soon as the event is over, so ask for all of it at once. */
export function dropped(data: DataTransfer): Promise<Given[]> {
  const entries = [...data.items].flatMap((i) => { const e = i.kind === 'file' ? i.webkitGetAsEntry?.() : null; return e ? [e] : []; }), files = picked(data.files);
  return entries.length ? Promise.all(entries.map((e) => walk(e, ''))).then((l) => l.flat()) : Promise.resolve(files);
}
async function walk(e: FileSystemEntry, under: string): Promise<Given[]> {
  const path = under + e.name; if (HIDDEN.test(path)) return [];
  if (e.isFile) return [{ path, file: await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no)) }];
  const reader = (e as FileSystemDirectoryEntry).createReader(), out: Given[] = [];
  for (;;) { const list = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no)); if (!list.length) return out; for (const x of list) out.push(...(await walk(x, path + '/'))); }
}

/** Many files as one. The words are packed tighter; pictures and sounds already are. */
export async function folded(given: Given[], name: string, say: (share: number) => void): Promise<File> {
  const { Zip, ZipDeflate, ZipPassThrough } = await import('fflate'), parts: BlobPart[] = [];
  await new Promise<void>((ok, no) => {
    const zip = new Zip((e, chunk, last) => { if (e) no(e); else { parts.push(chunk as Uint8Array<ArrayBuffer>); if (last) ok(); } });
    void (async () => { for (const [i, { file, path }] of given.entries()) { const into = NOTE.test(path) ? new ZipDeflate(path, { level: 6 }) : new ZipPassThrough(path); zip.add(into); into.push(new Uint8Array(await file.arrayBuffer()), true); say((i + 1) / given.length); } zip.end(); })().catch(no);
  });
  return new File(parts, `${name}.zip`, { type: 'application/zip' });
}

/** One request that says how far it is. */
const push = (method: 'POST' | 'PUT', path: string, body: Blob, type: string, sent: (bytes: number) => void, stop: AbortSignal) => new Promise<unknown>((done, fail) => {
  const x = new XMLHttpRequest(), end = () => x.abort(); x.open(method, at(path)); x.setRequestHeader('content-type', type); x.setRequestHeader('x-scry-tz', tz); x.responseType = 'json';
  x.upload.onprogress = (e) => sent(e.loaded); x.onloadend = () => stop.removeEventListener('abort', end); x.onabort = () => fail(new DOMException('Stopped', 'AbortError')); x.onerror = () => fail(new Problem('offline', 'The connection was lost.', 'Try again when you are back.'));
  x.onload = () => { if (x.status < 300) { done(x.response); return; } const e = (x.response as { error?: { code: string; message: string; fix: string } } | null)?.error; fail(new Problem(e?.code ?? 'broken', e?.message ?? 'That file did not go through.', e?.fix ?? 'Try again.', x.status)); };
  if (stop.aborted) end(); else { stop.addEventListener('abort', end); x.send(body); }
});
const rest = (ms: number, stop: AbortSignal) => new Promise<void>((ok) => { const t = setTimeout(over, ms); function over() { clearTimeout(t); removeEventListener('online', over); stop.removeEventListener('abort', over); ok(); } addEventListener('online', over); stop.addEventListener('abort', over); });
/** How much has gone, or that the connection is lost. */
export type Say = (share: number | 'lost') => void;
/** Try again for about two minutes, sooner when the connection is back. What was refused stays refused. */
async function patiently<T>(run: () => Promise<T>, stop: AbortSignal, say: Say): Promise<T> {
  for (let n = 0; ; n++) try { return await run(); } catch (e) { if (n > 6 || !(e instanceof Problem) || (e.code !== 'offline' && e.status < 500)) throw e; if (e.code === 'offline') say('lost'); await rest(Math.min(30_000, 1000 * 2 ** n), stop); }
}

const LARGE = 10 << 20, AT_ONCE = 3;
/** Send one file, and get the ID it has from then on. */
export async function sent(file: File, say: Say, stop: AbortSignal): Promise<string> {
  const type = file.type || 'application/octet-stream', part = (n: number) => say(Math.min(1, n / Math.max(1, file.size)));
  if (file.size <= LARGE) return ((await patiently(() => push('POST', 'api/v2/files?name=' + encodeURIComponent(file.name), file, type, part, stop), stop, say)) as { id: string }).id;
  const { id, piece, pieces } = (await (await patiently(() => send('api/v2/files/pieces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: file.name, type, size: file.size }), signal: stop }), stop, say)).json()) as Arriving;
  const there = new Array<number>(pieces).fill(0); let next = 1;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next <= pieces) { const n = next++; await patiently(() => push('PUT', `api/v2/files/pieces/${id}/${n}`, file.slice((n - 1) * piece, n * piece), type, (b) => { there[n - 1] = Math.min(b, piece); part(there.reduce((x, y) => x + y, 0)); }, stop), stop, say); } }));
  await patiently(() => send(`api/v2/files/pieces/${id}`, { method: 'POST', signal: stop }), stop, say); return id;
}
/** A first line that only names the columns: no name for what is under them. */
const HEADING = /^\W*(?:front|questions?|terms?|words?|prompts?|q)\W*(?:\t|::|[,;|])\W*(?:back|answers?|definitions?|meanings?|translations?|a)\W*(?:(?:\t|[,;|]).*)?$/i;
/** Something copied from somewhere, as a file named after its first line, or after the first of a list. */
export function pasted(text: string): File {
  const lines = text.trim().split('\n'), line = (lines.length > 1 && HEADING.test(lines[0]!) ? lines[1]! : lines[0]!).replace(/^\s*(?:q|question|front)\s*\d*\s*[:.)]\s*(?=\S)/i, ''), cut = line.split(/\t|::|[,;](?=\S)/)[0]!, name = cut.replace(/[\\/:*?"<>|#]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim() || 'Pasted';
  return new File([text], `${name}${cut.length < line.length && text.trim().includes('\n') ? ' and more' : ''}.txt`, { type: 'text/plain' });
}

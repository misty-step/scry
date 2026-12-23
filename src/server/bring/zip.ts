/** Reading a zip without loading it: its list of contents first, then one thing at a time. And writing one as it is being made. */
import { Decompress as Unzstd } from 'fzstd';
import { Fault } from '../env.ts';
import { each, join, type Bytes } from './bytes.ts';

export interface Entry { name: string; method: number; packed: number; size: number; sum: number; at: number; locked: boolean }
const u16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8), u32 = (b: Uint8Array, i: number) => (u16(b, i) | (u16(b, i + 2) << 16)) >>> 0, u64 = (b: Uint8Array, i: number) => u32(b, i) + u32(b, i + 4) * 2 ** 32;
const broken = () => new Fault('bad_input', 'That file is damaged, or it did not finish copying.', 'Export or download it again, then send the new one.');

/** What is inside, by name. Entries with unsafe names are kept out: nothing in a zip may point outside it. */
export async function contents(file: Bytes): Promise<Map<string, Entry>> {
  const tail = await file.read(Math.max(0, file.size - 66_000), 66_000); let end = tail.length - 22;
  while (end >= 0 && u32(tail, end) !== 0x06054b50) end--;
  if (end < 0) throw broken();
  let count = u16(tail, end + 10), size = u32(tail, end + 12), from = u32(tail, end + 16);
  if (count === 0xffff || size === 0xffffffff || from === 0xffffffff) {                   // more than 65,535 things in it, or over 4 GB
    const where = end >= 20 && u32(tail, end - 20) === 0x07064b50 ? u64(tail, end - 12) : -1, wide = where >= 0 ? await file.read(where, 56) : new Uint8Array();
    if (wide.length < 56 || u32(wide, 0) !== 0x06064b50) throw broken();
    count = u64(wide, 32); size = u64(wide, 40); from = u64(wide, 48);
  }
  if (count > 400_000 || size > 64 << 20 || from + size > file.size) throw broken();
  const list = await file.read(from, size), out = new Map<string, Entry>(), read = new TextDecoder(); let i = 0;
  for (let n = 0; n < count; n++) {
    if (i + 46 > list.length || u32(list, i) !== 0x02014b50) throw broken();
    const flags = u16(list, i + 8), long = u16(list, i + 28), extra = u16(list, i + 30), note = u16(list, i + 32), name = read.decode(list.subarray(i + 46, i + 46 + long)).normalize('NFC');
    const e: Entry = { name, method: u16(list, i + 10), packed: u32(list, i + 20), size: u32(list, i + 24), sum: u32(list, i + 16), at: u32(list, i + 42), locked: (flags & 1) === 1 };
    for (let x = i + 46 + long, stop = x + extra; x + 4 <= stop; x += 4 + u16(list, x + 2)) if (u16(list, x) === 1) { let v = x + 4; if (e.size === 0xffffffff) { e.size = u64(list, v); v += 8; } if (e.packed === 0xffffffff) { e.packed = u64(list, v); v += 8; } if (e.at === 0xffffffff) e.at = u64(list, v); }
    i += 46 + long + extra + note;
    if (!name.endsWith('/') && !/(^|[\\/])\.\.([\\/]|$)|^[\\/]|^[a-z]:|\0/i.test(name) && !/(^|\/)(__MACOSX\/|\.DS_Store$|\._)/.test(name)) out.set(name, e);
  }
  return out;
}

/** One file's packed bytes, in a single request. A few words stand before them, and only those words say how many, so a little more than enough is asked for. */
async function* packed(file: Bytes, e: Entry): AsyncIterable<Uint8Array> {
  const room = 30 + e.name.length * 3 + 600; let held: Uint8Array = new Uint8Array(), skip = -1, left = e.packed;
  for await (const chunk of file.pull(e.at, room + e.packed)) {
    let b = chunk;
    if (skip < 0) {
      held = held.length ? join([held, b]) : b; if (held.length < 30) continue; if (u32(held, 0) !== 0x04034b50) throw broken();
      skip = 30 + u16(held, 26) + u16(held, 28); b = held; if (skip > room) { yield* file.pull(e.at + skip, e.packed); return; }
    }
    if (skip) { const n = Math.min(skip, b.length); b = b.subarray(n); skip -= n; } if (b.length > left) b = b.subarray(0, left);
    if (b.length) { left -= b.length; yield b; } if (!skip && !left) return;
  }
  if (left || skip) throw broken();
}
/** One thing out of the zip, unpacked as it is read. */
export async function* unpack(file: Bytes, e: Entry): AsyncIterable<Uint8Array> {
  if (e.locked) throw new Fault('bad_input', 'That file has a password.', 'Save it without one, then send it again.');
  const raw = packed(file, e);
  if (e.method === 0) yield* raw;
  else if (e.method === 8) yield* inflate(raw);
  else if (e.method === 93) yield* unzstd(raw);
  else throw new Fault('bad_input', 'That zip was packed in a way Scry cannot read.', 'Make it again with the usual settings.');
}

/** `deflate-raw` is the runtime's own code: fast, and it holds almost nothing. */
export async function* inflate(from: AsyncIterable<Uint8Array>, kind: CompressionFormat = 'deflate-raw'): AsyncIterable<Uint8Array> {
  const through = new DecompressionStream(kind), write = through.writable.getWriter();
  const fed = (async () => { for await (const chunk of from) await write.write(chunk as Uint8Array<ArrayBuffer>); await write.close(); })().catch((e: unknown) => { void write.abort(e).catch(() => undefined); });
  try { yield* each(through.readable as ReadableStream<Uint8Array>); } catch (e) { if (e instanceof Fault) throw e; throw broken(); }
  await fed;
}

/** The newest Anki packs with zstd. Its window may be large, so refuse a frame that asks for more than we have. */
export async function* unzstd(from: AsyncIterable<Uint8Array>): AsyncIterable<Uint8Array> {
  let out: Uint8Array[] = []; const z = new Unzstd((chunk) => { if (chunk.length) out.push(chunk.slice()); });
  let first = true;
  try {
    for await (const chunk of from) { if (first && window(chunk) > 64 << 20) throw broken(); first = false; for (let i = 0; i < chunk.length; i += 1 << 17) { z.push(chunk.subarray(i, i + (1 << 17))); if (out.length) { yield* out; out = []; } } }
    z.push(new Uint8Array(), true); yield* out;
  } catch (e) { if (e instanceof Fault) throw e; throw broken(); }
}
/** How much memory a zstd frame will want, from its first bytes. */
function window(b: Uint8Array): number {
  if (b.length < 14 || u32(b, 0) !== 0xfd2fb528) return 0;
  const d = b[4]!, single = (d >> 5) & 1, dict = [0, 1, 2, 4][d & 3]!;
  if (!single) { const w = b[5]!; return 2 ** (10 + (w >> 3)) * (1 + (w & 7) / 8); }
  const i = 5 + dict, kind = d >> 6; return kind === 0 ? b[i]! : kind === 1 ? u16(b, i) + 256 : kind === 2 ? u32(b, i) : u64(b, i);
}

// ── Writing ──────────────────────────────────────────────────────────────────

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export const crc = (b: Uint8Array, from = 0) => { let c = ~from; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]!) & 255]! ^ (c >>> 8); return ~c >>> 0; };

export interface Thing { name: string; data: Uint8Array | AsyncIterable<Uint8Array>; /** Pictures and packages do not get smaller by being pressed again. */ asIs?: boolean }
const once = async function* (b: Uint8Array) { yield b; };
/** Numbers low byte first, as wide as they say. */
function little(...n: [value: number, bytes: number][]): Uint8Array<ArrayBuffer> { const out = new Uint8Array(n.reduce((s, x) => s + x[1], 0)); let at = 0; for (let [v, w] of n) for (; w--; v = Math.floor(v / 256)) out[at++] = v % 256; return out; }
const FULL = 0xffffffff;

/** A zip made as it is read. Nothing is held but the list of what went by, so it may be larger than memory. */
export async function* zipped(things: AsyncIterable<Thing>, at = new Date()): AsyncIterable<Uint8Array> {
  const list: Uint8Array[] = [], when = ((at.getUTCFullYear() - 1980) * 512 + (at.getUTCMonth() + 1) * 32 + at.getUTCDate()) * 65536 + at.getUTCHours() * 2048 + at.getUTCMinutes() * 32 + (at.getUTCSeconds() >> 1), encode = new TextEncoder(); let pos = 0;
  const seen = new Set<string>();
  for await (const { name, data, asIs } of things) {
    if (seen.has(name)) continue; seen.add(name);
    const from = pos, title = encode.encode(name), method = asIs ? 0 : 8, head = little([0x04034b50, 4], [20, 2], [0x0808, 2], [method, 2], [when, 4], [0, 4], [0, 4], [0, 4], [title.length, 2], [0, 2]); let sum = 0, size = 0, packed = 0;
    yield head; yield title; pos += head.length + title.length;
    const read = async function* () { for await (const b of data instanceof Uint8Array ? once(data) : data) { sum = crc(b, sum); size += b.length; yield b; } };
    for await (const b of asIs ? read() : deflate(read())) { packed += b.length; yield b; } pos += packed;
    const wide = size >= FULL || packed >= FULL, tail = little([0x08074b50, 4], [sum, 4], [packed, wide ? 8 : 4], [size, wide ? 8 : 4]); yield tail; pos += tail.length;
    const extra = from >= FULL || wide ? little([1, 2], [24, 2], [size, 8], [packed, 8], [from, 8]) : new Uint8Array(), cap = (n: number) => (extra.length ? FULL : n);
    list.push(little([0x02014b50, 4], [45, 2], [extra.length ? 45 : 20, 2], [0x0808, 2], [method, 2], [when, 4], [sum, 4], [cap(packed), 4], [cap(size), 4], [title.length, 2], [extra.length, 2], [0, 8], [0, 2], [cap(from), 4]), title, extra);
  }
  const begin = pos, n = seen.size; let size = 0; for (const b of list) { size += b.length; if (b.length) yield b; }
  if (n >= 0xffff || begin >= FULL) yield little([0x06064b50, 4], [44, 8], [45, 2], [45, 2], [0, 4], [0, 4], [n, 8], [n, 8], [size, 8], [begin, 8], [0x07064b50, 4], [0, 4], [begin + size, 8], [1, 4]);
  yield little([0x06054b50, 4], [0, 4], [Math.min(n, 0xffff), 2], [Math.min(n, 0xffff), 2], [Math.min(size, FULL), 4], [Math.min(begin, FULL), 4], [0, 2]);
}

/** The runtime's own compression, fed a piece at a time. */
async function* deflate(from: AsyncIterable<Uint8Array>): AsyncIterable<Uint8Array> {
  const through = new CompressionStream('deflate-raw'), write = through.writable.getWriter(); let wrong: unknown;
  const fed = (async () => { for await (const b of from) await write.write(b as Uint8Array<ArrayBuffer>); await write.close(); })().catch((e: unknown) => { wrong = e; void write.abort(e).catch(() => undefined); });
  try { yield* each(through.readable as ReadableStream<Uint8Array>); } catch (e) { throw wrong ?? e; } await fed; if (wrong) throw wrong;
}
/** Pieces as a stream to answer a request with. Whoever stops listening stops the work. */
export function streamed(from: AsyncIterable<Uint8Array>): ReadableStream<Uint8Array> {
  const it = from[Symbol.asyncIterator]();
  return new ReadableStream({ async pull(c) { try { const { done, value } = await it.next(); if (done) c.close(); else c.enqueue(value); } catch (e) { c.error(e); } }, async cancel() { await it.return?.(); } });
}

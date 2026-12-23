/** Something with bytes in it that can be read a piece at a time: a file in storage, or a small one held in memory. A two-gigabyte collection is never in memory at once. */
import { Fault, type Env } from '../env.ts';

export interface Bytes {
  size: number;
  read(from: number, length: number): Promise<Uint8Array>;
  /** The same bytes as they arrive, for reading straight through. */
  pull(from: number, length: number): AsyncIterable<Uint8Array>;
}

export const inMemory = (data: Uint8Array): Bytes => ({
  size: data.length,
  read: async (from, length) => data.subarray(from, Math.min(data.length, from + length)),
  async *pull(from, length) { const end = Math.min(data.length, from + length); for (let at = from; at < end; at += 1 << 20) yield data.subarray(at, Math.min(end, at + (1 << 20))); },
});

export async function inStorage(files: Env['FILES'], key: string): Promise<Bytes> {
  const head = await files.head(key); if (!head) throw new Fault('not_found', 'That file is no longer here.', 'Send it again.');
  const get = async (from: number, length: number) => { const o = await files.get(key, { range: { offset: from, length: Math.max(1, Math.min(length, head.size - from)) } }); if (!o) throw new Fault('not_found', 'That file is no longer here.', 'Send it again.'); return o; };
  return {
    size: head.size,
    read: async (from, length) => (from >= head.size || length <= 0 ? new Uint8Array() : new Uint8Array(await (await get(from, length)).arrayBuffer())),
    async *pull(from, length) { if (from < head.size && length > 0) yield* each((await get(from, length)).body as ReadableStream<Uint8Array>); },
  };
}

/** A stream's pieces. Stopping early lets go of the rest. */
export async function* each(stream: ReadableStream<Uint8Array>): AsyncIterable<Uint8Array> {
  const reader = stream.getReader(); let whole = false;
  try { for (;;) { const { done, value } = await reader.read(); if (done) { whole = true; return; } yield value; } } finally { if (!whole) await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

const PART = 8 << 20;
/**
 * Keep bytes as they arrive without knowing how many there will be: in memory while they are few, in storage under `key` once they are not.
 * `most` guards against a small file that unpacks into something enormous.
 */
export async function keep(files: Env['FILES'], key: string, from: AsyncIterable<Uint8Array>, most: number, small = 24 << 20): Promise<Bytes> {
  let held: Uint8Array[] = [], size = 0, total = 0, part = 1; let up: R2MultipartUpload | null = null; const parts: R2UploadedPart[] = [];
  const flat = (n: number) => { const out = new Uint8Array(n); let w = 0; while (w < n) { const h = held[0]!, take = Math.min(h.length, n - w); out.set(h.subarray(0, take), w); w += take; if (take === h.length) held.shift(); else held[0] = h.subarray(take); } size -= n; return out; };
  try {
    for await (const chunk of from) {
      held.push(chunk); size += chunk.length; total += chunk.length;
      if (total > most) throw new Fault('too_much', 'That file unpacks into far more than it should.', 'Export it again, and send the new file.');
      if (!up && total > small) up = await files.createMultipartUpload(key);
      while (up && size >= PART) parts.push(await up.uploadPart(part++, flat(PART)));
    }
    if (!up) return inMemory(flat(size));
    if (size) parts.push(await up.uploadPart(part++, flat(size)));
    await up.complete(parts);
  } catch (e) { await up?.abort().catch(() => undefined); throw e; }
  return inStorage(files, key);
}

export async function whole(from: AsyncIterable<Uint8Array>, most = 64 << 20): Promise<Uint8Array> {
  const held: Uint8Array[] = []; let size = 0;
  for await (const chunk of from) { held.push(chunk); size += chunk.length; if (size > most) throw new Fault('too_much', 'Something in that file is too large to read.'); }
  return join(held, size);
}
export function join(parts: Uint8Array[], size = parts.reduce((n, p) => n + p.length, 0)): Uint8Array { if (parts.length === 1) return parts[0]!; const out = new Uint8Array(size); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; }

export const words = (b: Uint8Array) => new TextDecoder().decode(b);
export const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

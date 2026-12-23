/** What was piped in, and the answer to a short question. */
import { fstatSync } from 'node:fs';
import type { Io } from './terminal.ts';

/** Everything on standard input. With `patience`, only if something arrives in that many milliseconds: a program that starts this one may leave it open and empty. */
export async function allOf(io: Io, patience = 0): Promise<Buffer> {
  const all: Buffer[] = [], from = io.in; if (patience && !(await Promise.race([new Promise<boolean>((r) => { from.once('readable', () => r(true)); from.once('end', () => r(true)); }), new Promise<boolean>((r) => setTimeout(() => r(false), patience))]))) { from.destroy(); return Buffer.alloc(0); }
  for await (const chunk of from) all.push(typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer)); return Buffer.concat(all);
}
/** Whether something is being piped in, as far as that can be told without reading. */
export function piped(io: Io): boolean { if (io.in.isTTY) return false; if (io.in !== process.stdin) return true; try { const s = fstatSync(0); return s.isFIFO() || s.isFile() || s.isSocket(); } catch { return false; } }
/** Yes only when they say so. */
export async function agreed(io: Io, ask: string): Promise<boolean> {
  const { createInterface } = await import('node:readline/promises'), r = createInterface({ input: io.in, output: io.err }); try { return /^\s*y(es)?\s*$/i.test(await r.question(ask + ' (y/N) ')); } catch { return false; } finally { r.close(); }
}

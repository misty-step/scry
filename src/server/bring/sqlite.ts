/**
 * Reading a SQLite file with nothing but arithmetic: its tables, a page at a time.
 * A Worker cannot load SQLite itself, and a large collection would not fit in memory if it could. Written from https://sqlite.org/fileformat2.html.
 * It never sorts or compares, so a database whose collations we do not have reads like any other. The file may be hostile: every pointer is checked.
 */
import { Fault } from '../env.ts';
import type { Bytes } from './bytes.ts';

export type Cell = null | number | string | Uint8Array;
interface Table { root: number; /** Where each column is stored; -1 is the row's own number. */ columns: Map<string, number>; rowid: boolean }

const broken = () => new Fault('bad_input', 'The collection in that file is damaged.', 'In Anki choose Tools, then Check Database. Then export it again.');
const CHUNK = 1 << 20, CHUNKS = 12, MOST = 32 << 20;

export class Sqlite {
  private chunks = new Map<number, Uint8Array>();
  private text = new TextDecoder();
  private constructor(private file: Bytes, private page: number, private usable: number, private pages: number) {}
  tables = new Map<string, Table>();

  static async open(file: Bytes): Promise<Sqlite> {
    const h = await file.read(0, 100);
    if (h.length < 100 || new TextDecoder().decode(h.subarray(0, 15)) !== 'SQLite format 3') throw broken();
    const size = (h[16]! << 8) | h[17]!, page = size === 1 ? 65_536 : size;
    if (page < 512 || page & (page - 1)) throw broken();
    const db = new Sqlite(file, page, page - h[20]!, Math.floor(file.size / page));
    if (h[59] === 2 || h[59] === 3) db.text = new TextDecoder(h[59] === 2 ? 'utf-16le' : 'utf-16be');
    db.tables.set('sqlite_schema', { root: 1, rowid: true, columns: new Map([['type', 0], ['name', 1], ['root', 3], ['sql', 4]]) });
    for await (const rows of db.rows('sqlite_schema', ['type', 'name', 'root', 'sql'])) for (const [type, name, root, sql] of rows) if (type === 'table' && typeof root === 'number' && root > 0 && typeof sql === 'string') db.tables.set(String(name).toLowerCase(), { root, ...layout(sql) });
    return db;
  }

  has(table: string, ...columns: string[]) { const t = this.tables.get(table); return !!t && columns.every((c) => t.columns.has(c)); }

  /**
   * Every row of a table, a page of them at a time, with just the columns asked for. A column the file does not have reads as null.
   * Rows come in the order of their numbers, or, with `anyhow`, in the order the file keeps them: a table that grew in no particular order has its pages all over the file, and fetching them as they come would read the same megabytes again and again.
   */
  async *rows(table: string, columns: string[], anyhow = false): AsyncGenerator<Cell[][]> {
    const t = this.tables.get(table); if (!t) return;
    const at = columns.map((c) => t.columns.get(c) ?? -2), slots: number[] = []; let last = -1;
    at.forEach((stored, out) => { if (stored >= 0) { slots[stored] = out; last = Math.max(last, stored); } });
    const want: Want = { slots, last, n: columns.length, self: at.flatMap((s, i) => (s === -1 ? [i] : [])) };
    if (anyhow && t.rowid) for (const n of await this.leaves(t.root)) { const { b, from } = await this.at(n), rows = await this.leaf(b, from, n === 1 ? from + 100 : from, want); if (rows.length) yield rows; }
    else yield* this.walk(t.root, want, 0, { left: this.pages + 8 });
  }
  /** The pages of a table that hold rows, in the order of the file. They are all equally deep, so only the pages above them are read to find them. */
  private async leaves(root: number): Promise<number[]> {
    const inner = async (n: number) => { const { b, from } = await this.at(n), base = n === 1 ? from + 100 : from; if (b[base] !== 5) return null; return this.children(b, from, base); };
    let level = [root], depth = 0; for (let n = root; ; depth++) { const under = await inner(n); if (!under) break; if (depth > 24) throw broken(); n = under[0]!; }
    for (; depth > 0; depth--) { const under: number[] = []; for (const n of level) { for (const c of (await inner(n)) ?? []) under.push(c); if (under.length > this.pages) throw broken(); } level = under; }
    return level.sort((a, b) => a - b);
  }
  private children(b: Uint8Array, from: number, base: number): number[] {
    const count = (b[base + 3]! << 8) | b[base + 4]!, list = base + 12, out: number[] = []; if (list + count * 2 > from + this.page) throw broken();
    for (let i = 0; i < count; i++) { const c = from + ((b[list + i * 2]! << 8) | b[list + i * 2 + 1]!); if (c + 4 > from + this.page) throw broken(); out.push(be32(b, c)); }
    out.push(be32(b, base + 8)); return out;
  }
  /** A whole small table at once. */
  async all(table: string, columns: string[], most = 200_000): Promise<Cell[][]> { const out: Cell[][] = []; for await (const rows of this.rows(table, columns)) { for (const r of rows) out.push(r); if (out.length > most) throw broken(); } return out; }

  private async *walk(n: number, want: Want, depth: number, budget: { left: number }): AsyncGenerator<Cell[][]> {
    if (depth > 24 || --budget.left < 0) throw broken();                                     // a loop, not a tree
    const { b, from } = await this.at(n), base = n === 1 ? from + 100 : from, kind = b[base]!, table = kind === 5 || kind === 13;
    if (kind === 10 || kind === 13) { const rows = await this.leaf(b, from, base, want); if (rows.length) yield rows; return; }
    if (kind !== 2 && kind !== 5) throw broken();
    const under = this.children(b, from, base), cells = table ? [] : under.slice(0, -1).map((_, i) => ((b[base + 12 + i * 2]! << 8) | b[base + 13 + i * 2]!) + 4);
    for (const [i, child] of under.entries()) {
      yield* this.walk(child, want, depth + 1, budget);
      if (i < cells.length) { const p = await this.at(n); yield [await this.row(p.b, p.from, p.from + cells[i]!, false, want)]; }     // in a table without row numbers, inner pages hold rows too
    }
  }
  /** The rows of a page that has no pages under it. */
  private async leaf(b: Uint8Array, from: number, base: number, want: Want): Promise<Cell[][]> {
    const kind = b[base], count = (b[base + 3]! << 8) | b[base + 4]!, list = base + 8, rows: Cell[][] = []; if ((kind !== 10 && kind !== 13) || list + count * 2 > from + this.page) throw broken();
    for (let i = 0; i < count; i++) { const c = from + ((b[list + i * 2]! << 8) | b[list + i * 2 + 1]!); if (c >= from + this.page) throw broken(); const row = this.row(b, from, c, kind === 13, want); rows.push(row instanceof Promise ? await row : row); }
    return rows;
  }

  /** One row. Only a row too long for its page has to wait for more of the file. */
  private row(b: Uint8Array, from: number, c: number, table: boolean, want: Want): Cell[] | Promise<Cell[]> {
    const U = this.usable, size = varint(b, c); let at = next; let rowid: number | null = null;
    if (table) { rowid = varint(b, at); at = next; }
    if (size > MOST) throw broken();
    const X = table ? U - 35 : Math.floor(((U - 12) * 64) / 255) - 23;
    if (size <= X) { if (at + size > from + this.page) throw broken(); return this.record(b, at, at + size, rowid, want); }
    const M = Math.floor(((U - 12) * 32) / 255) - 23, K = M + ((size - M) % (U - 4)), here = K <= X ? K : M;
    if (at + here + 4 > from + this.page) throw broken();
    const long = new Uint8Array(size); long.set(b.subarray(at, at + here)); const first = be32(b, at + here);
    return (async () => {
      let w = here, more = first;
      while (w < size) { if (!more || more > this.pages) throw broken(); const p = await this.at(more), take = Math.min(U - 4, size - w); long.set(p.b.subarray(p.from + 4, p.from + 4 + take), w); w += take; more = be32(p.b, p.from); }
      return this.record(long, 0, size, rowid, want);
    })();
  }

  private record(b: Uint8Array, start: number, end: number, rowid: number | null, want: Want): Cell[] {
    const out = new Array<Cell>(want.n).fill(null), head = start + varint(b, start); let h = next, body = head;
    if (head > end) throw broken();
    for (const i of want.self) out[i] = rowid;
    for (let col = 0; h < head && col <= want.last; col++) {
      const type = varint(b, h); h = next;
      const size = type >= 12 ? (type - (type & 1 ? 13 : 12)) / 2 : SIZES[type]!, slot = want.slots[col];
      if (body + size > end) throw broken();
      if (slot !== undefined) out[slot] = type >= 12 ? (type & 1 ? this.text.decode(b.subarray(body, body + size)) : b.slice(body, body + size)) : number(b, body, type);
      body += size;
    }
    return out;
  }

  /** The bytes a page is in, and where it starts in them. Pages are read a megabyte at a time and the oldest let go. */
  private async at(n: number): Promise<{ b: Uint8Array; from: number }> {
    if (n < 1 || n > this.pages) throw broken();
    const each = Math.max(CHUNK, this.page), k = Math.floor(((n - 1) * this.page) / each); let b = this.chunks.get(k);
    if (b) { this.chunks.delete(k); this.chunks.set(k, b); }
    else { b = await this.file.read(k * each, each); this.chunks.set(k, b); if (this.chunks.size > CHUNKS) this.chunks.delete(this.chunks.keys().next().value!); }
    const from = (n - 1) * this.page - k * each; if (from + this.page > b.length) throw broken();
    return { b, from };
  }
}
interface Want { /** stored column → place in the answer */ slots: number[]; last: number; n: number; self: number[] }

const SIZES = [0, 1, 2, 3, 4, 6, 8, 8, 0, 0, 0, 0];
const be32 = (b: Uint8Array, i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
/** Where the last varint ended. */
let next = 0;
function varint(b: Uint8Array, i: number): number { let v = 0; for (let k = 0; k < 8; k++) { const x = b[i++]!; v = v * 128 + (x & 127); if (x < 128) { next = i; return v; } } v = v * 256 + b[i++]!; next = i; return v >= 2 ** 63 ? v - 2 ** 64 : v; }
const f64 = new DataView(new ArrayBuffer(8));
function number(b: Uint8Array, i: number, type: number): Cell {
  switch (type) {
    case 0: return null; case 8: return 0; case 9: return 1;
    case 1: return (b[i]! << 24) >> 24; case 2: return ((b[i]! << 24) >> 16) | b[i + 1]!; case 3: return ((b[i]! << 24) >> 8) | (b[i + 1]! << 8) | b[i + 2]!;
    case 4: return be32(b, i) | 0; case 5: return (((b[i]! << 24) >> 16) | b[i + 1]!) * 2 ** 32 + be32(b, i + 2); case 6: return (be32(b, i) | 0) * 2 ** 32 + be32(b, i + 4);
    case 7: for (let k = 0; k < 8; k++) f64.setUint8(k, b[i + k]!); return f64.getFloat64(0);
    default: throw broken();
  }
}

/** Column names, and where each is stored, from the words that made the table. */
export function layout(sql: string): Omit<Table, 'root'> {
  const tokens = sql.match(/--[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|'(?:[^']|'')*'|[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*|[^\s\w]|\d[\w.]*/g)?.filter((t) => !/^(--|\/\*)/.test(t)) ?? [];
  const bare = (t: string) => (/^["`[]/.test(t) ? t.slice(1, -1) : t).toLowerCase();
  let i = tokens.indexOf('('), depth = 0; const parts: string[][] = [[]];
  for (; i < tokens.length; i++) { const t = tokens[i]!; if (t === '(' && depth++ === 0) continue; if (t === ')' && --depth === 0) break; if (t === ',' && depth === 1) parts.push([]); else parts.at(-1)!.push(t); }
  const rowid = !/without\s+rowid/i.test(tokens.slice(i + 1).join(' ')), names: string[] = []; let key: string[] = [], self = '';
  for (const p of parts) {
    if (!p.length) continue;
    const said = p.join(' ').toLowerCase(), table = /^(constraint|primary|unique|check|foreign)$/i.test(p[0]!);
    if (table) { const m = /primary key \(([^)]*)\)/.exec(said); if (m) key = m[1]!.split(',').map((x) => bare(x.trim().split(' ')[0]!)); continue; }
    names.push(bare(p[0]!)); if (/\bprimary key\b/.test(said)) { key = [bare(p[0]!)]; if (/^\S+ integer primary key(?! desc)/.test(said)) self = bare(p[0]!); }
  }
  if (rowid && key.length === 1 && !self && parts.some((p) => bare(p[0] ?? '') === key[0] && /^integer$/i.test(p[1] ?? '') )) self = key[0]!;
  const stored = rowid ? names : [...key, ...names.filter((n) => !key.includes(n))];
  return { rowid, columns: new Map(stored.map((n, k) => [n, rowid && n === self ? -1 : k])) };
}

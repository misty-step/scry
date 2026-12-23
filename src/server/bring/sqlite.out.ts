/** Writing a SQLite file by hand: plain tables, rows added in order of their numbers. It is all an Anki package needs, and weighs nothing beside a whole database engine. */
import type { Cell } from './sqlite.ts';

const PAGE = 4096, encode = new TextEncoder();

function varint(n: number, out: number[]): void {
  if (n < 0) { let v = BigInt.asUintN(64, BigInt(n)); const b: number[] = [Number(v & 255n)]; v >>= 8n; for (let i = 0; i < 8; i++) { b.unshift(Number(v & 127n) | 128); v >>= 7n; } out.push(...b); return; }
  const b = [n % 128]; for (n = Math.floor(n / 128); n > 0; n = Math.floor(n / 128)) b.unshift((n % 128) | 128); out.push(...b);
}
/** One row as SQLite stores it: a list of types, then the values. */
function record(values: Cell[]): Uint8Array {
  const types: number[] = [], body: Uint8Array[] = []; let size = 0; const put = (b: Uint8Array) => { body.push(b); size += b.length; };
  for (const v of values) {
    if (v === null) { types.push(0); continue; }
    if (typeof v === 'string' || v instanceof Uint8Array) { const b = typeof v === 'string' ? encode.encode(v) : v; varint(b.length * 2 + (typeof v === 'string' ? 13 : 12), types); put(b); continue; }
    if (v === 0 || v === 1) { types.push(v + 8); continue; }
    if (!Number.isInteger(v)) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); types.push(7); put(b); continue; }
    const width = [1, 2, 3, 4, 6, 8].find((w) => w === 8 || (v >= -(2 ** (w * 8 - 1)) && v < 2 ** (w * 8 - 1)))!, b = new Uint8Array(width); let x = v; for (let i = width - 1; i >= 0; i--) { b[i] = ((x % 256) + 256) % 256; x = Math.floor(x / 256); } types.push({ 1: 1, 2: 2, 3: 3, 4: 4, 6: 5, 8: 6 }[width]!); put(b);
  }
  let head: number[] = []; for (let n = types.length + 1; ; n++) { head = []; varint(n, head); if (head.length + types.length === n) break; }
  const out = new Uint8Array(head.length + types.length + size); out.set(head); out.set(types, head.length); let at = head.length + types.length; for (const b of body) { out.set(b, at); at += b.length; } return out;
}

/** A page being filled: cells grow down from the end, their places up from the start. */
class Page {
  readonly b = new Uint8Array(PAGE); private low: number; private high = PAGE; n = 0;
  constructor(private readonly kind: 5 | 13, private readonly from = 0) { this.low = from + (kind === 5 ? 12 : 8); }
  fits(size: number) { return this.high - this.low >= size + 2; }
  add(cell: Uint8Array) { this.high -= cell.length; this.b.set(cell, this.high); this.b[this.low++] = this.high >> 8; this.b[this.low++] = this.high & 255; this.n++; }
  close(right = 0): Uint8Array { const v = new DataView(this.b.buffer); v.setUint8(this.from, this.kind); v.setUint16(this.from + 3, this.n); v.setUint16(this.from + 5, this.high % 65536); if (this.kind === 5) v.setUint32(this.from + 8, right); return this.b; }
}
const four = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; };

/** A table still being filled. Row numbers must go up. */
export class Table {
  private leaf = new Page(13); private last = 0; readonly leaves: { page: number; last: number }[] = [];
  constructor(readonly sql: string, private readonly to: Writing) {}
  add(id: number, values: Cell[]): void { const cell = this.to.cell(id, record(values)); if (!this.leaf.fits(cell.length)) this.shut(); this.leaf.add(cell); this.last = id; }
  shut(): void { this.leaves.push({ page: this.to.keep(this.leaf.close()), last: this.last }); this.leaf = new Page(13); }
}

export class Writing {
  /** Page 1 describes the rest, so it is written last. */
  private pages: Uint8Array[] = [new Uint8Array(PAGE)]; private tables: Table[] = [];
  keep(page: Uint8Array): number { this.pages.push(page); return this.pages.length; }
  /** Several may be open at once: which page belongs to which is written down in the pages themselves. */
  table(sql: string, rows: Iterable<{ id: number; values: Cell[] }> = []): Table { const t = new Table(sql, this); this.tables.push(t); for (const { id, values } of rows) t.add(id, values); return t; }
  /** One row where it will lie. */
  cell(id: number, data: Uint8Array): Uint8Array {
    const head: number[] = []; varint(data.length, head); varint(id, head); const most = PAGE - 35;
    if (data.length <= most) { const out = new Uint8Array(head.length + data.length); out.set(head); out.set(data, head.length); return out; }
    // Too long for a page: the first part stays, the rest runs on over pages of its own.
    const least = Math.floor(((PAGE - 12) * 32) / 255) - 23, k = least + ((data.length - least) % (PAGE - 4)), here = k <= most ? k : least, parts: Uint8Array[] = []; for (let at = here; at < data.length; at += PAGE - 4) parts.push(data.subarray(at, at + PAGE - 4));
    const first = this.pages.length + 1; parts.forEach((p, i) => { const page = new Uint8Array(PAGE); page.set(four(i < parts.length - 1 ? first + i + 1 : 0)); page.set(p, 4); this.keep(page); });
    const out = new Uint8Array(head.length + here + 4); out.set(head); out.set(data.subarray(0, here), head.length); out.set(four(first), head.length + here); return out;
  }
  /** Pages that say which page holds which rows, until one page holds them all. */
  private tree(level: { page: number; last: number }[]): number {
    while (level.length > 1) {
      const up: typeof level = []; let node = new Page(5), held: (typeof level)[number] | null = null; const shut = () => { up.push({ page: this.keep(node.close(held!.page)), last: held!.last }); node = new Page(5); held = null; };
      for (const child of level) { if (held) { const h: (typeof level)[number] = held, key: number[] = []; varint(h.last, key); const cell = new Uint8Array(4 + key.length); cell.set(four(h.page)); cell.set(key, 4); if (node.fits(cell.length)) node.add(cell); else shut(); } held = child; }
      shut(); level = up;
    }
    return level[0]!.page;
  }
  /** The file, a page at a time. */
  close(): Uint8Array[] {
    const first = new Page(13, 100); this.tables.forEach((t, i) => { t.shut(); const name = /TABLE (\w+)/.exec(t.sql)![1]!; first.add(this.cell(i + 1, record(['table', name, name, this.tree(t.leaves), t.sql]))); }); const b = first.close(), v = new DataView(b.buffer);
    b.set(encode.encode('SQLite format 3\0')); v.setUint16(16, PAGE); b.set([1, 1, 0, 64, 32, 32], 18); v.setUint32(24, 1); v.setUint32(28, this.pages.length); v.setUint32(40, 1); v.setUint32(44, 4); v.setUint32(56, 1); v.setUint32(92, 1); v.setUint32(96, 3_045_000);
    this.pages[0] = b; return this.pages;
  }
}

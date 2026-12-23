/**
 * Rows going into the new tables. The same statement runs on the copy and is written to a file for the real database, so what was checked is
 * what is run. A row that is there already is brought up to date, unless its owner has begun to use the new version: from then on it is theirs,
 * and only what cannot contradict them still comes over.
 */
import type { Cell } from './old.ts';

const TABLES = {
  topic: ['id'], idea: ['id'], question: ['id'], source: ['id'], answer: ['id'], memory: ['idea'], cite: ['idea', 'source', 'quote'], link: ['a', 'b', 'how'], original: ['idea'], highlight: ['owner', 'key'], v1_number: ['kind', 'n'], v1_event: ['owner', 'seq'], v1_retry: ['owner', 'key'],
} as const;
export type Table = keyof typeof TABLES;
/** The only tables a takeover ever writes to: these, and what `settle` keeps when answers from both versions come together. */
export const WRITTEN: ReadonlySet<string> = new Set([...Object.keys(TABLES), 'evidence', 'base', 'taught']);
/** Whoever has answered, been taught or changed anything in the new version has begun there. */
export const BEGUN = ['event', 'evidence', 'taught'];
const NOT_BEGUN = BEGUN.map((t) => `NOT EXISTS (SELECT 1 FROM ${t} b WHERE b.owner=excluded.owner)`).join(' AND ');
/** What comes over even then, for whoever went back to the first version for a while: a memory it moved on that was not touched here, and a highlight they studied there. */
const STILL: Partial<Record<Table, string>> = {
  memory: 'memory.ours=0 AND excluded.at>memory.at', highlight: 'highlight.used_at=0 AND excluded.used_at>0',
  v1_number: "v1_number.owner=excluded.owner AND v1_number.id GLOB 'readwise:*' AND excluded.id NOT GLOB 'readwise:*'",
};
const name = (c: string) => { if (!/^[a-z0-9_]+$/.test(c)) throw new Error('column ' + c); return `"${c}"`; };

export function statement(table: Table, columns: string[], values: string): string {
  const key = TABLES[table] as readonly string[], rest = columns.filter((c) => !key.includes(c)), owned = columns.includes('owner');
  return `INSERT INTO ${name(table)}(${columns.map(name).join(',')}) VALUES ${values} ON CONFLICT(${key.map(name).join(',')}) DO ${rest.length && owned ? `UPDATE SET ${rest.map((c) => `${name(c)}=excluded.${name(c)}`).join(',')} WHERE (${NOT_BEGUN}${STILL[table] ? ` OR ${STILL[table]}` : ''}) AND (${rest.map((c) => `${name(table)}.${name(c)}`).join(',')},0) IS NOT (${rest.map((c) => `excluded.${name(c)}`).join(',')},0)` : 'NOTHING'}`;
}
export const literal = (v: Cell) => (v === null ? 'NULL' : typeof v === 'number' ? (Number.isFinite(v) ? String(v) : 'NULL') : `'${v.replaceAll("'", "''")}'`);
/** Text in a statement cannot hold a character nought, and nobody means one. */
export const clean = (v: Cell | boolean | undefined): Cell => (typeof v === 'string' ? v.replaceAll('\0', '') : typeof v === 'boolean' ? Number(v) : v ?? null);

const encoder = new TextEncoder(), size = (s: string) => encoder.encode(s).length;
/** A statement may hold a hundred thousand bytes. */
const MOST = 80_000, PIECE = 20_000;
/** Rows as statements a database takes one at a time. Text too long for one goes in by pieces; each piece knows where it belongs, so running it twice adds nothing. */
export function* script(table: Table, columns: string[], rows: Cell[][]): Generator<string> {
  let held: string[] = [], bytes = 0; const key = TABLES[table] as readonly string[], flush = () => { const s = `${statement(table, columns, held.join(',\n'))};`; held = []; bytes = 0; return s; };
  for (const r of rows) {
    const row = [...r], later: string[] = [], where = key.map((k) => `${name(k)}=${literal(r[columns.indexOf(k)]!)}`).join(' AND ');
    for (let one = size(row.map(literal).join(',')); one > MOST; one = size(row.map(literal).join(','))) {
      const at = row.reduce<number>((best, v, i) => (typeof v === 'string' && !key.includes(columns[i]!) && v.length > (typeof row[best] === 'string' ? (row[best] as string).length : 0) ? i : best), -1), c = name(columns[at]!), text = Array.from(row[at] as string);
      for (let n = PIECE; n < text.length; n += PIECE) later.push(`UPDATE ${name(table)} SET ${c}=${c}||${literal(text.slice(n, n + PIECE).join(''))} WHERE ${where} AND length(${c})=${n};`); row[at] = text.slice(0, PIECE).join('');
    }
    const one = `(${row.map(literal).join(',')})`, n = size(one); if (held.length && (bytes + n > MOST || held.length >= 400 || later.length)) yield flush(); held.push(one); bytes += n; if (later.length) { yield flush(); yield* later; }
  }
  if (held.length) yield flush();
}

/** Thousands of rows in a handful of statements. A database call may carry only a hundred values, but one value may be a megabyte of JSON. */
const PIECE = 500_000;

/** The most of a text that one value holds, whatever it is written in: a value may be two megabytes, and takes its quotes and line ends escaped. */
const FULL = 1_800_000, coder = new TextEncoder();
const weight = (text: string) => coder.encode(JSON.stringify(text)).length;
export function fit(text: string, most = FULL): string {
  for (;;) { if (text.length * 6 <= most) return text; const now = weight(text); if (now <= most) return text; text = text.slice(0, Math.floor((text.length * most) / now) - 1); }
}
/** A long text in as many parts as it takes, cut between paragraphs where there are any. */
export function parts(text: string, most = FULL): string[] {
  const out: string[] = []; while (text) { let part = fit(text, most); if (part.length < text.length) { const at = part.lastIndexOf('\n\n'); if (at > part.length / 2) part = part.slice(0, at); } out.push(part); text = text.slice(part.length).trimStart(); }
  return out;
}

/** A list as JSON arrays, none too large for one value. */
export function pieces(rows: unknown[]): string[] {
  const out: string[] = []; let held: string[] = [], size = 0;
  for (const r of rows) { const s = JSON.stringify(r); if (size + s.length > PIECE && held.length) { out.push(`[${held.join(',')}]`); held = []; size = 0; } held.push(s); size += s.length + 1; }
  if (held.length) out.push(`[${held.join(',')}]`); return out;
}
const name = (c: string) => { if (!/^[a-z_]+$/.test(c)) throw new Error('column ' + c); return `"${c}"`; };

/** Add rows, each a list of values in the order of `columns`. Rows that are already there stay as they are. `set` gives columns an expression of their own, `where` says which rows may go in; both are trusted SQL. */
export const pour = (db: D1Database, table: string, columns: string[], rows: unknown[][], or: 'OR IGNORE' | 'OR REPLACE' = 'OR IGNORE', set: Record<string, string> = {}, where = ''): D1PreparedStatement[] =>
  pieces(rows).map((p) => db.prepare(`INSERT ${or} INTO ${name(table)} (${columns.map(name).join(',')}) SELECT ${columns.map((c, i) => set[c] ?? `json_extract(value,'$[${i}]')`).join(',')} FROM json_each(?1)${where && ` WHERE ${where}`}`).bind(p));

/** Every row of a query over a long list of values, asked a piece at a time. `?1` is the list as JSON. */
export async function among<T>(db: D1Database, sql: string, list: unknown[], ...more: unknown[]): Promise<T[]> { const out: T[] = []; for (const p of pieces(list)) out.push(...(await db.prepare(sql).bind(p, ...more).all<T>()).results); return out; }

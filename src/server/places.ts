/**
 * Where in Scry's source a place in the built code came from. What is served is one long file, or minified, so a stack from it names nothing.
 * `scripts/places.mjs` works out a small table from the source maps and puts it below, inside the Worker, where nobody else can read it.
 * Tests and `npm run dev` have none, and then a place in the server is named as it was built.
 */
const TABLE: string = '__PLACES__';

/** `files` by number; for each the first line of every function in it. `chunks`: for each built file, places in order (see `read`). */
interface Table { files: string[]; tops: Record<string, [number, string][]>; chunks: Record<string, string> }
export interface Frame { function: string; filename: string; lineno?: number; colno?: number; in_app: boolean }

let table: Table | null | undefined;
const chunks = new Map<string, Int32Array>();
function load(): Table | null {
  if (table !== undefined) return table;
  try { table = JSON.parse(TABLE) as Table; } catch { return (table = null); }
  // Whoever bundles the Worker once more moves every line. Then a table that sounds sure would be worse than none.
  const here = /:(\d+):(\d+)\)?$/m.exec(String(new Error('x').stack).split('\n')[1] ?? ''), at = here && find('server', +here[1]!, +here[2]!);
  return (table = at?.filename === 'src/server/places.ts' ? table : null);
}
/** Whether stacks come out named. */
export const named = () => !!load();

/** Line, column, file, source line: each as the difference from the one before, in base 36. */
function read(chunk: string): Int32Array | null {
  const kept = chunks.get(chunk), text = table!.chunks[chunk]; if (kept || text === undefined) return kept ?? null;
  const list = text.split(','), out = new Int32Array(list.length * 4); let line = 0, col = 0, file = 0, from = 0;
  list.forEach((s, n) => { const [a = 0, b = 0, c = 0, d = 0] = s.split('.').map((x) => parseInt(x || '0', 36)); if (a) col = 0; line += a; col += b; file += c; from += d; out.set([line, col, file, from], n * 4); });
  chunks.set(chunk, out); return out;
}
function find(chunk: string, line: number, col: number): Omit<Frame, 'function'> & { top?: string } | null {
  const all = read(chunk); if (!all) return null; let lo = 0, hi = all.length / 4;
  while (lo < hi) { const mid = (lo + hi) >> 1, l = all[mid * 4]!; if (l < line || (l === line && all[mid * 4 + 1]! <= col)) lo = mid + 1; else hi = mid; }
  if (!lo) return null; const at = (lo - 1) * 4, file = table!.files[all[at + 2]!]!, lineno = all[at + 3]!; if (!lineno) return { filename: file, in_app: false };
  return { filename: file, lineno, in_app: true, top: table!.tops[all[at + 2]!]?.findLast(([l]) => l <= lineno)?.[1] };
}

/**
 * The frames of a stack as Sentry takes them, the innermost last. V8 writes "at fn (file:1:2)", Safari and Firefox "fn@file:1:2".
 * From a browser a frame counts only if it is in a file of ours, and is named from our own table: what was sent could be anything.
 */
export function frames(stack: string, browser = false): Frame[] {
  const known = load(), out: Frame[] = [];
  for (const line of stack.split('\n').slice(0, 40)) {
    const m = /^\s*at (?:async )?(?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/.exec(line) ?? /^\s*([^@\s]*)@(.+?):(\d+):(\d+)\s*$/.exec(line); if (!m) continue;
    const [, said = '', where = '', l = '', c = ''] = m, path = URL.canParse(where) ? new URL(where).pathname : where, file = path.split('/').pop() ?? '', lineno = +l, colno = +c; if (lineno > 1e6 || colno > 1e7) continue;
    const found = known && (browser ? find(file, lineno, colno) : /^(node|cloudflare|workerd):/.test(where) ? null : find('server', lineno, colno));
    if (browser) { out.push(found ? { function: found.top ?? '?', filename: found.filename, ...(found.lineno ? { lineno: found.lineno } : {}), in_app: found.in_app } : { function: '?', filename: '[other]', in_app: false }); continue; }
    const name = /^[\w$.<>[\] ]{1,80}$/.test(said) ? said : '';
    out.push(found ? { function: name || found.top || '?', filename: found.filename, ...(found.lineno ? { lineno: found.lineno } : {}), in_app: found.in_app } : { function: name || '?', filename: /^[\w.:/-]{1,80}$/.test(file) ? file : '[other]', lineno, colno, in_app: true });
  }
  return out.slice(0, 30).reverse();
}

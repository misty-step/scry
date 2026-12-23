/**
 * Code whose loops can be stopped. On an iPhone the frame a plaything runs in shares its thread with the app, so a loop that never ended would take the
 * whole app with it. Each `while` and `for` first asks the kit whether it may go round again (`__on` in kit.js), and is refused once a frame has taken far too long.
 */
export function bounded(code: string): string {
  let out = '', i = 0, before = '';
  const quoted = (q: string) => { let j = i + 1; while (j < code.length && code[j] !== q) j += code[j] === '\\' ? 2 : 1; return j + 1; };
  /** Where the thing that begins here ends, when it is a string, a comment or a regular expression, whose insides are not code. */
  const past = (): number => {
    const c = code[i]!, two = code.slice(i, i + 2);
    if (c === '"' || c === "'") return quoted(c);
    if (c === '`') { let j = i + 1, deep = 0; for (; j < code.length; j++) { if (code[j] === '\\') j++; else if (code[j] === '`' && !deep) break; else if (code.startsWith('${', j)) { deep++; j++; } else if (code[j] === '}' && deep) deep--; } return j + 1; }
    if (two === '//') { const j = code.indexOf('\n', i); return j < 0 ? code.length : j; }
    if (two === '/*') { const j = code.indexOf('*/', i + 2); return j < 0 ? code.length : j + 2; }
    // A slash divides after a name, a number or a closing bracket. Anywhere else it begins an expression.
    if (c === '/' && !/[\w$)\]}]/.test(before)) { let j = i + 1, set = false; for (; j < code.length && code[j] !== '\n'; j++) { if (code[j] === '\\') j++; else if (code[j] === '[') set = true; else if (code[j] === ']') set = false; else if (code[j] === '/' && !set) return j + 1; } }
    return i;
  };
  while (i < code.length) {
    const skip = past(); if (skip > i) { if (!/^\/[/*]/.test(code.slice(i, i + 2))) before = '"'; out += code.slice(i, skip); i = skip; continue; }
    const loop = /[\w$.]/.test(code[i - 1] ?? '') ? null : /^(while|for)\s*\(/.exec(code.slice(i, i + 40)); if (!loop) { if (/\S/.test(code[i]!)) before = code[i]!; out += code[i++]; continue; }
    // What is in its brackets, and where its two semicolons are.
    const from = (i += loop[0].length), ends: number[] = []; let deep = 0;
    for (; i < code.length; i++) { const j = past(); if (j > i) { i = j - 1; before = '"'; continue; } const c = code[i]!; if ('([{'.includes(c)) deep++; else if (')]}'.includes(c)) { if (!deep) break; deep--; } else if (c === ';' && !deep) ends.push(i); if (/\S/.test(c)) before = c; }
    const inside = (a: number, b: number) => { const said = code.slice(a, b); return said.trim() ? `__on()&&(${bounded(said)}\n)` : '__on()'; };
    out += loop[0] + (loop[1] === 'while' ? inside(from, i) : ends.length === 2 ? bounded(code.slice(from, ends[0])) + ';' + inside(ends[0]! + 1, ends[1]!) + code.slice(ends[1], i) : bounded(code.slice(from, i)));
    before = ')';
  }
  return out;
}
/** Every script in a page, bounded. `mark` goes on each: the word without which this page's policy lets nothing run. */
export const boundedPage = (html: string, mark = '') => html.replace(/<script\b([^>]*>)([\s\S]*?)(<\/script>)/gi, (_, open: string, code: string, close: string) => `<script${mark}${open}${bounded(code)}${close}`);

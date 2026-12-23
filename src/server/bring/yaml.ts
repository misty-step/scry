/** The YAML people put at the top of notes: words, lists, and lists of small records. Anything stranger is left as the text it is. */
export type Yaml = string | number | boolean | null | Yaml[] | { [key: string]: Yaml };
interface Line { indent: number; text: string; raw: string }

export function yaml(source: string): Record<string, Yaml> {
  const lines: Line[] = source.replace(/\t/g, '  ').split(/\r?\n/).map((raw) => ({ indent: raw.search(/\S|$/), text: raw.trim(), raw })); let i = 0, depth = 0;
  const skip = () => { while (i < lines.length && (!lines[i]!.text || lines[i]!.text.startsWith('#') || lines[i]!.text === '---')) i++; };
  const block = (indent: number): Yaml => {
    skip(); const l = lines[i]; if (!l || l.indent < indent || ++depth > 20) return null;
    const at = l.indent, out = /^-(\s|$)/.test(l.text) ? list(at) : map(at); depth--; return out;
  };
  const list = (at: number): Yaml[] => {
    const out: Yaml[] = [];
    for (skip(); i < lines.length && lines[i]!.indent === at && /^-(\s|$)/.test(lines[i]!.text); skip()) {
      const l = lines[i]!, rest = l.text.slice(1).trim();
      if (!rest) { i++; out.push(block(at + 1)); } else if (KEY.test(rest) && !/^["'[{]/.test(rest)) { const inner = l.raw.indexOf(rest, at + 1); lines[i] = { indent: inner, text: rest, raw: ' '.repeat(inner) + rest }; out.push(map(inner)); } else { i++; out.push(value(rest, at)); }
    }
    return out;
  };
  const map = (at: number): Record<string, Yaml> => {
    const out: Record<string, Yaml> = {};
    for (skip(); i < lines.length && lines[i]!.indent === at; skip()) {
      const m = KEY.exec(lines[i]!.text); if (!m) { i++; continue; } i++; const key = scalar(m[1]!), rest = (m[2] ?? '').trim();
      if (rest) out[String(key)] = value(rest, at); else { skip(); const n = lines[i]; out[String(key)] = n && (n.indent > at || (n.indent === at && /^-(\s|$)/.test(n.text))) ? block(n.indent) : null; }
    }
    return out;
  };
  const value = (rest: string, at: number): Yaml => {
    const fold = /^([|>])[+-]?\d?\s*(#.*)?$/.exec(rest);
    if (fold) { const held: Line[] = []; while (i < lines.length && (!lines[i]!.text || lines[i]!.indent > at)) held.push(lines[i++]!); const base = Math.min(...held.filter((l) => l.text).map((l) => l.indent)), text = held.map((l) => l.raw.slice(base)); return (fold[1] === '|' ? text.join('\n') : text.join('\n').replace(/([^\n])\n(?=[^\n])/g, '$1 ')).replace(/\s+$/, ''); }
    let whole = rest; const open = /^["'[{]/.test(rest);
    while (i < lines.length && (open ? !closed(whole) : lines[i]!.text && lines[i]!.indent > at)) whole += (open && rest[0] === '[' ? ' ' : ' ') + lines[i++]!.text;   // carried on over the next line
    return scalar(whole);
  };
  const out = block(0); return out && typeof out === 'object' && !Array.isArray(out) ? out : {};
}
const KEY = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s:#[\]{},"'][^:#]*?)\s*:(?:\s+(.*))?$/s;

function closed(s: string): boolean { let q = '', deep = 0; for (let k = 0; k < s.length; k++) { const c = s[k]!; if (q) { if (c === '\\' && q === '"') k++; else if (c === q) { q = ''; if (!deep) return true; } } else if (c === '"' || c === "'") q = c; else if (c === '[' || c === '{') deep++; else if ((c === ']' || c === '}') && !--deep) return true; } return false; }
function scalar(s: string): Yaml {
  const t = s.trim(), c = t[0];
  if (c === '"' && t.length > 1) { const end = t.lastIndexOf('"'); try { return JSON.parse(t.slice(0, end + 1)) as string; } catch { return t.slice(1, end); } }
  if (c === "'" && t.length > 1) return t.slice(1, t.lastIndexOf("'")).replace(/''/g, "'");
  if (c === '[' && t.endsWith(']')) return flow(t.slice(1, -1)).map(scalar);
  if (c === '{' && t.endsWith('}')) return Object.fromEntries(flow(t.slice(1, -1)).flatMap((p) => { const m = /^\s*("[^"]*"|'[^']*'|[^:]+?)\s*:\s*([\s\S]*)$/.exec(p); return m ? [[String(scalar(m[1]!)), scalar(m[2]!)]] : []; }));
  const bare = t.replace(/\s+#.*$/, ''); if (/^(true|yes)$/i.test(bare)) return true; if (/^(false|no)$/i.test(bare)) return false; if (/^(null|~|)$/i.test(bare)) return null;
  return /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(bare) ? Number(bare) : bare;
}
/** What is between the commas, minding quotes and brackets. */
function flow(s: string): string[] { const out: string[] = []; let q = '', deep = 0, from = 0; for (let k = 0; k < s.length; k++) { const c = s[k]!; if (q) { if (c === q) q = ''; } else if (c === '"' || (c === "'" && /[\s,[{]|^$/.test(s[k - 1] ?? ''))) q = c; else if (c === '[' || c === '{') deep++; else if (c === ']' || c === '}') deep--; else if (c === ',' && !deep) { out.push(s.slice(from, k)); from = k + 1; } } out.push(s.slice(from)); return out.filter((x) => x.trim()); }

/** The front matter of a note and what follows it. */
export function front(text: string): { head: Record<string, Yaml> | null; body: string } { const m = /^\ufeff?---[ \t]*\r?\n([\s\S]*?)\r?\n(---|\.\.\.)[ \t]*(\r?\n|$)/.exec(text); return m ? { head: yaml(m[1]!), body: text.slice(m[0].length) } : { head: null, body: text.replace(/^\ufeff/, '') }; }
export const strings = (v: Yaml | undefined): string[] => (Array.isArray(v) ? v.flatMap(strings) : v === null || v === undefined ? [] : typeof v === 'object' ? [String(v.text ?? v.description ?? v.criterion ?? v.label ?? v.name ?? v.title ?? Object.values(v)[0] ?? '')] : [String(v)]).map((s) => s.trim()).filter(Boolean);

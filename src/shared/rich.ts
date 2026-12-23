/**
 * How material is written: plain text with a few marks that people and models already know. `$x^2$` is a formula (LaTeX), `$$…$$` one on a
 * line of its own; `code` stands between backticks and a block of it between three; *so* is stressed and **so** strongly; {漢字|かんじ} puts
 * the reading over the characters; [words](https://…) is a link. In longer text a blank line begins a paragraph, "- " an item, "| a | b |" a table.
 * Anything else is itself. `bare` is the same without marks, for speech, a terminal, a notification or a comparison.
 */
import { untex } from './tex.ts';

export type Piece =
  | { is: 'text' | 'math' | 'show' | 'code' | 'em' | 'strong'; text: string }
  | { is: 'ruby'; text: string; over: string }
  | { is: 'link'; text: string; to: string };
export type Block =
  | { is: 'p' | 'head' | 'quote' | 'show'; text: string }
  | { is: 'code'; text: string; lang: string }
  | { is: 'list'; ordered: boolean; items: string[] }
  | { is: 'table'; head: string[]; rows: string[][] };

/**
 * One alternative for each mark, in the order they are tried. Money is not a formula: "$5 and $10" has a space before the second sign, and
 * "$5-$10" a digit after it. Part of a word can be stressed, as in am*amus*, but a*b*c is a product. Braces are a reading only over a script that needs one, so {x | x > 0} stays a set.
 */
const MARKS = new RegExp([
  /`(?<code>[^`\n]+)`/, /\$\$(?<show>[^$]+?)\$\$/, /\\\[(?<show2>[\s\S]+?)\\\]/, /\\\((?<math2>[\s\S]+?)\\\)/, /(?<![\\$\p{L}\d])\$(?<math>(?=[^\s$])(?:\\[\s\S]|[^$\\\n])*?(?:\\[\s\S]|[^\s$\\]))\$(?![\d$])/u,
  /\*\*(?<strong>(?=[^\s*])[^*\n]*[^\s*])\*\*/,
  /(?<![\p{L}\p{N}*])\*(?<em>(?=[^\s*])[^*\n]*[^\s*]|[^\s*])\*(?![\p{L}\p{N}*])/u, /(?<=\p{L})\*(?<em2>\p{L}[\p{L}\p{M}]+(?=\*(?![\p{N}*]))|\p{L}(?=\*(?![\p{L}\p{N}*])))\*/u, /(?<![\p{L}\p{N}*])\*(?<em3>[\p{L}\p{M}]{2,})\*(?=\p{L})/u,
  /\{(?<ruby>[^{}|\n]*[^\u0000-\u024f\s{}|][^{}|\n]*)\|(?<over>[^{}|\n]{1,60})\}/, /\[(?<link>[^\][\n]{1,200})\]\((?<to>https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)\)/, /\\(?<plain>[$*`{])/,
].map((r) => r.source).join('|'), 'gu');
const MARKED = /[$`*{\\[]/;

/** The marks inside one line of text. */
export function pieces(text: string): Piece[] {
  if (!MARKED.test(text)) return text ? [{ is: 'text', text }] : [];
  const out: Piece[] = []; let from = 0;
  const say = (t: string) => { const last = out.at(-1); if (!t) return; if (last?.is === 'text') last.text += t; else out.push({ is: 'text', text: t }); };
  for (const m of text.matchAll(MARKS)) {
    const g = m.groups!; say(text.slice(from, m.index)); from = m.index + m[0].length;
    if (g.plain) say(g.plain); else if (g.ruby) out.push({ is: 'ruby', text: g.ruby, over: g.over! }); else if (g.link) out.push({ is: 'link', text: g.link, to: g.to! });
    else for (const is of ['code', 'show', 'math', 'strong', 'em'] as const) { const t = g[is] ?? g[is + '2'] ?? g[is + '3']; if (t) out.push({ is, text: is === 'code' ? t : t.trim() }); }
  }
  say(text.slice(from)); return out;
}

const cells = (row: string) => row.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|(?![^{}]*\})/).map((c) => c.trim().replace(/\\\|/g, '|'));
/** Longer text, taken apart into paragraphs, lists, tables, code and formulas. */
export function blocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n'), out: Block[] = []; let p: string[] = [];
  const end = () => { if (p.length) out.push({ is: 'p', text: p.join('\n').trim() }); p = []; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!, t = line.trim(), take = (test: RegExp) => { const got: string[] = []; while (i < lines.length && test.test(lines[i]!)) got.push(lines[i++]!); i--; return got; };
    const fence = /^\s*(```+|~~~+)\s*([\w+#.-]*)\s*$/.exec(line), open = /^(\$\$|\\\[)/.exec(t);
    if (fence) { end(); const code: string[] = []; for (i++; i < lines.length && !lines[i]!.trim().startsWith(fence[1]!); i++) code.push(lines[i]!); out.push({ is: 'code', text: code.join('\n'), lang: fence[2]! }); continue; }
    if (open) {
      const close = open[1] === '$$' ? '$$' : '\\]'; let last = i, all = t.slice(2); while (!all.includes(close) && last + 1 < lines.length && last - i < 60) all += '\n' + lines[++last]!;
      const at = all.indexOf(close); if (at > 0 && !all.slice(at + 2).trim()) { end(); out.push({ is: 'show', text: all.slice(0, at).trim() }); i = last; continue; }
    }
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?[\s:|-]*-[\s:|-]*\|[\s:|-]*$/.test(lines[i + 1] ?? '')) { end(); const rows = take(/^\s*\|.*\|\s*$/).map(cells); out.push({ is: 'table', head: rows[0]!, rows: rows.slice(2) }); continue; }
    if (/^\s*([-*•]|\d{1,3}[.)])\s+\S/.test(line) && (!p.length || /^\s*[-*•]/.test(line))) { end(); const ordered = /^\s*\d/.test(line), got = take(ordered ? /^\s*(\d{1,3}[.)]\s+\S|\s{2,}\S)/ : /^\s*([-*•]\s+\S|\s{2,}\S)/), items: string[] = []; for (const g of got) { const m = /^\s*(?:[-*•]|\d{1,3}[.)])\s+(.*)$/.exec(g); if (m) items.push(m[1]!.trim()); else items.push(`${items.pop() ?? ''} ${g.trim()}`.trim()); } out.push({ is: 'list', ordered, items }); continue; }
    const head = /^#{1,6}\s+(.+?)\s*#*$/.exec(t); if (head) { end(); out.push({ is: 'head', text: head[1]! }); continue; }
    if (/^>\s?/.test(t)) { end(); out.push({ is: 'quote', text: take(/^\s*>/).map((l) => l.trim().replace(/^>\s?/, '')).join('\n').trim() }); continue; }
    if (!t) end(); else p.push(line.trimEnd());
  }
  end(); return out;
}

const plainly = (p: Piece) => (p.is === 'math' || p.is === 'show' ? untex(p.text).text : p.text);
/** Without marks: a formula in characters anyone can read, a word without stars. */
export const bare = (text: string): string => (!MARKED.test(text) ? text : pieces(text).map(plainly).join(''));

/** Every way the same thing may be written down by someone who has no marks: 漢字, and かんじ. */
export const written = (text: string): string[] => { const all = pieces(text); return all.some((p) => p.is === 'ruby') ? [bare(text), all.map((p) => (p.is === 'ruby' ? p.over : plainly(p))).join('')] : [bare(text)]; };

/** Longer text as it is read out: a line for each paragraph, item and row, and no marks. Code is for the eyes. */
export const aloud = (text: string): string => blocks(text).flatMap((b) => {
  switch (b.is) {
    case 'code': return [];
    case 'list': return b.items;
    case 'table': return [b.head, ...b.rows].map((r) => r.filter(Boolean).join(', '));
    case 'show': return [`$${b.text}$`];
    default: return [b.text];
  }
}).map((l) => bare(l).trim()).filter(Boolean).join('\n\n');

/** One line cut in three: what comes before the words `now`, those words, and what comes after. `now` is as it is heard, without marks. */
export function around(text: string, now: string): [Piece[], Piece[], Piece[]] | null {
  const from = now ? bare(text).indexOf(now) : -1; if (from < 0) return null;
  const to = from + now.length, out: [Piece[], Piece[], Piece[]] = [[], [], []]; let at = 0;
  for (const p of pieces(text)) {
    const heard = plainly(p).length, a = Math.min(heard, Math.max(0, from - at)), b = Math.min(heard, Math.max(0, to - at));
    if (p.is !== 'text') out[at >= to ? 2 : at + heard / 2 < from ? 0 : 1].push(p);
    else for (const [k, t] of [p.text.slice(0, a), p.text.slice(a, b), p.text.slice(b)].entries()) if (t) out[k as 0 | 1 | 2].push({ is: 'text', text: t });
    at += heard;
  }
  return out;
}

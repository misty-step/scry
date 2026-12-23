/** One answer being typed: what every line of a shell can do, over as many lines as it needs. */
import type { Key } from './keys.ts';
import { widthOf } from './terminal.ts';

export interface Typed { text: string; at: number }
export const empty = (text = ''): Typed => ({ text, at: text.length });

const seen = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** Where the character before or after a place begins or ends. An accent or a flag goes with what it belongs to. */
const before = (text: string, at: number) => { let last = 0; for (const s of seen.segment(text.slice(0, at))) last = s.index; return last; };
const after = (text: string, at: number) => at + (seen.segment(text.slice(at))[Symbol.iterator]().next().value?.segment.length ?? 0);
const wordBefore = (text: string, at: number) => at - (/[\p{L}\p{N}'’]*[^\p{L}\p{N}'’]*$/u.exec(text.slice(0, at))![0].length || at);
const wordAfter = (text: string, at: number) => at + /^[^\p{L}\p{N}'’]*[\p{L}\p{N}'’]*/u.exec(text.slice(at))![0].length;

/** What a key does to it. Null if the key means nothing here. */
export function type({ text, at }: Typed, k: Key): Typed | null {
  const without = (from: number, to: number): Typed => ({ text: text.slice(0, from) + text.slice(to), at: from }), put = (s: string): Typed => ({ text: text.slice(0, at) + s + text.slice(at), at: at + s.length });
  if (k.name === 'paste') return put(k.text.replace(/\s*\n\s*/g, ' ').replace(/[\x00-\x1f\x7f]/g, ''));
  if (k.ctrl) switch (k.name) {
    case 'a': return { text, at: 0 }; case 'e': return { text, at: text.length }; case 'b': return { text, at: before(text, at) }; case 'f': return { text, at: after(text, at) };
    case 'u': return without(0, at); case 'k': return { text: text.slice(0, at), at }; case 'w': return without(wordBefore(text, at), at); case 'd': return without(at, after(text, at)); case 'h': return without(before(text, at), at);
    case 'left': return { text, at: wordBefore(text, at) }; case 'right': return { text, at: wordAfter(text, at) }; default: return null;
  }
  if (k.alt) switch (k.name) { case 'b': case 'left': return { text, at: wordBefore(text, at) }; case 'f': case 'right': return { text, at: wordAfter(text, at) }; case 'backspace': return without(wordBefore(text, at), at); case 'd': return without(at, wordAfter(text, at)); default: return null; }
  switch (k.name) {
    case 'left': return { text, at: before(text, at) }; case 'right': return { text, at: after(text, at) }; case 'home': return { text, at: 0 }; case 'end': return { text, at: text.length };
    case 'backspace': return without(before(text, at), at); case 'delete': return without(at, after(text, at)); default: return k.text ? put(k.text) : null;
  }
}

/** The lines it takes, and where the caret stands. Broken between words where there are any. */
export function lay({ text, at }: Typed, width: number): { lines: string[]; row: number; col: number } {
  const starts = [0]; let n = 0, gap = -1;
  for (let i = 0; i < text.length;) {
    const to = after(text, i), w = widthOf(text.slice(i, to)); if (text[i] === ' ') gap = to;
    if (n + w > width && text[i] !== ' ') { const from = gap > starts.at(-1)! ? gap : i; starts.push(from); n = widthOf(text.slice(from, i)); gap = -1; }
    n += w; i = to;
  }
  const row = Math.max(0, starts.findLastIndex((s) => s <= at)), lines = starts.map((s, i) => text.slice(s, starts[i + 1] ?? text.length)); let col = widthOf(text.slice(starts[row]!, at));
  if (col >= width && row === lines.length - 1) { lines.push(''); return { lines, row: row + 1, col: 0 }; } col = Math.min(col, width); return { lines, row, col };
}

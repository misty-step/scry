/** How an answer went, in the words the app uses: what was right, what was missing, why, and when it comes back. */
import { amountIn } from '../../shared/numbers.ts';
import { until } from '../../shared/memory.ts';
import type { Diff, Outcome, Result } from '../../shared/types.ts';
import type { Ink } from '../../shared/ink.ts';
import { widthOf, type Terminal } from '../terminal.ts';
import type { Put } from './put.ts';

export const SPOKEN: Record<Outcome, string> = { right: 'Right.', close: 'Close.', miss: 'Not yet.' };
/** What an answer opened: the whole question, for its scale or its place on the map. */
export type Opened = { body?: any } | undefined
export interface Told { result: Result; put: Put; said: string; gaveUp: boolean; ink: Ink; /** A better sentence than the plain one, once `later` is done */ remark?: string; later?: Promise<void>; opened?: Opened; /** Overruled, so that is how it is told. */ overruled?: boolean }

/** `map`: they can see where they pointed, so it needs no saying. */
export function told(t: Terminal, it: Told, width = t.measure, map = false): string[] {
  const { result: r, put: p, said, ink } = it, out: string[] = [], gap = () => { if (out.length && out.at(-1) !== '') out.push(''); }, right = r.outcome === 'right';
  out.push(t.bold(SPOKEN[r.outcome]));
  if (!right && !it.gaveUp && said && !['recite', 'order', 'estimate'].includes(p.kind) && !map) out.push(...quoted(t, said, width));
  gap();
  if (p.kind === 'recite') out.push(...compared(t, r.diff ?? [], r.answer, width, ink));
  else if (p.kind !== 'order') out.push(...t.fit(r.answer, width).map((l) => t.bold(l)));
  const parts = p.kind === 'recite' ? [] : p.kind === 'order' || p.kind === 'spell' || r.parts.length > 1 ? r.parts : [];
  if (parts.length && !['choose', 'place', 'estimate'].includes(p.kind)) { if (p.kind !== 'order') gap(); out.push(...listed(t, parts, width, ink)); }
  if (p.kind === 'estimate' && it.opened?.body) { const line = scale(t, it.opened.body, said, r.answer, width, ink); if (line) { gap(); out.push(...line); } }
  const why = it.overruled ? r.why : it.remark || (['place', 'estimate'].includes(p.kind) ? [r.note, r.why].filter(Boolean).join(' ') : r.note || r.why); if (why) { gap(); out.push(...t.fit(why, width)); }
  gap(); out.push(t.dim(r.again ? 'Again in a few minutes' : `Back ${until(r.due, r.at)}`)); return out;
}
/** What they said, in two lines at most: it is there to compare, not to read again. */
function quoted(t: Terminal, said: string, width: number): string[] { const all = t.fit(`You said “${said.replace(/[.\s]+$/, '')}”`, width), two = all.slice(0, 2); if (all.length > 2) two[1] = `${two[1]!.slice(0, width - 2).trimEnd()}…”`; return two.map((l) => t.dim(l)); }
/** What had to be there: a filled dot is a part they had, a hollow one a part they missed. */
function listed(t: Terminal, parts: Result['parts'], width: number, ink: Ink): string[] {
  const rows = parts.map((x) => ({ had: x.got === 'yes', lines: t.fit(x.says, width - 2) })), short = parts.length > 4 && parts.every((x) => widthOf(x.says) < 18), one = (r: (typeof rows)[number]) => r.lines.map((l, i) => (i ? '  ' : t.tint(ink, r.had ? '● ' : '○ ')) + (r.had ? l : t.bold(l)));
  if (!short) return rows.flatMap(one);
  const wide = Math.max(...parts.map((x) => widthOf(x.says))) + 5, across = Math.max(1, Math.floor(width / wide)), out: string[] = [];
  for (let i = 0; i < rows.length; i += across) out.push(rows.slice(i, i + across).map((r) => one(r)[0]! + ' '.repeat(wide - 2 - widthOf(r.lines[0]!))).join('').trimEnd()); return out;
}
/** A line known by heart, word by word: what was left out stands out, what does not belong is struck through. */
function compared(t: Terminal, diff: Diff[], whole: string, width: number, ink: Ink): string[] {
  if (!diff.length) return t.fit(whole, width).map((l) => t.bold(l));
  const mark = (d: Diff) => (d.is === 'same' ? d.text : d.is === 'missing' ? (t.color ? t.tint(ink, t.under(d.text)) : `[${d.text}]`) : t.color ? t.dim(`\x1b[9m${d.text}\x1b[29m`) : `(${d.text})`), out: string[] = []; let line = '', n = 0;
  for (const d of diff) for (const word of d.text.split(/\s+/).filter(Boolean)) { const shown = mark({ ...d, text: word }), w = widthOf(shown); if (n && n + 1 + w > width) { out.push(line); line = ''; n = 0; } line += (n ? ' ' : '') + shown; n += (n ? 1 : 0) + w; }
  if (line) out.push(line); return out;
}
/** Where they were and where it is, on one line. */
function scale(t: Terminal, b: { value: number; unit?: string; low: number; high: number; scale?: string }, said: string, answer: string, width: number, ink: Ink): string[] | null {
  const theirs = amountIn(said, b.unit ?? '', b.scale === 'log'), log = b.scale === 'log' && b.low > 0, on = (v: number) => (log ? Math.log(v / b.low) / Math.log(b.high / b.low) : (v - b.low) / (b.high - b.low)), wide = Math.min(width, 64) - 2, at = (v: number) => Math.max(0, Math.min(wide, Math.round(on(v) * wide)));
  if (!Number.isFinite(b.value) || !(b.high > b.low)) return null; const here = at(b.value), mine = theirs === null ? -1 : at(theirs), line = Array.from({ length: wide + 1 }, (_, i) => (i === here ? t.tint(ink, '●') : i === mine ? '○' : t.dim('─'))).join('');
  const name = String(answer).slice(0, 24), left = Math.max(0, Math.min(wide + 1 - widthOf(name), here - Math.floor(widthOf(name) / 2))); return mine === here || mine < 0 ? [line] : [line, ' '.repeat(left) + t.tint(ink, name)];
}

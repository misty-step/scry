import { compare, plain, shuffled } from '../../../shared/judge';
import type { Diff } from '../../../shared/types';
import { near } from '../../../shared/words';

/** One word of a text. Lines are kept apart so that verse stays verse. */
export interface Word { text: string; hidden: boolean }

/** Which words are hidden. The same for one asking, different at the next, so that the gaps are never what is remembered. `open`: exactly these instead, counted as `asked` does. */
export function gaps(line: string, hide: 'some' | 'most' | 'all', seed: string, open: readonly number[] = []): Word[][] {
  const lines = line.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => l.split(/\s+/)), flat = lines.flat(), hidden = new Set<number>();
  if (hide === 'some' && open.length) { let k = 0; flat.forEach((w, i) => { if (plain(w) && open.includes(k++)) hidden.add(i); }); }
  else if (hide === 'some') {
    const want = Math.max(1, Math.min(5, Math.round(flat.length / 5))), order = shuffled(flat.length, seed), long = (i: number) => plain(flat[i]!).length > 3;
    // Words that carry something first, and never two gaps side by side.
    for (const pass of [long, (i: number) => !!plain(flat[i]!)]) for (const i of order) if (hidden.size < want && pass(i) && ![i - 1, i, i + 1].some((x) => hidden.has(x))) hidden.add(i);
  } else { let n = 0; for (const l of lines) { l.forEach((_, i) => { if (hide === 'all' || i > 0 || l.length === 1) hidden.add(n + i); }); n += l.length; } }
  let n = 0; return lines.map((l) => l.map((text) => ({ text, hidden: hidden.has(n++) && !!plain(text) })));
}

/** Where the hidden words stand among the words of the text. Only they were asked for: the rest could be read. */
export const asked = (lines: Word[][]) => lines.flat().filter((w) => plain(w.text)).flatMap((w, i) => (w.hidden ? [i] : []));

/** The text with its gaps filled, one after the other. */
export const filled = (lines: Word[][], words: string[]) => { let n = 0; return lines.map((l) => l.map((w) => (w.hidden ? (words[n++] ?? '').trim() : w.text)).filter(Boolean).join(' ')).join('\n'); };

/** What someone said to a text with gaps. Most people say only what is missing, so that goes where it belongs; the whole line stays as they said it. */
export function heard(lines: Word[][], said: string): string {
  const of = (hidden: boolean) => lines.flat().filter((w) => w.hidden === hidden).map((w) => w.text).join(' '), read = compare(of(false), said, true); if (read.of && read.same / read.of > 0.34) return said;
  const words: string[] = []; let other: string[] = [];
  for (const d of compare(of(true), said, true).diff) { if (d.is === 'extra') { other.push(d.text); continue; } words.push(d.is === 'same' ? d.text : other.join(' ')); other = []; }
  return filled(lines, words);
}

/**
 * Words on their way into a line of which only the first is shown, each into the next box. Nobody is told here whether a word is the right one: it goes
 * where it stands in what they typed. A shown word they type as well takes no box, and a new line goes on in the next line of a verse.
 */
export function flow(lines: Word[][], said: string): { /** One for each hidden word, '' while it is open */ words: string[]; /** What came after the last box */ over: string[]; /** The box that is being filled, or comes next. -1: none is left */ now: number } {
  const all = lines.flatMap((l, line) => l.map((w) => ({ ...w, line }))), box = (i: number) => all.slice(0, i).filter((w) => w.hidden).length, words = Array.from({ length: box(all.length) }, () => ''), over: string[] = [], typing = /\S$/.test(said);
  let i = 0, now = 0; const rows = said.split('\n').map((r) => r.split(/\s+/).filter((w) => plain(w))), last = rows.at(-1)!.length - 1;
  const next = () => { let k = i; while (all[k] && !all[k]!.hidden) k++; return k < all.length ? box(k) : -1; };
  rows.forEach((row, r) => {
    if (r && i && all[i]?.line === all[i - 1]!.line && rows[r - 1]!.length) while (all[i]?.line === all[i - 1]!.line) i++;
    row.forEach((word, k) => {
      const open = typing && r === rows.length - 1 && k === last;
      while (all[i] && !all[i]!.hidden) {
        const shown = plain(all[i]!.text); if (shown && near(shown, plain(word))) { i++; now = next(); return; }
        // Half of the shown word so far: wait and see.
        if (open && shown.startsWith(plain(word))) { now = next(); return; } i++;
      }
      if (all[i]) { const b = box(i++); words[b] = word; now = open ? b : next(); } else { over.push(word); now = -1; }
    });
  });
  return { words, over, now };
}

/** What they said, with the shown words they left out put where they belong: those were theirs to read. */
export function joined(lines: Word[][], said: string, spoken = false): string {
  const shown = lines.flat().filter((w) => plain(w.text)), out = said.trim().split(/\s+/), most = out.length; let n = 0, at = 0, put = 0;
  for (const d of compare(lines.map((l) => l.map((w) => w.text).join(' ')).join('\n'), said, spoken).diff) {
    if (d.is === 'extra') { at += d.text.split(' ').length; continue; }
    const w = shown[n++]!; if (d.is === 'same') at++; else if (!w.hidden && (n === 1 || at < most)) { out.splice(n === 1 ? 0 : at + put, 0, w.text); put++; }
  }
  return out.join(' ');
}

/** A stretch of the text: had, missed, or what they said in its place. */
export interface Stretch { text: string; is: 'had' | 'missed' | 'theirs' }
/**
 * The exact text with what they said shown against it. Only a hidden word can be missed, and going on after the end is nobody's mistake. `apart`: too little
 * of it was there to be read that way, so the text stands clean and their words by themselves.
 */
export function against(lines: Word[][], diff: Diff[] = [], hide: 'some' | 'most' | 'all'): { lines: Stretch[][]; apart: boolean } {
  let n = 0, had = 0, lost = 0, theirs = 0; const out = lines.map((l) => {
    const row: Stretch[] = [], add = (text: string, is: Stretch['is']) => { const last = row.at(-1); if (last?.is === is) last.text += ' ' + text; else row.push({ text, is }); };
    for (const w of l) {
      if (!plain(w.text)) { add(w.text, row.at(-1)?.is === 'missed' ? 'missed' : 'had'); continue; }
      const said: string[] = []; while (diff[n]?.is === 'extra') said.push(diff[n++]!.text); const missed = diff[n++]?.is === 'missing' && w.hidden; if (w.hidden) missed ? lost++ : had++;
      const own = said.filter((x) => plain(x) !== plain(row.at(-1)?.text.split(' ').at(-1) ?? '')); if (own.length) { theirs += own.length; add(own.join(' '), 'theirs'); }
      add(w.text, missed ? 'missed' : 'had');
    }
    // Of several words in a row that went wrong, first all of theirs, then all of the text's.
    for (let k = row.length - 3; k >= 0; k--) if (row[k]!.is === 'theirs' && row[k + 1]!.is === 'missed' && row[k + 2]!.is === 'theirs' && (!row[k + 3] || row[k + 3]!.is === 'missed')) { row[k]!.text += ' ' + row[k + 2]!.text; if (row[k + 3]) row[k + 1]!.text += ' ' + row[k + 3]!.text; row.splice(k + 2, 2); }
    return row;
  }), nothing = hide !== 'some' && !had && lost > 0, apart = nothing || theirs > had + 1;
  return { apart, lines: apart ? lines.map((l, i) => (nothing ? [{ text: l.map((w) => w.text).join(' '), is: 'had' as const }] : out[i]!.filter((x) => x.is !== 'theirs'))) : out };
}

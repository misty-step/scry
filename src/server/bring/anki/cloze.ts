/** Text with things taken out: {{c1::Canberra::city}}. They may sit inside each other, and one may belong to several cards: {{c1,2::…}}. */
import { BLANK, SHUT } from '../plain.ts';

interface Hole { cards: number[]; inside: Piece[]; hint: string }
type Piece = string | Hole;

export function cloze(html: string): Piece[] {
  const top: Piece[] = [], open: Hole[] = []; let i = 0, text = '';
  const into = () => open.at(-1)?.inside ?? top, flush = () => { if (text) into().push(text); text = ''; };
  const token = /\{\{c([\d,]{1,40})::|\}\}/gi; let m: RegExpExecArray | null;
  while ((m = token.exec(html))) {
    text += html.slice(i, m.index); i = m.index + m[0].length;
    if (m[0] !== '}}') { flush(); if (open.length > 20) continue; const h: Hole = { cards: m[1]!.split(',').map(Number).filter((n) => n > 0 && n < 1000), inside: [], hint: '' }; into().push(h); open.push(h); }
    else if (open.length) {
      const h = open.at(-1)!, cut = text.lastIndexOf('::');
      if (cut >= 0) { h.hint = text.slice(cut + 2); text = text.slice(0, cut); }
      flush(); open.pop();
    } else text += '}}';
  }
  text += html.slice(i); flush();
  // One that was never closed is not a gap, only something mistyped. Its words stay.
  for (const h of open.reverse()) h.cards = [];
  return top;
}

const said = (pieces: Piece[]): string => pieces.map((p) => (typeof p === 'string' ? p : said(p.inside))).join('');
/** Everything filled in. */
export const filled = (html: string) => said(cloze(html));
/** What one card asks: its own holes are blank, the rest reads as written. */
export function asked(html: string, card: number): string { const show = (pieces: Piece[]): string => pieces.map((p) => (typeof p === 'string' ? p : p.cards.includes(card) ? BLANK + p.hint.replace(/<[^>]*>/g, ' ') + SHUT : show(p.inside))).join(''); return show(cloze(html)); }
/** What belongs in its holes, in order. */
export function answers(html: string, card: number): string[] { const out: string[] = [], look = (pieces: Piece[]) => { for (const p of pieces) if (typeof p !== 'string') { if (p.cards.includes(card)) out.push(said(p.inside)); else look(p.inside); } }; look(cloze(html)); return out; }
export const clozed = (html: string) => { const all = new Set<number>(), look = (pieces: Piece[]) => { for (const p of pieces) if (typeof p !== 'string') { p.cards.forEach((c) => all.add(c)); look(p.inside); } }; look(cloze(html)); return [...all].sort((a, b) => a - b); };

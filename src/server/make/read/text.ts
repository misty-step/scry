/** A source's words, and exactly where in them something was said. */
import { plain } from '../../../shared/judge.ts';

/** Marks that say where the words around them come from: `## Heading`, `### Page 3`, `[2:05] what was said`. */
const HEADING = /^#{2,3} (.+)$/gm, TIME = /^\[((?:\d+:)?\d{1,2}:\d{2})\]/gm;

export const seconds = (time: string) => time.split(':').reduce((s, p) => s * 60 + Number(p), 0);
export const clock = (s: number) => { const n = Math.max(0, Math.round(s)), h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60); return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(n % 60).padStart(2, '0')}`; };

/** “Chapter I” comes many times in a book of many parts. Each such heading is given the one it stands under, the last before it that comes only once, so that it says where it is. */
export function tellApart(text: string): string {
  const HEAD = /^(#{2,3}) (.+)$/gm, times = new Map<string, number>(); for (const m of text.matchAll(HEAD)) times.set(m[2]!, (times.get(m[2]!) ?? 0) + 1);
  let over = ''; return text.replace(HEAD, (whole, marks: string, name: string) => { if (times.get(name) === 1) { over = name; return whole; } return over ? `${marks} ${over}, ${name}` : whole; });
}

export class Text {
  /** Only letters and numbers, so quotation marks, dashes, line breaks and hyphens cannot hide a match. `at` maps each back to where it stood. */
  private bare = ''; private at: number[] = [];
  constructor(readonly all: string) {
    const out: string[] = [];
    // Marks are ours, not the source's words, and a word split over two lines is one word.
    const text = all.replace(/^(?:#{2,3} Page \d+|\[(?:\d+:)?\d{1,2}:\d{2}\])/gm, (m) => ' '.repeat(m.length));
    for (let i = 0; i < text.length; i++) { const code = text.charCodeAt(i); if (code < 48) continue; const c = text[i]!; if (code < 128 ? /[0-9a-z]/i.test(c) : /[\p{L}\p{N}]/u.test(c)) { for (const l of c.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()) { out.push(l); this.at.push(i); } } }
    this.bare = out.join('');
  }

  /**
   * The source's own words for something said to be in it, or null when they are not there.
   * What comes back is cut from the source, never what a model typed.
   */
  find(quote: string): { quote: string; at: number } | null {
    const whole = this.look(quote); if (whole) return whole;
    // A gap was marked, or one end was tidied up: the longest piece that is really there, if it still says something.
    const pieces = quote.split(/\s*(?:\[?(?:…|\.\.\.)\]?|\n)\s*/).filter((p) => p !== quote).map((p) => this.look(p)).filter((p) => p !== null).sort((a, b) => b.quote.length - a.quote.length);
    if (pieces[0] && enough(pieces[0].quote)) return pieces[0];
    const w = quote.trim().split(/\s+/);
    for (let cut = 1; cut <= Math.floor(w.length / 3); cut++) for (const some of [w.slice(cut), w.slice(0, -cut)]) { const r = this.look(some.join(' ')); if (r && enough(r.quote)) return r; }
    return null;
  }
  private look(quote: string) {
    const want = [...quote].map((c) => (/[\p{L}\p{N}]/u.test(c) ? c.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase() : '')).join(''); if (want.length < 8) return null;
    const i = this.bare.indexOf(want); if (i < 0) return null;
    let from = this.at[i]!, to = this.at[i + want.length - 1]! + 1;
    // Keep the marks that belong to it: an opening quotation mark, the full stop.
    while (from > 0 && /[“"‘'(«¿¡]/.test(this.all[from - 1]!)) from--;
    while (to < this.all.length && /[.!?…”"’')»%°]/.test(this.all[to]!)) to++;
    const said = this.all.slice(from, to).replace(/^(?:#{2,3} Page \d+|\[(?:\d+:)?\d{1,2}:\d{2}\]) ?/gm, '').replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2').replace(/\s+/g, ' ').trim();
    return { quote: said, at: from };
  }

  /** The sentence of the source that says most nearly this, when the words given were not copied exactly. */
  nearest(said: string): { quote: string; at: number } | null {
    const want = new Set(plain(said).split(' ').filter((w) => w.length > 3)); if (want.size < 3) return null;
    this.sentences ??= [...this.all.matchAll(/[^\s#[][^\n]*?(?:[.!?。！？…]["”’')]*(?=\s|$)|(?=\n|$))/g)].filter((m) => m[0].length > 25 && m[0].length < 500).map((m) => ({ at: m.index, text: m[0], words: new Set(plain(m[0]).split(' ')) }));
    let best = null as { at: number; text: string } | null, top = 0.6;
    for (const s of this.sentences) { let n = 0; for (const w of want) if (s.words.has(w)) n++; const score = n / want.size; if (score > top) { top = score; best = s; } }
    return best && this.find(best.text);
  }
  private sentences: { at: number; text: string; words: Set<string> }[] | null = null;
  /** What stands around a place, whole paragraphs where they fit: enough to write from. */
  around(at: number, most = 2400): string {
    let from = Math.max(0, at - most * 0.4), to = Math.min(this.all.length, at + most * 0.6);
    if (from) { const n = this.all.indexOf('\n', from); from = n >= 0 && n < at ? n + 1 : from; } if (to < this.all.length) { const n = this.all.lastIndexOf('\n', to); to = n > at + 200 ? n : to; }
    return this.all.slice(from, to).trim();
  }

  /** Where that is, for a person: a page, a minute, or the heading it stands under. */
  where(at: number): string {
    const before = this.all.slice(0, at + 1), time = [...before.matchAll(TIME)].at(-1)?.[1]; if (time) return time;
    const head = [...before.matchAll(HEADING)].at(-1)?.[1]?.trim() ?? ''; return /^Page \d+$/.test(head) ? head.toLowerCase() : head.length > 90 ? head.slice(0, 88).replace(/\s+\S*$/, '') + '…' : head;
  }
  /** From the minute it is said to where the next thing begins. */
  minutes(at: number): { from: number; to: number } | null {
    const marks = [...this.all.matchAll(TIME)].map((m) => ({ at: m.index, s: seconds(m[1]!) })), k = marks.findLastIndex((m) => m.at <= at);
    return k < 0 ? null : { from: marks[k]!.s, to: marks[k + 1]?.s ?? marks[k]!.s + 20 };
  }

  /** In order, in pieces of about `most` letters at the largest, cut at headings where there are any. No scrap is left to stand alone. */
  parts(most: number): string[] {
    const blocks = this.all.split(/\n(?=#{2,3} )/).flatMap((b) => (b.length <= most ? [b] : split(b, most))), out: string[] = [], scrap = most / 12;
    for (const b of blocks) { const last = out.at(-1); if (last !== undefined && last.length + b.length < most * (Math.min(last.length, b.length) < scrap ? 1.15 : 1)) out[out.length - 1] = last + '\n' + b; else out.push(b); }
    return out;
  }
}
const enough = (s: string) => s.length >= 24 && s.split(' ').length >= 4;
/** A chapter too long for one piece, cut evenly between its sentences. Each piece goes under the chapter's name. */
function split(text: string, most: number): string[] {
  const head = /^#{2,3} [^\n]+\n+/.exec(text)?.[0] ?? '', body = text.slice(head.length), each = body.length / Math.ceil(body.length / (most * 0.95 - head.length)), grain = new RegExp(`[\\s\\S]{1,${Math.ceil(most / 20)}}`, 'gu'), out: string[] = []; let now = '', past = 0;
  for (const p of body.split(/(?<=\n\n)|(?<=[.!?。！？]\s)/).flatMap((s) => s.match(grain) ?? [])) { if (now && past + now.length + p.length / 2 > each * (out.length + 1)) { out.push(now); past += now.length; now = ''; } now += p; }
  if (now.trim()) out.push(now); return out.map((p) => head + p.trim());
}

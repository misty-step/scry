/** Anki's little template language, as far as words go: fields, conditions and filters. What comes out still holds HTML; `plain` deals with that. */
import { answers, asked, filled } from './cloze.ts';

export interface Side {
  /** What the template shows, in order: loose HTML, or one field of the note. */
  pieces: { field: string; html: string }[];
  /** Fields the reader types into. */ typed: string[];
  /** Words to be spoken. */ spoken: string[];
  /** Filters nobody here knows. */ odd: string[];
  /** Where the front is shown again, as a place in `pieces`. -1: it is not. */ front: number;
}
type Node = { text: string } | { field: string; filters: string[] } | { when: string; not: boolean; inside: Node[] };

const parsed = new Map<string, Node[]>();
function parse(source: string): Node[] {
  const kept = parsed.get(source); if (kept) return kept;
  let s = source.replace(/<!--[\s\S]*?-->/g, ''); if (/^\{\{=<% %>=\}\}/.test(s)) s = s.slice(11).replace(/<%/g, '{{').replace(/%>/g, '}}');
  const top: Node[] = [], open: { when: string; not: boolean; inside: Node[] }[] = []; let i = 0; const put = (n: Node) => (open.at(-1)?.inside ?? top).push(n);
  for (const m of s.matchAll(/\{\{([^{}]*)\}\}/g)) {
    if (m.index > i) put({ text: s.slice(i, m.index) }); i = m.index + m[0].length;
    const tag = m[1]!.trim(), kind = tag[0], rest = tag.slice(1).trim();
    if (kind === '#' || kind === '^') { const n = { when: rest, not: kind === '^', inside: [] }; put(n); open.push(n); }
    else if (kind === '/') { const at = open.findLastIndex((o) => o.when === rest); if (at >= 0) open.length = at; }
    else if (kind !== '!') { const parts = tag.split(':'); put({ field: parts.at(-1)!.trim(), filters: parts.slice(0, -1).map((f) => f.trim()).filter(Boolean).reverse() }); }
  }
  if (i < s.length) put({ text: s.slice(i) });
  if (parsed.size > 500) parsed.clear(); parsed.set(source, top); return top;
}

/** `card` is the hole a cloze card asks about, 0 for an ordinary one. `turned` is the answer side. */
export function side(source: string, note: Map<string, string>, card: number, turned: boolean): Side {
  const out: Side = { pieces: [], typed: [], spoken: [], odd: [], front: -1 };
  const full = (name: string) => { const c = /^c(\d+)$/.exec(name); return c ? Number(c[1]) === card : !!(note.get(name) ?? '').replace(/<(?!img)[^>]*>|&nbsp;|\s/gi, ''); };
  const walk = (nodes: Node[]) => {
    for (const n of nodes) {
      if ('text' in n) out.pieces.push({ field: '', html: n.text });
      else if ('when' in n) { if (full(n.when) !== n.not) walk(n.inside); }
      else if (n.field === 'FrontSide') out.front = out.pieces.length;
      else if (!note.has(n.field)) continue;                                                 // Tags, Deck, Card: labels, not material
      else show(n.field, n.filters);
    }
  };
  const show = (field: string, filters: string[]) => {
    let html = note.get(field)!; const has = (f: string) => filters.includes(f), speak = filters.find((f) => /^tts\b/.test(f));
    if (has('cloze-only')) html = answers(html, card).join(', '); else if (has('cloze')) html = turned ? filled(html) : asked(html, card);
    for (const f of filters) {
      if (f === 'text') html = html.replace(/<[^>]*>/g, ' ');
      else if (f === 'furigana') html = html.replace(RUBY, (_, base: string, over: string) => (over.startsWith('sound:') ? `[${over}]` : `<ruby>${base}<rt>${over}</rt></ruby>`));
      else if (f === 'kanji') html = html.replace(RUBY, (_, base: string, over: string) => (over.startsWith('sound:') ? '' : base));
      else if (f === 'kana') html = html.replace(RUBY, (_, __: string, over: string) => (over.startsWith('sound:') ? '' : over));
      else if (!/^(cloze|cloze-only|type|nc|ci|hint)$/.test(f) && !/^tts\b/.test(f) && !out.odd.includes(f)) out.odd.push(f);
    }
    if (speak) { out.spoken.push(html); return; }
    if (has('type')) { out.typed.push(has('cloze') ? answers(note.get(field)!, card).join(', ') : html); if (!turned) return; if (has('cloze')) html = answers(note.get(field)!, card).join(', '); }
    if (has('hint') && !turned) return;                                                      // it was behind a tap; showing it would give it away
    out.pieces.push({ field, html });
  };
  walk(parse(source)); return out;
}
const RUBY = / ?([^ >]+?)\[(.+?)\]/g;

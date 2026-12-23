/**
 * What stands behind the box someone writes a document in: the same words on the same lines, but set. Names stand out, and what only
 * a machine reads steps back. The letters in the box itself are invisible, so this must break its lines exactly where the box does.
 */
const NEVER = /[^\s\S]/, TAIL = /(?:\s*·\s*(?:strong|fading|nearly gone|to be asked today))?\s*\^[a-z]_[0-9A-Za-z_-]+\s*$/;
type Kind = 'topic' | 'part' | 'idea' | 'set' | 'under' | 'plain' | 'none';
export const kindOf = (line: string): Kind => (!line.trim() ? 'none' : /^#(?!#)/.test(line) ? 'topic' : /^##/.test(line) ? 'part' : /^\s*(?:[-*+]|\d{1,3}[.)])(?=\s|$)/.test(line) ? 'idea' : /^(?:keep|by|state)\s*:/i.test(line) ? 'set' : /^\s/.test(line) ? 'under' : 'plain');

/** What of a line is there to be read, and what is only there to be found again. */
export function cut(line: string): { mark: string; words: string; tail: string } {
  const mark = /^(\s*(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s*)?|#+\s+)/.exec(line)?.[0] ?? '', tail = (['topic', 'idea'].includes(kindOf(line)) ? TAIL : NEVER).exec(line)?.[0] ?? '';
  return { mark, words: line.slice(mark.length, line.length - tail.length), tail };
}

/** Letters the mono face has. In another script the thick ones have other widths than those in the box, and the caret would stand beside its letter. */
const OWN = /^[\u0000-\u02ff\u0300-\u0304\u0400-\u052f\u1e00-\u1eff\u2000-\u206f\u20a0-\u20bf\u2122\u2190-\u2193\u2212]*$/;
/** More lines than this are shown as they are. Setting them would make every letter typed wait. */
const MOST = 9000;
/** So many lines share a block. A block that is not on the screen keeps its height and costs nothing. */
const BLOCK = 120;
const together = (rows: HTMLElement[]) => { const f = document.createDocumentFragment(); for (const r of rows) f.appendChild(r); return f; };

export class Twin {
  private lines: string[] = []; private rows: HTMLElement[] = []; private known = new Set<string>(); private touched = new Set<HTMLElement>(); private many = false; private odd = false;
  constructor(private el: HTMLElement, private box: HTMLTextAreaElement) {}
  /** The letters in the box are shown as they are: there are too many to set, or this browser breaks its lines in its own way. */
  get plain() { return this.many || this.odd; }

  /** The document as it is without any edit. Lines that are not in it are marked. */
  from(text: string) { this.known = new Set(text.split('\n').map((l) => l.trim())); this.clear(); }
  private clear() { this.lines = []; this.rows = []; this.touched.clear(); this.el.replaceChildren(); }
  /** What the box holds now. Only the lines that changed are set again. */
  set(text: string) {
    const next = text.split('\n'), was = this.lines, most = Math.min(next.length, was.length), were = this.many; this.many = next.length > MOST; if (this.many) { this.clear(); return; }
    let a = 0, b = 0; while (a < most && next[a] === was[a]) a++; while (b < most - a && next[next.length - 1 - b] === was[was.length - 1 - b]) b++;
    const fresh = next.slice(a, next.length - b).map((l) => this.line(l)), gone = this.rows.splice(a, was.length - b - a, ...fresh), before = this.rows[a - 1], block = before?.parentElement ?? gone[0]?.parentElement ?? null; this.lines = next;
    if (block && fresh.length <= BLOCK) { block.style.contentVisibility = ''; this.touched.add(block); block.insertBefore(together(fresh), before ? before.nextSibling : block.firstChild); } else this.fill(fresh, before);
    for (const row of gone) row.remove(); if (were || !was.length) this.fit();
  }
  /** Many lines at once get blocks of their own, after the one they follow. */
  private fill(fresh: HTMLElement[], before: HTMLElement | undefined) {
    const rest: HTMLElement[] = []; for (let x = before?.nextElementSibling; x; x = x.nextElementSibling) rest.push(x as HTMLElement); let last: Element | null = before?.parentElement ?? null;
    for (let n = 0, all = [...fresh, ...rest]; n < all.length; n += BLOCK) { const block = document.createElement('section'); block.appendChild(together(all.slice(n, n + BLOCK))); this.el.insertBefore(block, last ? last.nextSibling : this.el.firstChild); this.touched.add(block); last = block; }
  }
  /** Say how tall blocks are, so that those off the screen can be left out. */
  private settle(blocks: HTMLElement[]) { for (const x of blocks) x.style.contentVisibility = ''; const tall = blocks.map((x) => x.offsetHeight); blocks.forEach((x, n) => { x.style.containIntrinsicBlockSize = `${tall[n]}px`; x.style.contentVisibility = 'auto'; }); }
  /** Someone has stopped writing for a moment. */
  rest() { this.settle([...this.touched]); this.touched.clear(); }
  /** Measure everything again: it is new, or the page or the letters have another width. */
  fit() {
    if (this.many) return; const page = this.el.parentElement!, was = page.dataset.plain; delete page.dataset.plain; this.settle([...this.el.children] as HTMLElement[]); this.touched.clear();
    this.box.style.height = '0'; this.odd = Math.abs(this.box.scrollHeight - this.el.offsetHeight) > 8; this.box.style.height = ''; if (was !== undefined) page.dataset.plain = was;
  }
  private line(line: string): HTMLElement {
    const el = document.createElement('div'), { mark, words, tail } = cut(line); el.dataset.kind = kindOf(line); if (line.trim() && !this.known.has(line.trim())) el.dataset.new = ''; if (!OWN.test(words)) el.dataset.other = '';
    for (const [tag, part] of [['i', mark], ['span', words], ['i', tail]] as const) if (part) { const x = document.createElement(tag); x.textContent = part; el.appendChild(x); }
    return el;
  }
  /** Where a line is on the page. The first is 0. */
  place(line: number): DOMRect | null { return (!this.plain && this.rows[line]?.getBoundingClientRect()) || null; }
}

export interface Named { name: string; line: number }
/** The names of topics, and which line each is on. */
export const topicsOf = (text: string): Named[] => text.split('\n').flatMap((l, line) => (kindOf(l) === 'topic' ? [{ name: cut(l).words.trim(), line }] : []));

/** A longer document is shown one topic at a time: a browser takes seconds to lay out a box of forty thousand lines, and nobody reads one. */
const LONG = 3000;
export interface Part { /** The line of the document it begins on. */ from: number; before: string; body: string; after: string; /** The topic it shows, or -1 for all of them. */ topic: number }
/** What of a document is in the box when someone is at this line. `before`, `body` and `after` together are always all of it. */
export function partOf(text: string, topics: Named[], line: number): Part {
  const lines = text.split('\n'); if (lines.length <= LONG || topics.length < 2) return { from: 0, before: '', body: text, after: '', topic: -1 };
  const topic = Math.max(0, topics.findLastIndex((t) => t.line <= line)), from = topic ? topics[topic]!.line : 0; let to = topics[topic + 1]?.line ?? lines.length; while (to > from + 1 && !lines[to - 1]!.trim()) to--;
  return { from, before: from ? `${lines.slice(0, from).join('\n')}\n` : '', body: lines.slice(from, to).join('\n'), after: to < lines.length ? `\n${lines.slice(to).join('\n')}` : '', topic };
}

/** The last line says which version of everything this is. Nobody has to see it, or could take it out by mistake. */
export function apart(markdown: string): { body: string; foot: string } { const at = markdown.lastIndexOf('\n<!--'); return at < 0 && !markdown.startsWith('<!--') ? { body: markdown.trimEnd(), foot: '' } : { body: markdown.slice(0, Math.max(0, at)).trimEnd(), foot: markdown.slice(at < 0 ? 0 : at + 1).trim() }; }
export const whole = (body: string, foot: string) => `${body.trimEnd()}\n\n${foot}\n`;

// ── What was not applied yet ─────────────────────────────────────────────────

export interface Draft { who: string; body: string; /** The version it was written on. */ foot: string }
const KEY = 'scry.declaration';
export const draft = {
  read(who: string): Draft | null { try { const d = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Draft | null; return d?.who === who && typeof d.body === 'string' ? d : null; } catch { return null; } },
  /** Whether there was room for it. */
  keep(d: Draft): boolean { try { localStorage.setItem(KEY, JSON.stringify(d)); return true; } catch { return false; } },
  drop() { try { localStorage.removeItem(KEY); } catch { /* there is nothing to drop */ } },
};

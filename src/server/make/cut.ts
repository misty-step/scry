/**
 * Cutting a text into the lines it is learned by. Verse has its lines already. Prose is cut where someone saying it aloud would breathe:
 * a model may propose where, and this file makes sure of the rest. A cut is only ever a place between two words of the text itself, so
 * the lines joined together are always the text, whatever anybody proposed.
 */
export interface Unit { text: string; /** Which stanza or paragraph, from 0. */ part: number; /** Last of its sentence. */ stop: boolean }

/** What each line is asked with. Here, where nothing is imported, because the import of decks needs it before anything else has loaded. */
export const SAID = { begin: 'How does it begin?', next: 'What comes next?', first: 'Say the first {n} lines.', more: 'Say the next {n} lines.', upto: 'Say it from the beginning, {n} lines.', all: 'Say all of it from the beginning.', sentence: 'Say the whole sentence.', paragraph: 'Say the whole paragraph.', line: 'Line' };
export type Phrases = typeof SAID;

// ── Words, and where they stand ──────────────────────────────────────────────

/** `raw` has the marks beside it, `bare` only its letters. `size` is 1, but a run of Chinese or Japanese counts for as many words as it takes to say. */
interface Word { from: number; to: number; raw: string; bare: string; size: number }
export const letters = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]/gu, ''), HAN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
/** Between spaces, after a dash that joins two words, and after the marks of scripts that have no spaces. A mark standing alone belongs to the word beside it: « Quoi ? » is one. */
function wordsOf(text: string): Word[] {
  const out: { from: number; to: number }[] = []; let open = -1;
  for (const m of text.matchAll(/[^\s—。！？；，、]+(?:—+|[。！？；，、]+["”’」』）]*)?|[—。！？；，、]+/gu)) {
    const from = m.index, to = from + m[0].length, last = out.at(-1);
    if (/^[\p{P}]+$/u.test(m[0]) && m[0] !== '&') { if (/^[«“‘„¿¡(\[「『（]+$/u.test(m[0]) || !last) { if (open < 0) open = from; } else last.to = to; continue; }
    out.push({ from: open < 0 ? from : open, to }); open = -1;
  }
  return out.map(({ from, to }) => { const raw = text.slice(from, to); return { from, to, raw, bare: letters(raw), size: Math.max(1, Math.round((raw.match(HAN)?.length ?? 0) / 2)) }; });
}

// ── Where a sentence ends ────────────────────────────────────────────────────

const set = (s: string) => new Set(s.split(' '));
/** Ordinary words too. Written small, they are an abbreviation only before a number: “sat in the sun.”, but “max. 5”. */
const WORDS = set('rep gen gov sen sun sat mar mon wed max min est es sta sto');
/** What a single letter after it finishes: “Plan B.”, “Vitamin C.” Any other letter alone is somebody’s initial. */
const LETTERED = set('plan vitamin type class grade group team option part section appendix exhibit hepatitis');
/** Always followed by what they belong to, so the full stop after them never ends anything. */
const LEADS = set(`mr mrs ms mx messrs mssrs prof rev hon gen col maj capt cpt lt sgt cpl adm cmdr gov sen rep pres supt insp fr br vs cf viz e.g i.e eg ie approx
  sra srta dra dña ud uds vd vds excmo excma ilmo ilma mons pbro gral lic ee aa rr ss p.ej ej m mm mme mlle mgr p.ex av hr hrn frl ggf evtl inkl exkl bzw ca sog z.b d.h u.a s.o s.u z.t v.a
  sig sigg sig.ra sig.na dott dott.ssa ing avv geom egr spett p.es es exmo exma sto sta v.ex eng`.replace(/\s+/g, ' '));
/** Abbreviations that may also be the last word of a sentence. They are when what follows could only begin one. */
const EITHER = set('st ste dr drs sr jr mt ft ave blvd rd ln hwy co inc ltd corp bros dept est assn univ min max al ed eds jan feb mar apr jun jul aug sept sep oct nov dec mon tue wed thu fri sat sun str nr');
/** The last of a list. A capital after them begins something new. */
const REST = set('etc usw ecc usf');
/** Only an abbreviation with a number after it: “No. 5”, but “I said no.” */
const NUMBERED = set('no nos p pp pg vol vols ch chap fig figs art arts sec secs § n núm num pág págs pag cap lib tit bd abs kap nº v vv op');
/** Words that begin a sentence and are never a name. */
const OPENS = set(`the he she it we they you in but and this that these those there then when if so after before as at on his her their my our for from what where why how some now all one an a not yet while
  el los las él ella ellos ellas un una pero y en cuando entonces luego después al il elle ils elles les on une mais et puis ce c’est je nous vous dans quand
  der die das er sie es wir ich ein eine dann aber und da im lo gli ma egli lui lei poi quando o os ele ela eles mas então depois`.replace(/\s+/g, ' '));
const MONTHS = set('januar jänner februar märz april mai juni juli august september oktober november dezember jahrhundert jahrhunderts');
const lead = (w: Word) => w.raw.replace(/^[^\p{L}\p{N}]+/u, ''), low = (s: string) => { const c = [...s][0] ?? ''; return c !== c.toUpperCase(); };

/** Does the sentence end with this word? `starts`: it is also the first word of its sentence. */
function stops(w: Word, next: Word | undefined, prev: Word | undefined, starts: boolean): boolean {
  const m = /([.!?…。！？](?:\s*[.!?…。！？])*)([\s"”’'»)\]›」』）]*)$/u.exec(w.raw); if (!m) return false;
  const [, marks, shut] = m as unknown as [string, string, string]; if (!next || /[。！？]/.test(marks)) return true;
  const then = lead(next), small = low(then); if (marks !== '.') return !small;
  if (/["”»]/.test(shut)) return !small;
  const core = lead(w).slice(0, -(marks.length + shut.length)).toLowerCase().replace(/^(?:l|d|un|all|dall|dell|nell|sull)[’'](?=\p{L})/u, ''), opens = !small && OPENS.has(then.toLowerCase().replace(/[^\p{L}\p{N}]+$/u, '')) && !/^\p{L}\./u.test(then);
  if (/^\p{N}{1,3}$/u.test(core)) return !starts && !small && !MONTHS.has(next.bare);      // “1. Thou shalt”, “am 3. Oktober”
  if (WORDS.has(core) && low(lead(w)) && prev?.bare !== 'p') return !small && !/^\p{N}/u.test(then);
  if (LEADS.has(core) || (prev?.bare === 'p' && /^e[xsj]$/.test(core))) return false;
  if (REST.has(core)) return !small;
  if (NUMBERED.has(core) && /^(?:\p{N}|[IVXLC]+\b)/u.test(then)) return false;
  if (core === 'al' && !/^et$/i.test(prev?.bare ?? '')) return !small;
  if (EITHER.has(core)) return opens;
  if (/^\p{L}$/u.test(core)) return (core === 'i' && !starts) || LETTERED.has(prev?.bare ?? '') ? !small : opens;   // J. R. R. Tolkien
  if (/^\p{L}{1,3}(?:\.\p{L}{1,3})+$/u.test(core)) return opens;                                             // U.S., a.m., Ph.D.
  return !small || core.length > 3;                                                                            // somebody who writes no capitals at all
}
const endsOf = (words: Word[]) => { let starts = true; return words.map((w, i) => { const end = stops(w, words[i + 1], words[i - 1], starts); starts = end; return end; }); };
/** The sentences of a text, each exactly as it stands there. */
export function sentences(text: string): string[] {
  const words = wordsOf(text), ends = endsOf(words), out: string[] = []; let from = 0;
  words.forEach((w, i) => { if (ends[i] || i === words.length - 1) { out.push(text.slice(words[from]!.from, w.to)); from = i + 1; } }); return out;
}

// ── Where someone would breathe ──────────────────────────────────────────────

/** Small words by language. `hangs`: a line that ends on one waits for the rest. `joins`: a new thought may begin with one. `into`: so may a phrase, less well. */
const TONGUES = [
  { hangs: 'the a an of to in on at by for from with into unto upon and or but nor that which who whom whose if as than my your his her its our their thy is are was were be been am has have had will would shall should may might must can could not no every each this these those when where while because until so very', joins: 'and or but nor that which who whom whose where when while if because until unless lest though although as than so yet', into: 'for to of in on at by from with into unto upon under over through against among between without not', pro: 'do does did i he she it we they you thou thee ye me him us them' },
  { hangs: 'el la los las un una unos unas lo de del al a en con por para sin sobre entre y e o u ni que si mi tu su mis tus sus nuestro nuestra se no es son cuyo cuya cuando como más muy este esta ese esa', joins: 'y e o u ni que pero sino si cuando donde porque aunque mientras como quien quienes cuyo cuya', into: 'de en con por para sin sobre entre a hasta desde del al', pro: 'yo tú él ella nosotros ellos ellas usted me te le nos les' },
  { hangs: 'le la les l un une des du de d à au aux en et ou ni que qui dans sur pour par avec sans ne se mon ton son ma ta sa mes tes ses notre votre nos vos leur leurs ce cette ces est sont si plus très', joins: 'et ou ni que qui mais car donc si quand où lorsque puisque comme dont afin', into: 'dans sur pour par avec sans de à en du des vers sous entre', pro: 'je tu il elle on nous vous ils elles me te lui' },
  { hangs: 'der die das den dem des ein eine einen einem einer eines und oder aber dass daß zu von vom mit für auf in im an am zum zur aus bei nach vor über unter durch ist sind war waren nicht kein keine mein dein sein ihr unser wenn weil als sehr', joins: 'und oder aber sondern denn dass daß wenn weil als ob damit wo wer was welche welcher welches', into: 'in im mit für von vom zu zum zur auf an am aus bei nach vor über unter durch gegen ohne um', pro: 'ich du er sie es wir ihr mich dich sich uns' },
  { hangs: 'il lo la i gli le un uno una di del dello della dei degli delle da dal dalla in nel nella nei con su sul sulla per tra fra e ed o ma che non si mio mia tuo suo sua nostro è sono se come più quando', joins: 'e ed o ma che se quando dove perché mentre come chi cui però', into: 'di del della in nel nella con per da dal su sul tra fra a al', pro: 'io tu egli lui lei noi voi loro mi ti ci vi' },
  { hangs: 'o a os as um uma uns umas de do da dos das em no na nos nas por pelo pela para com sem sobre entre e ou nem que se não meu minha teu seu sua nosso nossa é são como mais muito quando', joins: 'e ou nem que mas se quando onde porque enquanto como quem cujo cuja', into: 'de do da em no na por pelo pela para com sem sobre entre até desde', pro: 'eu tu ele ela nós vós eles elas você me te lhe' },
].map((t) => ({ hangs: set(t.hangs), joins: set(t.joins), into: set(t.into), pro: set(t.pro) }));
type Tongue = (typeof TONGUES)[number];
/** The language whose small words turn up most often. */
const tongueOf = (words: Word[]): Tongue => TONGUES.map((t) => ({ t, n: words.reduce((n, w) => n + (t.hangs.has(w.bare) || t.joins.has(w.bare) ? 1 : 0), 0) })).reduce((a, b) => (b.n > a.n ? b : a)).t;

const MARK = /[,;:—–，；：、…)][\s"”’'»)\]›]*$/u, STRONG = /[;:—–；：][\s"”’'»)\]›]*$/u, count = (words: Word[], from: number, to: number) => { let n = 0; for (let i = from; i < to; i++) n += words[i]!.size; return n; };
/** Fewest words that are a line of their own, and most that anybody holds at once without a place to breathe. */
const FEW = 3, MOST = 16;
/** Everything needed to say how good a place is to stop. `to` is the word a line would end before. */
class Breath {
  readonly words: Word[]; readonly ends: boolean[]; private tongue: Tongue;
  constructor(words: Word[]) { this.words = words; this.ends = endsOf(words); this.tongue = tongueOf(words); }
  private marked(i: number) { return this.ends[i]! || MARK.test(this.words[i]!.raw); }
  /** A small word, a title or an initial with its name still to come, or a number with what it counts. */
  private leans(i: number) { const { raw, bare } = this.words[i]!; return this.tongue.hangs.has(bare) || this.tongue.into.has(bare) || /^\p{N}{1,2}$/u.test(raw) || (raw.endsWith('.') && !this.ends[i] && (LEADS.has(raw.slice(0, -1).toLowerCase()) || /^(?:\p{L}|st|ste|mt|ft|dr|no|nr)\.$/iu.test(raw))); }
  /** How many words at the end of a line belong to the next one: “… of the”, or “…, and do thou,”. */
  hanging(from: number, to: number): number {
    const { words, tongue } = this, last = to - 1; if (to >= words.length || this.ends[last]) return 0;
    let n = 0; if (!this.marked(last)) while (last - n >= from && !(n && this.marked(last - n)) && this.leans(last - n)) n++;
    let at = last; while (at > from && !this.marked(at - 1)) at--;
    const tail = words.slice(at, to); if (at > from && tail.length <= 3 && tongue.joins.has(tail[0]!.bare) && tail.every((w) => tongue.hangs.has(w.bare) || tongue.joins.has(w.bare) || tongue.pro.has(w.bare))) return tail.length;
    return n;
  }
  private stop(from: number, to: number): number {
    const { words, tongue } = this, w = words[to - 1]!, next = words[to]; if (!next || this.ends[to - 1]) return 0;
    return (this.hanging(from, to) ? 30 : 0) + (STRONG.test(w.raw) ? 0.5 : MARK.test(w.raw) ? 1.5 : tongue.joins.has(next.bare) ? 4 : tongue.into.has(next.bare) ? 6 : 12);
  }
  private line(from: number, to: number): number {
    const n = count(this.words, from, to), size = n < FEW ? 40 : n === 3 ? 4 : n === 4 ? 2 : n <= 10 ? 0 : n <= 12 ? (n - 10) * 0.7 : n <= MOST ? 1.4 + (n - 12) * 3 : 14 + (n - MOST) * 9;
    let within = 0; for (let i = from; i < to - 1; i++) if (this.ends[i]) within += 5; return 1.5 + size + within;
  }
  /** The best lines there are between two words, by code alone. Returns where each one ends. */
  best(from = 0, to = this.words.length): number[] {
    const cost = new Array<number>(to + 1).fill(Infinity), back = new Array<number>(to + 1).fill(from); cost[from] = 0;
    for (let j = from + 1; j <= to; j++) for (let i = j - 1; i >= from && (i > j - 40 || cost[j] === Infinity); i--) { const c = cost[i]! + this.line(i, j) + (j < to ? this.stop(i, j) : 0); if (c < cost[j]!) { cost[j] = c; back[j] = i; } }
    const out: number[] = []; for (let j = to; j > from; j = back[j]!) out.unshift(j); return out;
  }
  /** Long, with a place to breathe well inside it. */
  private crowded(from: number, to: number) { return count(this.words, from, to) > 12 && this.words.slice(from + 3, to - 4).some((_, k) => this.marked(from + 3 + k)); }
  /** Somebody else's lines, put right where they break a rule: nothing hanging, nothing too short to stand alone, nothing too long to hold. */
  mended(given: number[]): number[] {
    const { words } = this, all = words.length, cuts = new Set(given.filter((c) => c > 0 && c < all)), list = () => [0, ...[...cuts].sort((a, b) => a - b), all];
    let at = list(); for (let k = 1; k < at.length - 1; k++) { const n = this.hanging(at[k - 1]!, at[k]!); if (n) { cuts.delete(at[k]!); if (at[k]! - n > at[k - 1]!) cuts.add(at[k]! - n); at = list(); } }
    for (let again = true; again;) {
      again = false; at = list();
      for (let k = 0; k < at.length - 1 && at.length > 2; k++) if (count(words, at[k]!, at[k + 1]!) < FEW) {
        // It goes with the rest of its sentence. When it is one by itself, with what came before.
        const first = k === 0, last = k === at.length - 2, before = !first && (last || this.ends[at[k + 1]! - 1]! || !this.ends[at[k]! - 1]!); cuts.delete(before ? at[k]! : at[k + 1]!); again = true; break;
      }
    }
    at = list(); return at.slice(1).flatMap((to, k) => (count(words, at[k]!, to) > MOST || this.crowded(at[k]!, to) ? this.best(at[k]!, to) : [to]));
  }
}

// ── A whole text ─────────────────────────────────────────────────────────────

export const flat = (s: string) => s.replace(/\s+/g, ' ').trim(), blocksOf = (text: string) => text.replace(/\r/g, '').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
/** The paragraphs of a prose text. Its line breaks mean nothing. One too short to be a line goes with the one before it: “Amen.” */
export function paragraphs(text: string): string[] {
  const out: string[] = []; for (const b of blocksOf(text).map(flat)) if (out.length && count(wordsOf(b), 0, wordsOf(b).length) < FEW) out[out.length - 1] += ' ' + b; else out.push(b);
  if (out.length > 1 && wordsOf(out[0]!).length < FEW) out.splice(0, 2, `${out[0]} ${out[1]}`); return out;
}
const plainly = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), PAIRS = ['""', '“”', '«»', '„“', '‘’', '「」', '『』'];
/**
 * A text without what somebody wrote before or after it on its first and last lines: “Help me learn this: Hail Mary, …”. `begins` and `ends`
 * are its own first and last few words. Where they are not found, nothing is cut: too much is easier to put right than a missing line.
 */
export function trimmed(text: string, begins = '', ends = ''): string {
  let said = ''; const at: number[] = []; for (let i = 0; i < text.length;) { const c = String.fromCodePoint(text.codePointAt(i)!), p = plainly(c); said += p; for (let k = 0; k < p.length; k++) at.push(i); i += c.length; }
  const top = text.indexOf('\n') < 0 ? text.length : text.indexOf('\n'), foot = text.lastIndexOf('\n'), b = plainly(begins), e = plainly(ends), joined = (i: number) => /^[\p{L}\p{N}]{2}$/u.test(text.slice(i - 1, i + 1)) && !text.slice(i - 1, i + 1).match(HAN);
  let from = 0, to = text.length;
  if (b) for (let n = said.indexOf(b); n >= 0 && at[n]! < top; n = said.indexOf(b, n + 1)) if (!joined(at[n]!)) { from = at[n]!; break; }
  if (e) for (let n = said.lastIndexOf(e); n >= 0; n = n ? said.lastIndexOf(e, n - 1) : -1) { const last = at[n + e.length - 1]!, end = last + String.fromCodePoint(text.codePointAt(last)!).length; if (last < foot || last < from) break; if (!joined(end)) { to = end; break; } }
  // The marks beside a word are its own.
  if (from) from -= /(?:[«„“‘"'¿¡(\[「『]\s?)*$/u.exec(text.slice(0, from))![0].length; if (to < text.length) to += /^(?:[^\s\p{L}\p{N}]|\s(?=[»!?;:]))*/u.exec(text.slice(to))![0].length;
  // A comma that led on to somebody's “please” is not the text's.
  const out = (to < text.length ? text.slice(from, to).replace(/[\s,;:–—-]+$/u, '') : text.slice(from, to)).trim(), inside = out.slice(1, -1), pair = PAIRS.find((p) => out.startsWith(p[0]!) && out.endsWith(p[1]!));
  return out !== text.trim() && pair && ![...pair].some((q) => inside.includes(q)) ? inside.trim() : out;
}
const slices = (text: string, b: Breath, cuts: number[], part: number): Unit[] => cuts.map((to, k) => { const from = cuts[k - 1] ?? 0; return { text: text.slice(b.words[from]!.from, b.words[to - 1]!.to), part, stop: b.ends[to - 1]! }; });
/** Where these lines end in these words, or null when they are not the same words. */
function placed(words: Word[], lines: string[]): number[] | null {
  const all = words.map((w) => w.bare).join(''), ends = new Map<number, number>(); let n = 0; words.forEach((w, i) => { n += w.bare.length; ends.set(n, i + 1); });
  const out: number[] = []; let at = 0;
  for (const l of lines) { const said = letters(l); if (!said) continue; at += said.length; const end = ends.get(at); if (!all.startsWith(said, at - said.length) || end === undefined) return null; out.push(end); }
  return at === all.length && out.length ? out : null;
}
/** One paragraph in the lines somebody proposed, as long as they are its own words, and put right where they break a rule. Otherwise, or with none proposed, in the lines code finds. */
export function lined(paragraph: string, part: number, proposed?: string[]): Unit[] {
  const b = new Breath(wordsOf(paragraph)); if (!b.words.length) return paragraph.trim() ? [{ text: paragraph.trim(), part, stop: true }] : [];
  const theirs = proposed && placed(b.words, proposed); return slices(paragraph, b, theirs ? b.mended(theirs) : b.best(), part);
}
/** Paragraphs in exactly the lines somebody chose, or null when those are not the same words. A line never runs from one paragraph into the next. */
export function chosen(paragraphs: string[], lines: string[]): Unit[] | null {
  const left = lines.filter((l) => letters(l)), out: Unit[] = [];
  for (const [part, p] of paragraphs.entries()) {
    const b = new Breath(wordsOf(p)), most = letters(p).length, some: string[] = []; for (let n = 0; n < most && left.length; n += letters(some.at(-1)!).length) some.push(left.shift()!);
    const cuts = placed(b.words, some); if (!cuts) return null; out.push(...slices(p, b, cuts, part));
  }
  return left.length ? null : out;
}
/** Exact pieces to learn one at a time, by code alone: the lines of verse, or the natural phrases of prose. Joined together they are the text again. */
export function units(text: string, verse: boolean): Unit[] {
  if (!verse) return paragraphs(text).flatMap((p, n) => lined(p, n));
  const blocks = blocksOf(text), rows = (b: string) => b.split('\n').map(flat).filter(Boolean);
  // A page that sets every line apart says nothing about stanzas, unless some of the gaps are wider.
  const loose = blocks.length > 2 && blocks.every((b) => !b.includes('\n')), stanzas = loose ? text.replace(/\r/g, '').split(/\n[^\S\n]*\n[^\S\n]*\n\s*/).map((s) => s.trim()).filter(Boolean) : blocks;
  return stanzas.flatMap((b, part) => rows(b).flatMap((l) => (l.length > 160 ? lined(l, part) : [{ text: l, part, stop: endsOf(wordsOf(l)).at(-1) ?? false }])));
}

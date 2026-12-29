/**
 * The short mark drawn in grains while an idea has no picture: a letter, number or symbol.
 * A deck whose cards share a prefix or topic name ("NATO alphabet: A", "What is the NATO word for B?")
 * must take its mark from what distinguishes each item, not from the shared prefix.
 */
import type { IdeaKind } from '../../shared/types.ts';
import type { Ctx } from '../env.ts';
import type { Changes } from './changes.ts';

/** What so many questions and words open with that a library of their first letters would look all the same: W, W, W, E, L, D. */
const OPENERS = new Set(`what which who whom whose when where why how is are was were be been does do did can could will would should has have had in on at of to for from with by the a an this that these those it its i you we they name give define describe explain list state
  identify translate complete many much long far old often big large called known as and or not kind type sort two three four five main following mean means word term there your one if true false el la los las un una unos unas le les des du l d il lo gli uno der die das den dem ein eine
  einen het een o os um uma que qué cuál cuáles quién cómo dónde cuándo cuántos wer wie wo wann warum welche welcher welches qui quoi quel quelle comment où quand pourquoi`.split(/\s+/));

const WORDS = /[\p{L}\p{N}]+/gu;
const NUMBER = /^\d[\d.,:°%]{0,3}$/;
const LABEL = /^([^?]{1,80}?)(?::\s+|\s+[—–-]\s+)(.+)$/u;
const TRIM_EDGE = /^[\s"'“”‘’«»()[\]{}<>.,;:!?…]+|[\s"'“”‘’«»()[\]{}<>.,;:!?…]+$/gu;
const wordsOf = (s: string) => s.match(WORDS) ?? [];
const low = (s: string) => s.toLowerCase();

/** Strip a leading category label ("NATO alphabet: A", "Git — rebase") when the label is boilerplate or the subject after it is one short token. */
function afterPrefix(text: string, skip: ReadonlySet<string>): string {
  let out = text.trim();
  for (let depth = 0; depth < 3; depth++) {
    const m = LABEL.exec(out);
    if (!m) break;
    const left = m[1]!.trim(), right = m[2]!.trim(), rightWords = wordsOf(right);
    if (!rightWords.length) break;
    const leftWords = wordsOf(left), leftBlank = leftWords.length > 0 && leftWords.every((w) => skip.has(low(w)));
    const shortRight = rightWords.length === 1 && !/\s/.test(right) && !/^\d{4}[-–—]\d{2,4}$/.test(right);
    if (!leftBlank && !shortRight) break;
    out = right;
  }
  return out;
}

/** Longest prefix of tokens shared by every string in `group`, snapped to word boundaries; 0 if stripping would empty any item. */
function sharedPrefixLen(group: string[]): number {
  const first = group[0]!;
  let common = first.length;
  for (let i = 1; i < group.length; i++) {
    const s = group[i]!, limit = Math.min(common, s.length);
    let k = 0;
    while (k < limit && first[k] === s[k]) k++;
    common = k;
    if (!common) return 0;
  }
  // Never slice through the middle of a word: snap back before any split word character.
  while (common > 0 && /[\p{L}\p{N}]/u.test(first[common - 1]!) && group.some((s) => common < s.length && /[\p{L}\p{N}]/u.test(s[common]!))) common--;
  while (common > 0 && /[\p{L}\p{N}]/u.test(first[common - 1]!) && !/[\s:.,;!?—–\-/()[\]{}"'“”‘’]/u.test(first[common] ?? '')) common--;
  if (!common || !wordsOf(first.slice(0, common)).length) return 0;
  return group.every((s) => wordsOf(s.slice(common)).length > 0) ? common : 0;
}

/** Longest shared suffix (e.g. " do?", "?") across a group, snapped to word boundaries; 0 if stripping would empty any item. */
function sharedSuffixLen(group: string[]): number {
  const first = group[0]!;
  let common = first.length;
  for (let i = 1; i < group.length; i++) {
    const s = group[i]!, limit = Math.min(common, s.length);
    let k = 0;
    while (k < limit && first[first.length - 1 - k] === s[s.length - 1 - k]) k++;
    common = k;
    if (!common) return 0;
  }
  while (common > 0 && /[\p{L}\p{N}]/u.test(first[first.length - common]!) && group.some((s) => common < s.length && /[\p{L}\p{N}]/u.test(s[s.length - common - 1]!))) common--;
  if (!common) return 0;
  return group.every((s) => wordsOf(s.slice(0, s.length - common)).length > 0) ? common : 0;
}

/** Strip shared framing from sibling prompts/titles that open with the same words, e.g. "NATO alphabet: A..Z" or "What is the NATO word for A..Z?". */
function stripShared(texts: string[], depth = 0): string[] {
  if (texts.length < 2 || depth >= 3) return texts;
  const out = [...texts], groups = new Map<string, number[]>();
  texts.forEach((t, i) => {
    const first = wordsOf(t)[0];
    if (!first) return;
    const key = low(first), list = groups.get(key);
    if (list) list.push(i); else groups.set(key, [i]);
  });
  for (const idxs of groups.values()) {
    if (idxs.length < 2) continue;
    const slice = idxs.map((i) => texts[i]!), pre = sharedPrefixLen(slice);
    const cut = pre ? slice.map((s) => s.slice(pre).trim()) : slice;
    const suf = sharedSuffixLen(cut), done = suf ? cut.map((s) => s.slice(0, s.length - suf).trim()) : cut;
    const next = pre || suf ? stripShared(done, depth + 1) : done;
    idxs.forEach((idx, k) => { out[idx] = next[k]!; });
  }
  return out;
}

/** Turn one chosen distinguishing word/token into a short glyph. */
function markFrom(kind: IdeaKind, picked: string, answer = ''): string {
  const clean = picked.trim();
  if (!clean) return '·';
  if (kind === 'symbol') return clean.slice(0, 3);
  if (kind === 'number') return /\d[\d.,:°%]{0,3}/.exec(answer + ' ' + clean)?.[0] ?? ([...clean][0]?.toUpperCase() ?? '·');
  if (NUMBER.test(clean)) return clean;
  const chars = [...clean];
  if (chars.length === 1) return /^[a-z]$/.test(clean) ? clean.toUpperCase() : clean;
  return chars[0]!.toUpperCase();
}

export interface GlyphOptions { topic?: string; said?: string; extraSkip?: ReadonlySet<string> }

/** Something to draw before there is a picture: the symbol itself, a number, or the letter of what distinguishes this idea. */
export function glyphFor(kind: IdeaKind, title: string, answer = '', { topic = '', said = title, extraSkip }: GlyphOptions = {}): string {
  if (kind === 'line') return /(?:^|\s)(\d{1,4})$/.exec(title.trim())?.[1] || title.trim().slice(0, 4) || '·';
  const topicWords = new Set([...wordsOf(topic).map(low), ...(extraSkip ?? [])]);
  const skip = new Set([...OPENERS, ...topicWords]);
  const core = afterPrefix(said, skip);
  const compact = core.replace(TRIM_EDGE, '');

  // If the distinguishing part is already a single symbol/letter or short number (e.g. "A", "I", "α", "C++", "404"), keep it directly.
  if (kind === 'symbol' && compact && !/\s/.test(compact)) return compact.slice(0, 3);
  if (kind === 'number') {
    const num = /\d[\d.,:°%]{0,3}/.exec(compact) ?? /\d[\d.,:°%]{0,3}/.exec(answer + ' ' + title);
    if (num) return num[0];
  }
  if (compact && !/\s/.test(compact) && (NUMBER.test(compact) || [...compact].length === 1)) return markFrom(kind, compact, answer);

  const words = wordsOf(core);
  if (!words.length) return markFrom(kind, said.replace(/^(a|an|the) /i, '').trim(), answer);

  // An uppercase single letter after the opening word (e.g. "... for A?", "... for I?") is a literal letter, not the article "a" or pronoun "I".
  const tells = (w: string, i: number) => {
    if (i > 0 && /^\p{Lu}$/u.test(w)) return (w !== 'I' || i === words.length - 1) && !topicWords.has(low(w));
    return !skip.has(low(w));
  };
  const sentenceCase = words.some((w) => /^\p{Ll}/u.test(w));
  const picked =
    (sentenceCase ? words.find((w, i) => i > 0 && /^\p{Lu}/u.test(w) && tells(w, i)) : undefined) ??
    words.find((w, i) => tells(w, i)) ??
    words.find((w, i) => (i > 0 && /^\p{Lu}$/u.test(w) && (w !== 'I' || i === words.length - 1)) || !OPENERS.has(low(w))) ??
    words[0]!;
  return markFrom(kind, picked, answer);
}

export interface GlyphItem { kind: IdeaKind; title: string; claim: string; said?: string; /** A mark chosen by the author. */ fixed?: string }

/** Reserve the short marks that already work. Expand collisions using the visible cue,
 * never a hidden cloze answer. Identical cues can still describe different facts. */
export class Glyphs {
  private used = new Set<string>();
  private next = new Map<string, number>();
  reserve(mark: string) { this.used.add(mark.normalize()); }

  take(mark: string, cue: string): string {
    if (!this.used.has(mark.normalize())) { this.reserve(mark); return mark; }
    return this.expand(mark, cue);
  }

  expand(mark: string, cue: string): string {
    const word = wordsOf(cue).find((w) => low(w).startsWith(low(mark)) && w.length > mark.length);
    if (word) {
      const letters = [...word].slice([...mark].length);
      for (let n = Math.min(letters.length, 2); n <= Math.min(letters.length, 4); n++) {
        const longer = mark + letters.slice(0, n).join('');
        if (!this.used.has(longer.normalize())) { this.reserve(longer); return longer; }
      }
    }
    // A separator keeps a sequence number from changing the value of a date or numeral.
    const stem = mark.normalize() + '·';
    let n = this.next.get(stem) ?? 1;
    while (this.used.has(stem + n)) n++;
    this.next.set(stem, n + 1);
    this.reserve(stem + n);
    return stem + n;
  }
}

/** Marks already in this topic, including prior batches of a large import. */
export async function inUse(db: D1Database, owner: number, topic: string, except = '') {
  const used = new Glyphs();
  const rows = await db.prepare('SELECT glyph FROM idea WHERE owner=? AND topic=? AND deleted_at=0 AND id<>?').bind(owner, topic, except).raw<[string]>();
  for (const [mark] of rows) used.reserve(mark);
  return used;
}

interface ExistingMark { id: string; glyph: string; auto_glyph: number; version: number }

/** Give a later author choice the same priority it would have had in the original batch. */
export function reserveExisting(ctx: Ctx, c: Changes, rows: ExistingMark[], choices: string[]) {
  const used = new Glyphs(), chosen = new Set(choices.map((s) => s.normalize()));
  for (const row of rows) used.reserve(row.glyph);
  if (!chosen.size) return used;
  for (const mark of chosen) used.reserve(mark);
  for (const row of rows) {
    if (!row.auto_glyph || !chosen.has(row.glyph.normalize())) continue;
    // Keep the cue spoiler-free: a stored title can include a hidden cloze answer.
    const glyph = used.expand(row.glyph.replace(/·[0-9]+$/, ''), '');
    c.update('idea', row.id, { glyph, version: row.version + 1, updated_at: ctx.now });
  }
  return used;
}

export async function makeRoom(ctx: Ctx, c: Changes, topic: string, choices: string[], except = '') {
  if (!choices.length) return inUse(ctx.db, ctx.owner, topic, except);
  const rows = await ctx.db.prepare('SELECT id, glyph, auto_glyph, version FROM idea WHERE owner=? AND topic=? AND deleted_at=0 AND id<>?').bind(ctx.owner, topic, except).all<ExistingMark>();
  return reserveExisting(ctx, c, rows.results, choices);
}

/** Strip shared framing, then allocate marks across the whole group. */
export function glyphsFor(items: readonly GlyphItem[], topic = '', used = new Glyphs()): string[] {
  const stripped = stripShared(items.map((it) => it.said ?? it.title));
  const df = new Map<string, number>();
  for (const s of stripped) {
    for (const w of new Set(wordsOf(s).map(low))) df.set(w, (df.get(w) ?? 0) + 1);
  }
  const cutoff = Math.max(2, Math.ceil(items.length * 0.5));
  const common = new Set([...df].filter(([, n]) => n >= cutoff).map(([w]) => w));
  const marks = items.map((it, i) => it.fixed || glyphFor(it.kind, it.title, it.claim, { topic, said: stripped[i]!, extraSkip: common }));
  const counts = new Map<string, number>();
  marks.forEach((mark, i) => {
    if (items[i]!.fixed) used.reserve(mark);
    else counts.set(mark, (counts.get(mark) ?? 0) + 1);
  });
  // An actual letter (or symbol) takes precedence over an abbreviation.
  const result = marks.map((mark, i) => {
    if (items[i]!.fixed) return mark;
    const cue = stripped[i]!.replace(TRIM_EDGE, '');
    return counts.get(mark) === 1 || cue === mark ? used.take(mark, cue) : '';
  });
  return result.map((mark, i) => mark || used.expand(marks[i]!, stripped[i]!));
}

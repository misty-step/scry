/**
 * Judging that needs no model: choices, order, places, exact words, spelled sets, numbers, and plain "I don't know".
 * The app runs this for an instant result, offline too. The server runs the same code again and its word is final.
 */
import { away } from './earth.ts';
import { amountIn, lastSaid, sameAmount } from './numbers.ts';
import { bare, written } from './rich.ts';
import type { Body, Diff, JudgedPart, Judgement, Outcome, Part, Question, Reply } from './types.ts';
import { denies, keysOf, mistyped, near, plain, saidAlike, sounds, wordsOf } from './words.ts';

export { plain, slips } from './words.ts';

type Of<K extends Body['kind']> = Extract<Body, { kind: K }>;
/** A part that is one of several things asked at once: a line of a verse, a letter of a word, a step in an order. */
export interface JudgedPiece extends JudgedPart { /** How well this one went */ outcome?: Outcome; /** What they gave in its place */ said?: string }

/** Every part answered together, or none. */
const all = (parts: Part[], got: JudgedPart['got']): JudgedPart[] => parts.map((p) => ({ ...p, got }));
const done = (outcome: Outcome, parts: JudgedPart[], note = '', more: Partial<Judgement> = {}): Judgement => ({ outcome, parts, note, by: 'exact', sure: true, ms: 0, ...more });

/** Code decides the outcome from the parts. */
export function outcomeOf(parts: Pick<JudgedPart, 'core' | 'got'>[], helped = false): Outcome {
  if (parts.some((p) => p.got === 'wrong') || parts.some((p) => p.core && p.got !== 'yes') || !parts.some((p) => p.got === 'yes')) return 'miss';
  return helped || parts.some((p) => p.got !== 'yes') ? 'close' : 'right';
}

/** A judgement, or null when a model has to read the answer. */
export function judgeHere(q: Pick<Question, 'body' | 'parts' | 'answer'>, reply: Reply): Judgement | null {
  const { body, parts } = q, said = reply.text.trim(), spoken = reply.how === 'spoken', pick = reply.pick;
  const tapping = body.kind === 'spell' && !!taps(said) && body.units.every((u) => !plain(u.says));                                               // Morse: "..." is an S
  const blank = reply.how === 'gave_up' || (!pick && !tapping && (gaveUp(said) || (!said && !reply.drawing)));
  // "I don't know" may itself be the answer, so what is right is looked at first.
  if (blank && !(body.kind === 'recall' && said && matches([q.answer, ...body.accept], said, spoken))) return body.kind === 'recite' ? done('miss', all(parts, 'no'), '', { diff: compare(body.line, '').diff }) : done('miss', all(parts, 'no'));
  switch (body.kind) {
    case 'recall': return matches([q.answer, ...body.accept], said, spoken) ? done('right', all(parts, 'yes')) : null;
    case 'choose': return chosen(body, parts, pick?.[0] ?? named(body.options.map((o) => bare(o.text)), said));
    case 'order': return ordered(body.items, pick ?? placed(body.items.map(bare), said));
    case 'place': return pointed(body, parts, pick);
    case 'estimate': return estimated(body, parts, pick?.[0] ?? amountIn(said, body.unit, body.scale === 'log'));
    case 'recite': return recited(body.line, parts, said, spoken, pick, body.before);
    case 'spell': return spelled(body, said);
    case 'draw': return null;
  }
}

// ── Recall ───────────────────────────────────────────────────────────────────

/** Ways of saying that nothing comes to mind. It has to be all they said: "I don't know, maybe the tilt?" is an answer. */
const NOTHING = new Set("idk|i dont know|dont know|i do not know|do not know|i dunno|dunno|no idea|i have no idea|ive no idea|no clue|i have no clue|not a clue|i havent a clue|havent a clue|i dont have a clue|not sure|im not sure|i am not sure|unsure|no thoughts|i cant remember|cant remember|i cannot remember|i dont remember|dont remember|i do not remember|i forgot|forgot|i forget|ive forgotten|i have forgotten|i never learned|pass|skip|next|i give up|give up|beats me|search me|who knows|nothing comes to mind|blank|im blank|im drawing blank|drawing blank|my mind is blank|line please|no se|no lo se|ni idea|je ne sais pas|je sais pas|aucune idee|keine ahnung|ich weiß nicht|ich weiss nicht|weiß nicht|non lo so|nao sei".split('|'));
const PADDING = new Set("um uh er erm ah oh hmm hm mm well so like okay ok yeah honestly sorry just really actually anymore now right a the this that it".split(' '));
export const gaveUp = (text: string) => !!text.trim() && !/[\p{S}]/u.test(text) && ((left) => !left || NOTHING.has(left))(plain(text).replace(/'/g, '').replace(/\b(?:this|that) one\b/g, '').split(' ').filter((w) => w && !PADDING.has(w)).join(' '));

/** Words before an answer that say nothing: "um, I think it's the …" */
const LEAD = /^(?:(?:um+|uh+|er|so|well|oh|ok|okay|i think|i guess|i believe|maybe|probably|perhaps|is it|it is|it['’]s|its|it was|that['’]s|that is|that would be|the answer is|called|they['’]re|they are|a|an|the)[\s,.:…]+)+(?=\S)/i;
const core = (s: string) => s.trim().replace(LEAD, '');
/** Whether this is one of the answers, forgiving only what cannot make it another word: gaps, a doubled letter, two letters swapped, and for speech whatever sounds the same. “It’s not actually osmosis” takes nothing back, so somebody has to read it. */
function matches(answers: string[], said: string, spoken: boolean): boolean {
  const last = denies(said) ? null : lastSaid(said), mine = [said, ...(last ? [last] : [])];
  return answers.flatMap(written).some((a) => mine.some((m) => {
    if (a.trim() === m.trim()) return true;
    const want = keysOf(core(a)), have = keysOf(core(m)); if (!plain(a) || !have.length) return false;
    return want.join('') === have.join('') || (want.length === have.length && want.every((w, i) => mistyped(w, have[i]!))) || sameAmount(a, m) || (spoken && saidAlike(core(a), core(m)));
  }));
}

// ── Choosing, ordering, pointing, setting ────────────────────────────────────

/** The one option someone names in words, if it is only one and nothing beside it rules something out. */
function named(options: string[], said: string): number | undefined {
  const s = ` ${plain(said)} `, whole = options.findIndex((o) => plain(core(o)) === plain(core(said))); if (whole >= 0) return whole;
  const inside = options.flatMap((o, i) => (plain(o) && s.includes(` ${plain(o)} `) ? [i] : [])); return inside.length === 1 && !denies(s.replace(plain(options[inside[0]!]!), ' ')) ? inside[0] : undefined;
}
function chosen(body: Of<'choose'>, parts: Part[], pick: number | undefined): Judgement | null {
  if (pick === undefined) return null;
  return pick === body.right ? done('right', all(parts, 'yes')) : done('miss', all(parts, 'no'), body.options[pick]?.note ?? '');
}

/** The items in the order they are named in, if all of them are. */
function placed(items: string[], said: string): number[] {
  const s = plain(said), at = items.map((text) => s.indexOf(plain(text))); return at.includes(-1) ? [] : items.map((_, i) => i).sort((a, b) => at[a]! - at[b]!);
}
/** What was out of place is whatever has to move for the rest to be in order. Close is one item, moved a little. */
function ordered(items: string[], given: number[]): Judgement {
  const kept = new Set(longestRun(given.filter((i) => items[i] !== undefined))), out = items.map((_, i) => i).filter((i) => !kept.has(i));
  const far = out.length === 1 ? Math.abs(given.indexOf(out[0]!) - out[0]!) : Infinity;
  const outcome: Outcome = !out.length ? 'right' : items.length > 3 && far <= Math.max(1, Math.floor(items.length / 3)) && given.includes(out[0]!) ? 'close' : 'miss';
  const note = !out.length || !given.length || out.length > 2 ? '' : out[0] === 0 ? `“${items[0]}” comes first.` : `“${items[out[0]!]}” comes right after “${items[out[0]! - 1]}”.`;
  return done(outcome, items.map((says, i): JudgedPart => ({ says, core: true, got: kept.has(i) ? 'yes' : 'no' })), note);
}
/** The longest run of numbers that go up, in the order given. */
function longestRun(given: number[]): number[] {
  const best = given.map((n) => [n]); let long: number[] = [];
  given.forEach((n, i) => { for (let k = 0; k < i; k++) if (given[k]! < n && best[k]!.length >= best[i]!.length) best[i] = [...best[k]!, n]; if (best[i]!.length > long.length) long = best[i]!; });
  return long;
}

const EARTH = 6371;
/** Kilometres between two [longitude, latitude] points. */
export function km([x1, y1]: readonly [number, number], [x2, y2]: readonly [number, number]): number {
  const r = Math.PI / 180, dy = (y2 - y1) * r, dx = (x2 - x1) * r;
  return 2 * EARTH * Math.asin(Math.sqrt(Math.sin(dy / 2) ** 2 + Math.cos(y1 * r) * Math.cos(y2 * r) * Math.sin(dx / 2) ** 2));
}
function pointed(body: Of<'place'>, parts: Part[], [x, y]: number[] = []): Judgement | null {
  if (x === undefined || y === undefined) return null;
  const off = body.on === 'world' ? away(body, [x, y]) : Math.hypot(x - body.at[0], y - body.at[1]), hit = off <= body.within;
  return done(hit ? 'right' : off <= body.within * 2.2 ? 'close' : 'miss', all(parts, hit ? 'yes' : 'no'), hit || body.on !== 'world' ? '' : `${amount(Math.round(off / 10) * 10 || 10, 'km')} away.`);
}

export const amount = (n: number, unit = '') => `${unit === 'year' || Number.isInteger(n) && Math.abs(n) < 10_000 && !unit ? n : n.toLocaleString('en-US', { maximumFractionDigits: 2 })}${unit && unit !== 'year' ? (/^(%|°$)/.test(unit) ? '' : ' ') + unit : ''}`;
function estimated(body: Of<'estimate'>, parts: Part[], said: number | null): Judgement | null {
  if (said === null || !Number.isFinite(said)) return null;
  const v = body.scale === 'year' && said >= 0 && said < 100 && body.value > 999 ? Math.floor(body.value / 100) * 100 + said : said;                  // '89
  const off = body.scale === 'log' ? (v > 0 ? Math.abs(Math.log(v / body.value)) / Math.log(1 + body.within / Math.abs(body.value || 1)) : Infinity) : Math.abs(v - body.value) / (body.within || 1e-9);
  return done(off <= 1.0001 ? 'right' : off <= 2.5 ? 'close' : 'miss', all(parts, off <= 1.0001 ? 'yes' : 'no'), off <= 0.0001 ? 'Exactly.' : `You said ${amount(Number(v.toPrecision(5)), body.unit || (body.scale === 'year' ? 'year' : ''))}.`);
}

// ── Exact words ──────────────────────────────────────────────────────────────

/** An apostrophe in the text may be written out by whoever types it or hears it: o'er and over, 'tis and it is. */
const writtenOut = (want: string, have: string) => { if (!want.includes("'")) return false; const [a, b] = [want.slice(0, want.indexOf("'")), want.slice(want.indexOf("'") + 1)]; return have.length <= want.length + 3 && have.length >= want.length - 1 && have.startsWith(a) && have.endsWith(b); };
interface Line { same: number; of: number; extra: string[] }
export interface Compared { diff: Diff[]; same: number; of: number; extra: number; lines: Line[] }

/**
 * Word by word against an exact text. Dashes, line breaks and capitals are nothing; numbers are the same in words and figures; a near
 * spelling counts as the word, and so for speech does anything that sounds like it. What was written is kept beside it, because it may
 * have been another word: nobody should learn “lands” for “sands” without being told.
 */
export function compare(expected: string, given: string, spoken = false): Compared {
  const lines = expected.split('\n').map((l) => l.trim()).filter(Boolean), shown = lines.flatMap((l) => l.split(/\s+/)), theirs = given.trim().split(/\s+/);
  let before = 0; const a = lines.flatMap((l, line) => { const words = wordsOf(l).map((w) => ({ key: w.key, from: w.from + before, to: w.to + before, line })); before += l.split(/\s+/).length; return words; });
  const b = wordsOf(given).filter((w) => !/^(um+|uh+|erm*|hmm*)$/.test(w.key) || a.some((x) => x.key === w.key));
  const same = (want: string, have: string) => near(want, have) || writtenOut(want, have) || (spoken && sounds(want, have));
  /** How many words of each side go together here: one with one, or two with one where a gap was heard differently. */
  const pair = (i: number, j: number): [number, number] | null => {
    const x = a[i], y = b[j]; if (!x || !y) return null;
    if (same(x.key, y.key)) return [1, 1];
    const y2 = b[j + 1], x2 = a[i + 1]; return y2 && same(x.key, y.key + y2.key) ? [1, 2] : x2 && x.key + x2.key === y.key ? [2, 1] : null;
  };
  const most = Array.from({ length: a.length + 3 }, () => new Uint16Array(b.length + 3)), pairs = new Map<number, [number, number]>();
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    const p = pair(i, j), skip = Math.max(most[i + 1]![j]!, most[i]![j + 1]!), take = p ? p[0] + most[i + p[0]]![j + p[1]]! : -1;
    most[i]![j] = Math.max(skip, take); if (p && take >= skip) pairs.set(i * (b.length + 1) + j, p);
  }
  const hit = new Set<number>(), wrote = new Map<number, string>(), extras: { word: string; before: number }[] = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    const p = pairs.get(i * (b.length + 1) + j);
    if (p && i < a.length && j < b.length) {
      const x = a[i]!, y = b[j]!; if (!spoken && p[0] + p[1] === 2 && x.key !== y.key && !writtenOut(x.key, y.key)) wrote.set(x.from, theirs.slice(y.from, y.to + 1).join(' '));
      for (let k = 0; k < p[0]; k++) hit.add(i + k); i += p[0]; j += p[1];
    }
    else if (j < b.length && (i >= a.length || most[i]![j + 1]! >= most[i + 1]![j]!)) { extras.push({ word: theirs.slice(b[j]!.from, b[j]!.to + 1).join(' '), before: i }); j++; }
    else i++;
  }
  // One entry for each word between spaces, so that a screen can mark the text as it is written.
  const diff: Diff[] = []; let e = 0;
  const flush = (word: number) => { while (e < extras.length && (a[extras[e]!.before]?.from ?? shown.length) <= word) diff.push({ text: extras[e++]!.word, is: 'extra' }); };
  shown.forEach((text, w) => { const mine = a.flatMap((x, i) => (x.from <= w && x.to >= w ? [i] : [])); if (!mine.length) return; flush(w); diff.push({ text, is: mine.every((i) => hit.has(i)) ? 'same' : 'missing', ...(wrote.has(w) ? { wrote: wrote.get(w)! } : {}) }); }); flush(shown.length);
  // Going on after the end, or saying a word twice, adds nothing to the text.
  const added = extras.filter((x) => x.before < a.length && plain(x.word) !== a[x.before - 1]?.key && plain(x.word) !== a[x.before]?.key);
  const each = lines.map((_, line): Line => { const words = a.flatMap((x, i) => (x.line === line ? [i] : [])); return { same: words.filter((i) => hit.has(i)).length, of: words.length, extra: added.filter((x) => a[x.before]!.line === line).map((x) => x.word) }; });
  return { diff, same: hit.size, of: a.length, extra: added.length, lines: each };
}

/** So many words before the first one of a line are the text before it, not a slip in the line. */
const EARLIER = 4;
/** Saying more of a text than was asked is no mistake: what is left once the words that lead up to it are taken off. Every place where it could begin. */
function fromHere(line: string, before: string, said: string, spoken: boolean): string[] {
  const want = keysOf(line), lead = keysOf(before), have = wordsOf(said), words = said.trim().split(/\s+/), is = (a: string, b: string) => near(a, b) || (spoken && sounds(a, b));
  const leads = (n: number) => n <= lead.length && lead.slice(-n).every((k, i) => is(k, have[i]!.key));
  return have.flatMap((w, i) => (i && have.length - i >= want.length * 0.75 && ((i >= EARLIER && is(want[0]!, w.key)) || leads(i)) ? [words.slice(w.from).join(' ')] : [])).slice(-6);
}
/** Which words of each line they did not have, counted from 0 among the words of that line, as `pick` counts them. */
export function missedIn(line: string, diff: Diff[] = []): number[][] {
  const left = diff.filter((d) => d.is !== 'extra'); let n = 0;
  return line.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => compare(l, '').diff.flatMap((_, i) => (left[n++]?.is === 'missing' ? [i] : [])));
}
/** The most words left open in a line that comes back. */
const OPEN = 5;
/** The gaps for another go at a line: the words that were missed, those that carry something first. None when they had nothing of it, for then no word was harder than another. */
export function reopened(line: string, missed: number[]): number[] {
  const words = compare(line, '').diff.map((d) => plain(d.text)); if (missed.length >= words.length) return [];
  return [...missed.filter((i) => words[i]!.length > 3), ...missed.filter((i) => words[i]!.length <= 3)].slice(0, OPEN).sort((a, b) => a - b);
}

/** Line by line, so that one recitation is evidence for every line in it. */
function recited(line: string, parts: Part[], said: string, spoken: boolean, asked: number[] = [], before = ''): Judgement {
  // With gaps the rest could be read, so only the words that were hidden count.
  if (asked.length) { const { diff } = compare(line, said, spoken), words = diff.filter((d) => d.is !== 'extra'), had = asked.filter((i) => words[i]?.is === 'same').length, outcome: Outcome = had === asked.length ? 'right' : had / asked.length >= 0.6 ? 'close' : 'miss'; return done(outcome, all(parts, outcome === 'right' ? 'yes' : 'no'), '', { diff }); }
  // Someone who starts again, or further back in the text, is judged on the better go.
  const again = lastSaid(said), c = [said, ...(again ? [again] : []), ...fromHere(line, before, said, spoken)].map((s) => compare(line, s, spoken)).reduce((x, y) => (y.same - y.extra > x.same - x.extra ? y : x));
  const allowed = spoken ? 1 : 0, how = c.lines.map((l): Outcome => (l.same === l.of && l.extra.length <= allowed ? 'right' : l.same / l.of >= 0.75 ? 'close' : 'miss'));
  const outcome: Outcome = how.every((o) => o === 'right') ? 'right' : c.same / c.of >= (how.length > 1 ? 0.8 : 0.75) ? 'close' : 'miss', stray = outcome === 'close' && c.same === c.of ? c.lines.flatMap((l) => l.extra) : [];
  return done(outcome, how.length === parts.length ? parts.map((p, i): JudgedPiece => ({ ...p, got: how[i] === 'right' ? 'yes' : 'no', outcome: how[i]! })) : all(parts, outcome === 'right' ? 'yes' : 'no'), stray.length ? `“${stray.join(' ')}” is not in it.` : '', { diff: c.diff });
}

// ── Spelled sets ─────────────────────────────────────────────────────────────

/** "C as in Charlie": the letter is repeated, not answered. */
const ECHO = new Set('as in for like is and then the'.split(' '));
/** One word for each letter, lined up so that one left out does not push the rest out of place. */
function spelled(body: Of<'spell'>, said: string): Judgement {
  const want = body.units.map((u) => keysOf(u.says).join('')), signs = want.every((w) => !w);
  const given = signs ? tapped(said, body.units.map((u) => taps(u.says))) : names(said, want, body.units.map((u) => plain(u.unit)));
  const is = (i: number, j: number) => (signs ? taps(body.units[i]!.says) === given[j] : near(want[i]!, given[j]!) || sounds(want[i]!, given[j]!));
  // The cheapest way to line them up: a wrong word costs one, a missing one costs one, one too many a little less.
  const cost = Array.from({ length: want.length + 1 }, (_, i) => Array.from({ length: given.length + 1 }, (_, j) => want.length - i + (given.length - j) * 0.9));
  for (let i = want.length - 1; i >= 0; i--) for (let j = given.length - 1; j >= 0; j--) cost[i]![j] = Math.min((is(i, j) ? 0 : 1) + cost[i + 1]![j + 1]!, 1 + cost[i + 1]![j]!, 0.9 + cost[i]![j + 1]!);
  const judged: JudgedPiece[] = [];
  for (let i = 0, j = 0; i < want.length;) {
    const u = body.units[i]!, part = { says: `${u.unit}: ${u.says}`, core: true, idea: u.idea }, here = cost[i]![j]!, paired = j < given.length && here === (is(i, j) ? 0 : 1) + cost[i + 1]![j + 1]!;
    if (paired) { judged.push({ ...part, got: is(i, j) ? 'yes' : 'wrong', ...(is(i, j) ? {} : { said: given[j]! }) }); i++; j++; }
    else if (here === 1 + cost[i + 1]![j]!) { judged.push({ ...part, got: 'no' }); i++; }
    else j++;
  }
  const lost = judged.filter((p) => p.got !== 'yes').length;
  return done(!lost ? 'right' : lost === 1 && judged.length > 2 ? 'close' : 'miss', judged);
}
/** The words they gave, without letters repeated from the question, and with a word heard as two put back together. */
function names(said: string, want: string[], units: string[]): string[] {
  const words = keysOf(said), out: string[] = [];
  for (let i = 0; i < words.length; i++) { const two = words[i]! + (words[i + 1] ?? ''); if (words[i + 1] && !want.some((w) => sounds(w, words[i]!)) && want.some((w) => near(w, two) || sounds(w, two))) { out.push(two); i++; } else out.push(words[i]!); }
  return out.filter((w) => want.includes(w) || (!ECHO.has(w) && !units.includes(w)));
}
/** Dots and dashes, typed as signs or said as words. */
const taps = (s: string) => s.replace(/\b(?:dots?|dits?|di)\b/gi, '.').replace(/\b(?:dash(?:es)?|dahs?|da)\b/gi, '-').replace(/[·•∙]/g, '.').replace(/[–—−_]/g, '-').replace(/[^.-]/g, '');
function tapped(said: string, want: string[]): string[] {
  const groups = /[a-z]/i.test(said) ? [] : said.split(/[\s/,|]+/).map(taps).filter(Boolean); if (groups.length === want.length) return groups;
  let left = taps(said); const out = want.map((w) => { const next = left.slice(0, w.length); left = left.slice(w.length); return next; }).filter(Boolean); return left && out.length ? [...out.slice(0, -1), out.at(-1)! + left] : out;
}

// ── Showing ──────────────────────────────────────────────────────────────────

/** The same shuffle for the same question on the same day, different the next. */
export function shuffled(n: number, seed: string): number[] {
  let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { h = Math.imul(h ^ (h >>> 13), 1540483477); const j = (h >>> 0) % (i + 1); [order[i], order[j]] = [order[j]!, order[i]!]; }
  return order;
}
/** What an agent may see before an attempt: the question, never its answer. */
export function hideAnswer(body: Body): unknown {
  switch (body.kind) {
    case 'choose': return { kind: 'choose', options: body.options.map((o) => o.text) };
    case 'order': return { kind: 'order', items: shuffled(body.items.length, body.items.join()).map((i) => body.items[i]) };
    case 'place': return { kind: 'place', on: body.on };
    case 'recite': return { kind: 'recite', before: body.before, hide: body.hide };
    case 'spell': return { kind: 'spell', word: body.word };
    case 'estimate': return { kind: 'estimate', unit: body.unit, low: body.low, high: body.high };
    case 'draw': return { kind: 'draw' };
    case 'recall': return { kind: 'recall', long: body.long };
  }
}

/** Sets: an alphabet, capitals, presidents. A model names the members once; every question about them is made by code, so they are all there, all alike, and never run out. */
import { z } from 'zod';
import { km, plain } from '../../shared/judge.ts';
import type { Body, IdeaKind, Part } from '../../shared/types.ts';
import { insert } from '../db/changes.ts';
import type { TopicRow } from '../db/rows.ts';
import { Fault, json, newId, type Ctx } from '../env.ts';
import { search, stream } from '../models/openrouter.ts';
import { ROUTES } from '../models/routes.ts';
import { lies, target } from './atlas.ts';
import { AMERICAN, type Draft } from './ask.ts';
import { doubtsAbout } from './check.ts';
import type { Work } from './jobs.ts';
import { Partial } from './partial.ts';
import { fillIn, openTopic, Placer } from './place.ts';
import { WORDS } from './words.ts';
import { row } from './write.ts';

/** Most members a set may have before only the most useful are taken, and most lines of someone's own list. Well past it, a model is running on. */
export const MANY = 150;
const SET = `Someone wants to know every member of a set. You list the members; an app makes the lessons and questions from your list by code, so it must be complete, exact and in order. Write in the language they wrote in. ${AMERICAN}

The whole:
- title: 2 to 5 words, how a person would say it, with capitals only where a sentence has them. about: one plain sentence saying what they will be able to do.
- kind: what one member is: "symbol" (a letter, sign or code), "word" (vocabulary), "place", "number" or "fact".
- Every member pairs "a", what is given, with "b", what has to be known: A with Alfa, France with Paris, Monday with getsuyōbi, 16th with Abraham Lincoln.
- names: which of the two a member goes by, "a" or "b".
- ask: the question that gives a and asks for b, with {a} in it: "What is the NATO word for {a}?"
- back: the question that gives b and asks for a, with {b} in it: "Which letter does “{b}” stand for?" It is "" when several members share a b, when b gives a away, as Alfa gives A away, or when nobody needs it that way round.
- says: a sentence that states one member, with {a} and {b} in it: "{b} is the capital of {a}."
- after: only when their order is worth knowing: the question that asks which one comes next, with {x} for the one before, answered by the member's name: "Which planet comes after {x}?" Of words in another language both are b, or there would be nothing to know: "Which day comes after getsuyōbi?" Otherwise "".
- sort: only when their order is worth knowing: the instruction to put a few in order: "Put these planets in order, nearest the Sun first." Otherwise "".
- spell: only when members are the letters or signs that words are written with: the instruction to spell a word with them, with {word} in it: "Spell “{word}” over the radio." Otherwise "".
- words: when there is a spell, and the letters are not A to Z or your title is not in English: 40 common words of that language written only with these members, short ones first, every member in at least one of them. Otherwise [].
- place: only for places: the question that asks someone to point to one on a world map, with {name} in it: "Where is {name}?" Otherwise "".

The members, all of them, once each, in the order they should be learned: their own order when they have one, otherwise the best known first and neighbours together. If there are more than ${MANY}, give the 100 most useful. For each:
- a, b: short and exact. For words of another language b is how it is said in Latin letters, and "script" is how it is written.
- also: other spellings or names of b that are exactly as right, such as "Alpha" for "Alfa". Usually [].
- wrong: only when b begins with a, so that no other member could be taken for it: two words that begin the same way and that people really say by mistake, each with why it is wrong in at most 8 words. For A: "Able", "The word used before 1956." and "Apple", "What people say when they guess." Otherwise [].
- script: b in its own writing when that is not the Latin alphabet, else "".
- say: for words of another language, exactly what a native speaker says aloud for b, in its own writing. Else "".
- note: one short true sentence that makes this one stick or tells it from its neighbour: where the word comes from, what the shape looks like, what the place is known for. It is about the member, never about the list. "" when there is nothing worth saying.
- like: the b of the two members it is most easily confused with, the likeliest first: what people really say in its place, because of what it means, how it looks or how it sounds. Only one, or [], when nobody would take another for it.
- section: its group, when the set has natural groups of four or more, such as continents. Else "".
- scene: when a picture helps to remember it, one concrete, striking, literal subject standing free, no text in it, saying which one part is red. "" for letters, digits, codes and anything a picture would not help with.
- at: for places, where it is and its country's name in English. "is" says how large it is: "country" for a whole independent country; "wide" for anything else far larger than a city, such as a river, a range, a desert, a sea or a region; otherwise "spot". For what is wide also "along", 3 to 8 points [longitude, latitude] spread over all of it, in order along a river, a coast or a range, and "within", how many km from the nearest of them is still on it, or so near that they clearly know it. Else null.`;

const at = { longitude: z.number(), latitude: z.number(), country: z.string() }, Spot = z.object({ ...at, is: z.enum(['spot', 'country']) }), Wide = z.object({ ...at, is: z.literal('wide'), along: z.array(z.array(z.number())), within: z.number() });
const Member = z.object({ a: z.string(), b: z.string(), also: z.array(z.string()), wrong: z.array(z.object({ says: z.string(), why: z.string() })), script: z.string(), say: z.string(), note: z.string(), like: z.array(z.string()), section: z.string(), scene: z.string(), at: z.union([Spot, Wide, z.null()]) });
const Listed = z.object({ title: z.string(), about: z.string(), kind: z.enum(['symbol', 'word', 'place', 'number', 'fact']), names: z.enum(['a', 'b']), ask: z.string(), back: z.string(), says: z.string(), after: z.string(), sort: z.string(), spell: z.string(), words: z.array(z.string()), place: z.string(), members: z.array(Member) });
const text = z.string().catch('');
const Read = z.object({ a: z.string().trim().min(1), b: z.string().trim().min(1), also: z.array(z.string()).catch([]), wrong: z.array(z.object({ says: z.string().trim().min(1), why: z.string() })).catch([]), script: text, say: text, note: text, like: z.array(z.string()).catch([]), section: text, scene: text, at: z.object({ ...at, is: z.enum(['spot', 'country', 'wide']).optional().catch(undefined), along: z.array(z.array(z.number())).optional().catch(undefined), within: z.number().optional().catch(undefined) }).nullable().catch(null) });

export interface One extends z.infer<typeof Read> { /** Its idea. */ id: string }
/** How a set is asked about, and who is in it: kept beside the topic, because its questions are made for as long as it is learned. */
export interface Roster { kind: IdeaKind; names: 'a' | 'b'; ask: string; back: string; says: string; after: string; sort: string; spell: string; words: string[]; place: string; members: One[] }

const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (whole, k: string) => values[k] ?? whole);
export const nameOf = (r: Pick<Roster, 'names'>, m: One) => (r.names === 'a' ? m.a : m.b);
/** What stands for it when their order is asked about. Of words in another language that is the word: nobody needs to be asked which day follows Monday. */
const inTurn = (r: Roster, m: One) => (r.kind === 'word' ? m.b : nameOf(r, m));
/** As shown: with its own writing beside it when it has one. */
const written = (m: One) => (m.script && m.script !== m.b ? `${m.b} (${m.script})` : m.b);
export const statement = (r: Roster, m: One) => { const s = fill(r.says || '{a}: {b}', { a: m.a, b: written(m) }); return s.charAt(0).toUpperCase() + s.slice(1); };

/** Does every answer begin with what was asked, as Alfa does with A? Then asking the other way round is no question, and no other member is a temptation. */
const inSight = (r: Roster) => r.members.every((m) => [...m.a].length === 1 && m.b.toLocaleLowerCase().startsWith(m.a.toLocaleLowerCase()));
/** Who might be taken for this one: what it is known to be confused with, its group, its neighbours in order, names that look alike. `turn` picks others next time. */
export function neighbours(r: Roster, m: One, side: 'a' | 'b', n: number, turn = 0): One[] {
  const at = r.members.indexOf(m), mine = plain(m[side]) || m[side], alike = (o: One) => {
    const it = plain(o[side]) || o[side]; let s = 0;
    const named = m.like.findIndex((l) => plain(l) === plain(o.b) || plain(l) === plain(o.a)); if (named >= 0) s += named ? 16 : 20; if (o.like.some((l) => plain(l) === plain(m.b))) s += 4;
    if (m.section && o.section === m.section) s += 2; if (it[0] === mine[0]) s += 2; if (it.at(-1) === mine.at(-1)) s += 0.5; s -= Math.abs(it.length - mine.length) / 4; if (m.at && o.at) s += Math.max(0, 3 - km([m.at.longitude, m.at.latitude], [o.at.longitude, o.at.latitude]) / 500);
    return s - Math.min(4, Math.abs(r.members.indexOf(o) - at) / 4);
  };
  const others = r.members.filter((o) => { const x = plain(o[side]) || o[side]; return o !== m && x !== mine && !(` ${x} `.includes(` ${mine} `) || ` ${mine} `.includes(` ${x} `)); }).map((o) => ({ o, s: alike(o) })).sort((a, b) => b.s - a.s).map((x) => x.o), seen = new Set<string>(), apart = others.filter((o) => { const k = plain(o[side]) || o[side]; return !seen.has(k) && seen.add(k); });
  if (apart.length <= n) return apart;
  const from = (turn * n) % Math.max(1, Math.min(apart.length, n * 4) - n + 1); return apart.slice(from, from + n);
}

const part = (says: string, idea?: string): Part => ({ says: says.slice(0, 240), core: true, ...(idea ? { idea } : {}) });
const recall = (accept: string[]): Body => ({ kind: 'recall', accept: [...new Set(accept.map((s) => s.trim()).filter(Boolean))], long: false });
/** Choices for one member: what it goes with, among what it could be taken for. Each says what it really belongs to. */
function choosing(r: Roster, m: One, side: 'a' | 'b', rung: number, turn: number): Draft | null {
  const show = (o: One) => (side === 'b' ? written(o) : o.a), right = new Set([m.b, ...m.also].map(plain)), wrong = side === 'b' ? m.wrong.filter((w, k, all) => !right.has(plain(w.says)) && all.findIndex((x) => plain(x.says) === plain(w.says)) === k && w.says[0]?.toLocaleLowerCase() === m.b[0]?.toLocaleLowerCase()).map((w) => ({ text: w.says, note: w.why })) : [];
  const others = [...wrong, ...(inSight(r) ? [] : neighbours(r, m, side, 2, turn).map((o) => ({ text: show(o), note: statement(r, o) })))].slice(0, 2); if (others.length < 2) return null;
  return { rung, prompt: side === 'b' ? fill(r.ask, { a: m.a }) : fill(r.back, { b: written(m) }), answer: show(m), parts: [part(show(m))], why: '', body: { kind: 'choose', right: 0, options: [{ text: show(m), note: m.note }, ...others] } };
}
/** How near to a place still shows someone knows it: nearer than to any other member, and never finer than a finger on a phone. */
function reach(r: Roster, m: One): number { const at: [number, number] = [m.at!.longitude, m.at!.latitude], d = Math.min(...r.members.filter((o) => o !== m && o.at).map((o) => km(at, [o.at!.longitude, o.at!.latitude]))); return Math.round(Math.min(450, Math.max(150, d * 0.6)) / 10) * 10; }

/** The questions every member begins with, from choosing to using, made from the list alone. */
export function asking(r: Roster, m: One): Draft[] {
  const n = r.members.indexOf(m), before = r.members[n - 1], accept = [m.b, m.script, ...m.also], why = m.note, out: (Draft | null)[] = [];
  out.push(choosing(r, m, 'b', 1, 0));
  if (r.place && m.at) out.push({ rung: 2, prompt: fill(r.place, { name: nameOf(r, m) }), answer: nameOf(r, m), parts: [part(nameOf(r, m))], why, body: target(nameOf(r, m), m.at, reach(r, m)) });
  if (r.back) out.push(choosing(r, m, 'a', 2, 0)); else if (!r.place && !inSight(r)) out.push(choosing(r, m, 'b', 2, 1));
  // For a word of another language, understanding it comes before saying it.
  const [said, understood] = r.kind === 'word' && r.back && m.say ? [4, 3] : [3, 4];
  out.push({ rung: said, prompt: fill(r.ask, { a: m.a }), answer: written(m), parts: [part(written(m))], why, body: recall(accept) });
  if (r.back) out.push({ rung: understood, prompt: fill(r.back, { b: written(m) }), answer: m.a, parts: [part(m.a)], why, body: recall([m.a]) });
  if (m.say && r.back) out.push({ rung: understood, prompt: fill(r.back, { b: '…' }).replace(/[“"'«‘]?…[”"'»’]?/, '…'), answer: m.a, parts: [part(m.a)], why: statement(r, m), body: recall([m.a]), media: { kind: 'audio', src: 'say:' + m.say, alt: '' } });
  if (r.after && before) out.push({ rung: r.back ? 5 : 4, prompt: fill(r.after, { x: inTurn(r, before) }), answer: inTurn(r, m), parts: [part(inTurn(r, m))], why, body: recall([inTurn(r, m), ...(inTurn(r, m) === m.b ? accept : [])]) });
  if (r.sort && n >= 3 && (n % 4 === 3 || n === r.members.length - 1)) out.push(sorting(r, r.members.slice(n - 3, n + 1)));
  if (spells(r)) out.push(...spelling(r, m, new Set(r.members.slice(0, n).map((o) => o.id)), new Set(), 1, { real: true }));
  return out.filter((d) => d !== null).filter((d) => d.body.kind !== 'recall' || !doubtsAbout(d).some((s) => /is in the question/.test(s)));
}
/** A few of them to put in order. It belongs to the last one, which is learned last. What each of them stands for is the reason. */
function sorting(r: Roster, some: One[]): Draft {
  const items = some.map((o) => inTurn(r, o)), why = some.map((o, i) => (items[i] === o.a ? written(o) : o.a)).join(', ');
  return { rung: 5, prompt: r.sort, answer: items.join(', '), parts: [part(items.join(', '))], why: why.charAt(0).toLocaleUpperCase() + why.slice(1), body: { kind: 'order', items } };
}

/** Other ways to ask about a member that has run out of them: other neighbours to choose among, another few to put in order, words to spell. `had` is every question it has been given. */
export function anew(r: Roster, m: One, rung: number, known: Set<string>, had: { prompt: string; body: string }[]): Draft[] {
  if (rung >= 3) {
    if (spells(r)) return spelling(r, m, known, new Set(had.flatMap((q) => { const b = json<Body | null>(q.body, null); return b?.kind === 'spell' ? [b.word.toLocaleLowerCase()] : []; })), 3, { long: rung >= 5 });
    if (!r.sort || r.members.length < 5) return [];
    const pool = r.members.filter((o) => o !== m && known.has(o.id)); if (pool.length < 3) return [];
    const turn = had.length, some = [m, ...[0, 1, 2].map((k) => pool[(hash(m.id) + turn * 3 + k * Math.max(1, Math.floor(pool.length / 3))) % pool.length]!)], four = [...new Set(some)].sort((a, b) => r.members.indexOf(a) - r.members.indexOf(b)); if (four.length < 4) return [];
    const d = sorting(r, four); return had.some((q) => q.body === JSON.stringify(d.body)) ? [] : [d];
  }
  const turn = Math.floor(had.filter((q) => json<Body | null>(q.body, null)?.kind === 'choose').length / (r.back ? 2 : 1)), key = (body: string) => { const b = json<Body | null>(body, null); return b?.kind === 'choose' ? b.options.map((o) => o.text).sort().join('|') : ''; }, used = new Set(had.map((q) => key(q.body)));
  // Down the list a step at a time, the likeliest first, past what they have seen.
  for (let k = 0; k < 8; k++) { const some = [choosing(r, m, 'b', rung, turn + k), r.back ? choosing(r, m, 'a', rung, turn + k) : null].filter((d) => d !== null).filter((d) => !used.has(key(JSON.stringify(d.body)))); if (some.length) return some; }
  return [];
}
/** The one against the other, each way round. */
export function telling(r: Roster, m: One, other: One): Draft[] {
  const ask = (side: 'a' | 'b', rung: number): Draft | null => {
    if (plain(m[side]) === plain(other[side])) return null;
    const d = choosing(r, m, side, rung, 0); if (d?.body.kind !== 'choose') return null;
    const show = side === 'b' ? written(other) : other.a, options = d.body.options.some((o) => o.text === show) ? d.body.options : [d.body.options[0]!, { text: show, note: statement(r, other) }, ...d.body.options.slice(2)];
    return { ...d, body: { ...d.body, options } };
  };
  return [ask('b', 2), r.back ? ask('a', 3) : null].filter((d) => d !== null);
}

// ── Spelling ─────────────────────────────────────────────────────────────────

/** Can its members spell? Only if each is a letter or sign with a one-word name. */
export const spells = (r: Roster) => !!r.spell.includes('{word}') && r.members.length > 4 && r.members.every((m) => [...m.a].length <= 2 && /^[\p{L}\p{M}'’-]+$/u.test(m.b));
/** Words to spell with only these letters, using this one, that have not been asked before. It never runs out, unless only `real` words will do; `long` prefers longer ones. */
export function spelling(r: Roster, m: One, known: Set<string>, used: Set<string>, n: number, { long = false, real = false } = {}): Draft[] {
  const by = new Map(r.members.filter((o) => known.has(o.id) || o === m).map((o) => [o.a.toLocaleLowerCase(), o])), latin = r.members.every((o) => /^[a-z]$/i.test(o.a)), key = m.a.toLocaleLowerCase();
  const pool = (latin && !r.words.length ? WORDS : r.words).filter((w) => { const l = w.toLocaleLowerCase(); return l.includes(key) && !used.has(l); }), found: { word: string; units: One[] }[] = [];
  for (const word of pool) { const units: One[] = []; let rest = word.toLocaleLowerCase(); while (rest) { const two = by.get([...rest].slice(0, 2).join('')), one = by.get([...rest][0]!), hit = [...rest].length > 1 && two ? two : one; if (!hit) break; units.push(hit); rest = rest.slice(hit.a.length); } if (!rest && units.length > 1 && units.length <= 9 && units.includes(m)) found.push({ word, units }); }
  // Different words for different people and days, but the same ones if this is run twice.
  const size = (w: { units: One[] }) => (long ? Math.abs(w.units.length - 6) : Math.abs(w.units.length - 3.5)); found.sort((a, b) => size(a) - size(b) || hash(a.word + m.id) - hash(b.word + m.id));
  // Every word used up: letters as they come, as in a booking reference. There is always another of those.
  const letters = [...by.values()], some = found.slice(0, n);
  for (let k = 0; !real && some.length < n && letters.length > 2 && k < 60; k++) { const h = (j: number) => hash(`${m.id}.${used.size}.${k}.${j}`), units = Array.from({ length: 5 }, (_, j) => letters[h(j) % letters.length]!); units[h(5) % 5] = m; const word = units.map((u) => u.a.toLocaleLowerCase()).join(''); if (!used.has(word) && !some.some((f) => f.word === word)) some.push({ word, units }); }
  return some.map(({ word, units }) => { const shown = latin ? word.toUpperCase() : word, says = units.map((u) => u.b).join(' '); return { rung: long ? 5 : 4, prompt: fill(r.spell, { word: shown }), answer: says, parts: units.map((u) => part(`${u.a}: ${u.b}`, u.id)), why: '', body: { kind: 'spell', word: shown, units: units.map((u) => ({ unit: u.a, says: u.b, idea: u.id })) } }; });
}
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0)!, 16777619); return h >>> 0; };

// ── Making and keeping ───────────────────────────────────────────────────────

/** The member behind an idea, while the idea still says what the list says. Whoever corrected it since knows better than the list, and what was added later was never on it. */
export const memberOf = (r: Roster | null, idea: { id: string; claim: string }) => r?.members.find((m) => m.id === idea.id && statement(r, m) === idea.claim);

export async function rosterOf(ctx: Ctx, topic: string): Promise<Roster | null> {
  const r = json<Roster | null>(await ctx.db.prepare('SELECT body FROM roster WHERE topic=? AND owner=?').bind(topic, ctx.owner).first<string>('body'), null);
  // Lists made before December 2026 name one member it is confused with, not a few.
  for (const m of r?.members ?? []) if (!Array.isArray(m.like)) m.like = m.like ? [m.like] : []; return r;
}

const OWN = `They gave the list themselves, below. Every line is a member: leave none out and add none. Only a first line that names the columns, and lines that begin with #, are headings. Keep what they wrote, apart from slips in spelling. Where a line has only one half, give the other.`;
/** The line of their own list that says all of this member, so that it can be shown where it is from. */
const lineOf = (lines: string[], m: One) => { const has = (line: string, words: string[]) => words.some((w) => plain(w) && line.includes(plain(w))); return lines.find((l) => { const line = plain(l); return has(line, [m.a]) && has(line, [m.b, m.script, ...m.also]); }); };

/** `own`: the members as someone gave them, a line each, and the source they are kept in. */
export async function makeSet(ctx: Ctx, work: Work<{ event?: number }>, topic: TopicRow, wish: string, own?: { source: string; lines: string[] }): Promise<void> {
  await work.say('Listing them all');
  // After a crash the list is asked for again, but members already placed are recognised by what they are.
  const old = await rosterOf(ctx, topic.id), place = await Placer.in(ctx, topic, work.input.event), had = new Map(old?.members.map((m) => [plain(m.a) || m.a, m]) ?? []);
  let r: Roster | null = null; const reader = new Partial<unknown>('members'), waiting: One[] = [];
  const save = () => insert(ctx.db, 'roster', { topic: topic.id, owner: ctx.owner, body: JSON.stringify(r) }, 'OR REPLACE'), questions = (m: One) => asking(r!, m).map((d, k) => insert(ctx.db, 'question', row(ctx, m.id, d, 'set', Date.now() + k)));
  const found = !own && /\b(?:current|latest|now|today|this year|\d{4})\b/i.test(wish) ? await search(ctx, wish).catch(() => []) : [];
  listing: for await (const { text } of stream(ctx, 'list', [{ role: 'system', content: SET }, { role: 'user', content: `What they said: ${wish}${own ? `\n\n${OWN}\n\n${own.lines.join('\n')}` : ''}${found.length ? `\n\nFound on the web just now:\n${found.map((h) => `- ${h.title}: ${h.says}`).join('\n')}` : ''}` }], { name: 'set', schema: Listed })) {
    if (!text) continue;
    for (const raw of reader.push(text)) {
      const read = Read.safeParse(raw); if (!read.success) continue;
      if (!r) {
        const h = reader.head() as Record<string, unknown>, t = (k: string) => (typeof h[k] === 'string' ? (h[k] as string).trim() : ''), kind = ['symbol', 'word', 'place', 'number', 'fact'].includes(t('kind')) ? (t('kind') as IdeaKind) : 'fact', holds = (s: string, ...keys: string[]) => (keys.every((k) => s.includes(`{${k}}`)) ? s : '');
        r = { kind, names: t('names') === 'b' ? 'b' : 'a', ask: holds(t('ask'), 'a') || '{a}?', back: holds(t('back'), 'b'), says: holds(t('says'), 'a', 'b') || '{a}: {b}', after: holds(t('after'), 'x'), sort: t('sort'), spell: holds(t('spell'), 'word'), words: Array.isArray(h.words) ? h.words.filter((w): w is string => typeof w === 'string') : [], place: holds(t('place'), 'name'), members: [] };
        await ctx.db.prepare(`UPDATE topic SET kind='set', title=?, about=?, updated_at=? WHERE id=?`).bind((t('title') || topic.title).slice(0, 120), t('about').slice(0, 300), Date.now(), topic.id).run();
      }
      if (r.members.length >= MANY + 50) break listing;
      const m: One = { ...read.data, id: had.get(plain(read.data.a) || read.data.a)?.id ?? newId('i') }; if (r.members.some((o) => o.a === m.a && o.b === m.b)) continue;
      if (m.at && (Math.abs(m.at.longitude) > 180 || Math.abs(m.at.latitude) > 90 || lies([m.at.longitude, m.at.latitude], m.at.country) === false)) m.at = null;
      r.members.push(m);
      if (!place.ids.includes(m.id)) { const name = nameOf(r, m), line = own && lineOf(own.lines, m); await place.add({ ...(line ? { cite: { source: own.source, quote: line, where: '' } } : {}), title: name, claim: statement(r, m), text: [statement(r, m), m.note].filter(Boolean).join(' '), kind: r.kind, scene: m.scene, section: m.section, glyph: r.kind === 'symbol' ? m.a.slice(0, 3) : r.kind === 'number' && m.a.length <= 4 ? m.a : undefined, model: ROUTES.list.model }, [save()], m.id); }
      waiting.push(m); await work.say('Listing them all', r.members.length, r.members.length + 1);
      // With a handful to choose between, the first can be asked about while the rest arrive. Those that nobody could confuse need no others.
      const plainly = inSight(r); if (r.members.length === (plainly ? 3 : 4)) { if (plainly) r.back = ''; await ctx.db.batch(waiting.splice(0, 2).flatMap(questions)); await openTopic(ctx, topic.id); }
    }
  }
  if (!r || r.members.length < 2) throw new Fault('bad_input', 'Scry could not work out who belongs in that set.', 'Say it another way, such as “capitals of South America”.');
  const asked = new Set((await ctx.db.prepare(`SELECT DISTINCT q.idea FROM question q JOIN idea i ON i.id=q.idea WHERE i.topic=? AND q.deleted_at=0`).bind(topic.id).all<{ idea: string }>()).results.map((q) => q.idea)), all = [save(), ...r.members.filter((m) => !asked.has(m.id)).flatMap(questions)];
  for (let n = 0; n < all.length; n += 80) await ctx.db.batch(all.slice(n, n + 80));
  const alike = new Map(r.members.flatMap((m) => { const o = m.like[0] && r!.members.find((x) => x !== m && plain(x.b) === plain(m.like[0]!)); return o ? [[[m.id, o.id].sort().join(), [m, o] as const]] : []; })), links = [...alike.values()].map(([m, o]) => insert(ctx.db, 'link', { owner: ctx.owner, a: m.id, b: o.id, how: 'like', created_at: Date.now() }, 'OR IGNORE')); if (links.length) await ctx.db.batch(links);
  await openTopic(ctx, topic.id); await fillIn(ctx, topic.id);
}

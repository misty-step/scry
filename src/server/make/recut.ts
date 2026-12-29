/**
 * Cutting a text someone already has into lines again. Its words stay as they are; only where one line ends and the next begins moves.
 * A new line takes over the idea that most of it was, with everything that was ever answered about it, and the ideas left over go. No
 * line comes out better known than any line it has words from. A few words nobody was asked for yet do not make a known line new: it is
 * asked for again right away, and has to prove itself.
 */
import { z } from 'zod';
import { json, newId, Fault, type Ctx } from '../env.ts';
import { Glyphs } from '../db/glyph.ts';
import { Changes, insert } from '../db/changes.ts';
import { ideaRows, memoryOf, memoryRow, type IdeaRow, type TopicRow } from '../db/rows.ts';
import type { Base } from '../learn/log.ts';
import type { Held } from '../learn/schedule.ts';
import type { Body, Did } from '../../shared/types.ts';
import { write } from '../models/openrouter.ts';
import { remember } from '../talk/alike.ts';
import { breathe } from './breathe.ts';
import { chosen, flat, letters, SAID, type Phrases, type Unit } from './cut.ts';
import { reciting } from './heart.ts';
import { start } from './jobs.ts';
import { row } from './write.ts';

type Line = IdeaRow & { version: number; ours: number | null };
interface Asked { id: string; idea: string; kind: string; rung: number; prompt: string; body: string; parts: string }
type Recite = Extract<Body, { kind: 'recite' }>;
const linesOf = (ctx: Ctx, topic: string) => ideaRows(ctx, `i.topic=? AND i.kind='line' ORDER BY i.position, i.created_at, i.id`, topic) as Promise<Line[]>;
const among = <T>(ctx: Ctx, sql: string, ids: string[]) => ctx.db.prepare(sql).bind(ctx.owner, JSON.stringify(ids)).all<T>().then((r) => r.results);

// ── What belongs to what ─────────────────────────────────────────────────────

/** How many letters each old line gives to each new one. Both are the same text, so it is enough to count from its beginning. */
export function shares(old: string[], now: string[]): number[][] {
  const spans = (all: string[]) => { let at = 0; return all.map((l) => { const from = at; return { from, to: (at += letters(l).length) }; }); }, b = spans(now);
  return spans(old).map((o) => b.map((n) => Math.max(0, Math.min(o.to, n.to) - Math.max(o.from, n.from))));
}
const most = (list: number[]) => list.reduce((best, n, i) => (n > list[best]! ? i : best), 0);
/** As well known as the least known of these, in every way there is to know something. Null as soon as one of them was never asked. */
export function least(all: (Held | null)[]): Held | null {
  if (!all.length || all.some((m) => !m?.reps)) return null;
  return (all as Held[]).reduce((a, b) => ({ s: Math.min(a.s, b.s), f: Math.min(a.f, b.f), d: Math.max(a.d, b.d), at: Math.min(a.at, b.at), due: Math.min(a.due, b.due), reps: Math.min(a.reps, b.reps), lapses: Math.max(a.lapses, b.lapses), misses: Math.max(a.misses, b.misses), solid: a.solid && b.solid, rung: Math.min(a.rung, b.rung) as Held['rung'], state: Math.min(a.state, b.state), step: Math.max(a.step, b.step) }));
}

/** How well a new line is known: as well as the least known line it has words from. `gives`: what each of those gives to it, in letters. */
export function carried(from: { memory: Held | null; gives: number }[], now: number): Held | null {
  const size = (some: typeof from) => some.reduce((n, l) => n + l.gives, 0), known = from.filter((l) => l.memory?.reps), m = least(known.map((l) => l.memory)); if (!m || known.length === from.length) return m;
  return size(known) > size(from) * 0.75 ? { ...m, solid: false, step: 1, due: Math.min(m.due, now) } : null;
}

// ── Where the new lines come from ────────────────────────────────────────────

/** Whether its lines are a poet's own. What it was copied from shows it. When nothing is left of that, a small model says. */
async function isVerse(ctx: Ctx, topic: TopicRow, lines: Line[]): Promise<boolean> {
  const from = await among<{ text: string }>(ctx, `SELECT DISTINCT s.id, s.text FROM cite c JOIN source s ON s.id=c.source WHERE s.owner=?1 AND s.text<>'' AND c.idea IN (SELECT value FROM json_each(?2))`, lines.map((l) => l.id));
  const rows = new Set(from.flatMap((s) => s.text.split('\n').map(letters))), whole = letters(from.map((s) => s.text).join('\n')), all = lines.map((l) => letters(l.claim)), own = all.filter((l) => rows.has(l)).length;
  if (own > 1 && own >= all.length * 0.9) return true; if (whole.includes(all.join('').slice(0, 200))) return false;
  const { verse } = await write(ctx, 'skim', 'You are given a text someone knows by heart, one line to a row. verse: true when these are the lines of a poem, a hymn or a song, broken where its poet broke them. false when it is prose, a speech, an oath or a spoken prayer that somebody cut into pieces.', `${topic.title}\n\n${lines.map((l) => l.claim).join('\n')}`, z.object({ verse: z.boolean() }), { name: 'verse' });
  return verse;
}

/** How this text has been asking for its lines, in whatever language that is. Found again by asking for the old lines the same way. */
async function phrases(ctx: Ctx, old: Unit[], ids: string[], asked: Asked[], line: string): Promise<Phrases> {
  const marks = Object.fromEntries(Object.entries(SAID).map(([k, v]) => [k, v.includes('{n}') ? `${k} {n}` : k])) as Phrases, by = Map.groupBy(asked, (q) => q.idea), found: Partial<Phrases> = { line };
  for (const verse of [true, false]) for (let n = 0; n < old.length; n++) for (const d of reciting(old, n, ids, verse, marks)) {
    const [key, size] = d.prompt.split(' ') as [keyof Phrases, string?], q = found[key] ? undefined : by.get(ids[n]!)?.find((q) => same(d, q)), said = q && (size ? q.prompt.replace(size, '{n}') : q.prompt);
    if (said && said.includes('{n}') === !!size) found[key] = said;
  }
  if (Object.keys(found).length === Object.keys(SAID).length || !found.next || found.next === SAID.next) return { ...SAID, ...found };
  try {
    const { say } = await write(ctx, 'skim', 'Translate each of these prompts of an app that helps people learn texts by heart. Keep {n}.', `Into the language of “${found.next}”:\n${JSON.stringify(SAID)}`, z.object({ say: z.object(Object.fromEntries(Object.keys(SAID).map((k) => [k, z.string()])) as Record<keyof Phrases, z.ZodString>) }), { name: 'phrases' });
    return { ...SAID, ...Object.fromEntries(Object.entries(say).filter(([k, v]) => v.trim() && v.includes('{n}') === SAID[k as keyof Phrases].includes('{n}'))), ...found };
  } catch { return { ...SAID, ...found }; }
}
/** Does this question ask for exactly these lines, led in by the same words, with as much hidden? */
const same = (d: { rung: number; body: Body }, q: Asked) => { const a = d.body as Recite, b = json<Body | null>(q.body, null); return b?.kind === 'recite' && b.line === a.line && b.before === a.before && b.hide === a.hide && q.rung === d.rung; };

// ── Doing it ─────────────────────────────────────────────────────────────────

export interface Recut { topic: string; /** How many lines there are now, and were before. */ lines: number; was: number; did?: Did }
export async function recut(ctx: Ctx, topic: TopicRow, given?: { lines: string[]; verse: boolean }): Promise<Recut> {
  const { db, owner, now } = ctx, seen = await linesOf(ctx, topic.id), none = { topic: topic.id, lines: seen.length, was: seen.length };
  if (!seen.length) throw new Fault('bad_input', `“${topic.title}” is not a text to know by heart.`, 'Only a topic whose ideas are lines can be cut again.');
  if (await db.prepare(`SELECT 1 FROM job WHERE owner=? AND topic=? AND kind='outline' AND state IN ('waiting','running')`).bind(owner, topic.id).first()) throw new Fault('busy', `“${topic.title}” is still being made.`, 'Try again in a minute.');
  // Its paragraphs are its sections.
  const blocks: string[] = []; seen.forEach((l, n) => { if (n && l.section === seen[n - 1]!.section) blocks[blocks.length - 1] += ' ' + flat(l.claim); else blocks.push(flat(l.claim)); });
  const verse = given ? given.verse : await isVerse(ctx, topic, seen), all = given ? chosen(blocks, given.lines) : verse ? null : await breathe(ctx, blocks.join('\n\n'), topic.title);
  if (given && !all) throw new Fault('bad_input', 'Those lines do not add up to the text.', `Send every word of it, in order, as \`topic\` gives them. To correct a word, use \`edit\`.${blocks.length > 1 ? ' No line may run from one section into the next.' : ''}`);
  // Someone may have changed a line, or answered, while the model was thinking.
  const old = await linesOf(ctx, topic.id); if (old.map((l) => l.id + l.claim).join('\n') !== seen.map((l) => l.id + l.claim).join('\n')) throw new Fault('clash', 'The lines were changed in the meantime.', 'Try again.');

  /** What Scry noted beside a line is written again. What somebody wrote there themselves stays. */
  const noted = (l: Line) => flat(l.text) !== flat(l.claim), theirs = (l: Line) => noted(l) && (l.made_by !== 'scry' || l.version > 1), c = new Changes(ctx, 'recut'), again: Record<string, string> = {};
  if (!all || (all.length === old.length && all.every((u, n) => u.text === flat(old[n]!.claim)))) {
    for (const l of old) if (noted(l) && !theirs(l)) { c.update('idea', l.id, { text: l.text }); again[l.id] = l.text; }                   // unchanged for now, and kept for undo
    if (!Object.keys(again).length) return none;
    const did = await c.commit(`The lines of “${topic.title}” are fine as they are. Writing the notes again`, topic.id); await start(ctx, 'gloss', topic.id, { again, change: did.event }, 1, 'Working out what it means'); return { ...none, did };
  }
  if (all.length > 400) throw new Fault('too_much', `That would be ${all.length} lines.`, 'Cut it into at most 400.');

  const ids = old.map((l) => l.id), share = shares(old.map((l) => l.claim), all.map((u) => u.text)), home: number[] = [], gives = all.map((_, n) => old.flatMap((_, o) => (share[o]![n] ? [o] : [])));
  for (const s of share) home.push(s.some(Boolean) ? most(s) : home.at(-1) ?? 0);
  const [asked, answers, bases, cites, others] = await Promise.all([
    among<Asked>(ctx, 'SELECT id, idea, kind, rung, prompt, body, parts FROM question WHERE owner=?1 AND deleted_at=0 AND idea IN (SELECT value FROM json_each(?2))', ids),
    among<{ id: string; idea: string }>(ctx, 'SELECT id, idea FROM answer WHERE owner=?1 AND idea IN (SELECT value FROM json_each(?2))', ids),
    among<{ idea: string }>(ctx, 'SELECT idea FROM base WHERE owner=?1 AND idea IN (SELECT value FROM json_each(?2))', ids).then((r) => new Set(r.map((b) => b.idea))),
    among<{ idea: string; source: string }>(ctx, 'SELECT c.idea, c.source FROM cite c JOIN source s ON s.id=c.source WHERE s.owner=?1 AND c.idea IN (SELECT value FROM json_each(?2))', ids),
    db.prepare(`SELECT glyph, position FROM idea WHERE topic=? AND owner=? AND deleted_at=0 AND kind<>'line'`).bind(topic.id, owner).all<{ glyph: string; position: number }>(),
  ]);

  // Which idea each new line is. None, when much of it is words nobody has been asked for yet: then it is learned as a new one.
  const known = all.map((_, n) => carried(gives[n]!.map((o) => ({ memory: memoryOf(old[o]!), gives: share[o]![n]! })), now)), part = (o: number, n: number) => share[o]![n]!, main = all.map((_, n) => most(old.map((_, o) => part(o, n))));
  const taken = all.map((_, n) => { const mine = old.flatMap((_, o) => (home[o] === n && part(o, n) ? [o] : [])), l = mine.length ? old[mine.reduce((a, b) => (part(b, n) > part(a, n) ? b : a))]! : null; return l && (known[n] || !l.reps) ? l : null; }), kept = new Set(taken.flatMap((l) => l?.id ?? [])), is = taken.map((l) => l?.id ?? newId('i'));
  const word = /^(.+?) \d+$/.exec(old[0]!.title)?.[1] ?? SAID.line, say = await phrases(ctx, old.map((l, n) => ({ text: l.claim, part: blockOf(old, n), stop: /[.!?。！？]["”’')»]*$/.test(l.claim) })), ids, asked, word);
  const marks = new Glyphs(), after = others.results.some((i) => i.position > old[0]!.position);
  for (const i of others.results) marks.reserve(i.glyph);
  for (const line of taken) if (line && !line.auto_glyph) marks.reserve(line.glyph);
  const parts = all.at(-1)!.part + 1, step = !after || all.length <= old.length ? 1 : (old.at(-1)!.position - old[0]!.position) / (all.length - 1);

  for (const [n, u] of all.entries()) {
    const id = is[n]!, was = taken[n], from = gives[n]!.map((o) => old[o]!), first = old[main[n]!]!, beside = from.filter((l) => noted(l) && home[old.indexOf(l)] === n), own = beside.filter(theirs), notes = (own.length ? own : beside).map((l) => l.text.replace(l.claim, '').trim()).filter(Boolean);
    const text = [u.text, ...notes].join('\n\n'), section = parts === 1 && /^[IVXLC]+$/.test(first.section) ? '' : first.section, position = old[0]!.position + n * step, archived_at = from.every((l) => l.archived_at) ? first.archived_at : 0; if (!own.length) again[id] = text;
    const glyph = was && !was.auto_glyph ? was.glyph : marks.take(String(n + 1), '');
    if (was) {
      const set = { claim: u.text, text, section, position, archived_at, glyph, ...(new RegExp(` ${old.indexOf(was) + 1}$`).test(was.title) ? { title: `${word} ${n + 1}` } : {}) }, moved = Object.fromEntries(Object.entries(set).filter(([k, v]) => was[k as keyof IdeaRow] !== v || (k === 'text' && noted(was) && id in again)));   // a note about to change is kept for undo
      if (Object.keys(moved).length) c.update('idea', id, { ...moved, updated_at: now });
    } else {
      c.insert('idea', { id, owner, topic: topic.id, title: `${word} ${n + 1}`, claim: u.text, text, kind: 'line', glyph, auto_glyph: 1, section, position, archived_at, taught_at: known[n] ? Math.max(...from.map((l) => l.taught_at)) : 0, made_by: first.made_by, created_at: now + n, updated_at: now + n });
      for (const s of new Set(cites.filter((x) => x.idea === first.id).map((x) => x.source))) c.also(insert(db, 'cite', { idea: id, source: s, quote: u.text, place: '' }, 'OR IGNORE'));
    }
    // A memory of its own goes on as it was. One made from several lines starts here: what was answered before today's cut is in it already.
    const m = known[n], joined = answers.some((a) => !kept.has(a.idea) && home[ids.indexOf(a.idea)] === n);
    if (m && (!was || joined || JSON.stringify(m) !== JSON.stringify(memoryOf(was)))) {
      const mine: Record<string, string | number | null> = { ...memoryRow(id, owner, m), ours: 1 }, held = JSON.stringify({ ...m, since: now } satisfies Base);
      if (was) { const { idea: _, owner: __, ...set } = mine; c.update('memory', id, set); } else c.insert('memory', mine);
      if (was && bases.has(id)) c.update('base', id, { held }); else c.insert('base', { idea: id, owner, held });
    }
    const wanted = reciting(all, n, is.slice(0, n + 1), verse, say), had = was ? asked.filter((q) => q.idea === id && q.kind === 'recite') : [], stay = new Set<string>();
    for (const [k, d] of wanted.entries()) { const q = had.find((q) => !stay.has(q.id) && same(d, q) && JSON.stringify(json<{ idea?: string }[]>(q.parts, []).map((p) => p.idea)) === JSON.stringify(d.parts.map((p) => p.idea))); if (q) stay.add(q.id); else c.insert('question', row(ctx, id, d, 'line', now + k)); }
    for (const q of had) if (!stay.has(q.id)) c.update('question', q.id, { deleted_at: now });
  }
  // What was answered about a line that is gone, and whatever else was asked about it, goes with most of its words.
  old.forEach((l, o) => { if (!kept.has(l.id)) c.update('idea', l.id, { deleted_at: now }); });
  for (const q of asked) if (!kept.has(q.idea)) c.update('question', q.id, q.kind === 'recite' ? { deleted_at: now } : { idea: is[home[ids.indexOf(q.idea)]!]! });
  for (const a of answers) if (!kept.has(a.idea)) c.update('answer', a.id, { idea: is[home[ids.indexOf(a.idea)]!]! });
  const did = await c.commit(all.length === old.length ? `Cut “${topic.title}” into lines again` : `Cut “${topic.title}” into ${all.length} lines instead of ${old.length}`, topic.id);
  await start(ctx, 'gloss', topic.id, { again, change: did.event }, 1, 'Working out what it means'); ctx.later(remember(ctx, is));
  return { topic: topic.id, lines: all.length, was: old.length, did };
}
const blockOf = (all: Line[], n: number) => { let part = 0; for (let k = 1; k <= n; k++) if (all[k]!.section !== all[k - 1]!.section) part++; return part; };

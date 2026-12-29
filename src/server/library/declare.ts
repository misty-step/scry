/** The declaration: everything someone wants to know, as one document. `declaration` writes it, `plan` compares it, `apply` makes it true. */
import { z } from 'zod';
import { standing, type Mind } from '../../shared/memory.ts';
import { INKS, type Did, type IdeaKind, type TopicKind, type TopicState } from '../../shared/types.ts';
import { Glyphs, reserveExisting } from '../db/glyph.ts';
import { Changes } from '../db/changes.ts';
import { memoryOf, shown, type MemoryRow } from '../db/rows.ts';
import { Fault, json, newId, type Ctx } from '../env.ts';
import { mindOf } from '../learn/mind.ts';
import { waiting } from '../learn/waiting.ts';
import { ops as making } from '../make/ops.ts';
import { op } from '../ops/define.ts';
import { remember } from '../talk/alike.ts';
import { outdated, questionsOf } from './change.ts';
import { compare, count, inShort, type Fresh, type Line, type Now, type Plan, type Pulled, type Trouble } from './compare.ts';
import { fits } from './fits.ts';
import { foot, parse, print, type Shown } from './document.ts';
import { topicRow } from './read.ts';
import { reciting, requote, versesOf, type Requoted } from './verse.ts';
import { addIdeas, fill, follows, type Doubt, type NewIdea } from './write.ts';

interface TopicHeld { id: string; title: string; about: string; keep: number; by: number; state: TopicState; kind: TopicKind; position: number; wish: string; archived_at: number }
interface IdeaHeld extends Partial<MemoryRow> { id: string; topic: string; title: string; claim: string; kind: IdeaKind; section: string; position: number; glyph: string; auto_glyph: number; scene: string; version: number; archived_at: number }
interface Held { topics: TopicHeld[]; /** By topic, in order. */ ideas: Map<string, IdeaHeld[]>; row: Map<string, IdeaHeld> }

/** Everything that is not deleted. What was put away is needed too, to bring it back when it is named again. */
async function held(ctx: Ctx): Promise<Held> {
  const names = 'id,topic,title,claim,kind,section,position,glyph,auto_glyph,scene,version,archived_at,s,f,d,state,step,at,due,reps,lapses,misses,solid,rung'.split(','), cols = names.map((n, k) => (k < 12 ? 'i.' : 'm.') + n).join(',');
  const [topics, rows] = await Promise.all([
    ctx.db.prepare('SELECT id, title, about, keep, by, state, kind, position, substr(wish,1,2000) wish, archived_at FROM topic WHERE owner=? AND deleted_at=0 ORDER BY position, created_at, id').bind(ctx.owner).all<TopicHeld>().then((r) => r.results),
    ctx.db.prepare(`SELECT ${cols} FROM idea i LEFT JOIN memory m ON m.idea=i.id WHERE i.owner=? AND i.deleted_at=0 ORDER BY i.position, i.created_at, i.id`).bind(ctx.owner).raw<unknown[]>(),
  ]);
  const ideas = rows.map((r) => Object.fromEntries(names.map((n, k) => [n, r[k]])) as unknown as IdeaHeld);
  return { topics, ideas: Map.groupBy(ideas, (i) => i.topic), row: new Map(ideas.map((i) => [i.id, i])) };
}
/** "strong", "fading", "nearly gone": enough to see what is slipping while reading down the page. */
const strength = (i: IdeaHeld, now: number, mind?: Mind) => { const m = shown(memoryOf(i)); if (!m?.reps) return {}; const s = standing(m, now, mind); return { strength: s >= 0.85 ? 'strong' : s >= 0.5 ? 'fading' : 'nearly gone' }; };
const text = (h: Held, tz: string, away: boolean, { now = 0, hide = () => false, mind }: { /** With how well each is known at this time */ now?: number; hide?: (i: IdeaHeld) => boolean; mind?: Mind } = {}) => print(h.topics.filter((t) => away || !t.archived_at).map((t): Shown => ({ ...t, ideas: (h.ideas.get(t.id) ?? []).filter((i) => away || !i.archived_at).map((i) => ({ id: i.id, title: i.title, claim: i.claim, kind: i.kind, section: i.section, hidden: hide(i), ...(now ? strength(i, now, mind) : {}) })) })), tz);

const squeeze = async (s: string) => new Response(new Blob([s]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
const expand = async (b: ArrayBuffer | number[]) => new Response(new Blob([b instanceof ArrayBuffer ? b : Uint8Array.from(b)]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
/** The same text pulled twice is one pull. */
const stampOf = async (owner: number, scope: string, words: string) => 'd_' + [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${owner}\n${scope}\n${words}`)))].slice(0, 10).map((b) => ALPHABET[b & 31]).join('');
/** Enough for months of pulls of any ordinary library, and never more than about 30 MB. */
const KEPT = 100, ROOM = 30_000_000;

const declaration = op({
  name: 'declaration', summary: 'Everything someone wants to know, as one Markdown document they can edit.', reach: 'core', writes: false, free: true,
  detail: 'A topic is a line that starts with “# ”, an idea one that starts with “- ”, with its sentence indented beneath. Under a topic’s name: “keep: 95%” (how well), “by: 1 March 2027” (by when), “state: paused” or “state: waiting”. Edit the text, send it to `plan` to see what would change, then to `apply`. IDs at the end of a line keep what someone remembers: leave them where they are, and give new lines none. “- [ ] …” is something for Scry to write. A topic or idea taken out of the document is put away, not deleted. Keep the last line: without it nothing is put away. “to be asked today” marks an idea whose sentence is left out, so that you cannot give it away.',
  input: z.object({ topic: z.string().optional().describe('Only this topic'), peek: z.boolean().default(false).describe('Every sentence, also of what is about to be asked. Only when the person wants to read or edit it all, never before a quiz') }),
  async run(ctx, { topic, peek }): Promise<{ markdown: string }> {
    const one = topic ? await topicRow(ctx, topic) : null, [all, mind, hide] = await Promise.all([held(ctx), mindOf(ctx), peek ? undefined : waiting(ctx)]), scope = one?.id ?? '', words = text(one ? { ...all, topics: all.topics.filter((t) => t.id === scope).map((t) => ({ ...t, archived_at: 0 })) } : all, ctx.tz, false, { now: ctx.now, mind, hide });
    const stamp = await stampOf(ctx.owner, scope, words), blob = await squeeze(words);
    // Too large to remember is still worth reading. It just cannot say later what was taken out.
    if (blob.byteLength > 1_900_000) return { markdown: words };
    await ctx.db.batch([
      ctx.db.prepare('INSERT INTO pulled(id,owner,at,scope,text) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at').bind(stamp, ctx.owner, ctx.now, scope, blob),
      ctx.db.prepare('DELETE FROM pulled WHERE owner=?1 AND id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER w n, SUM(length(text)) OVER w size FROM pulled WHERE owner=?1 WINDOW w AS (ORDER BY at DESC, id)) WHERE n>?2 OR (size>?3 AND n>1))').bind(ctx.owner, KEPT, ROOM),
    ]);
    return { markdown: `${words}\n${foot(one ? `“${one.title.replace(/--+|[<>]/g, ' ').trim()}”` : 'Everything', ctx.now, ctx.tz, stamp)}\n` };
  },
});

const Markdown = z.object({ markdown: z.string().max(10_000_000).describe('The document from `declaration`, edited; or only the topics to add or change') });
async function planned(ctx: Ctx, markdown: string): Promise<{ plan: Plan; all: Held; now: Now }> {
  const given = parse(markdown, ctx.now, ctx.tz), [all, base] = await Promise.all([held(ctx), given.stamp ? ctx.db.prepare('SELECT at, scope, text FROM pulled WHERE id=? AND owner=?').bind(given.stamp, ctx.owner).first<{ at: number; scope: string; text: ArrayBuffer }>() : null]);
  const pulled: Pulled | null = base && { doc: parse(await expand(base.text), ctx.now, ctx.tz), scope: base.scope };
  const topics = all.topics.map((t) => ({ ...t, archived: t.archived_at > 0 })), live = new Set(topics.map((t) => t.id)), waits = await waiting(ctx);
  const now: Now = { topics, ideas: [...all.ideas].flatMap(([topic, list]) => (live.has(topic) ? list.map((i) => ({ id: i.id, topic, kind: i.kind, position: i.position, archived: i.archived_at > 0, title: i.title, closed: waits(i) })) : [])), doc: parse(text(all, ctx.tz, true), ctx.now, ctx.tz) };
  // A document applied twice asks for its wishes once. Without knowing when it was pulled, a day is long enough.
  const since = base ? base.at : ctx.now - 86_400_000, wishes = new Set((await ctx.db.prepare('SELECT topic, words FROM wished WHERE owner=? AND at>=?').bind(ctx.owner, since).all<{ topic: string; words: string }>()).results.map((w) => `${w.topic}\n${w.words}`));
  const plan = compare(given, now, pulled, (topic, words) => wishes.has(`${topic}\n${words}`), ctx.tz);
  if (given.stamp && !base) plan.problems.push({ line: markdown.split('\n').findIndex((l) => l.includes(given.stamp)) + 1, say: 'This document is too old to compare, or from another library. What is new or edited still counts, but nothing is put away for being left out of it.', stops: false });
  return { plan, all, now };
}
const inWords = (p: Plan) => (p.changes.length ? inShort(p.changes) : 'Nothing to change') + (p.problems.length ? `. ${count(p.problems.length, 'line')} to look at` : '');

const plan = op({
  name: 'plan', summary: 'What would change if this document became true. Changes nothing.', reach: 'core', writes: false, free: true,
  detail: 'Give it the whole document from `declaration`, or only a few topics to add or change. Each change is a sentence (`say`) and fields. `problems` are lines to look at: those with stops: true have to be fixed before `apply`; the others were left as they are, for example because someone else changed the same thing since.',
  input: Markdown,
  async run(ctx, { markdown }): Promise<{ say: string; changes: Line[]; problems: Trouble[] }> { const p = (await planned(ctx, markdown)).plan; return { say: inWords(p), changes: p.changes, problems: p.problems }; },
});

/** More at once than anyone would read, and it all costs money. */
const WISHES = 12;
const apply = op({
  name: 'apply', summary: 'Make this document true. One undo takes it all back.', reach: 'core', writes: true,
  detail: 'Show someone what `plan` says first, unless they asked for exactly these changes. New ideas and topics are added as written; “- [ ]” lines, and names with nothing under them, are written by Scry over the next minutes. What someone remembers is kept through every edit and move. Afterwards call `declaration` again before editing further: the lines have IDs then.',
  input: Markdown.extend({ sure: z.boolean().default(false).describe('Yes, put away more than half of everything') }),
  async run(ctx, { markdown, sure }): Promise<{ did: Did; say: string; changes: Line[]; problems: Trouble[]; doubts: Doubt[] }> {
    const { plan: p, all, now } = await planned(ctx, markdown), stops = p.problems.filter((x) => x.stops);
    if (stops.length) throw new Fault('bad_input', `Nothing was changed. ${stops.slice(0, 3).map((x) => `Line ${x.line}: ${x.say}`).join(' ')}${stops.length > 3 ? ` And ${stops.length - 3} more.` : ''}`, 'Fix those lines and apply it again. `plan` lists them all.');
    if (!p.changes.length) return { did: { event: 0, say: 'Nothing to change' }, say: inWords(p), changes: [], problems: p.problems, doubts: [] };
    const shown = now.topics.filter((t) => !t.archived), away = shown.filter((t) => p.topics.get(t.id)?.away).length, ideas = now.ideas.filter((i) => !i.archived && shown.some((t) => t.id === i.topic)), lost = ideas.filter((i) => p.ideas.get(i.id)?.away || p.topics.get(i.topic)?.away).length;
    // One undo has to fit in one row. Whatever is put back is its old words.
    let undo = 0; for (const [id, set] of p.ideas) { undo += 160; if (set.claim !== undefined || set.title !== undefined) { const i = all.row.get(id)!; undo += (i.title.length + i.claim.length) * 3; } }
    if (undo > 1_800_000) throw new Fault('too_much', `That changes ${p.ideas.size.toLocaleString('en-US')} ideas at once, more than one undo can take back.`, 'Apply it a few topics at a time.');
    if (!sure && lost > 10 && lost > ideas.length / 2) throw new Fault('clash', `That would put away ${lost} of ${ideas.length} ideas${away ? ` and ${away} of ${shown.length} topics` : ''}, because they are not in the document.`, 'If only a part of it was meant, take the last line off and apply it again. If it is right, send sure: true.');
    return { ...(await make(ctx, p, all)), say: inWords(p), changes: p.changes, problems: p.problems };
  },
});

/** All of it in one change. What Scry has to write is started afterwards and joins the same undo. */
async function make(ctx: Ctx, p: Plan, all: Held): Promise<{ did: Did; doubts: Doubt[] }> {
  const c = new Changes(ctx, 'apply'), doubts: Doubt[] = [], touched: string[] = [], bare: { topic: string; without: string[]; plain: string[] }[] = [];
  const away = (set: { away?: boolean }): Record<string, number> => (set.away === undefined ? {} : { archived_at: set.away ? ctx.now : 0 });
  let busy = all.topics.filter((t) => t.state === 'learning' && !t.archived_at).length, inks = all.topics.length;
  for (const [id, set] of p.made) { const state = set.state ?? (busy < 2 ? 'learning' : 'queued'); if (state === 'learning') busy++; c.insert('topic', { id, owner: ctx.owner, title: set.title!, about: set.about ?? '', kind: 'subject', keep: set.keep ?? 0.9, by: set.by ?? 0, state, ink: INKS[inks++ % INKS.length]!, position: set.position ?? 0, made_by: ctx.actor, created_at: ctx.now, updated_at: ctx.now }); }
  for (const [id, { away: _, ...set }] of p.topics) c.update('topic', id, { ...set, ...away(p.topics.get(id)!), updated_at: ctx.now });

  const words = [...p.ideas].filter(([, s]) => s.title !== undefined || s.claim !== undefined).map(([id]) => id), asked = Map.groupBy(words.length ? await questionsOf(ctx, words) : [], (q) => q.idea);
  const known = await fits(ctx, words.flatMap((id) => { const row = all.row.get(id)!; return row.kind === 'line' ? [] : [{ before: row, after: { ...row, ...p.ideas.get(id) }, questions: asked.get(id) ?? [] }]; }));
  // Reserve unchanged and manually chosen marks at their destination before allocating any new ones.
  const marks = new Map<string, Glyphs>(), titles = new Map(all.topics.map((t) => [t.id, t.title]));
  const marksOf = (topic: string) => marks.get(topic) ?? marks.set(topic, new Glyphs()).get(topic)!;
  const titleOf = (topic: string) => p.made.get(topic)?.title ?? p.topics.get(topic)?.title ?? titles.get(topic) ?? '';
  const incoming = new Map<string, string[]>();
  for (const [id, { topic }] of p.ideas) {
    const row = all.row.get(id)!;
    if (topic && topic !== row.topic && !row.auto_glyph) {
      if (!incoming.has(topic)) incoming.set(topic, []);
      incoming.get(topic)!.push(row.glyph);
    }
  }
  for (const topic of new Set([...all.ideas.keys(), ...incoming.keys()])) {
    const staying = (all.ideas.get(topic) ?? []).filter((row) => {
      const set = p.ideas.get(row.id);
      if (set?.topic && set.topic !== topic) return false;
      return !row.auto_glyph || (set?.title === undefined && (row.kind !== 'number' || set?.claim === undefined));
    });
    marks.set(topic, reserveExisting(ctx, c, staying, incoming.get(topic) ?? []));
  }
  for (const [id, { away: _, ...set }] of p.ideas) {
    const row = all.row.get(id)!, next = { ...row, ...set };
    c.update('idea', id, { ...set, ...follows(row, next, titleOf(next.topic), marksOf(next.topic), !!row.auto_glyph && row.topic !== next.topic), ...away(p.ideas.get(id)!), version: row.version + 1, updated_at: ctx.now });
    if (set.title !== undefined || set.claim !== undefined) { touched.push(id); if (row.kind !== 'line') doubts.push(...outdated(ctx, asked.get(id) ?? [], known, { ...row, text: '' }, { ...next, text: '' })); }
  }
  const verse = await verses(ctx, p, all);
  for (const v of verse) for (const { id, ...set } of v.requoted) c.update('question', id, { ...set, updated_at: ctx.now });
  for (const [topic, fresh] of p.written) {
    const leads = verse.find((v) => v.topic === topic)?.leads, have = (all.ideas.get(topic) ?? []).length;
    const added = await addIdeas(ctx, c, topic, fresh.map((f, n): NewIdea => ({ title: f.line ? `Line ${have + n + 1}` : f.title, claim: f.claim, text: '', why: '', kind: f.line ? 'line' : 'concept', section: f.section, scene: '', needs: [], like: [], questions: f.line ? reciting(f.claim, leads?.get(f) ?? '') : [], position: f.position })), have, true, titleOf(topic), marksOf(topic));
    doubts.push(...added.doubts); touched.push(...added.ids); bare.push({ topic, without: added.bare, plain: added.plain });
  }
  const wishes = p.wishes.slice(0, WISHES); for (const w of wishes) for (const each of w.each) c.insert('wished', { id: newId('k'), owner: ctx.owner, topic: w.topic!, words: each, at: ctx.now });
  const did = await c.commit(`Applied the declaration: ${inShort(p.changes)}`, [...p.made.keys(), ...p.topics.keys(), ...p.ideas.keys()][0] ?? '');

  for (const b of bare) doubts.push(...(await fill(ctx, b.topic, b.without, b.plain)));
  doubts.push(...(await grant(ctx, wishes, did)));
  if (p.wishes.length > WISHES) doubts.push({ idea: '', say: `Scry is writing the first ${WISHES} of ${p.wishes.length} new things. Apply the document again for the rest.` });
  if (touched.length) ctx.later(remember(ctx, touched));
  return { did, doubts: doubts.slice(0, 50) };
}

/** In a text to know by heart, questions quote the lines around them. Work out what they should say once everything is in its place. */
async function verses(ctx: Ctx, p: Plan, all: Held) {
  const touched = new Set([...p.written.keys(), ...[...p.ideas].flatMap(([id, s]) => [all.row.get(id)!.topic, s.topic ?? ''])]), out: { topic: string; requoted: Requoted[]; leads: Map<Fresh, string> }[] = [];
  for (const t of all.topics) {
    if (t.kind !== 'text' || !touched.has(t.id)) continue;
    const { lines: before, questions } = await versesOf(ctx, t.id);
    const lines = [...all.row.values()].flatMap((i) => { const s = p.ideas.get(i.id); return (s?.topic ?? i.topic) !== t.id || (s?.away ?? i.archived_at > 0) ? [] : [{ idea: i.id, line: s?.claim ?? i.claim, at: s?.position ?? i.position, fresh: null as Fresh | null }]; });
    const after = [...lines, ...(p.written.get(t.id) ?? []).map((f) => ({ idea: '', line: f.claim, at: f.position, fresh: f as Fresh | null }))].sort((a, b) => a.at - b.at);
    out.push({ topic: t.id, requoted: requote(questions, before, after), leads: new Map(after.flatMap((v, n) => (v.fresh ? [[v.fresh, after[n - 1]?.line ?? ''] as const] : []))) });
  }
  return out;
}

/**
 * Hand wishes to Scry. Each `add` is a change of its own, and what it writes later joins that change. So this one points to them, and
 * moves behind them: the last thing that happened is the whole of it, and undoing that takes them back too.
 */
async function grant(ctx: Ctx, wishes: Plan['wishes'], did: Did): Promise<Doubt[]> {
  const { db, owner } = ctx, theirs: number[] = [], doubts: Doubt[] = [];
  for (const w of wishes) {
    try {
      const { topic, did: one } = await making.add.run(ctx, making.add.input.parse({ wish: w.words, ...(w.topic ? { topic: w.topic } : { title: w.set.title ?? '' }) })), { title: _, ...set } = w.set; theirs.push(one.event);
      if (!w.topic && Object.keys(set).length) await db.prepare(`UPDATE topic SET ${Object.keys(set).map((k) => `"${k}"=?`).join(',')} WHERE id=? AND owner=?`).bind(...Object.values(set) as (string | number)[], topic, owner).run();
    } catch (e) { if (!(e instanceof Fault)) throw e; doubts.push({ idea: '', say: `Scry could not start on “${w.words.split('\n')[0]!.slice(0, 80)}”. ${e.message}` }); }
  }
  if (!theirs.length) return doubts;
  const undo = json<unknown[]>(await db.prepare('SELECT undo FROM event WHERE seq=?').bind(did.event).first<string>('undo'), []);
  const [last] = await db.batch<{ seq: number }>([db.prepare('INSERT INTO event(owner,at,actor,op,ref,say,undo) SELECT owner,at,actor,op,ref,say,? FROM event WHERE seq=? RETURNING seq').bind(JSON.stringify([...theirs.map((id) => ({ table: 'event', id })), ...undo]), did.event), db.prepare('DELETE FROM event WHERE seq=?').bind(did.event)]);
  did.event = last!.results[0]!.seq; return doubts;
}

export const declaring = { declaration, plan, apply };

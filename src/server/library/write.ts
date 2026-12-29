/** Putting finished material into a library: written by an agent, brought from a file, or shipped with Scry. One shape, one way in. */
import { z } from 'zod';
import { plain } from '../../shared/judge.ts';
import { Body, INKS, Part, type Did, type IdeaKind, type LessonBody } from '../../shared/types.ts';
import { Changes, insert } from '../db/changes.ts';
import { Glyphs, glyphFor, glyphsFor, makeRoom } from '../db/glyph.ts';
import { type IdeaRow } from '../db/rows.ts';
import { Fault, newId, type Ctx } from '../env.ts';
import { doubtsAbout } from '../make/check.ts';
import { remember } from '../talk/alike.ts';
import { cleaned } from '../lesson/check.ts';

/** A question as someone writes it. Kind and parts are worked out when they are left out. */
export const NewQuestion = z.object({
  prompt: z.string().min(1).max(600).describe('One question about one thing, clear to someone who cannot see the lesson. Never contains its answer'),
  answer: z.string().min(1).max(2000).describe('The shortest complete right answer'),
  parts: z.array(Part).max(40).default([]).describe('Short statements a right answer must contain, 1 to 3. core: true for what it cannot do without. Left out, the whole answer is one part. For a whole text to be recited, one for each line'),
  why: z.string().max(400).default('').describe('One sentence worth reading after answering: a reason, a number or a picture the answer did not give'),
  rung: z.number().int().min(1).max(5).default(3).describe('1 choose, 2 with a cue, 3 from memory, 4 why or how, 5 use it somewhere new'),
  body: Body.optional().describe('How it is answered. Left out, they answer in their own words'),
});
export const NewIdea = z.object({
  title: z.string().min(1).max(120).describe('2 to 5 words'), claim: z.string().min(1).max(500).describe('The one thing worth knowing, in one plain sentence'),
  text: z.string().max(4000).default('').describe('The lesson, 60 to 110 words: a concrete case, the principle, then what it is easily confused with'), why: z.string().max(400).default('').describe('One sentence: why anyone would want to know it'),
  kind: z.enum(['concept', 'fact', 'word', 'line', 'symbol', 'place', 'number']).default('concept'), section: z.string().max(120).default('').describe('Chapter or group, if the topic has them'),
  glyph: z.string().trim().max(16).default('').describe('What stands for it while it has no picture: the sign itself, like α for Alpha. Left out, a distinctive mark from the title'),
  scene: z.string().max(400).default('').describe('What a picture of it should show: one striking, literal object, no words in it'), needs: z.array(z.string()).default([]).describe('Titles or IDs of ideas to learn first'), like: z.array(z.string()).default([]).describe('Titles or IDs of ideas it is easily confused with'),
  questions: z.array(NewQuestion).max(12).default([]).describe('Three to five, on different rungs'), cite: z.object({ title: z.string(), url: z.string().default(''), quote: z.string().default('').describe('Word for word'), where: z.string().default('').describe('Page, chapter or minute') }).optional().describe('Where it comes from'),
});
export const NewTopic = z.object({
  title: z.string().min(1).max(120).describe('2 to 5 words, as a person would say it'), about: z.string().max(300).default('').describe('One sentence: what they will be able to do or explain'),
  kind: z.enum(['subject', 'text', 'set', 'book']).default('subject').describe('text: words to know by heart. set: many members of one kind'), keep: z.number().min(0.5).max(0.99).default(0.9).describe('0.80 lightly, 0.90 normally, 0.95 must not forget'),
  start: z.boolean().default(false).describe('Learn this before anything already waiting'), ink: z.enum(INKS).optional().describe('Its colour. Left out, one that the others do not have'), ideas: z.array(NewIdea).min(1).max(2000).describe('In the order they should be learned'),
});
export type NewQuestion = z.output<typeof NewQuestion>;
/** Material that ships with Scry or comes from an export may also carry its pictures and lessons. */
export type NewIdea = Omit<z.output<typeof NewIdea>, 'glyph'> & { picture?: string; glyph?: string; lessons?: LessonBody[]; origin?: string; /** Where in the topic, when it is not simply next. */ position?: number };
export type NewTopic = Omit<z.output<typeof NewTopic>, 'ideas'> & { ideas: NewIdea[] };
/** Something worth a second look. Nothing was refused because of it, unless it says so. */
export interface Doubt { idea: string; say: string }

export function questionRow(ctx: Ctx, idea: string, q: NewQuestion, at = ctx.now) {
  const body: Body = q.body ?? { kind: 'recall', accept: [], long: q.rung >= 4 };
  const parts = q.parts.length ? q.parts : [{ says: q.answer.slice(0, 240), core: true }];
  return { id: newId('q'), owner: ctx.owner, idea, kind: body.kind, rung: q.rung, prompt: q.prompt, body: JSON.stringify(body), answer: q.answer, parts: JSON.stringify(parts), why: q.why, made_by: ctx.actor, created_at: at, updated_at: at };
}

/** Two titles are the same when a reader would say so. "C" and "C++" are not. */
export const same = (s: string) => s.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
/** The same words asked in the same way. A line of verse may be asked three times with more of it hidden each time. */
const asks = (q: NewQuestion) => same(q.prompt) + (!q.body || q.body.kind === 'recall' ? '' : JSON.stringify(q.body));
export const few = (list: string[], n = 3) => list.slice(0, n).map((t) => `“${t}”`).join(', ') + (list.length > n ? ` and ${list.length - n} more` : '');

/** What a question cannot be asked without, whatever its words. Returns what is broken, or null. */
export function broken(q: NewQuestion): string | null {
  const b = q.body; if (!b) return null;
  if (b.kind === 'choose' && !b.options[b.right]) return `right is ${b.right}, but the choices are numbered 0 to ${b.options.length - 1}`;
  if (b.kind === 'choose' && new Set(b.options.map((o) => same(o.text))).size < b.options.length) return 'two of its choices are the same';
  if (b.kind === 'order' && new Set(b.items.map(same)).size < b.items.length) return 'two of its steps are the same';
  if (b.kind === 'estimate' && !(b.low < b.high && b.value >= b.low && b.value <= b.high)) return 'its value is not between low and high';
  if (b.kind === 'recite' && !b.line.trim()) return 'it has no line to recite';
  if (b.kind === 'spell' && !b.units.length) return 'it has nothing to spell with';
  return null;
}

/** Every other idea a question speaks of. */
export const refsOf = (q: NewQuestion) => [...q.parts.flatMap((p) => p.idea ?? []), ...(q.body?.kind === 'spell' ? q.body.units.map((u) => u.idea || u.unit) : [])];
/** Names turned into IDs. A spelled word needs an idea for every letter; a part without one counts for the idea it belongs to. */
export function pointed(q: NewQuestion, find: (ref: string) => string | undefined): { question: NewQuestion; letters: string[]; parts: string[] } {
  const letters: string[] = [], lost: string[] = [], point = (ref: string, miss: string[]) => { const to = find(ref); if (!to) miss.push(ref); return to; };
  const body = q.body?.kind === 'spell' ? { ...q.body, units: q.body.units.map((u) => ({ ...u, idea: point(u.idea || u.unit, letters) ?? '' })) } : q.body;
  const parts = q.parts.map(({ idea: ref, ...p }) => { const to = ref ? point(ref, lost) : undefined; return to ? { ...p, idea: to } : p; });
  return { question: { ...q, body, parts }, letters, parts: lost };
}

export interface Known { id: string; title: string; claim: string; topic: string }
/** Ideas already in the library under these names or IDs. Only those: a library can be large. */
export async function named(ctx: Ctx, names: string[]): Promise<Known[]> {
  if (!names.length) return [];
  const all = JSON.stringify([...new Set(names.flatMap((n) => [n, same(n)]))]);
  return (await ctx.db.prepare(`SELECT i.id, i.title, i.claim, t.title topic FROM idea i JOIN topic t ON t.id=i.topic WHERE i.owner=?1 AND i.deleted_at=0 AND t.deleted_at=0 AND (i.id IN (SELECT value FROM json_each(?2)) OR lower(trim(i.title)) IN (SELECT value FROM json_each(?2)))`).bind(ctx.owner, all).all<Known>()).results;
}

/** The one meant by an ID or a name. */
export const among = (have: Known[], ref: string) => (have.find((h) => h.id === ref) ?? have.find((h) => same(h.title) === same(ref)))?.id;

/** What to draw when nobody said: whatever the idea is called. A letter, or a line to know by heart, is its own picture. */
const sceneFor = (kind: IdeaKind, title: string) => (kind === 'symbol' || kind === 'line' ? '' : title);
/** The letter shown while there is no picture, and what to draw, come from the title. Unless somebody chose them, they change with it. */
export function follows(row: Pick<IdeaRow, 'kind' | 'title' | 'claim' | 'glyph' | 'auto_glyph' | 'scene'>, now: Pick<IdeaRow, 'title' | 'claim'>, topic: string, used: Glyphs, reset = false): { glyph?: string; scene?: string } {
  const auto = reset || (row.auto_glyph && (now.title !== row.title || (row.kind === 'number' && now.claim !== row.claim)));
  const glyph = auto ? used.take(glyphFor(row.kind, now.title, now.claim, { topic }), now.title) : row.glyph;
  const scene = row.scene && row.scene === row.title ? now.title : row.scene;
  return { ...(glyph === row.glyph ? {} : { glyph }), ...(scene === row.scene ? {} : { scene }) };
}

/** Add ideas to a topic as part of a larger change. Returns their IDs in order, which still need questions, and which a picture. `make`: Scry is to make what was left out. */
export async function addIdeas(ctx: Ctx, c: Changes, topic: string, ideas: NewIdea[], from: number, make = true, topicTitle?: string, used?: Glyphs): Promise<{ ids: string[]; bare: string[]; plain: string[]; doubts: Doubt[] }> {
  const doubts: Doubt[] = [], ids: string[] = [], first = new Map<string, number>(), kept: { idea: NewIdea; id: string }[] = [];
  const have = await named(ctx, ideas.flatMap((i) => [i.title, ...i.needs, ...i.like, ...i.questions.flatMap(refsOf)]));

  // The same idea twice becomes one, with the questions of both. Two that only share a name both stay.
  ideas.forEach((idea, n) => {
    const at = first.get(same(idea.title)), twin = at === undefined ? null : kept[at]!;
    if (twin && plain(twin.idea.claim) === plain(idea.claim)) {
      const more = idea.questions.filter((q) => !twin.idea.questions.some((o) => asks(o) === asks(q)));
      twin.idea = { ...twin.idea, glyph: twin.idea.glyph || idea.glyph, text: twin.idea.text || idea.text, why: twin.idea.why || idea.why, scene: twin.idea.scene || idea.scene, needs: [...twin.idea.needs, ...idea.needs], like: [...twin.idea.like, ...idea.like], questions: [...twin.idea.questions, ...more] };
      doubts.push({ idea: twin.id, say: `“${idea.title}” was there twice. It was added once${more.length ? ', with the questions of both' : ''}.` }); ids[n] = twin.id; return;
    }
    const id = newId('i'); ids[n] = id; kept.push({ idea, id });
    if (twin) doubts.push({ idea: id, say: `Two ideas are called “${idea.title}”. Links by that name go to the first one, so give this one its own title.` }); else first.set(same(idea.title), kept.length - 1);
    const old = have.find((h) => same(h.title) === same(idea.title) && plain(h.claim) === plain(idea.claim));
    if (old) doubts.push({ idea: id, say: `“${idea.title}” is already in “${old.topic}” (${old.id}). Now it is there twice: \`remove\` one of them.` });
  });

  // A name means an idea of this topic first, then one already in the library. An ID always means itself.
  const loose = new Map<string, string>(); for (const k of kept) { const p = plain(k.idea.title); if (p && !loose.has(p)) loose.set(p, k.id); }
  const find = (ref: string) => { const at = first.get(same(ref)); return at !== undefined ? kept[at]!.id : among(have, ref) ?? loose.get(plain(ref)); };
  const needs = new Map<string, Set<string>>(), reaches = (a: string, b: string, seen = new Set<string>()): boolean => { const todo = [a]; while (todo.length) { const x = todo.pop()!; if (x === b) return true; if (seen.has(x)) continue; seen.add(x); todo.push(...(needs.get(x) ?? [])); } return false; };
  const cited = ideas.some((i) => i.cite) ? (await ctx.db.prepare('SELECT id, title, url FROM source WHERE owner=? AND topic=? AND deleted_at=0').bind(ctx.owner, topic).all<{ id: string; title: string; url: string }>()).results : [];
  const sources = new Map(cited.map((s) => [same(s.url || s.title), s.id])), bare: string[] = [], unseen: string[] = [], untaught: string[] = [], title = new Map(kept.map((k) => [k.id, k.idea.title]));
  const topicName = topicTitle ?? (await ctx.db.prepare('SELECT title FROM topic WHERE id=? AND owner=?').bind(topic, ctx.owner).first<string>('title')) ?? '';
  const marks = used ?? (topicTitle === undefined ? await makeRoom(ctx, c, topic, kept.flatMap(({ idea }) => idea.glyph || [])) : new Glyphs());
  const glyphs = glyphsFor(kept.map(({ idea: i }) => ({ ...i, fixed: i.glyph })), topicName, marks);

  kept.forEach(({ idea: i, id }, n) => {
    const at = ctx.now + n, doubt = (say: string) => doubts.push({ idea: id, say }), scene = i.scene || (make && !i.picture ? sceneFor(i.kind, i.title) : ''); if (scene && !i.picture) unseen.push(id);
    c.insert('idea', { id, owner: ctx.owner, topic, title: i.title, claim: i.claim, why: i.why, text: i.text, kind: i.kind, glyph: glyphs[n]!, auto_glyph: Number(!i.glyph), picture: i.picture ?? null, scene, section: i.section, position: i.position ?? from + n, origin: i.origin ?? '', made_by: ctx.actor, created_at: at, updated_at: at });
    const asked = new Set<string>(); let good = 0;
    for (const given of i.questions) {
      const short = given.prompt.length > 60 ? given.prompt.slice(0, 57).trimEnd() + '…' : given.prompt, wrong = broken(given);
      if (asked.has(asks(given))) { doubt(`“${short}” was there twice. It was added once.`); continue; }
      if (wrong) { doubt(`“${short}” was left out: ${wrong}. Fix it and send it with \`write_question\`.`); continue; }
      const { question: q, letters, parts } = pointed(given, find);
      if (letters.length) { doubt(`“${short}” was left out: nothing is called ${few(letters)}, and a spelled word needs an idea for every letter.`); continue; }
      if (parts.length) doubt(`“${short}” has a part about ${few(parts)}, which is not here. The part counts for this idea instead.`);
      asked.add(asks(given)); good++;
      const row = questionRow(ctx, id, q, at); c.insert('question', row);
      for (const say of doubtsAbout({ prompt: q.prompt, answer: q.answer, parts: q.parts, rung: q.rung, body: JSON.parse(row.body) as Body }, i)) doubt(`“${short}” (${row.id}): ${say}`);
    }
    if (!good) bare.push(id); else if (!i.text && !i.lessons?.length && !['line', 'symbol'].includes(i.kind)) untaught.push(id);
    for (const body of (i.lessons ?? []).map(cleaned)) c.insert('lesson', { id: newId('l'), owner: ctx.owner, idea: id, kind: body.kind, body: JSON.stringify(body), made_by: ctx.actor, created_at: at });
    if (i.cite) {
      const key = same(i.cite.url || i.cite.title); let source = sources.get(key);
      if (!source) { source = newId('s'); sources.set(key, source); c.insert('source', { id: source, owner: ctx.owner, topic, kind: i.cite.url ? 'web' : 'text', title: i.cite.title, url: i.cite.url, added_at: at }); }
      c.also(insert(ctx.db, 'cite', { idea: id, source, quote: i.cite.quote, place: i.cite.where }, 'OR IGNORE'));
    }
    for (const how of ['needs', 'like'] as const) for (const ref of new Set(i[how])) {
      const b = find(ref), word = how === 'needs' ? 'needs' : 'is like';
      if (!b) { doubt(`“${i.title}” ${word} “${ref}”, but nothing is called that. The link was left out.`); continue; }
      if (b === id) { doubt(`“${i.title}” ${word} itself. The link was left out.`); continue; }
      // Each waiting for the other would mean neither is ever taught.
      if (how === 'needs' && reaches(b, id)) { doubt(`“${i.title}” needs “${title.get(b) ?? ref}”, which already needs “${i.title}”. The second link was left out.`); continue; }
      if (how === 'needs') needs.set(id, (needs.get(id) ?? new Set()).add(b));
      c.also(insert(ctx.db, 'link', { owner: ctx.owner, a: id, b, how, made_by: ctx.actor, created_at: at }, 'OR IGNORE'));
    }
  });
  if (untaught.length) doubts.push({ idea: untaught[0]!, say: `${few(untaught.map((id) => title.get(id)!))} ${untaught.length === 1 ? 'has' : 'have'} questions but no lesson, so there is nothing to learn from first. Add \`text\` with \`edit\`.` });
  return { ids, bare, plain: unseen, doubts };
}

/** `make`: have Scry write and draw whatever was left out. `by`: who wrote it, when that is not whoever adds it. */
export async function writeTopic(ctx: Ctx, t: NewTopic, o: { origin?: string; make?: boolean; say?: string; by?: string } = {}): Promise<{ topic: string; ideas: string[]; doubts: Doubt[]; did: Did }> {
  if (!t.ideas.length) throw new Fault('bad_input', 'A topic needs at least one idea.');
  const at = await ctx.db.prepare(`SELECT COALESCE(MAX(position),0) top, COALESCE(MIN(position),0) low, COUNT(*) n, COALESCE(SUM(state='learning' AND archived_at=0),0) busy FROM topic WHERE owner=? AND deleted_at=0`).bind(ctx.owner).first<{ top: number; low: number; n: number; busy: number }>();
  const id = newId('t'), c = new Changes(ctx, 'write_topic'), author = o.by ? { ...ctx, actor: o.by } : ctx;
  c.insert('topic', { id, owner: ctx.owner, title: t.title, about: t.about, kind: t.kind, keep: t.keep, state: t.start || at!.busy < 2 ? 'learning' : 'queued', ink: t.ink ?? INKS[at!.n % INKS.length]!, position: t.start ? Math.min(-1, at!.low - 1) : at!.top + 1, origin: o.origin ?? '', made_by: author.actor, created_at: ctx.now, updated_at: ctx.now });
  const make = o.make ?? true, { ids, bare, plain, doubts } = await addIdeas(author, c, id, t.ideas, 0, make, t.title), did = await c.commit(o.say ?? `Added “${t.title}”`, id);
  if (make) doubts.push(...(await fill(ctx, id, bare, plain)));
  ctx.later(remember(ctx, [...new Set(ids)]));
  return { topic: id, ideas: ids, doubts: brief(doubts), did };
}
/** Enough to act on. Two thousand of the same remark help nobody. */
const brief = (doubts: Doubt[], most = 50) => (doubts.length <= most ? doubts : [...doubts.slice(0, most - 1), { idea: doubts[most - 1]!.idea, say: `And ${doubts.length - most + 1} more like these. Fix what they have in common first.` }]);

/** How much is made at once: for the ideas someone will meet first. For the others it is made as their turn comes, or a month's allowance would go on things not reached for a year. */
const WRITE = 40, DRAW = 27;
/** Write questions for ideas that have none and draw those without a picture, a few at a time. */
export async function fill(ctx: Ctx, topic: string, bare: string[], plain: string[]): Promise<Doubt[]> {
  const jobs: { kind: string; ideas: string[]; doing: string }[] = [], write = bare.slice(0, WRITE), draw = plain.slice(0, DRAW);
  for (let i = 0; i < write.length; i += 2) jobs.push({ kind: 'write', ideas: write.slice(i, i + 2), doing: 'Writing questions' });
  for (let i = 0; i < draw.length; i += 9) jobs.push({ kind: 'picture', ideas: draw.slice(i, i + 9), doing: 'Drawing' });
  if (jobs.length) {
    const rows = jobs.map((j) => ({ id: newId('j'), owner: ctx.owner, topic, kind: j.kind, input: JSON.stringify({ ideas: j.ideas }), of: j.ideas.length, doing: j.doing, created_at: Date.now() }));
    await ctx.db.batch(rows.map((r) => insert(ctx.db, 'job', r))); await ctx.env.JOBS.sendBatch(rows.map((r) => ({ body: { job: r.id } })));
  }
  return bare.length > WRITE ? [{ idea: bare[WRITE]!, say: `${bare.length} ideas came without questions. Scry is writing them for the first ${WRITE}, and for the others as their turn comes.` }] : [];
}

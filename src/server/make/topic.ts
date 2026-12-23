/** From what someone asked for to something they can study: decide what it is, choose the ideas, and have each written and drawn while the list is still arriving. */
import { z } from 'zod';
import { plain } from '../../shared/judge.ts';
import type { IdeaKind } from '../../shared/types.ts';
import { ideaRows, type TopicRow } from '../db/rows.ts';
import { Fault, type Ctx } from '../env.ts';
import { search, stream } from '../models/openrouter.ts';
import type { RouteName } from '../models/routes.ts';
import { remember } from '../talk/alike.ts';
import { AMERICAN, BEGIN } from './ask.ts';
import { saidIn } from './cite.ts';
import { byHeart, fetchText, writtenOut } from './heart.ts';
import { start, type Kind, type Work } from './jobs.ts';
import { labelled } from './label.ts';
import { field, Partial } from './partial.ts';
import { fillIn, openTopic, Placer, stopTopic } from './place.ts';
import { amid, keepWords, linksIn, readAll, without, type Given } from './read/given.ts';
import { Text } from './read/text.ts';
import { makeSet, MANY } from './set.ts';
import { empty, isNames, isPairs, isVerse, linesOf, sort, sortPasted, type Asked } from './sort.ts';
import { writeIdea } from './write.ts';

// ── Choosing ideas ───────────────────────────────────────────────────────────

const OUTLINE = `Someone tells you what they want to know. You choose the ideas that would give it to them, in the order they should be learned. The app teaches one idea at a time, then asks about it for years, so every idea you list costs that person real minutes.

Write in the language they wrote in, even when the subject is another language. ${AMERICAN} Understand misspellings and never mention them.

How many: one word or term to learn is one idea. A subject or a question is the 4 to 9 ideas that make everything else about it make sense. Never pad. Leave out anything nobody would miss.

For the whole topic return:
- title: 2 to 5 words, how a person would say it, with capitals only where a sentence has them. No colon, no "Introduction to".
- kind: "subject", "set" (many members of one kind) or "book".
- about, after the ideas: one plain sentence saying what they will be able to do or explain.

For each idea return:
- title: 2 to 5 words, with capitals only where a sentence has them.
- claim: one plain sentence stating exactly what is worth knowing. One idea only. True as far as the best knowledge goes; if experts disagree, say what is agreed.
- kind: "concept", "fact", "word", "symbol", "place" or "number".
- scene: one concrete, striking, literal picture that would make this idea unforgettable: a single free-standing subject, no text in it, and say which one part is red. Every idea in the topic gets a clearly different subject.
- needs: the positions (0-based) of earlier ideas that must be understood first. Usually none or one.
- like: the positions of earlier ideas this one is easily confused with. Usually none.`;
const MORE = `They already have the ideas listed, numbered from 0. Choose only what is missing next: usually 3 to 6 ideas that build on these, that someone would ask about after learning them. Never repeat, rephrase or split one they have. Number yours on from theirs; yours may need, or be easily confused with, theirs.`;
const RESUME = `You were interrupted. The ideas listed, numbered from 0, are already chosen. Go on from there with what is still missing, numbering on. If nothing is missing, return no ideas.`;
const EARLIER = `The ideas listed, numbered from 0, are already chosen. Choose from this part only what they do not cover, and number yours on from them. Yours may need, or be easily confused with, any of them.`;
const BOOK = `This is a book. Give them what it argues: the author's own claims, reasons, best examples and distinctions, in the order the book makes them, not trivia about it. As many ideas as it has substance for, usually 20 to 45, never more than 60. "kind" of the topic is "book". Each idea also has "section": the name of the chapter or part it comes from, short. If you do not know this book well enough to be faithful to it, return no ideas.`;
const SOURCE = `They gave you something to learn from. Choose the ideas from what it says, not from what you know about its subject. If they said what they want from it, choose only that. Each idea also has:
- section: the heading or chapter it comes from, short, when there is more than one; else "".
- source: the number of the source it comes from.
- quote: the one or two sentences of that source that say it, copied exactly, letter for letter, in the source's own language. Never shortened, joined or tidied. At most 40 words.
Write in the language of their own words; when they added none, in the language of the source.`;
const FOUND = `Here is what was found on the web just now. Where it differs from what you remember, it is right and you are out of date. Each idea also has:
- section: "".
- source: the number of the source that supports it.
- quote: the one or two sentences of that source that say it, copied exactly, letter for letter. At most 40 words. "" when none of them say it.`;

const One = z.object({ title: z.string(), claim: z.string(), kind: z.enum(['concept', 'fact', 'word', 'symbol', 'place', 'number']), scene: z.string(), needs: z.array(z.number().int()), like: z.array(z.number().int()) });
const list = <S extends z.ZodType>(idea: S) => z.object({ title: z.string(), kind: z.enum(['subject', 'set', 'book']), ideas: z.array(idea), about: z.string() });
const SHAPES = { plain: list(One), chapters: list(One.extend({ section: z.string() })), quoted: list(One.extend({ section: z.string(), source: z.number().int(), quote: z.string() })) };
/** Read forgivingly: only a title and a claim are needed. */
const Heard = z.object({ title: z.string().min(1), claim: z.string().min(1), kind: z.enum(['concept', 'fact', 'word', 'line', 'symbol', 'place', 'number']).catch('concept'), scene: z.string().catch(''), needs: z.array(z.number()).catch([]), like: z.array(z.number()).catch([]), section: z.string().catch(''), source: z.number().catch(1), quote: z.string().catch('') });

interface Choosing {
  /** How to choose, added to the standing instructions. */ how?: string; shape: keyof typeof SHAPES; ask: string; route?: RouteName;
  given?: Given[]; texts?: Text[]; /** Ideas must be quoted from what was given. */ strict?: boolean;
  /** Decided while the first idea is on its way. False: this is not the road to take, stop. */ goOn?: Promise<boolean>; stop?: AbortSignal;
  /** Say nothing about the topic itself: it has its name already. */ quiet?: boolean;
  /** Which part of something long this is, counted from 0. */ part?: { n: number; of: number };
  /** Past this many the model is running on, and nobody asked for the rest. */ most?: number;
}
type Input = { files?: string[]; more?: string; event?: number; /** The name they gave it themselves. */ called?: string };
type Outline = Work<Input>;

/** Choose ideas and place each the moment it is whole. The first is written here and now, because someone is waiting for it; the others are handed out. False: this was not the road to take. */
async function choose(ctx: Ctx, work: Outline, topic: TopicRow, c: Choosing): Promise<boolean> {
  const place = await Placer.in(ctx, topic, work.input.event), before = place.ids.length, have = before ? (await ctx.db.prepare('SELECT title, claim FROM idea WHERE topic=? AND deleted_at=0 ORDER BY position, created_at').bind(topic.id).all<{ title: string; claim: string }>()).results : [];
  /** Every idea by the number the model knows it by: one that is left out keeps its number, or those after it would lean on the wrong ones. */
  const nth: (string | undefined)[] = [...place.ids], seen = new Map(have.map((i, n) => [plain(i.title), place.ids[n]]));
  const adding = work.input.more !== undefined, passages = new Map<string, string>(), reader = new Partial<unknown>('ideas');
  const ask = [c.ask, ...(have.length ? [`${c.part ? EARLIER : adding ? MORE : RESUME}\n\n${have.map((i, n) => `${n}. ${i.title}: ${i.claim}`).join('\n')}`] : []), BEGIN].join('\n\n');
  const tell = (doing = c.part && c.part.of > 1 ? `Reading part ${c.part.n + 1} of ${c.part.of}` : 'Choosing what matters') => (c.part ? work.say(doing, c.part.n, c.part.of) : work.say(doing, made, made + 1));
  let made = 0, named = before > 0 || !!c.quiet, sure = !c.goOn, first: Promise<void> | null = null, firstId = '', all = '', kind: IdeaKind;
  await tell();
  choosing: for await (const { text } of stream(ctx, c.route ?? 'outline', [{ role: 'system', content: c.how ? `${OUTLINE}\n\n${c.how}` : OUTLINE }, { role: 'user', content: ask }], { name: 'outline', schema: SHAPES[c.shape], stop: c.stop })) {
    if (!text) continue; all += text;
    for (const raw of reader.push(text)) {
      if (made >= (c.most ?? 15)) break choosing;
      const read = Heard.safeParse(raw), same = read.success && seen.has(plain(read.data.title)); if (!read.success || same) { nth.push(read.success ? seen.get(plain(read.data.title)) : undefined); continue; }
      if (!sure) { sure = await c.goOn!; if (!sure) return false; }
      const i = read.data, at = (list: number[]) => list.map((n) => nth[n]).filter((x) => x !== undefined); kind = i.kind;
      if (!named) { named = true; const h = reader.head(); await ctx.db.prepare('UPDATE topic SET title=?, kind=?, updated_at=? WHERE id=?').bind(String(work.input.called || h.title || topic.title).slice(0, 120), ['subject', 'set', 'book'].includes(String(h.kind)) ? String(h.kind) : 'subject', Date.now(), topic.id).run(); }
      const from = c.texts?.[Math.min(c.texts.length, Math.max(1, i.source)) - 1], g = from && c.given![c.texts!.indexOf(from)], q = from && (await saidIn(ctx, from, i));
      if (c.strict && q === null) { nth.push(undefined); continue; }             // it is not in what they gave
      const minutes = q && g!.kind === 'video' ? from.minutes(q.at) : null;
      const id = await place.add({ ...i, kind, needs: at(i.needs), like: at(i.like), ...(q ? { cite: { source: g!.id, quote: q.quote, where: from.where(q.at) } } : {}), ...(minutes ? { clip: { kind: 'clip', url: g!.url || `media/file/${g!.file}`, from: Math.max(0, minutes.from - 1), to: Math.max(minutes.to, minutes.from + 20) } } : {}) });
      made++; nth.push(id); seen.set(plain(i.title), id); if (q) passages.set(id, from.around(q.at)); await tell();
      if (made === 1 && !before && topic.state === 'making') { firstId = id; first = writeIdea(ctx, id, passages.get(id), () => openTopic(ctx, topic.id)); first.catch(() => {}); }
      else await start(ctx, 'write', topic.id, { ideas: [id], ...(q ? { from: passages.get(id) } : {}) }, 1, `Writing ${i.title}`);
      if (made % 9 === 0 && made <= 18) await fillIn(ctx, topic.id, { from: passages, not: firstId, full: true });
    }
  }
  if (!sure && !(await c.goOn!)) return false;        // it had nothing to say before anyone knew whether to ask
  const full = !!c.part && c.part.n + 1 < c.part.of;
  const about = c.quiet ? '' : field(all, 'about'); if (about) await ctx.db.prepare(`UPDATE topic SET about=? WHERE id=? AND about=''`).bind(about.slice(0, 300), topic.id).run();
  if (first) { await tell(`Writing ${(await ctx.db.prepare('SELECT title FROM idea WHERE id=?').bind(firstId).first<string>('title')) ?? ''}`); await fillIn(ctx, topic.id, { from: passages, not: firstId, full }); await first.catch((e) => { if (e instanceof Fault && !['model', 'busy', 'slow_down'].includes(e.code)) throw e; }); }
  await fillIn(ctx, topic.id, { from: passages, full });
  return true;
}

// ── The roads ────────────────────────────────────────────────────────────────

/** How many ideas this work has added. An earlier try may have added some before it was cut short; then finding nothing more is no failure. */
const added = async (ctx: Ctx, { job, input }: Outline) => (await (input.event ? ctx.db.prepare(`SELECT CASE WHEN undo='' THEN 0 ELSE json_array_length(undo) END n FROM event WHERE seq=?`).bind(input.event) : ctx.db.prepare('SELECT COUNT(*) n FROM idea WHERE topic=? AND deleted_at=0').bind(job.topic)).first<number>('n')) ?? 0;
const NOTHING = (wish: string) => new Fault('bad_input', wish.length > 40 || empty(wish) ? 'Scry could not tell what you want to know.' : `Scry could not tell what “${wish}” is about.`, 'Try a subject, a question or a link, such as “why is the sky blue”.');

/** A few words: a subject, a question, a set, a book, something to know by heart, or nothing at all. Found out while the ideas for the likeliest case are already being chosen. */
async function fromWords(ctx: Ctx, work: Outline, topic: TopicRow, wish: string): Promise<void> {
  const cut = new AbortController(), adding = work.input.more !== undefined, ask = `What they said: ${wish || '(nothing more: they want to go deeper)'}${adding ? `\n\nThis is about their topic “${topic.title}”${topic.wish ? `, which began with: ${topic.wish.slice(0, 600)}` : ''}.` : ''}`;
  if (adding) { await choose(ctx, work, topic, { shape: 'plain', ask, quiet: true }); if (!(await added(ctx, work))) throw new Fault('bad_input', 'There was nothing to add to that.', 'Say what else you want to know about it.'); return; }
  let what = work.kept.road as Asked | undefined;                           // found out before a crash
  if (!what) {
    const sorted = sort(ctx, wish).catch(() => ({ what: 'subject' as Asked, look: false })), here = sorted.then((s) => { const yes = s.what === 'subject' && !s.look; if (!yes) cut.abort(); return yes; });
    const went = await choose(ctx, work, topic, { shape: 'plain', ask, goOn: here, stop: cut.signal }).catch(async (e) => { if (await here) throw e; return false; });
    if (went) { if (!(await added(ctx, work))) throw NOTHING(wish); return; }
    ({ what } = await sorted); if (what !== 'nothing') await work.keep({ road: what });
  }
  if (what === 'nothing') throw NOTHING(wish);
  if (what === 'set') return makeSet(ctx, work, topic, wish);
  if (what === 'heart') {
    // The words they gave are the ones they want, whatever a page somewhere says.
    const picked = work.kept.found ? null : await writtenOut(ctx, wish); if (picked) return byHeart(ctx, work, topic, '', { source: (await paste(ctx, topic, wish, picked.title)).id, title: '', author: '', text: wish, picked });
    return byHeart(ctx, work, topic, wish, await fetchText(ctx, work, topic, wish));
  }
  if (what === 'book') {
    await choose(ctx, work, topic, { shape: 'chapters', how: BOOK, ask, most: 60 });
    if (await added(ctx, work)) return;                                  // not one the model knows: read about it first
  }
  await fromSearch(ctx, work, topic, wish, ask);
}

/** Something too new or too little known to write from memory: read about it first. */
async function fromSearch(ctx: Ctx, work: Outline, topic: TopicRow, wish: string, ask: string): Promise<void> {
  await work.say('Looking it up');
  const hits = await search(ctx, wish), { given } = await readAll(ctx, topic.id, hits.slice(0, 4).map((h) => h.url), [], async () => {}).catch(() => ({ given: [] as Given[] }));
  const some = given.map((g) => ({ ...g, text: g.text.slice(0, 14_000) }));
  await choose(ctx, work, topic, some.length ? { shape: 'quoted', how: FOUND, ask: `${ask}\n\n${sources(some)}`, given: some, texts: some.map((g) => new Text(g.text)) } : { shape: 'plain', ask });
  if (!(await added(ctx, work))) throw NOTHING(wish);
}

const sources = (given: Given[]) => given.map((g, n) => `<source number="${n + 1}" title="${g.title.replace(/"/g, "'")}"${g.author ? ` by="${g.author.replace(/"/g, "'")}"` : ''}>\n${g.text}\n</source>`).join('\n\n');
/** One reading by the best model; a longer text is read in parts, in order, by a cheaper one. */
const WHOLE = 60_000, PART = 60_000;
/** Notes that already ask their questions, “Q: … A: …”, say more than their length does. */
const ASKED = /^(?:[-*•]\s+|\d{1,3}[.)]\s*)?(?:\*\*)?(?:q|question|pregunta|frage)\s*\d{0,3}\s*[:.)]/gim;

const BARREN = () => new Fault('bad_input', 'There was nothing in that to learn.', 'Say what you want from it, or give something with more in it.');

/** Links, files, photos, recordings, or a long paste: ideas come from what it says. */
async function fromMaterial(ctx: Ctx, work: Outline, topic: TopicRow, given: Given[], said: string): Promise<void> {
  const [one] = given, alone = given.length === 1 ? one! : null, adding = work.input.more !== undefined, pairs = !!alone && isPairs(alone.text);
  if (alone?.labels?.length && (alone.shows === 'diagram' || alone.shows === 'map')) return labelled(ctx, work, topic, alone, said);
  // What was pasted has been sorted by now.
  if (alone && !pairs && (alone.file || alone.url) && alone.text.length < 6000 && !adding && (isVerse(alone.text) || /by heart|memori[sz]e|word for word|de memoria|auswendig|par c(?:œ|oe)ur|a memoria/i.test(said)) && (await sortPasted(ctx, `${said}\n\n${alone.text}`.trim())) === 'heart') return byHeart(ctx, work, topic, said, { source: alone.id, title: alone.title, author: alone.author, text: alone.text });
  if (alone && (pairs || isNames(alone.text))) return fromList(ctx, work, topic, alone, said);
  if (given.every((g) => g.shows === 'scene')) return fromWords(ctx, work, topic, `${said ? said + '\n\n' : ''}What they photographed: ${given.map((g) => `${g.title}. ${g.text}`).join('\n')}`);
  const wanted = said ? `What they said: ${said}` : 'They added no words of their own.', size = given.reduce((n, g) => n + g.text.length, 0), many = Math.round(Math.min(60, Math.max(4 + size / 5500, given.reduce((n, g) => n + (g.text.match(ASKED)?.length ?? 0), 0))));
  if (size <= WHOLE) { await choose(ctx, work, topic, { shape: 'quoted', how: SOURCE, ask: `${wanted}\n\nAbout ${many} ideas suit something this long; fewer if it says less.\n\n${sources(given)}`, given, texts: given.map((g) => new Text(g.text)), strict: true, quiet: adding, most: Math.ceil(many * 1.5) + 2 }); if (!(await added(ctx, work))) throw BARREN(); return; }
  // Read it as anyone would, front to back. What was already read before a crash is not read again.
  const parts = given.flatMap((g) => { const t = new Text(g.text); return t.parts(PART).map((p) => ({ g, t, p })); }); let read = 0;
  for (const [n, { g, t, p }] of parts.entries()) {
    read += p.length; if (n < Number(work.kept.read ?? 0)) continue;
    // In proportion to its length, and counting what came before: after parts that gave too many it is asked for fewer, after parts with little in them for more.
    const some = Math.max(1, Math.min(Math.round((many * read) / size) - (await added(ctx, work)), Math.ceil((2 * many * p.length) / size)));
    await choose(ctx, work, topic, { route: 'list', shape: 'quoted', how: `${SOURCE}\n\nIt is long, so it comes in parts. This is part ${n + 1} of ${parts.length}. ${some > 1 ? `Choose about ${some} ideas from this part: the ones that carry` : 'Choose one idea from this part: the one that carries'} its argument. None, if it is only a list of contents, notes, an index or a notice. ${g.kind === 'book' ? '"kind" of the topic is "book". ' : ''}The title and "about" are for the whole.`, ask: `${wanted}\n\n${sources([{ ...g, text: p }])}`, given: [g], texts: [t], strict: true, quiet: adding || n > 0, part: { n, of: parts.length }, most: Math.ceil(some * 1.25) });
    await work.keep({ read: n + 1 });
  }
  if (!(await added(ctx, work))) throw BARREN();
}

/** Most links that are opened for one wish. */
const LINKS = 6;
/** A list of their own: words and what they mean, years and what happened. Every line of it counts. */
async function fromList(ctx: Ctx, work: Outline, topic: TopicRow, given: Given, said: string): Promise<void> {
  const all = linesOf(given.text).filter((l) => !/^#+ Page \d+$/.test(l)), lines = all.slice(0, MANY); if (all.length > MANY) await work.keep({ note: `This is the first ${MANY} of your ${all.length} lines, which is as many as one topic takes.` });
  if (work.input.more === undefined) return makeSet(ctx, work, topic, said || 'Nothing besides the list itself.', { source: given.id, lines });
  await choose(ctx, work, topic, { shape: 'quoted', how: SOURCE, ask: `What they said: ${said || 'nothing besides the list itself.'}\n\nThey gave a list. Make one idea of each line and leave none out.\n\n${sources([{ ...given, text: lines.join('\n') }])}`, given: [given], texts: [new Text(given.text)], quiet: true, most: lines.length });
  if (!(await added(ctx, work))) throw BARREN();
}

export const outline: Kind = {
  async run(ctx, work: Outline) {
    const { job, input, kept } = work, topic = await ctx.db.prepare('SELECT * FROM topic WHERE id=? AND owner=? AND deleted_at=0').bind(job.topic, ctx.owner).first<TopicRow>(); if (!topic) return;
    const wish = (input.more ?? topic.wish).trim(), files = input.files ?? [], { links, rest } = linksIn(wish);
    if (!kept.listed) {
      // A long text or a few lines of verse are themselves what they gave, and an address in them only part of it, unless they turn out to be about what they want from there.
      const pairs = !files.length && isPairs(wish), long = links.length ? amid(links, rest) : wish.length > 500, sorted = files.length ? 'wish' : pairs && long ? 'material' : pairs || long || (links.length < 2 && isVerse(rest)) ? await sortPasted(ctx, wish) : 'wish';
      const how = pairs && sorted === 'heart' ? 'material' : sorted, text = how === 'wish' ? wish : without(wish);
      if (files.length || (links.length && how === 'wish')) {
        const { given, notes } = await readAll(ctx, topic.id, links.slice(0, LINKS), files, (d) => work.say(d));
        if (links.length > LINKS) notes.push(`Only the first ${LINKS} of your ${links.length} links were read.`);
        if (notes.length) await work.keep({ note: notes.slice(0, 2).join(' ') });
        await fromMaterial(ctx, work, topic, given, rest);
      } else if (input.more === undefined && empty(wish)) throw NOTHING(wish);
      else {
        const pasted = how === 'wish' ? null : await paste(ctx, topic, text);
        if (how === 'heart' && input.more === undefined) await byHeart(ctx, work, topic, '', { source: pasted!.id, title: '', author: '', text });
        else if (pasted && (pairs || text.length > 500)) await fromMaterial(ctx, work, topic, [pasted], '');
        else await fromWords(ctx, work, topic, wish);
      }
      await work.keep({ listed: true });
    } else await fillIn(ctx, topic.id);
    await openTopic(ctx, topic.id);
    if (kept.note) await ctx.db.prepare(`UPDATE topic SET note=? WHERE id=? AND note=''`).bind(String(kept.note), topic.id).run();
    const ideas = await ctx.db.prepare('SELECT i.id, i.kind, (SELECT COUNT(*) FROM cite c WHERE c.idea=i.id) cites FROM idea i WHERE i.topic=? AND i.deleted_at=0 ORDER BY i.position').bind(topic.id).all<{ id: string; kind: string; cites: number }>();
    if (ideas.results.some((i) => !i.cites && i.kind !== 'line')) await start(ctx, 'cite', topic.id, {}, 1, 'Looking for sources');
    ctx.later(remember(ctx, ideas.results.map((i) => i.id)));
  },
  async gaveUp(ctx, { job, input }: Outline, why) {
    if (input.more === undefined) { await stopTopic(ctx, job.topic!, why); return; }
    await ctx.db.prepare('UPDATE topic SET note=?, updated_at=? WHERE id=? AND owner=?').bind(why, Date.now(), job.topic, ctx.owner).run();
  },
};
/** Something pasted is a source like any other, in the words it was given in. */
async function paste(ctx: Ctx, topic: TopicRow, text: string, called = ''): Promise<Given> {
  const first = called || linesOf(text)[0]!, s = { kind: 'text' as const, title: first.length > 70 ? first.slice(0, 68).replace(/\s+\S*$/, '') + '…' : first, author: '', url: '', text };
  return { id: await keepWords(ctx, topic.id, s), file: '', ...s };
}

// ── Writing ──────────────────────────────────────────────────────────────────

/** Lessons and questions for ideas that lack them: ours, or an agent's that came without. */
export const write: Kind = {
  async run(ctx, { job, input, say }: Work<{ ideas: string[]; from?: string }>) {
    const rows = await ideaRows(ctx, `i.id IN (${input.ideas.map(() => '?').join(',')}) ORDER BY i.position`, ...input.ideas); if (!rows.length) return;
    await say(`Writing ${rows.map((r) => r.title).slice(0, 2).join(' and ')}`);
    const done = await Promise.allSettled(rows.map((r) => writeIdea(ctx, r.id, input.from, async () => { if (job.topic) await openTopic(ctx, job.topic); }))), bad = done.find((d) => d.status === 'rejected');
    if (bad) throw bad.reason;
  },
  /** What was written stays. Whoever opens the topic is told that some of it is missing, and `retry` writes the rest. */
  async gaveUp(ctx, { job, input }: Work<{ ideas: string[] }>, why) {
    if (job.topic && (await ctx.db.prepare(`SELECT 1 FROM idea i WHERE i.id IN (SELECT value FROM json_each(?)) AND i.deleted_at=0 AND NOT EXISTS(SELECT 1 FROM question q WHERE q.idea=i.id AND q.state='ready' AND q.deleted_at=0)`).bind(JSON.stringify(input.ideas)).first())) await stopTopic(ctx, job.topic, why);
  },
};

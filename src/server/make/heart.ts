/** Words to know by heart. A model may say where a text begins and ends; it never writes one down. Every line is cut out of what was given or found. */
import { z } from 'zod';
import type { Body, Part } from '../../shared/types.ts';
import { insert } from '../db/changes.ts';
import type { TopicRow } from '../db/rows.ts';
import { Fault, newId, type Ctx } from '../env.ts';
import { search, write } from '../models/openrouter.ts';
import { AMERICAN, type Draft } from './ask.ts';
import { breathe } from './breathe.ts';
import { SAID, trimmed, units, type Phrases, type Unit } from './cut.ts';
import { start, type Kind, type Work } from './jobs.ts';
import { fillIn, openTopic, Placer } from './place.ts';
import { keepWords } from './read/given.ts';
import { open } from './read/open.ts';
import { homeOf, readPage, refused } from './read/page.ts';
import { row } from './write.ts';

/** Where a text came from, and the words around and in it. */
export interface Exact { source: string; title: string; author: string; text: string; /** Already cut to the text itself. */ picked?: Picked }

const PICK = `Someone wants to know a text by heart, word for word. You are given pages with every line numbered. Say which lines are that text; the app then copies them itself.
- page: the page that holds the whole text, correct and in the wording people know. 0 when none does, and also when a page only names, describes or asks for the text in somebody’s own words.
- A prayer, creed, oath or scripture is wanted in the language they wrote in, as people there say it today, unless they name another. A poem, song or speech is wanted in its own language. A page may hold several versions: choose the lines of one.
- from, to: its first and last line on that page. Leave out its title, author, dates, notes and anything the site added.
- begins, ends: the first six words of the text itself, and its last six, copied as they stand. On those two lines something else may stand before or after it, such as “Help me learn this:”, “Can you teach me the prayer word for word?”, a title or a verse number. That is not part of it.
- skip: numbers of lines between those two that are not part of it, such as stanza numbers, footnotes or adverts.
- verse: true when its lines are lines of verse; false when it is prose, whose line breaks mean nothing.
- title, author: of the text, as it is usually called. A text without a title goes by its first words. "" for an unknown author.
- about: one or two plain sentences: who wrote it, when, and what it says.
- free: true when anyone may copy it: its author died more than 70 years ago, or it is scripture, a traditional prayer or rhyme, an anthem, an oath, a law or a public speech. false for songs and poems whose rights somebody still owns.
- phrases: these prompts, in the language the person wrote in (or that of the text, when they wrote nothing else), keeping {n}: ${JSON.stringify(SAID)}`;
const Picked = z.object({ page: z.number().int(), from: z.number().int(), to: z.number().int(), begins: z.string(), ends: z.string(), skip: z.array(z.number().int()), verse: z.boolean(), title: z.string(), author: z.string(), about: z.string(), free: z.boolean(), phrases: z.object(Object.fromEntries(Object.keys(SAID).map((k) => [k, z.string()])) as Record<keyof Phrases, z.ZodString>) });
type Picked = z.infer<typeof Picked>;
const numbered = (text: string) => text.split('\n').map((l, n) => `${n + 1} ${l}`).join('\n');
const pick = (ctx: Ctx, wish: string, pages: string[]) => write(ctx, 'skim', PICK, `They asked for: ${wish || 'the text they pasted'}\n\n${pages.map((p, n) => `<page number="${n + 1}">\n${numbered(p)}\n</page>`).join('\n\n')}`, Picked, { name: 'pick' });

/** Find a text by its name: search, open what was found, and let a small model say which lines are the text. */
export async function fetchText(ctx: Ctx, work: Work, topic: TopicRow, wish: string): Promise<Exact> {
  const kept = work.kept.found as Exact | undefined; if (kept) return kept;
  await work.say('Looking for the words');
  const lost = () => new Fault('bad_input', `Scry could not find the exact words of “${wish.slice(0, 80)}”.`, 'Paste them, and it will teach them from there.');
  const hits = await search(ctx, `The complete original text of: ${wish}. A prayer or scripture in the language of this request, a poem or speech in its own. Pages that give all of its words, such as Wikisource, Poetry Foundation, Project Gutenberg or an official site.`);
  const opened = (await Promise.all(hits.slice(0, 5).map(async (h) => { try { const o = await open(ctx.env, h.url, 4_000_000, 7000); if (!/html/.test(o.type)) return null; const p = readPage(new TextDecoder().decode(o.bytes)); return refused(p) || p.text.length < 60 ? null : { ...p, url: homeOf(p, o.url), text: part(p.text, h.says) }; } catch { return null; } }))).filter((p) => p !== null).slice(0, 3);
  if (!opened.length) throw lost();
  const picked = await pick(ctx, wish, opened.map((p) => p.text)), page = opened[picked.page - 1]; if (!page || picked.to <= picked.from - 1) throw lost();
  if (!picked.free) throw new Fault('bad_input', `“${picked.title || wish}” still belongs to somebody, so Scry will not copy it out.`, 'Paste the words you have, and it will teach them from there.');
  const id = await keepWords(ctx, topic.id, { kind: 'web', title: page.title || picked.title, author: page.author, url: page.url, text: page.text }), found: Exact = { source: id, title: picked.title, author: picked.author, text: page.text, picked }; await work.keep({ found }); return found;
}
/** The text itself, when it is written out in what they asked: “Help me learn this: …”. Null when they only name it. */
export async function writtenOut(ctx: Ctx, wish: string): Promise<Picked | null> {
  if (wish.split(/\s+/).length < 12) return null;
  const picked = await pick(ctx, 'see the page, which is the message they sent. Either the text is written out in it, word for word, perhaps with a few words of their own before or after it, or they only say which text they mean, and then page is 0', [wish]); return picked.page === 1 && picked.to >= picked.from ? picked : null;
}
/** The stretch of a long page that search says matched, or its beginning. */
function part(text: string, says: string, most = 12_000): string {
  if (text.length <= most) return text;
  const key = says.split(/\s+/).slice(0, 5).join(' '), at = key.length > 12 ? text.indexOf(key) : -1, from = at < 0 ? 0 : text.lastIndexOf('\n', Math.max(0, at - 1500)) + 1; return text.slice(from, from + most);
}

export const roman = (n: number) => { let out = ''; for (const [v, s] of [[100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']] as const) while (n >= v) { out += s; n -= v; } return out; };
/** Verses that belong in one breath: a short stanza whole, a long one four lines at a time. Gives where the stretch around each line begins and ends. */
export function stretches(all: Unit[]): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (let i = 0; i < all.length;) {
    let end = i; while (end < all.length && all[end]!.part === all[i]!.part) end++;
    for (let from = i; from < end;) { const left = end - from, size = left <= 6 ? left : 4; for (let k = 0; k < size; k++) out.push({ from, to: from + size - 1 }); from += size; }
    i = end;
  }
  return out;
}

/** Most lines someone is asked to say from the very beginning. */
const FAR = 24;
/** Every question for one line, by code alone. `ids` are the ideas of all lines up to and including this one. */
export function reciting(all: Unit[], n: number, ids: string[], verse: boolean, say: Phrases): Draft[] {
  const line = all[n]!.text, before = all[n - 1]?.text ?? '', out: Draft[] = [], breath = stretches(all)[n]!;
  const one = (rung: number, hide: 'some' | 'most' | 'all') => out.push({ rung, prompt: n ? say.next : say.begin, answer: line, parts: [{ says: line.slice(0, 240), core: true, idea: ids[n]! }], why: '', body: { kind: 'recite', before, line, after: '', hide } });
  const many = (rung: number, from: number, prompt: string) => {
    const lines = all.slice(from, n + 1); if (lines.length < 2) return;
    const parts: Part[] = lines.map((l, k) => ({ says: l.text.slice(0, 240), core: true, idea: ids[from + k]! })), body: Body = { kind: 'recite', before: all[from - 1]?.text ?? '', line: lines.map((l) => l.text).join('\n'), after: '', hide: 'all' };
    out.push({ rung, prompt: prompt.replace('{n}', String(lines.length)), answer: body.line, parts, why: '', body });
  };
  one(1, 'some'); one(2, 'most'); one(3, 'all');
  const last = n === all.length - 1, ends = last || all[n + 1]!.part !== all[n]!.part;
  if (verse) { many(4, breath.from, breath.from ? say.more : say.first); if (last ? n < 60 : n === breath.to && n + 1 <= FAR && breath.from > 0) many(5, 0, last ? say.all : say.upto); }
  // At the very beginning there is nothing yet to say which sentence is meant.
  else {
    let from = n; while (from > 0 && !all[from - 1]!.stop && all[from - 1]!.part === all[n]!.part) from--; if (all[n]!.stop || ends) many(4, from, from ? say.sentence : say.first);
    let top = n; while (top > 0 && all[top - 1]!.part === all[n]!.part) top--; if (last && n < 60) many(5, 0, say.all); else if (ends && n - top < FAR && top < from) many(5, top, top ? say.paragraph : say.upto);
  }
  return out;
}

/** One idea a line, its questions with it. They can be learned as soon as they are there; what the words mean and what they look like follows. */
export async function byHeart(ctx: Ctx, work: Work<{ event?: number }>, topic: TopicRow, wish: string, exact: Exact): Promise<void> {
  let made = work.kept.lines as { all: Unit[]; verse: boolean; say: Phrases } | undefined;
  if (!made) {
    await work.say('Finding the lines');
    const text = exact.text.replace(/\r/g, ''), picked = exact.picked ?? (await pick(ctx, wish, [text])), rows = text.split('\n'), skip = new Set(picked.skip);
    // Told nonsense, take all of it: too much is easier to put right than a missing line.
    const from = Math.min(Math.max(1, picked.from), rows.length), to = picked.to >= from ? Math.min(picked.to, rows.length) : rows.length, given = rows.filter((l, i) => i + 1 >= from && i + 1 <= to && (!l.trim() || !skip.has(i + 1))).join('\n').trim(), words = trimmed(given, picked.begins, picked.ends), all = picked.verse ? units(words, true) : await breathe(ctx, words, picked.title);
    const bare = (s: string) => s.replace(/\s+/g, ''); if (!all.length || bare(all.map((u) => u.text).join('')) !== bare(words)) throw new Fault('model', 'The lines did not add up to the text.', 'Try again.');
    if (all.length > 400) throw new Fault('too_much', `That is ${all.length} lines, too many to begin on at once.`, 'Paste the part you want first.');
    made = { all, verse: picked.verse, say: Object.fromEntries(Object.entries(SAID).map(([k, v]) => { const given = picked.phrases[k as keyof Phrases]?.trim(); return [k, given && given.includes('{n}') === v.includes('{n}') ? given : v]; })) as Phrases };
    await ctx.db.prepare(`UPDATE topic SET kind='text', title=?, about=?, updated_at=? WHERE id=?`).bind((picked.title || exact.title || all[0]!.text).slice(0, 120), picked.about.slice(0, 300), Date.now(), topic.id).run();
    await work.keep({ lines: made });
  }
  const { all, verse, say } = made, parts = all.at(-1)!.part + 1, place = await Placer.in(ctx, topic, work.input.event);
  for (let n = place.ids.length; n < all.length; n++) {
    const id = newId('i'), ids = [...place.ids, id], { text, part } = all[n]!;
    await place.add({ title: `${say.line} ${n + 1}`, claim: text, text, kind: 'line', glyph: String(n + 1), section: parts > 1 ? roman(part + 1) : '', cite: exact.source ? { source: exact.source, quote: text, where: '' } : undefined },
      reciting(all, n, ids, verse, say).map((d, k) => insert(ctx.db, 'question', row(ctx, id, d, 'line', Date.now() + k))), id);
    if (n % 8 === 0) await work.say('Learning the lines', n + 1, all.length);
    if (n === 0) await openTopic(ctx, topic.id);
  }
  await openTopic(ctx, topic.id);
  await start(ctx, 'gloss', topic.id, {}, 1, 'Working out what it means');
}

const GLOSS = `Someone is learning a text by heart. You are given its numbered lines.
For each line:
- note: "" for most lines, in a familiar text for nearly all. Only where a line cannot be understood without help: it holds a word most adults have never met or would take in the wrong sense, or a name they could not place. Then that word and what it means here, in at most 12 words, such as “Bark: a small sailing ship.” One word only, the hardest. No note for a word that is merely old-fashioned, religious or formal, such as thou, yea, righteousness, covenant or proclaim. Never say who a pronoun means, never reword or sum up the line, never explain what is plain or was explained at an earlier line. Write in the language they asked in, or that of the text. ${AMERICAN}
- know: with a note, how many out of 100 grown-ups who read this language could already say what that word means in this line. Without one, 100.
- scene: one concrete, striking, literal picture of what the line says: a single free-standing subject, no text in it, and say which one part is red. Each line gets a clearly different subject.`;
const Gloss = z.object({ lines: z.array(z.object({ n: z.number().int(), note: z.string(), know: z.number(), scene: z.string() })) });
/** A note is a few words about one word that most people do not know. Anything longer is a lesson nobody asked for. */
const brief = (note: string, know: number) => { const s = note.trim(); return know < 60 && s.split(/\s+/).length <= 16 && s.length <= 140 ? s : ''; };
/** Pictures to hang the lines of a text on, and a note where a word in one needs it. The lines themselves are never touched. `again`: the lines whose notes are to be written again, with what each says now: it stays until the new one is here, and for good if somebody changed it since. */
export const gloss: Kind = {
  async run(ctx, { job, input, say, kept, keep }: Work<{ again?: Record<string, string>; /** The change this came with. Once that is undone there is nothing to do. */ change?: number }>) {
    const topic = await ctx.db.prepare('SELECT * FROM topic WHERE id=?').bind(job.topic).first<TopicRow>(), lines = (await ctx.db.prepare(`SELECT id, claim, text, scene FROM idea WHERE topic=? AND owner=? AND kind='line' AND deleted_at=0 ORDER BY position`).bind(job.topic, ctx.owner).all<{ id: string; claim: string; text: string; scene: string }>()).results; if (!topic) return;
    const wants = (l: { id: string; scene: string }) => (input.again ? l.id in input.again : !l.scene);
    await say('Working out what it means');
    for (let at = Number(kept.at ?? 0); at < Math.min(lines.length, 120); at += 40) {
      const some = lines.slice(at, at + 40); if (!some.some(wants)) continue;
      const made = await write(ctx, 'write', GLOSS, `${topic.title}. ${topic.about}\nThey asked: ${topic.wish.slice(0, 300)}\n\n${some.map((l, n) => `${n + 1}. ${l.claim}`).join('\n')}`, Gloss, { name: 'gloss' });
      await say('Working out what it means'); if (input.change && (await ctx.db.prepare('SELECT undone_at FROM event WHERE seq=?').bind(input.change).first<number>('undone_at'))) return;
      const changes = made.lines.flatMap((g) => { const l = some[g.n - 1]; return l && wants(l) ? [ctx.db.prepare(`UPDATE idea SET scene=CASE WHEN scene='' THEN ?1 ELSE scene END, text=CASE WHEN text=?5 THEN claim||CASE WHEN ?2='' THEN '' ELSE char(10)||char(10)||?2 END ELSE text END, updated_at=?3 WHERE id=?4`).bind(g.scene.trim(), brief(g.note, g.know), Date.now(), l.id, input.again?.[l.id] ?? l.claim)] : []; });
      if (changes.length) await ctx.db.batch(changes); await keep({ at: at + 40 });
    }
    await fillIn(ctx, topic.id);
  },
  async gaveUp() { /* the lines are all there; only new notes beside them are missing */ },
};

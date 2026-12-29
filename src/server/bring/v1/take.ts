/**
 * The first version's library, made into this one's. Nothing is worked out anew: every date, strength and answer comes as it was.
 *
 *   a topic                 is a topic, and a topic inside one is a section of it
 *   a card                  is an idea with one question, and a memory of its own
 *   the lines of a passage  are ideas in order, with every way of asking for a line
 *   a review                is an answer
 *   a Readwise highlight    is a highlight. It is an idea as well if it was ever studied or rewritten
 *   what was removed        stays removed
 */
import type { Diff, Part } from '../../../shared/types.ts';
import { INKS } from '../../../shared/ink.ts';
import { glyphsFor } from '../../db/glyph.ts';
import type { Unit } from '../../make/cut.ts';
import { reciting } from '../../make/heart.ts';
import { guessed } from '../anki/history.ts';
import { SAY } from '../cards.ts';
import { sameId } from '../file.ts';
import { STRIDE } from '../made.ts';
import { escape } from '../md.ts';
import { pair } from '../notes.ts';
import { clip } from '../plain.ts';
import { ARCHIVED, completion, type Cell, type Old, type Row } from './old.ts';
import { clean, type Table } from './put.ts';

export interface Topic { id: number; parent_id: number | null; title: string; summary: string; origin: string; position: number; created_at: number; deleted_at: number; pinned: number }
export interface Card {
  id: number; idea_id: number; prompt: string; answer: string; exact: number; text_title: string; line_no: number; source: string; created_by: string; created_at: number; due_at: number; stability: number; difficulty: number;
  reps: number; lapses: number; last_review: number; deleted_at: number; snoozed_until: number; direct_verdict: string; source_material_id: number | null;
}
interface Review { id: number; item_id: number; session_id: number; at: number; answer: string; verdict: 'right' | 'close' | 'missed'; reason: string; detail: string; judge: string; practice: number; graded_prompt: string; graded_expected: string; duration_ms: number | null; notes: string; actor: string | null }
interface Beside { id: number; item_id: number | null; idea_id: number | null; kind: string; title: string; url: string; body: string; created_at: number }
interface Passage { external_id: string | number; title?: string; author?: string; url?: string; text?: string; note?: string; kind?: string }

/** What one person had, and what it became. */
export interface Took { topics: number; sections: number; cards: number; ideas: number; kept: number; reviews: number; answers: number; removed: number; archived: number; waiting: number; sources: number; links: number; events: number; retries: number }
export type Give = (table: Table, columns: string[], rows: Cell[][]) => void;

const ms = (seconds: number) => seconds * 1000, OUTCOME = { right: 'right', close: 'close', missed: 'miss' } as const;
export const awayFrom = (c: Card) => c.snoozed_until >= ARCHIVED, dueOf = (c: Card) => ms(awayFrom(c) ? c.due_at : Math.max(c.due_at, c.snoozed_until));
const author = (by: string) => (by === 'learner' || by === 'readwise' ? 'you' : by);
const parse = <T>(s: string, or: T): T => { try { return JSON.parse(s) as T; } catch { return or; } };

/** `used`: which of their topics has an origin already, when they have learned from the same book in the new version. */
export async function take(old: Old, owner: number, tz: string, give: Give, used: ReadonlyMap<string, string> = new Map()): Promise<Took> {
  const all = <T>(sql: string) => old.all<T>(sql, owner), id = (kind: Parameters<typeof sameId>[0], what: string | number) => sameId(kind, owner, `v1 ${what}`), n: Took = { topics: 0, sections: 0, cards: 0, ideas: 0, kept: 0, reviews: 0, answers: 0, removed: 0, archived: 0, waiting: 0, sources: 0, links: 0, events: 0, retries: 0 };
  const topics = all<Topic>('SELECT * FROM ideas WHERE user_id=? ORDER BY position, id'), cards = all<Card>('SELECT * FROM items WHERE user_id=? ORDER BY id'), paused = new Set(all<{ idea_id: number }>('SELECT idea_id FROM paused_topics WHERE user_id=?').map((p) => p.idea_id));
  // In the order they were taken in: an agent may say it asked yesterday what it sends today.
  const reviews = Map.groupBy(all<Review>(`SELECT r.*, (SELECT h.actor FROM interactions h WHERE h.review_id=r.id AND h.actor GLOB 'agent:*' LIMIT 1) actor FROM reviews r LEFT JOIN review_commits c ON c.review_id=r.id WHERE r.user_id=? ORDER BY COALESCE(c.sequence,0), r.at, r.id`), (r) => r.item_id);
  const beside = all<Beside>('SELECT * FROM learning_resources WHERE user_id=? ORDER BY id'), notesOf = Map.groupBy(beside, (b) => b.item_id), kept = new Map(beside.map((b) => [b.id, b])), tags = Map.groupBy(all<{ item_id: number; tag: string }>('SELECT item_id, tag FROM item_tags WHERE user_id=?'), (t) => t.item_id), raws = new Map(all<Row>('SELECT * FROM items WHERE user_id=?').map((r) => [r.id as number, r]));
  const byId = new Map(topics.map((t) => [t.id, t])), inside = Map.groupBy(cards, (c) => c.idea_id), makers = new Map(all<{ idea_id: number; actor: string }>(`SELECT idea_id, actor FROM interactions WHERE user_id=? AND kind='topic_created' AND idea_id IS NOT NULL`).map((h) => [h.idea_id, h.actor]));
  n.cards = cards.length; n.reviews = [...reviews.values()].reduce((k, r) => k + r.length, 0);

  const rows = new Map<Table, { columns: string[]; rows: Cell[][] }>(), put = (table: Table, row: Record<string, Cell | boolean | undefined>) => { let t = rows.get(table); if (!t) rows.set(table, (t = { columns: Object.keys(row), rows: [] })); t.rows.push(t.columns.map((c) => clean(row[c]))); };

  // ── Where each topic goes ─────────────────────────────────────────────────
  // One that was paused inside a topic that was not goes on being left alone, so it stands on its own.
  const whole = (t: Topic) => t.parent_id === null || !byId.has(t.parent_id) || (paused.has(t.id) && !paused.has(t.parent_id)), above = (t: Topic) => (whole(t) ? t : byId.get(t.parent_id!)!);
  const tops = topics.filter(whole).sort((a, b) => b.pinned - a.pinned || a.id - b.id), place = new Map<number, { topic: string; title: string; section: string; order: number; gone: number }>(), ties = Map.groupBy([...all<{ a: number; b: number }>('SELECT a_id a, b_id b FROM idea_links WHERE user_id=?'), ...all<{ a: number; b: number }>('SELECT from_concept_id a, to_concept_id b FROM concept_edges WHERE user_id=? AND live=1')].flatMap(({ a, b }) => [[a, b], [b, a]] as const), ([a]) => a);
  const number = (t: Topic, topic: string, section: string) => put('v1_number', { kind: 'topic', n: t.id, owner, id: topic, section, pinned: t.pinned, near: JSON.stringify([...new Set((ties.get(t.id) ?? []).map(([, b]) => b))]), until: 0, was: 0 });
  // A highlight the live version turned into a card by itself, which nobody studied or touched, is only a highlight.
  const passage = (c: Card) => (c.created_by === 'readwise' ? parse<Passage>(c.source, { external_id: c.id }) : null), untouched = (c: Card) => { const p = passage(c); if (!p || c.reps || reviews.has(c.id)) return false; const was = completion(p.text ?? ''); return c.prompt === was.prompt && c.answer === was.answer; };
  const studied = new Map(cards.map((c) => [c.id, !untouched(c)]));

  let busy = tops.filter((t) => !t.deleted_at && !paused.has(t.id) && topics.some((k) => above(k) === t && (inside.get(k.id) ?? []).some((c) => c.reps && !c.deleted_at))).length;
  for (const [at, t] of tops.entries()) {
    const kids = topics.filter((k) => k !== t && !whole(k) && above(k) === t), topic = await id('t', t.id), names = new Set<string>(), parts = [t, ...kids], theirs = parts.flatMap((p) => inside.get(p.id) ?? []);
    const outer = t.parent_id !== null && byId.get(t.parent_id), topicTitle = clip(outer ? `${outer.title}: ${t.title}` : t.title, 120) || 'Untitled';
    for (const [order, p] of parts.entries()) { let section = p === t ? '' : clip(p.title, 118) || 'Part'; for (let k = 2; section && names.has(section); k++) section = `${clip(p.title, 114)} ${k}`; names.add(section); place.set(p.id, { topic, title: topicTitle, section, order, gone: p.deleted_at || t.deleted_at }); }
    // A book nobody had begun has nothing in it but highlights, and those are kept as a book.
    if (t.origin.startsWith('readwise:') && theirs.length && !theirs.some((c) => studied.get(c.id))) { for (const p of parts) { place.delete(p.id); number(p, t.origin, ''); } continue; }
    const live = theirs.filter((c) => !c.deleted_at && studied.get(c.id)), verse = live.length > 1 && live.every((c) => c.line_no > 0 && c.text_title && c.exact) && new Set(live.map((c) => c.text_title)).size === 1, starter = t.origin.startsWith('starter:');
    if (verse) for (const p of parts) place.get(p.id)!.section = '';
    // What they were learning goes on. What they had never begun waits its turn, unless there is hardly anything else.
    const begun = live.some((c) => c.reps), state = paused.has(t.id) ? 'paused' : begun || (live.length > 0 && !t.deleted_at && busy < 2 && busy++ >= 0) ? 'learning' : 'queued', origin = t.origin.startsWith('readwise:') && (used.get(t.origin) ?? topic) === topic ? t.origin : `v1:${t.id}`;
    put('topic', { id: topic, owner, title: topicTitle, about: t.origin.startsWith('readwise:') && t.summary ? `By ${t.summary}` : t.summary, kind: verse ? 'text' : 'subject', state, position: at + 1, ink: INKS[at % INKS.length]!,
      origin, made_by: starter ? 'scry' : author(makers.get(t.id) ?? 'learner'), created_at: ms(t.created_at), updated_at: ms(t.created_at), deleted_at: ms(t.deleted_at || (outer ? outer.deleted_at : 0)) });
    n.topics++; n.sections += kids.length; for (const p of parts) number(p, topic, place.get(p.id)!.section);
  }

  // ── Books, articles, and wherever else a card says it is from ─────────────
  const books = new Map<string, { row: Record<string, Cell>; said: string[] }>(), mention = async (origin: string, row: () => Record<string, Cell>) => { const sid = await sameId('s', owner, origin); if (!books.has(sid)) books.set(sid, { row: { id: sid, owner, topic: null, kind: 'text', title: '', author: '', url: '', text: '', note: '', origin, added_at: 0, deleted_at: 0, ...row() }, said: [] }); return sid; };
  for (const c of cards) {
    const p = passage(c), t = byId.get(c.idea_id)!, words = p?.text?.trim() ?? ''; if (!p) continue;
    const sid = await mention(t.origin || `readwise:v1-${t.id}`, () => ({ kind: p.kind === 'article' ? 'web' : 'highlight', title: clip(p.title || t.title, 300), author: clip(p.author ?? '', 200), url: web(p.url), note: p.kind === 'article' ? p.note ?? '' : '', added_at: ms(c.created_at), deleted_at: ms(t.deleted_at) })), book = books.get(sid)!;
    if (!studied.get(c.id)) { n.kept++; if (c.deleted_at) n.removed++; put('v1_number', { kind: 'card', n: c.id, owner, id: `readwise:${p.external_id}`, section: '', pinned: 0, near: '[]', until: 0, was: 0 }); }
    if (c.deleted_at && !t.deleted_at) continue;                                                // taken out on purpose
    if (words) book.said.push(words); if (p.kind !== 'article' && words) { put('highlight', { owner, key: `readwise:${p.external_id}`, source: sid, text: words.slice(0, 8000), note: (p.note ?? '').slice(0, 4000), place: Number(p.external_id) || c.id, at: ms(c.created_at), used_at: studied.get(c.id) ? ms(c.created_at) : 0 }); }
  }

  // ── Cards ─────────────────────────────────────────────────────────────────
  const texts = Map.groupBy(cards.filter((c) => c.line_no > 0 && c.text_title && c.exact), (c) => `${c.idea_id} ${c.text_title}`), ideaOf = new Map<number, string>(), questionOf = new Map<number, string>();
  for (const c of cards) if (studied.get(c.id)) ideaOf.set(c.id, await id('i', c.id));
  const converted: { at: number; c: Card; idea: string; where: { topic: string; title: string; section: string; order: number; gone: number }; mine: Beside[]; asked: Review[]; m: Made }[] = [];
  for (const [at, c] of cards.entries()) {
    const idea = ideaOf.get(c.id), where = place.get(c.idea_id); if (!idea || !where) continue;
    const mine = notesOf.get(c.id) ?? [], notes = mine.filter((b) => b.body && !b.url), aid = notes.map((b) => (b.title === 'Remember it' ? b.body : `${b.title}\n${b.body}`)).join('\n\n'), asked = reviews.get(c.id) ?? [];
    const text = texts.get(`${c.idea_id} ${c.text_title}`), m = c.line_no > 0 && c.exact && text ? await line(c, text, ideaOf, aid) : passage(c) ? quoted(c, passage(c)!, aid, where.title) : written(c, aid, where.title);
    converted.push({ at, c, idea, where, mine, asked, m });
  }
  // Pick glyphs across each whole topic so a shared prompt prefix ("NATO alphabet: A..Z") never leaves every card with the same letter.
  for (const group of Map.groupBy(converted.filter((x) => x.m.kind !== 'line'), (x) => x.where.topic).values()) {
    const glyphs = glyphsFor(group.map((x) => ({ kind: x.m.kind, title: x.m.title, claim: x.m.claim })), group[0]!.where.title);
    group.forEach((x, k) => { x.m.glyph = glyphs[k]!; });
  }
  for (const { at, c, idea, where, mine, asked, m } of converted) {
    const first = asked.find((r) => !r.practice), by = c.source.startsWith('starter · ') ? 'scry' : author(c.created_by), gone = c.deleted_at || where.gone, off = !c.reps && !awayFrom(c) && ms(c.snoozed_until) > Date.now();      // a new one they put off for now goes last
    const last = asked.findLast((r) => !r.practice);
    put('idea', { id: idea, owner, topic: where.topic, title: m.title, claim: m.claim, why: '', text: m.text, kind: m.kind, glyph: m.glyph, auto_glyph: Number(m.kind !== 'line'), section: where.section, position: (where.order + (off ? 10_000 : 0)) * STRIDE + (c.line_no || at), taught_at: c.reps ? ms(first?.at ?? c.last_review) : 0, made_by: by, origin: `v1:${c.id}`, created_at: ms(c.created_at), updated_at: ms(c.created_at), archived_at: awayFrom(c) ? ms(c.created_at) : 0, deleted_at: ms(gone) });
    for (const [k, q] of m.questions.entries()) {
      const qid = await id('q', `${c.id} ${k}`), main = k === m.main; if (main) questionOf.set(c.id, qid);
      put('question', { id: qid, owner, idea, kind: q.body.kind, rung: q.rung, prompt: q.prompt, body: JSON.stringify(q.body), answer: q.answer, parts: JSON.stringify(q.parts), why: q.why, asked: main ? asked.length : 0, asked_at: main && last ? ms(last.at) : 0, made_by: by, origin: `v1:${c.id}`, created_at: ms(c.created_at) + k, updated_at: ms(c.created_at) });
    }
    put('original', { idea, owner, raw: JSON.stringify({ card: raws.get(c.id), tags: (tags.get(c.id) ?? []).map((t) => t.tag), beside: mine.map(({ id, kind, title, url, body }) => ({ id, kind, title, url, body })) }) });
    put('v1_number', { kind: 'card', n: c.id, owner, id: idea, section: '', pinned: 0, near: '[]', until: awayFrom(c) ? 0 : c.snoozed_until, was: c.reps ? ms(c.due_at) : 0 });
    if (c.reps) put('memory', { idea, owner, ...memory(c, asked) }); n.ideas++; if (gone) n.removed++; else if (awayFrom(c)) n.archived++; else if (off) n.waiting++;

    // Where it is from, and what was kept beside it.
    const from = passage(c); if (from) { const sid = await sameId('s', owner, byId.get(c.idea_id)!.origin || `readwise:v1-${c.idea_id}`); if (from.text) put('cite', { idea, source: sid, quote: from.text.trim(), place: '' }); }
    else if (c.source && !c.source.startsWith('starter · ')) put('cite', { idea, source: await mention(`v1:from:${await id('s', c.source)}`, () => ({ ...named(c.source), added_at: ms(c.created_at) })), quote: '', place: '' });
    const shown = kept.get(c.source_material_id ?? 0);
    for (const b of [...mine.filter((b) => b.url), ...(shown && !mine.includes(shown) ? [shown] : [])]) put('cite', { idea, source: await mention(`v1:beside:${b.id}`, () => material(b)), quote: '', place: '' });

    // ── What was answered ───────────────────────────────────────────────────
    for (const [k, r] of asked.entries()) {
      const answer = await id('a', r.id), detail = parse<{ ops?: { kind: string; word: string; fix?: string }[]; followup?: string }>(r.detail, {}), outcome = OUTCOME[r.verdict], exact = r.judge === 'exact', diff = detail.ops?.flatMap((o): Diff[] => (o.kind === 'wrong' ? [{ text: o.word, is: 'extra' }, ...(o.fix ? [{ text: o.fix, is: 'missing' as const }] : [])] : [{ text: o.word, is: o.kind as Diff['is'] }]));
      const note = [r.reason, detail.followup, r.notes !== r.reason ? r.notes : ''].filter(Boolean).join(' ');
      put('answer', { id: answer, owner, idea, question: questionOf.get(c.id)!, asked: JSON.stringify({ prompt: r.graded_prompt || c.prompt, answer: r.graded_expected || c.answer }), at: ms(r.at) + Math.min(k, 999), reply: JSON.stringify({ text: r.answer, how: 'typed' }), outcome, judged: JSON.stringify({ outcome, parts: [], note, ...(diff?.length ? { diff } : {}), by: exact ? 'exact' : 'model', ...(exact ? {} : { model: r.judge }), sure: true, ms: 0 }), counts: r.practice ? 0 : 1, took: r.duration_ms ?? 0, via: r.actor ?? (r.session_id ? 'app' : 'agent:key'), key: `v1:${r.id}`, tz: tz === 'UTC' ? '' : tz });
      put('v1_number', { kind: 'review', n: r.id, owner, id: answer, section: '', pinned: 0, near: '[]', until: 0, was: 0 }); n.answers++;
    }
  }

  // ── The rest ──────────────────────────────────────────────────────────────
  for (const b of beside.filter((b) => b.idea_id !== null)) { const w = place.get(b.idea_id!); if (w) books.get(await mention(`v1:beside:${b.id}`, () => material(b)))!.row.topic = w.topic; }
  for (const { row, said } of books.values()) { put('source', { ...row, text: row.text || said.join('\n\n').slice(0, 1_000_000) }); n.sources++; }
  for (const b of all<{ a: number; b: number; at: number }>('SELECT parent_item_id a, bridge_item_id b, created_at at FROM item_bridges WHERE user_id=? AND ended_at=0')) { const [x, y] = [ideaOf.get(b.a), ideaOf.get(b.b)]; if (x && y && x !== y) { put('link', { owner, a: x, b: y, how: 'needs', made_by: 'scry', created_at: ms(b.at) }); n.links++; } }
  for (const h of all<Row>('SELECT sequence, at, actor, kind, idea_id, item_id, review_id, session_id, effect, duration_ms, timing, backfilled FROM interactions WHERE user_id=? ORDER BY sequence')) { put('v1_event', { owner, seq: h.sequence!, body: JSON.stringify(h) }); n.events++; }
  for (const r of all<{ retry_key: string; review_id: number; fingerprint: string; schedule: string; item_id: number }>('SELECT a.*, r.item_id FROM agent_review_receipts a JOIN reviews r ON r.id=a.review_id WHERE a.user_id=?')) if (ideaOf.has(r.item_id)) { put('v1_retry', { owner, key: r.retry_key, answer: await id('a', r.review_id), mark: r.fingerprint, schedule: r.schedule }); n.retries++; }

  for (const table of ['topic', 'source', 'idea', 'question', 'memory', 'answer', 'cite', 'link', 'original', 'highlight', 'v1_number', 'v1_event', 'v1_retry'] as const) { const t = rows.get(table); if (t) give(table, t.columns, t.rows); }
  return n;
}

/** Something kept beside a card or a topic: a link with a few words, or a few words. */
const material = (b: Beside): Record<string, Cell> => ({ kind: b.url ? (b.kind === 'video' ? 'video' : 'web') : 'text', title: clip(b.title, 300), url: web(b.url), note: b.url ? b.body : '', text: b.url ? '' : b.body, added_at: ms(b.created_at) });
export const web = (url = '') => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; } };
/** What an agent said a card was from: an address, or a few words. */
export const named = (source: string): Record<string, Cell> => (web(source) ? { kind: 'web', title: new URL(source).hostname.replace(/^www\./, ''), url: web(source) } : { kind: 'text', title: clip(source, 300) });

// ── One card, as an idea ──────────────────────────────────────────────────────

type Made = Pick<ReturnType<typeof pair>, 'title' | 'claim' | 'text' | 'kind' | 'glyph'> & { questions: Pick<ReturnType<typeof pair>['questions'][number], 'rung' | 'prompt' | 'body' | 'answer' | 'parts' | 'why'>[]; /** The one that asks as it was asked before. */ main: number };
const html = (s: string) => escape(s).replace(/\n/g, '<br>'), core = (answer: string): Part[] => [{ says: clip(answer, 240), core: true }];
const why = (note: string) => (note.length <= 240 ? note : '');

/** The words are exactly the ones they had. Only what is shown around them is worked out: a title, a claim, a letter. */
export function written(c: Pick<Card, 'prompt' | 'answer' | 'exact'>, note: string, topic = ''): Made {
  const p = pair(html(c.prompt), html(c.answer), html(note), '', false, undefined, topic), q = p.questions[0], parts = q?.parts.length ? q.parts : core(c.answer);
  return { title: p.title || clip(c.prompt, 80), claim: p.claim || clip(c.answer, 400), text: p.text, kind: p.kind, glyph: p.glyph, main: 0, questions: [c.exact ? { rung: 3, prompt: c.prompt, body: { kind: 'recite', before: '', line: c.answer, after: '', hide: 'all' }, answer: c.answer, parts: core(c.answer), why: why(note) } : { rung: 3, prompt: c.prompt, body: { kind: 'recall', accept: q?.body.kind === 'recall' ? q.body.accept : [], long: c.answer.length > 80 || parts.length > 2 }, answer: c.answer, parts, why: why(note) }] };
}
/** A passage from something they read. Known by its own words, not by “Complete the passage”. */
function quoted(c: Card, p: Passage, note: string, topic = ''): Made {
  const text = p.text?.trim() || c.answer, was = completion(p.text ?? ''), same = c.prompt === was.prompt && c.answer === was.answer, w = written(c, note, topic); if (!same) return w;
  return { ...w, title: clip(text, 80), claim: clip(text, 400), text: [text, p.note, note].filter(Boolean).join('\n\n'), kind: 'fact', questions: [{ ...w.questions[0]!, prompt: 'How does it go on?', body: { kind: 'recite', before: was.lead, line: c.answer, after: '', hide: 'all' } }] };
}
/** A line of something learned by heart. If every line is still there, it can be asked for in every way a text can. */
async function line(c: Card, text: Card[], ids: Map<number, string>, note: string): Promise<Made> {
  const all = text.toSorted((a, b) => a.line_no - b.line_no), whole = all.every((x, i) => x.line_no === i + 1 && !x.deleted_at && !awayFrom(x)), n = all.indexOf(c), units = (list: Card[]): Unit[] => list.map((x) => ({ text: x.answer, part: 0, stop: /[.!?]["”’')»]*$/.test(x.answer) }));
  const near = whole ? all : [...(all[n - 1]?.line_no === c.line_no - 1 ? [all[n - 1]!] : []), c], at = near.indexOf(c), asked = reciting(units(near), at, near.map((x) => ids.get(x.id)!), true, at || c.line_no === 1 ? SAY : { ...SAY, begin: c.prompt }).filter((q) => whole || q.rung <= 3);
  return { title: `${SAY.line} ${c.line_no}`, claim: c.answer, text: [c.answer, note].filter(Boolean).join('\n\n'), kind: 'line', glyph: String(c.line_no), questions: asked, main: Math.max(0, asked.findIndex((q) => q.rung === 3)) };
}

// ── One schedule, as a memory ─────────────────────────────────────────────────

/** As strong as the first version said, and due at the very second it said. Our own model takes over from the next answer. */
function memory(c: Card, asked: Review[]): Record<string, Cell> {
  const scored = asked.filter((r) => !r.practice), missed = (scored.at(-1)?.verdict ?? c.direct_verdict) === 'missed', run = scored.length - 1 - scored.findLastIndex((r) => r.verdict !== 'missed'), was = scored.length ? scored.slice(1).some((r) => r.verdict !== 'missed') : c.reps - c.lapses > 1;
  const h = guessed({ s: Math.max(0.1, c.stability), days: c.stability, d: c.difficulty, ease: 0, reps: c.reps, lapses: c.lapses }, ms(c.last_review), 0.9), solid = !missed && was;
  return { s: h.s, f: h.f, d: h.d, state: was ? 2 : 1, step: missed ? 1 : 0, at: ms(c.last_review), due: dueOf(c), reps: c.reps, lapses: c.lapses, misses: missed ? Math.max(1, run) : 0, solid: solid ? 1 : 0, rung: missed ? Math.max(1, h.rung - 1) : h.rung };
}

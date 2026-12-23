/** Studying through the first version's API: one card waiting at a time, an answer judged, or a grade that an agent gives itself. */
import { DAY, dayOf, dayStart, nextDay } from '../../../shared/memory.ts';
import type { Diff, Judgement, Outcome, Question } from '../../../shared/types.ts';
import { insert } from '../../db/changes.ts';
import { question as questionOf, type QuestionRow } from '../../db/rows.ts';
import { Fault, json, newId, type Ctx } from '../../env.ts';
import { judge } from '../../judge/index.ts';
import { give } from '../../learn/answers.ts';
import { settle, verdicts, type Said } from '../../learn/log.ts';
import type { Held } from '../../learn/schedule.ts';
import { cardOf, cards, DUE, iso, LABEL, lasts, LIVE, numbered, reviewNumbers, schedule, type Card, type Spot } from './cards.ts';

/** What a request is refused with. */
export class Refusal extends Error { constructor(readonly status: 400 | 401 | 402 | 403 | 404 | 409 | 422 | 429 | 503, message: string, readonly more: Record<string, unknown> = {}) { super(message); } }
export const missing = () => new Refusal(404, "That isn't in your library.");
export const conflict = () => new Refusal(409, 'That card has changed. Check which card is waiting before trying again.');

const within = (s: Spot | null, at: number): [string, unknown[]] => (!s ? ['', []] : s.section ? [` AND i.topic=?${at} AND i.section=?${at + 1}`, [s.topic, s.section]] : [` AND i.topic=?${at}`, [s.topic]]);
/** New ones a day, and how many may be on the go at once before the next one, as it always was there. */
const NEW = 10, GOING = 15, SCOPED = 7, WEEK = 7 * DAY;

// ── What is waiting ──────────────────────────────────────────────────────────

export interface Today { waiting: Card[]; answered: number; library: number; due: number; next: number; end: number }
/** Pinned topics first, then what has waited longest for how well it is known, then a few new ones in their order. */
export async function today(ctx: Ctx, scope: Spot | null = null): Promise<Today> {
  await numbered(ctx); const { db, owner, now } = ctx, start = dayStart(now, ctx.tz), end = nextDay(now, ctx.tz), [and, values] = within(scope, 3), OPEN = 'i.archived_at=0 AND t.archived_at=0';
  const [due, [met, going, done, count]] = await Promise.all([
    cards(ctx, `AND ${OPEN} AND t.state='learning' AND m.reps>0 AND m.due<?2${and}`, [end, ...values], `pinned DESC, 1.0*(${now}-m.at)/MAX(1,m.due-m.at) DESC, v.n`),
    db.batch<Record<string, number>>([
      db.prepare('SELECT COUNT(*) n FROM idea WHERE owner=? AND taught_at>=? AND deleted_at=0').bind(owner, start),
      db.prepare(`SELECT COUNT(*) n ${LIVE} AND ${OPEN} AND t.state='learning' AND m.reps>0 AND (m.misses>0 OR m.due-m.at<?2)${and}`).bind(owner, WEEK, ...values),
      db.prepare(`SELECT COUNT(DISTINCT a.idea) n FROM answer a JOIN idea i ON i.id=a.idea WHERE a.owner=?1 AND a.at>=?2 AND a.void=0${and}`).bind(owner, start, ...values),
      db.prepare(`SELECT COUNT(*) library, COALESCE(SUM(i.archived_at=0 AND ${DUE}<?2),0) due, MIN(CASE WHEN i.archived_at=0 THEN ${DUE} END) next ${LIVE}`).bind(owner, end),
    ]).then((all) => all.map((r) => r.results[0]!)),
  ]);
  const room = Math.max(0, Math.min(NEW - met!.n!, (scope ? SCOPED : GOING) - going!.n!)), news = room ? await cards(ctx, `AND ${OPEN} AND t.state IN ('learning','queued') AND COALESCE(m.reps,0)=0 AND v.until*1000<=?2${and}`, [now, ...values], `pinned DESC, t.state, t.position, i.position, v.n`, room) : [];
  return { waiting: [...due, ...news], answered: done!.n!, library: count!.library!, due: count!.due!, next: (count!.next ?? 0) > now ? count!.next! : 0, end };
}
export function state(t: Today, ctx: Ctx, focus = 0) {
  const { waiting, answered } = t, [c] = waiting, current = c ? { id: c.n, question: c.prompt, position: answered + 1, idea_id: c.topic_n, deck_id: c.deck_n, exact: c.exact, new: !c.reps, idea: c.section || c.deck, pinned: !!c.pinned, misses: c.missed, deck: (c.section || c.deck).toLowerCase().includes(c.answer.toLowerCase()) ? '' : c.section || c.deck } : null;
  return {
    library: t.library, due_today: t.due, next_due_at: iso(t.next), current, session: c ? { id: dayOf(ctx.now, ctx.tz), total: answered + waiting.length, reviewed: answered, remaining: waiting.length, done: false, focused_idea_id: focus } : null,
    queue: waiting.map((x, n) => (n ? { id: x.n, hidden: true, position: answered + n + 1 } : current)), ...(c ? {} : { message: t.library ? 'Nothing else is due today.' : 'Add your first card to start studying.' }),
  };
}

// ── One answer ───────────────────────────────────────────────────────────────

/** One answer, as it is kept. */
export interface Stored { id: string; idea: string; at: number; asked: string; reply: string; outcome: Outcome; judged: string; counts: number; took: number; via: string; expected: number | null }
const of = (ctx: Ctx, where: string, value: string) => ctx.db.prepare(`SELECT * FROM answer WHERE owner=? AND ${where}=? AND void=0 ORDER BY at DESC LIMIT 1`).bind(ctx.owner, value).first<Stored>();
const opsOf = (diff?: Diff[]) => (diff ?? []).map((d) => ({ kind: d.is, word: d.text }));
export function review(a: Stored, n: number, item: number) {
  const j = json<Judgement>(a.judged, { outcome: a.outcome, parts: [], note: '', by: 'exact', sure: true, ms: 0 }), exact = j.by === 'exact';
  return { id: n, item_id: item, at: iso(a.at), answer: json<{ text?: string }>(a.reply, {}).text ?? '', reason: j.note || { right: 'That is it.', close: 'Nearly.', miss: 'Not this time.' }[a.outcome], verdict: LABEL[a.outcome], via: a.via.startsWith('agent:') ? 'spoken' : 'typed', practice: !a.counts, judged_by: exact ? 'exact' : 'model', ...(exact ? {} : { model: j.model ?? '' }), explainable: false };
}
async function detail(ctx: Ctx, a: Stored, c: Card, end: number) {
  const n = (await reviewNumbers(ctx, [a.id])).get(a.id)!, asked = json<Partial<Question>>(a.asked, {}), j = json<Partial<Judgement>>(a.judged, {});
  return { review: review(a, n, c.n), expected: asked.answer || c.answer, question: asked.body?.kind === 'recite' ? c.prompt : asked.prompt || c.prompt, schedule: schedule(c, end), ...(j.by === 'exact' ? { diff: opsOf(j.diff) } : {}), implicitCredits: [] };
}
export async function reviewed(ctx: Ctx, n: number) {
  const id = await ctx.db.prepare(`SELECT id FROM v1_number WHERE kind='review' AND n=? AND owner=?`).bind(n, ctx.owner).first<string>('id'), a = id ? await of(ctx, 'id', id) : null; if (!a) throw missing();
  const [c] = await cards(ctx, 'AND i.id=?2', [a.idea]); if (!c) throw missing(); return { a, c, body: await detail(ctx, a, c, nextDay(ctx.now, ctx.tz)) };
}

const asked = async (ctx: Ctx, c: Card): Promise<Question> => {
  const row = c.question ? await ctx.db.prepare('SELECT * FROM question WHERE id=? AND owner=?').bind(c.question, ctx.owner).first<QuestionRow>() : null; if (row) return questionOf(row);
  // Something with nothing to ask about it yet: its name is the question, and what it says is the answer.
  return { id: c.id, idea: c.id, prompt: c.prompt, answer: c.answer, parts: [{ says: c.answer, core: true }], why: '', rung: 3, body: { kind: 'recall', accept: [], long: c.answer.length > 80 }, media: null, state: 'ready' } as unknown as Question;
};
/** Whoever sent it sees it judged, and what comes next. Sent twice, it is one answer. */
export async function answered(ctx: Ctx, n: number, text: string, file: { mime: string; data: string } | undefined, practice: boolean) {
  const c = await cardOf(ctx, n), end = nextDay(ctx.now, ctx.tz), start = dayStart(ctx.now, ctx.tz); if (!c) throw missing();
  const last = await of(ctx, 'idea', c.id), done = !!last && last.at >= start, ready = !c.archived_at && c.state !== 'paused' && (c.reps ? c.due < end && !(done && c.at >= start) : c.until * 1000 <= ctx.now);
  if (file && c.exact) throw new Refusal(422, 'Type word-for-word answers.'); if (file && !file.mime.startsWith('image/')) throw new Refusal(422, 'Send a picture, or type the answer.');
  if (practice ? !c.exact || !done : !ready && !done) throw conflict();
  const again = !practice && !ready; let id = last?.id ?? ''; if (!practice && !again) await begun(ctx, [c]);
  if (practice) id = await tried(ctx, c, text); else if (!again) id = (await give(ctx, { question: c.question ?? '', reply: { text, how: 'typed', ...(file ? { drawing: `data:${file.mime};base64,${file.data}` } : {}) }, already: false, help: 0, took: 0, because: 'due', via: 'app' }).catch(refused)).id;
  const [a, now, day] = await Promise.all([of(ctx, 'id', id), cardOf(ctx, n), today(ctx)]); if (!a || !now) throw missing();
  const body = await detail(ctx, a, now, end), s = state(day, ctx);
  return { status: again ? 200 : 201, body: { ...body, note: '', pinned: !!now.pinned, misses: now.missed, already_reviewed: again, next: s.current, due_today: s.due_today, session: s.session ?? { id: dayOf(ctx.now, ctx.tz), total: day.answered, reviewed: day.answered, remaining: 0, done: true, focused_idea_id: 0 }, ...(now.exact ? { again: { item_id: n, review_id: body.review.id } } : {}) } } as const;
}
/** A topic that waited its turn has begun once something in it is answered, so that Scry goes on asking about it. */
const begun = (ctx: Ctx, list: Card[]) => ctx.db.prepare(`UPDATE topic SET state='learning' WHERE owner=? AND state='queued' AND id IN (SELECT value FROM json_each(?))`).bind(ctx.owner, JSON.stringify(list.map((c) => c.topic))).run();
const refused = (e: unknown): never => { if (e instanceof Fault && e.code === 'plan') throw new Refusal(402, 'Not enough allowance to check this answer. Nothing has been graded.'); if (e instanceof Fault && (e.code === 'model' || e.code === 'busy')) throw Object.assign(new Refusal(503, 'Answer checking is unavailable. Your schedule hasn’t changed. Keep your answer and try again later.'), { cause: e }); if (e instanceof Fault && e.code === 'not_found') throw conflict(); throw e; };
/** One more try at a text they just gave. It is kept, and moves nothing. */
async function tried(ctx: Ctx, c: Card, text: string): Promise<string> {
  const q = await asked(ctx, c), judged = await judge(ctx, q, { text, how: 'typed' }), id = newId('a');
  await insert(ctx.db, 'answer', { id, owner: ctx.owner, idea: c.id, question: q.id, asked: JSON.stringify(q), at: ctx.now, tz: ctx.tz, reply: JSON.stringify({ text, how: 'typed' }), outcome: judged.outcome, judged: JSON.stringify(judged), counts: 0, help: 0, already: 0, because: 'practice', took: 0, via: ctx.actor.startsWith('agent:') ? ctx.actor : 'app', key: null }).run(); return id;
}

// ── Many at a time, for an agent that speaks ─────────────────────────────────

export async function batch(ctx: Ctx, scope: Spot | null, limit: number, exclude: number[]) {
  const began = Date.now(), t = await today(ctx, scope), left = t.waiting.filter((c) => !exclude.includes(c.n)), list = left.slice(0, Math.min(limit, 25)), more = left.length > list.length;
  const cursor = more ? btoa(JSON.stringify([...new Set([...exclude, ...list.map((c) => c.n)])])).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_') : '';
  return {
    cards: list.map((c) => ({ id: c.n, ref: `scry#${c.n}`, question: c.prompt, answer: c.answer, exact: c.exact, idea: c.section || c.deck, idea_id: c.topic_n, deck_id: c.deck_n, idea_summary: c.about, source: c.old ?? c.origin ?? '', created_by: c.made_by.startsWith('agent:') ? c.made_by : 'learner', created_at: iso(c.created_at), schedule: schedule(c, t.end), voice: { spoken_prompt: c.prompt, spoken_answer: c.answer, bridge_cue: '' } })),
    total_due: left.length, batch_size: list.length, has_more: more, prefetch: { has_more: more, cursor, recommended_refill_at: more ? Math.min(list.length, 2) : 0 }, latency_ms: Date.now() - began, server_time: iso(ctx.now),
  };
}

export interface Graded { card: number; outcome: Outcome; said?: string; notes: string; took?: number; at?: number; keys: string[]; scope: number }
/** The very fingerprint the first version kept, so an answer sent before the change and again after it is still one answer. */
export async function markOf(g: Graded): Promise<string> {
  const raw = JSON.stringify({ Scope: g.scope, ItemID: g.card, Verdict: g.outcome === 'miss' ? 'missed' : g.outcome, ReviewedAt: g.at ? iso(g.at) : '0001-01-01T00:00:00Z', Response: g.said ?? null, Notes: g.notes, DurationMS: g.took ?? null }).replace(/[<>&\u2028\u2029]/g, (x) => '\\u' + x.charCodeAt(0).toString(16).padStart(4, '0'));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))), (x) => x.toString(16).padStart(2, '0')).join('');
}
interface Saved { Stability: number; Difficulty: number; Reps: number; Lapses: number; Last: string; Due: string }

/** Grades from an agent that asked and listened itself. All are looked at before any is written. */
export async function graded(ctx: Ctx, all: Graded[], scope: Spot | null) {
  const { db, owner, now } = ctx, end = nextDay(now, ctx.tz), open = new Map((await today(ctx, scope)).waiting.map((c) => [c.n, c])), plans: { g: Graded; mark: string; had?: { answer: string; schedule: string }; c?: Card; q?: Question; judged?: Judgement }[] = [];
  for (const [i, g] of all.entries()) {
    if (g.at && (g.at > now || g.at <= 0)) throw new Refusal(422, 'Use a past or current review time.', { review_index: i });
    const mark = await markOf(g), had = (await db.prepare('SELECT key, answer, mark, schedule FROM v1_retry WHERE owner=? AND key IN (SELECT value FROM json_each(?))').bind(owner, JSON.stringify(g.keys)).all<{ answer: string; mark: string; schedule: string }>()).results;
    if (had.some((h) => h.mark !== mark || h.answer !== had[0]!.answer)) throw conflict(); if (had[0]) { plans.push({ g, mark, had: had[0] }); continue; }
    if (plans.some((p) => p.g.card === g.card)) throw conflict(); const c = open.get(g.card); if (!c) { if (!(await cardOf(ctx, g.card))) throw missing(); throw conflict(); }
    if (g.at && (g.at < Math.floor(c.created_at / 1000) * 1000 || (c.reps && g.at <= c.at))) throw conflict();
    const q = await asked(ctx, c), judged: Judgement = c.exact ? await judge(ctx, q, { text: g.said ?? '', how: 'spoken' }) : { outcome: g.outcome, parts: [], note: g.notes || 'Rating supplied by the agent.', by: 'model', model: 'agent', sure: true, ms: 0 };
    if (c.exact && (g.said === undefined || judged.outcome !== g.outcome)) throw new Refusal(422, 'Send the exact attempt and its matching word-for-word grade.', { review_index: i });
    plans.push({ g, mark, c, q, judged });
  }
  const out = []; await begun(ctx, plans.flatMap((p) => p.c ?? []));
  for (const { g, mark, had, c, q, judged } of plans) {
    if (had) {
      const a = await of(ctx, 'id', had.answer), s = json<Saved>(had.schedule, {} as Saved), due = Date.parse(s.Due), j = json<Partial<Judgement>>(a?.judged ?? '', {}), days = 1 + Math.floor((due - end) / DAY);
      out.push({ id: had.answer, card_id: g.card, rating: LABEL[g.outcome], reason: j.note ?? '', reviewed_at: iso(a?.at), duration_ms: g.took, replayed: true, schedule: { new: !s.Reps, state: s.Reps ? 'review' : 'new', reps: s.Reps, lapses: s.Lapses, difficulty: s.Difficulty, stability_days: s.Stability, last_review_at: s.Last, due_at: s.Due, due: days < 1 ? 'due today' : days === 1 ? 'due tomorrow' : `in ${days} days` } }); continue;
    }
    const id = newId('a'), at = g.at ?? now, said = verdicts({ idea: q!.idea, kind: q!.body.kind }, judged!, 0), evidence = [...said].map(([idea, outcome]): Said => ({ idea, at, answer: id, question: q!.id, tz: ctx.tz, outcome, help: 0, already: 0, main: idea === q!.idea }));
    let saved: Saved | null = null; const keep = (m: Held | null) => (saved = { Stability: lasts({ s: m?.s ?? 0, f: m?.f ?? 0, d: m?.d ?? 5 }), Difficulty: m?.d ?? 0, Reps: m?.reps ?? 0, Lapses: m?.lapses ?? 0, Last: iso(m?.at), Due: iso(m?.due) });
    const settled = await settle(ctx, evidence, [
      insert(db, 'answer', { id, owner, idea: c!.id, question: q!.id, asked: JSON.stringify(q), at, tz: ctx.tz, reply: JSON.stringify({ text: g.said ?? '', how: 'spoken' }), outcome: judged!.outcome, judged: JSON.stringify(judged), counts: 0, help: 0, already: 0, because: 'due', took: g.took ?? 0, via: ctx.actor, key: null }),
      db.prepare('UPDATE question SET asked=asked+1, asked_at=MAX(asked_at,?) WHERE id=?').bind(at, q!.id), db.prepare('DELETE FROM unanswered WHERE owner=? AND idea=?').bind(owner, c!.id), ...g.keys.map((k) => db.prepare(`INSERT INTO v1_retry(owner,key,answer,mark,schedule) VALUES(?,?,?,?,'{}')`).bind(owner, k, id, mark)),
    ]).catch((e) => { if (/UNIQUE|constraint/i.test(String(e))) throw conflict(); throw e; });
    const m = settled.get(c!.id)?.memory ?? null; keep(m); if (g.keys.length) await db.prepare('UPDATE v1_retry SET schedule=? WHERE owner=? AND answer=?').bind(JSON.stringify(saved), owner, id).run();
    out.push({ id, card_id: g.card, rating: LABEL[judged!.outcome], reason: judged!.note || 'That is it.', reviewed_at: iso(at), duration_ms: g.took, replayed: false, schedule: schedule({ ...c!, reps: m?.reps ?? 0, lapses: m?.lapses ?? 0, s: m?.s ?? null, f: m?.f ?? 0, d: m?.d ?? 0, at: m?.at ?? 0, due: m?.due ?? 0 }, end) });
  }
  const numbers = await reviewNumbers(ctx, out.map((o) => o.id)); return out.map(({ id, ...o }) => ({ review_id: numbers.get(id)!, ...o, implicitCredits: [] }));
}

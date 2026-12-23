/** What happened, as the first version listed it, and the library as one file in the shapes it used. The whole of it is in `/api/v2/export.zip`. */
import { json, type Ctx } from '../../env.ts';
import { cards, heldUntil, iso, numbered, outline, reviewNumbers, type Card } from './cards.ts';
import type { Stored } from './study.ts';

interface Line { sequence: number; at: string | number; actor: string; kind: string; idea_id: number | null; item_id: number | null; review_id: number | null; session_id: number | null; effect: string; duration_ms: number | null; timing?: unknown; backfilled: boolean }
const VERDICT = { right: 'right', close: 'close', miss: 'missed' } as const;

/** Lines from before keep the numbers they had. What has happened since is numbered by when it happened, so a cursor goes on from one to the other. */
export async function listed(ctx: Ctx, after: number, item: number, limit: number): Promise<Line[]> {
  await numbered(ctx); const live = (kind: string, n: string) => `EXISTS(SELECT 1 FROM v1_number v LEFT JOIN idea i ON v.kind='card' AND i.id=v.id LEFT JOIN topic t ON t.id=COALESCE(i.topic,v.id) WHERE v.kind='${kind}' AND v.n=${n} AND v.owner=?1 AND t.deleted_at=0 AND COALESCE(i.deleted_at,0)=0)`;
  const ITEM = `json_extract(e.body,'$.item_id')`, IDEA = `json_extract(e.body,'$.idea_id')`;
  const old = (await ctx.db.prepare(`SELECT e.body FROM v1_event e WHERE e.owner=?1 AND e.seq>?2 AND (?3=0 OR ${ITEM}=?3) AND (${ITEM} IS NULL OR ${live('card', ITEM)}) AND (${ITEM} IS NOT NULL OR ${IDEA} IS NULL OR ${live('topic', IDEA)}) ORDER BY e.seq LIMIT ?4`).bind(ctx.owner, after, item, limit).all<{ body: string }>()).results.map((r): Line => {
    const { timing, backfilled, ...e } = json<Omit<Line, 'backfilled'> & { backfilled: number }>(r.body, {} as never); return { ...e, timing: timing ? json(String(timing), undefined) : undefined, backfilled: !!backfilled };
  });
  if (old.length >= limit) return old;
  const number = (kind: string, id: string) => `(SELECT MIN(n) FROM v1_number WHERE kind='${kind}' AND id=${id})`, rows = (await ctx.db.prepare(`SELECT * FROM (
      SELECT a.at*1000+999 sequence, a.at, a.via who, CASE WHEN a.counts=1 THEN 'review' ELSE 'practice' END kind, i.topic, a.idea, a.id answer, a.outcome effect, a.took, COALESCE(a.key,'') LIKE 'anki:%' backfilled FROM answer a JOIN idea i ON i.id=a.idea WHERE a.owner=?1 AND a.void=0 AND i.deleted_at=0 AND COALESCE(a.key,'') NOT LIKE 'v1:%' AND a.at>?2/1000-1
      UNION ALL SELECT e.at*1000+e.seq%1000, e.at, e.actor, e.op, CASE WHEN e.ref LIKE 't\\_%' ESCAPE '\\' THEN e.ref ELSE (SELECT topic FROM idea WHERE id=e.ref) END, CASE WHEN e.ref LIKE 'i\\_%' ESCAPE '\\' THEN e.ref END, NULL, '', NULL, 0 FROM event e WHERE e.owner=?1 AND e.at>?2/1000-1) x
    WHERE sequence>?2 AND (?3=0 OR ${number('card', 'x.idea')}=?3) ORDER BY sequence LIMIT ?4`).bind(ctx.owner, after, item, limit - old.length).all<{ sequence: number; at: number; who: string; kind: string; topic: string | null; idea: string | null; answer: string | null; effect: string; took: number | null; backfilled: number }>()).results;
  const of = async (kind: string, ids: (string | null)[]) => new Map((await ctx.db.prepare(`SELECT id, MIN(n) n FROM v1_number WHERE kind=? AND section='' AND id IN (SELECT value FROM json_each(?)) GROUP BY id`).bind(kind, JSON.stringify(ids.filter(Boolean))).all<{ id: string; n: number }>()).results.map((r) => [r.id, r.n]));
  const [topics, ideas, answers] = await Promise.all([of('topic', rows.map((r) => r.topic)), of('card', rows.map((r) => r.idea)), reviewNumbers(ctx, rows.flatMap((r) => r.answer ?? []))]);
  return [...old, ...rows.map((r): Line => ({ sequence: r.sequence, at: iso(r.at), actor: r.who.startsWith('agent:') ? r.who : 'learner', kind: r.kind === 'review' && r.who.startsWith('agent:') ? 'agent_review' : r.kind, idea_id: topics.get(r.topic ?? '') ?? null, item_id: ideas.get(r.idea ?? '') ?? null, review_id: answers.get(r.answer ?? '') ?? null, session_id: null, effect: VERDICT[r.effect as keyof typeof VERDICT] ?? r.effect, duration_ms: r.took || null, backfilled: !!r.backfilled }))];
}

// ── One file ─────────────────────────────────────────────────────────────────

const utf8 = new TextEncoder(), secs = (ms: number | null | undefined) => Math.floor((ms ?? 0) / 1000);
/** Cards in the order of their topics, a page at a time. */
async function* inOrder(ctx: Ctx): AsyncIterable<Card[]> {
  const { list, at } = await outline(ctx);
  for (const p of list) { const s = at.get(p.id)!; let last = 0; for (;;) { const page = await cards(ctx, 'AND i.topic=?2 AND i.section=?3 AND v.n>?4', [s.topic, s.section, last], 'v.n', 1000); if (page.length) yield page; if (page.length < 1000) break; last = page.at(-1)!.n; } }
}
export async function* exported(ctx: Ctx, format: 'json' | 'md' | 'csv', complete: string): AsyncIterable<Uint8Array> {
  if (format === 'json') { yield* tables(ctx, complete); return; }
  // A cell that begins like a formula is only ever text.
  const cell = (s: string) => `"${s.replace(/^([\s]*[=+@-])/, "'$1").replaceAll('"', '""')}"`; let first = true;
  if (format === 'csv') yield utf8.encode('idea,question,answer\r\n');
  for await (const page of inOrder(ctx)) {
    const text = page.map((c) => (format === 'csv' ? [c.section || c.deck, c.prompt, c.answer].map(cell).join(',') : `## ${c.section || c.deck}\n\n${c.prompt}\n\n${c.answer}`)).join(format === 'csv' ? '\r\n' : '\n\n'); yield utf8.encode((first ? '' : format === 'csv' ? '\r\n' : '\n\n') + text); first = false;
  }
}
const list = async function* (name: string, pages: AsyncIterable<unknown[]>, first = false): AsyncIterable<Uint8Array> { let some = false; yield utf8.encode(`${first ? '' : ','}${JSON.stringify(name)}:[`); for await (const page of pages) if (page.length) { yield utf8.encode((some ? ',' : '') + page.map((r) => JSON.stringify(r)).join(',')); some = true; } yield utf8.encode(']'); };
async function* tables(ctx: Ctx, complete: string): AsyncIterable<Uint8Array> {
  const { list: places, at } = await outline(ctx), born = new Map((await ctx.db.prepare('SELECT id, created_at, origin FROM topic WHERE owner=?').bind(ctx.owner).all<{ id: string; created_at: number; origin: string }>()).results.map((t) => [t.id, t])), once = async function* (rows: unknown[]) { yield rows; };
  yield utf8.encode(`{"exported":${JSON.stringify(iso(ctx.now))},"email":${JSON.stringify(ctx.email)},"complete":${JSON.stringify(complete)},"tables":{`);
  yield* list('ideas', once(places.map((p, n) => { const t = born.get(at.get(p.id)!.topic)!; return { id: p.id, parent_id: p.parent_id, title: p.title, summary: p.summary, origin: t.origin, position: n, pinned: Number(p.pinned), created_at: secs(t.created_at), deleted_at: 0 }; })), true);
  yield* list('idea_links', once(places.flatMap((p) => at.get(p.id)!.near.filter((x) => x > p.id && at.has(x)).map((x) => ({ a_id: p.id, b_id: x })))));
  yield* list('items', (async function* () { for await (const page of inOrder(ctx)) yield page.map((c) => ({ id: c.n, idea_id: c.topic_n, prompt: c.prompt, answer: c.answer, exact: Number(c.exact), source: c.old ?? c.origin ?? '', created_by: c.old?.startsWith('{') ? 'readwise' : c.made_by.startsWith('agent:') ? c.made_by : 'learner', created_at: secs(c.created_at), stability: c.s ?? 0, difficulty: c.d ?? 0, reps: c.reps, lapses: c.lapses ?? 0, last_review: secs(c.at), due_at: secs(c.reps ? c.due : c.created_at), snoozed_until: heldUntil(c), deleted_at: 0 })); })());
  yield* list('reviews', (async function* () {
    let from = 0, id = '';
    for (;;) {
      const rows = (await ctx.db.prepare(`SELECT a.*, v.n FROM answer a JOIN idea i ON i.id=a.idea JOIN v1_number v ON v.kind='card' AND v.id=a.idea WHERE a.owner=?1 AND a.void=0 AND i.deleted_at=0 AND (a.at>?2 OR (a.at=?2 AND a.id>?3)) ORDER BY a.at, a.id LIMIT 2000`).bind(ctx.owner, from, id).all<Stored & { n: number }>()).results; if (!rows.length) return;
      const numbers = await reviewNumbers(ctx, rows.map((r) => r.id));
      yield rows.map((r) => { const j = json<{ note?: string; by?: string; model?: string }>(r.judged, {}), q = json<{ prompt?: string; answer?: string }>(r.asked, {}); return { id: numbers.get(r.id), item_id: r.n, at: secs(r.at), answer: json<{ text?: string }>(r.reply, {}).text ?? '', verdict: VERDICT[r.outcome], reason: j.note ?? '', judge: j.by === 'exact' ? 'exact' : j.model ?? 'model', practice: Number(!r.counts), graded_prompt: q.prompt ?? '', graded_expected: q.answer ?? '', duration_ms: r.took || null }; });
      if (rows.length < 2000) return; ({ at: from, id } = rows.at(-1)!);
    }
  })());
  yield* list('learning_resources', (async function* () { let last = ''; for (;;) { const rows = (await ctx.db.prepare(`SELECT o.idea, v.n, json_extract(o.raw,'$.beside') b FROM original o JOIN idea i ON i.id=o.idea JOIN v1_number v ON v.kind='card' AND v.id=o.idea WHERE o.owner=?1 AND i.deleted_at=0 AND o.idea>?2 AND json_array_length(COALESCE(json_extract(o.raw,'$.beside'),'[]'))>0 ORDER BY o.idea LIMIT 500`).bind(ctx.owner, last).all<{ idea: string; n: number; b: string }>()).results; if (rows.length) yield rows.flatMap((r) => json<object[]>(r.b, []).map((b) => ({ ...b, item_id: r.n }))); if (rows.length < 500) return; last = rows.at(-1)!.idea; } })());
  yield* list('item_tags', (async function* () { let last = ''; for (;;) { const rows = (await ctx.db.prepare(`SELECT o.idea, v.n, json_extract(o.raw,'$.tags') b FROM original o JOIN idea i ON i.id=o.idea JOIN v1_number v ON v.kind='card' AND v.id=o.idea WHERE o.owner=?1 AND i.deleted_at=0 AND o.idea>?2 AND json_type(o.raw,'$.tags')='array' AND json_array_length(json_extract(o.raw,'$.tags'))>0 ORDER BY o.idea LIMIT 500`).bind(ctx.owner, last).all<{ idea: string; n: number; b: string }>()).results; if (rows.length) yield rows.flatMap((r) => json<string[]>(r.b, []).map((tag) => ({ item_id: r.n, tag }))); if (rows.length < 500) return; last = rows.at(-1)!.idea; } })());
  yield* list('interactions', (async function* () { let last = 0; for (;;) { const rows = await listed(ctx, last, 0, 200); if (rows.length) yield rows; if (rows.length < 200) return; last = rows.at(-1)!.sequence; } })());
  for (const [name, columns] of OWN) yield* list(name, once((await ctx.db.prepare(`SELECT ${columns} FROM ${name} WHERE user_id=? LIMIT 20000`).bind(ctx.owner).all()).results));
  yield utf8.encode('}}');
}
/** Their own account, without anything that would let someone else in. */
const OWN: [string, string][] = [
  ['subscriptions', 'status,trial_end,period_start,period_end,cancel_at_period_end,allowance_micros,period_used_micros,topup_micros,period_overage_micros'], ['ledger', 'id,at,kind,description,amount_cents,status'], ['usage', 'id,at,kind,model,input_tokens,output_tokens,seconds,cost_micros'],
  ['topups', 'status,amount_cents,credit_micros,created_at,settled_at,reason'], ['feedback', 'id,note,path,card_ref,created_at'], ['agent_tokens', 'id,name,can_add,created_at,last_used,revoked_at'], ['reminder_settings', 'minute,timezone,threshold,sent_at'],
];

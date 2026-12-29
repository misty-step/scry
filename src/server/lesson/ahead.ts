import { DAY, MINUTE, nextDay } from '../../shared/memory.ts';
import { ideaRows, type IdeaRow } from '../db/rows.ts';
import { json, type Ctx, type Env } from '../env.ts';
import { backstage, start } from '../make/jobs.ts';
import { ensureQuestions } from '../make/more.ts';
import { allowance, unasked } from '../models/meter.ts';
import { ROUTES } from '../models/routes.ts';
import { report } from '../telemetry.ts';
import { mightShow, sortOut, type Shows } from './need.ts';
import { sweep } from './engrave.ts';
import type { Order } from './kinds.ts';
import type { Stuck } from './draw.ts';

/** As many as someone can learn in a day. More than that would be made for nobody. */
const A_DAY = { steps: 4, play: 1 };
/** They have been away this long, so nobody is waiting. */
const QUIET = 20 * MINUTE;

interface NeedRow { idea: string; shows: Shows; varies: number; steps_at: number; play_at: number; /** It was begun, but the model could not be reached, and that is a day ago: it may be begun again. */ failed: number }
const marks = (list: unknown[]) => list.map(() => '?').join(',');

/** Make drawn lessons for these ideas if they deserve one and have none. Cheap to call often: it never makes the same lesson twice, and stops at a daily limit. */
export async function ensureLessons(ctx: Ctx, ideas: string[]): Promise<void> {
  // They are here. Tomorrow's are made once they have gone.
  await ctx.db.prepare(`INSERT INTO lesson_watch(owner,seen) VALUES(?1,?2) ON CONFLICT(owner) DO UPDATE SET seen=?2 WHERE seen<?2-${MINUTE}`).bind(ctx.owner, Date.now()).run();
  await begin(ctx, ideas.slice(0, 4));
}

/** Whoever made a finished topic has decided already which of its ideas are drawn, so nothing is made for it. What is added to it later is like any other idea. */
const FINISHED = `(i.origin LIKE 'starter:%' OR i.origin LIKE 'overmind:%')`;

/** Decides, once for each idea, whether it deserves one, and hands the work out. */
async function begin(ctx: Ctx, ideas: string[]): Promise<void> {
  if (!ideas.length) return;
  const { db } = ctx, open = (await ideaRows(ctx, `i.archived_at=0 AND i.text<>'' AND i.id IN (${marks(ideas)}) AND NOT ${FINISHED} AND NOT EXISTS (SELECT 1 FROM lesson l WHERE l.idea=i.id AND l.purpose='teach' AND l.kind='steps' AND l.deleted_at=0)`, ...ideas)).filter(mightShow);
  if (!open.length) return;
  const known = new Map((await db.prepare(`SELECT n.*, n.steps_at BETWEEN 1 AND ? AND (SELECT state FROM job WHERE owner=n.owner AND kind='lesson' AND input=json_object('idea',n.idea) ORDER BY created_at DESC LIMIT 1)='failed' failed
    FROM lesson_need n WHERE n.decided_at>0 AND n.idea IN (${marks(open)})`).bind(Date.now() - DAY, ...open.map((i) => i.id)).all<NeedRow>()).results.map((n) => [n.idea, n])), settled = (n?: NeedRow | null) => !!n && (!n.shows || (n.steps_at > 0 && !n.failed));
  if (open.every((i) => settled(known.get(i.id)))) return;
  const { spare, today } = await room(ctx); if (spare < ROUTES.steps.hold || today.steps >= A_DAY.steps) return;
  let left = A_DAY.steps - today.steps, plays = A_DAY.play - today.play, money = spare;
  for (const i of ideas.flatMap((id) => open.find((o) => o.id === id) ?? [])) {
    if (left <= 0 || money < ROUTES.steps.hold) return;
    const n = known.get(i.id) ?? (await decided(ctx, i)); if (!n || settled(n)) continue;
    // Whoever sets the time first makes it, so two requests at once start one lesson.
    if (!(await db.prepare('UPDATE lesson_need SET steps_at=?1 WHERE idea=?2 AND steps_at=?3 RETURNING idea').bind(Date.now(), i.id, n.steps_at).first())) continue;
    await start(ctx, 'lesson', null, { idea: i.id } satisfies Order); left--; money -= ROUTES.steps.hold;
    if (n.varies && plays > 0 && money >= ROUTES.play.hold) { await db.prepare('UPDATE lesson_need SET play_at=?1 WHERE idea=?2').bind(Date.now(), i.id).run(); await start(ctx, 'plaything', null, { idea: i.id } satisfies Order); plays--; money -= ROUTES.play.hold; }
  }
}
async function decided(ctx: Ctx, i: IdeaRow): Promise<NeedRow | null> {
  // The judge being away is no reason to decide against a drawing. It is asked again next time.
  const n = await sortOut(ctx, i).catch(() => null); if (!n) return null;
  await ctx.db.prepare('INSERT INTO lesson_need(idea,owner,shows,varies,decided_at,hand) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(idea) DO UPDATE SET shows=?3, varies=?4, decided_at=?5, hand=?6 WHERE decided_at=0').bind(i.id, ctx.owner, n.shows, n.varies ? 1 : 0, Date.now(), n.hand).run();
  return { idea: i.id, shows: n.shows, varies: n.varies ? 1 : 0, steps_at: 0, play_at: 0, failed: 0 };
}
async function room(ctx: Ctx) {
  const since = Date.now() - DAY, [spare, n] = await Promise.all([unasked(ctx),
    ctx.db.prepare('SELECT COALESCE(SUM(steps_at>?1),0) steps, COALESCE(SUM(play_at>?1),0) play FROM lesson_need WHERE owner=?2').bind(since, ctx.owner).first<{ steps: number; play: number }>()]);
  return { spare, today: n ?? { steps: 0, play: 0 } };
}

/** Teach this idea a different way, starting from what the person actually said. Becomes a lesson with purpose "help". Not twice in half a day. */
export async function ensureHelp(ctx: Ctx, idea: string, from: { asked: string; said: string; missing: string[]; about?: string }): Promise<void> {
  const row = (await ideaRows(ctx, "i.id=? AND i.archived_at=0 AND i.origin NOT LIKE 'overmind:%'", idea))[0]; if (!row || !mightShow(row) || (await allowance(ctx)).left < ROUTES.help.hold) return;
  const now = Date.now(), mine = await ctx.db.prepare(`INSERT INTO lesson_need(idea,owner,decided_at,help_at) SELECT ?1,?2,0,?3 WHERE 1 ON CONFLICT(idea) DO UPDATE SET help_at=?3 WHERE help_at<?3-${DAY / 2} RETURNING idea`).bind(idea, ctx.owner, now).first();
  if (mine) await helpWith(ctx, idea, from);
}
export const helpWith = (ctx: Ctx, idea: string, { asked, said, missing, about = '' }: Stuck & { about?: string }) => start(ctx, 'help', null, { idea, asked: asked.slice(0, 600), said: said.slice(0, 1200), missing: missing.slice(0, 6).map((m) => m.slice(0, 240)), about } satisfies Order & Stuck);
/** What they last tried to say about an idea, for an explanation that begins there. */
export async function lastTry(ctx: Ctx, idea: string): Promise<Stuck> {
  const a = await ctx.db.prepare('SELECT asked, reply, judged FROM answer WHERE idea=? AND owner=? AND void=0 ORDER BY at DESC LIMIT 1').bind(idea, ctx.owner).first<{ asked: string; reply: string; judged: string }>(); if (!a) return { asked: '', said: '', missing: [] };
  const q = json<{ prompt?: string; body?: { kind: string; options?: { text: string }[]; items?: string[] } }>(a.asked, {}), r = json<{ text?: string; pick?: number[] }>(a.reply, {});
  return { asked: q.prompt ?? '', said: r.text || (r.pick ?? []).map((n) => q.body?.options?.[n]?.text ?? q.body?.items?.[n] ?? '').filter(Boolean).join(', '), missing: json<{ parts?: { says: string; got: string }[] }>(a.judged, {}).parts?.filter((p) => p.got !== 'yes').map((p) => p.says) ?? [] };
}

/** Make what tomorrow needs while nobody is waiting for it: for whoever studied and has been gone a while, lessons for the ideas they will meet next, and new questions for those that come back. */
export async function prepare(env: Env, now: number): Promise<void> {
  if (Math.floor(now / MINUTE) % 60 === 17) await sweep(env, now);
  const gone = await env.DB.prepare(`DELETE FROM lesson_watch WHERE owner IN (SELECT owner FROM lesson_watch WHERE seen<? ORDER BY seen LIMIT 5) RETURNING owner`).bind(now - QUIET).all<{ owner: number }>();
  for (const { owner } of gone.results) {
    const later: Promise<unknown>[] = [], ctx = await backstage(env, owner, later); if (!ctx) continue;
    // The same order the day's plan takes new ideas in: topics with a date first, then as they were put.
    const next = await env.DB.prepare(`SELECT i.id FROM idea i JOIN topic t ON t.id=i.topic LEFT JOIN memory m ON m.idea=i.id WHERE i.owner=? AND i.taught_at=0 AND i.deleted_at=0 AND i.archived_at=0 AND i.kind IN ('concept','fact') AND m.idea IS NULL AND t.state='learning' AND t.deleted_at=0 AND t.archived_at=0 ORDER BY t.by=0, t.by, t.position, i.position LIMIT ${A_DAY.steps}`).bind(owner).all<{ id: string }>();
    await begin(ctx, next.results.map((r) => r.id)).catch((e: unknown) => { console.error('lessons ahead', e); return report(env, e, { route: 'cron/prepare', part: 'cron' }); });
    const back = await env.DB.prepare('SELECT idea FROM memory WHERE owner=? AND due<? ORDER BY due DESC LIMIT 60').bind(owner, nextDay(now, ctx.tz) + DAY).all<{ idea: string }>();
    await ensureQuestions(ctx, back.results.map((r) => r.idea)).catch((e: unknown) => { console.error('questions ahead', e); return report(env, e, { route: 'cron/prepare', part: 'cron' }); }); await Promise.all(later);
  }
}

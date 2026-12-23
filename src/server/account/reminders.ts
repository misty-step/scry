import { DAY, dayStart, MINUTE } from '../../shared/memory.ts';
import type { Question } from '../../shared/types.ts';
import { question as questionOf, type QuestionRow } from '../db/rows.ts';
import type { Ctx, Env } from '../env.ts';
import { ops as learn } from '../learn/ops.ts';
import { backstage } from '../make/jobs.ts';
import { allowance } from '../models/meter.ts';
import { report } from '../telemetry.ts';
import { pushAll } from './push.ts';

// ── Clocks ───────────────────────────────────────────────────────────────────

const clocks = new Map<string, Intl.DateTimeFormat>();
/** What a clock on the wall in `tz` shows, as if it were UTC. */
function wall(ms: number, tz: string): number {
  let f = clocks.get(tz); if (!f) clocks.set(tz, (f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })));
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute);
}
export const minuteOf = (ms: number, tz: string) => Math.floor((wall(ms, tz) % DAY) / MINUTE);
/** The next time after `after` that a clock in `tz` shows this minute. Right through clock changes, because it asks the clock. */
export function nextAt(minute: number, tz: string, after: number): number {
  const today = Math.floor(wall(after, tz) / DAY), floor = Math.floor(after / MINUTE) * MINUTE;
  for (let d = today; ; d++) {
    const want = d * DAY + minute * MINUTE; let t = want - (wall(want, tz) - want); t = want - (wall(t, tz) - t);
    if (t > floor) return t;
  }
}

/** When they tend to begin: of the minutes they began at, the one nearest to all the others. Around midnight, 23:50 and 0:10 are close. */
export function usual(minutes: number[]): number | null {
  const apart = (a: number, b: number) => { const d = Math.abs(a - b); return Math.min(d, 1440 - d); };
  let best: number | null = null, least = Infinity;
  for (const m of minutes) { const sum = minutes.reduce((s, x) => s + apart(m, x), 0); if (sum < least) { least = sum; best = m; } }
  return best === null ? null : (Math.round(best / 5) * 5) % 1440;
}

// ── Whether to ask today ─────────────────────────────────────────────────────

export interface Habit {
  tz: string; pausedUntil: number; sentAt: number; answeredAt: number;
  /** Sent since they last studied. */ ignored: number;
  /** When this was meant to happen. */ dueAt: number;
}
/** Every day; after two are ignored every third day; after four, weekly. */
const every = (ignored: number) => (ignored < 2 ? 1 : ignored < 4 ? 3 : 7);
/** A machine that was asleep may be a little late, but nobody wants this morning's question tonight. */
const LATE = 2 * 60 * MINUTE;

export function decide(h: Habit, now: number): { ask: boolean; ignored: number; why: 'now' | 'paused' | 'studied' | 'resting' | 'late' } {
  const ignored = h.answeredAt > h.sentAt ? 0 : h.ignored, today = dayStart(now, h.tz), days = h.sentAt ? Math.round((today - dayStart(h.sentAt, h.tz)) / DAY) : Infinity;
  const why = now < h.pausedUntil ? 'paused' : h.answeredAt >= today ? 'studied' : days < every(ignored) ? 'resting' : now - h.dueAt > LATE ? 'late' : 'now';
  return { ask: why === 'now', ignored, why };
}

// ── Which question ───────────────────────────────────────────────────────────

/** Something to ask on a lock screen. */
export interface Ask { title: string; question: Question }
/** Reads well by itself: short, nothing to look at or choose from, and no pointing at something that is not there. */
export const standsAlone = (q: Question): boolean => (q.body.kind === 'recall' || q.body.kind === 'estimate' || (q.body.kind === 'place' && q.body.on === 'world')) && !q.media && q.prompt.length <= 120
  && !/\n|_{2,}|\b(this|the) (picture|image|map|diagram|drawing|passage|sound)\b|\b(above|below|following)\b/i.test(q.prompt);

/** The one Study would ask first. Not the one sent last, unless it is the only one. */
export async function pick(ctx: Ctx, last = ''): Promise<Ask | null> {
  const good = (await learn.study.run(ctx, { n: 40, more: false })).steps.flatMap((s) => (s.do === 'ask' && standsAlone(s.question) ? [{ title: s.topic.title, question: s.question }] : []));
  return good.find((a) => a.question.id !== last) ?? good[0] ?? null;
}
/** Anything they have learned, for seeing what one looks like on a day with nothing to go over. */
export async function any(ctx: Ctx): Promise<Ask | null> {
  const rows = (await ctx.db.prepare(`SELECT q.*, t.title FROM question q JOIN idea i ON i.id=q.idea JOIN memory m ON m.idea=i.id JOIN topic t ON t.id=i.topic
    WHERE q.owner=? AND q.state='ready' AND q.deleted_at=0 AND q.origin NOT LIKE 'apart:%' AND i.deleted_at=0 AND i.archived_at=0 AND t.deleted_at=0 AND t.archived_at=0 ORDER BY m.due LIMIT 80`).bind(ctx.owner).all<QuestionRow & { title: string }>()).results;
  return rows.map((r) => ({ title: r.title, question: questionOf(r) })).find((a) => standsAlone(a.question)) ?? null;
}

/**
 * One message for both ways of showing it: iPhones since 18.4 read `web_push` and `notification` themselves, everywhere else the service worker does.
 * `key` makes a reply count once, however often it is sent. `reply` says whether words can answer it: where something is has to be shown on the map.
 */
export const message = ({ title, question: q }: Ask, at: number) => (home: string) => ({
  web_push: 8030, notification: { title, body: q.prompt, navigate: `${home}?q=${q.id}`, lang: 'en', silent: false },
  scry: { question: q.id, key: `push-${q.id}-${at}`, reply: q.body.kind !== 'place' },
});

// ── Every minute ─────────────────────────────────────────────────────────────

interface Row { owner: number; minute: number; sent_at: number; next_at: number; question: string; tz: string; timezone: string; paused: number | null; ignored: number | null; answered: number | null }

/** Set when to look again, following their habit unless they chose a time. */
export async function schedule(db: D1Database, owner: number, now: number): Promise<void> {
  const row = await db.prepare('SELECT r.minute, r.chosen, r.carried, r.timezone, u.tz, p.zone_at FROM reminder_settings r JOIN users u ON u.id=r.user_id LEFT JOIN prefs p ON p.owner=r.user_id WHERE r.user_id=?').bind(owner)
    .first<{ minute: number; chosen: number; carried: number | null; timezone: string; tz: string; zone_at: number | null }>();
  if (!row) return;
  const tz = row.tz === 'UTC' ? row.timezone : row.tz; let { minute } = row;
  if (!row.chosen) {
    // The first answer of each day here. A day begins at four, so half past midnight is still the evening before.
    const shift = wall(now, tz) - Math.floor(now / MINUTE) * MINUTE - 4 * 60 * MINUTE, since = Math.max(now - 28 * DAY, row.zone_at ?? 0);
    const days = (await db.prepare(`SELECT MIN(at) at FROM answer WHERE owner=?1 AND at>?2 AND via NOT IN ('import','push') GROUP BY (at+?3)/86400000 ORDER BY at DESC`).bind(owner, since, shift).all<{ at: number }>()).results;
    minute = usual([...days.map((d) => minuteOf(d.at, tz)), ...(row.carried === null ? [] : [row.carried, row.carried])]) ?? minute;
  }
  await db.prepare('UPDATE reminder_settings SET minute=?, timezone=?, next_at=? WHERE user_id=?').bind(minute, tz, Math.floor(nextAt(minute, tz, now) / 1000), owner).run();
}

/** A new time zone. Their hours go with them: someone who studies at seven in Chicago is asked at seven in Tokyo. */
export async function move(db: D1Database, owner: number, tz: string, now: number): Promise<void> {
  const from = await db.prepare('SELECT tz FROM users WHERE id=?').bind(owner).first<string>('tz'); if (from === tz) return;
  // Plain UTC is the column's default: nobody has said yet, so this is not a move.
  if (from !== 'UTC') {
    await schedule(db, owner, now);
    await db.batch([db.prepare('UPDATE reminder_settings SET carried=minute WHERE user_id=? AND chosen=0').bind(owner), db.prepare('INSERT INTO prefs(owner,zone_at) VALUES(?1,?2) ON CONFLICT(owner) DO UPDATE SET zone_at=?2').bind(owner, now)]);
  }
  await db.prepare('UPDATE users SET tz=? WHERE id=?').bind(tz, owner).run();
  await schedule(db, owner, now);
}

async function consider(env: Env, r: Row, now: number): Promise<void> {
  const db = env.DB, seconds = Math.floor(now / 1000);
  // Take the turn before doing anything with it, so nobody is ever asked twice.
  const mine = await db.prepare('UPDATE reminder_settings SET next_at=?, attempted_at=? WHERE user_id=? AND next_at=?').bind(seconds + 86_400, seconds, r.owner, r.next_at).run();
  if (!mine.meta.changes) return;
  await schedule(db, r.owner, now);
  const tz = r.tz === 'UTC' ? r.timezone : r.tz, dueAt = r.next_at ? r.next_at * 1000 : nextAt(r.minute, tz, now - DAY);
  const verdict = decide({ tz, pausedUntil: r.paused ?? 0, sentAt: r.sent_at * 1000, answeredAt: r.answered ?? 0, ignored: r.ignored ?? 0, dueAt }, now);
  const keep = (ignored: number) => db.prepare('INSERT INTO prefs(owner,reminders_ignored) VALUES(?1,?2) ON CONFLICT(owner) DO UPDATE SET reminders_ignored=?2').bind(r.owner, ignored).run();
  if (verdict.ignored !== (r.ignored ?? 0)) await keep(verdict.ignored);
  if (!verdict.ask) return;
  const behind: Promise<unknown>[] = [], ctx = await backstage(env, r.owner, behind); if (!ctx) return;
  Object.assign(ctx, { now, tz });
  if (!(await allowance(ctx)).open) return;                              // they could not answer it
  const ask = await pick(ctx, r.question);
  if (ask && (await pushAll(env, r.owner, message(ask, now), (e) => behind.push(report(env, e, { route: 'cron/reminders', part: 'cron' }))))) {
    await db.prepare('UPDATE reminder_settings SET sent_at=?, question=? WHERE user_id=?').bind(seconds, ask.question.id, r.owner).run();
    await keep(verdict.ignored + 1);
  }
  await Promise.all(behind);
}

/** Send today's question to everyone whose time it is. One small query when it is nobody's. */
export async function reminders(env: Env, now: number): Promise<void> {
  if (!env.VAPID_PUBLIC || !env.VAPID_PRIVATE) return;
  const due = await env.DB.prepare(`SELECT r.user_id owner, r.minute, r.sent_at, r.next_at, r.question, r.timezone, u.tz, p.reminders_paused_until paused, p.reminders_ignored ignored, (SELECT MAX(at) FROM answer WHERE owner=r.user_id) answered
    FROM reminder_settings r JOIN users u ON u.id=r.user_id LEFT JOIN prefs p ON p.owner=r.user_id
    WHERE r.stopped=0 AND r.next_at<=? AND EXISTS (SELECT 1 FROM push_subscriptions d WHERE d.user_id=r.user_id) ORDER BY r.next_at LIMIT 40`).bind(Math.floor(now / 1000)).all<Row>();
  await Promise.all(due.results.map((r) => consider(env, r, now).catch((e: unknown) => { console.error('reminder', r.owner, e); return report(env, e, { route: 'cron/reminders', part: 'cron' }); })));
}

import { z } from 'zod';
import { MINUTE } from '../../shared/memory.ts';
import { bare } from '../../shared/rich.ts';
import { json, type Env } from '../env.ts';
import { op } from '../ops/define.ts';
import { report } from '../telemetry.ts';
import { pushAll } from './push.ts';

/**
 * Someone asked for something and left before it was made. One notification says when all of it is.
 * Only for what they had just asked for: nothing an agent adds later, nothing Scry makes ahead of time.
 */
const HOUR = 60 * MINUTE;
/** Words sent a moment before leaving may take this long to become a topic. */
const SLACK = 2 * MINUTE;
/** Nobody is still waiting for it after this. */
const LONG = 3 * HOUR;

const away = op({
  name: 'away', summary: 'They left the app. When everything being made is ready, one notification says so.', reach: 'app', writes: true, free: true,
  input: z.object({ back: z.boolean().default(false).describe('They are here again, so nothing needs to be said.') }),
  async run(ctx, { back }) {
    await ctx.db.prepare('INSERT INTO prefs(owner,away_at) VALUES(?1,?2) ON CONFLICT(owner) DO UPDATE SET away_at=?2').bind(ctx.owner, back ? 0 : Date.now()).run();          // the clock that jobs go by
    return {};
  },
});
export const ops = { away };

export interface Made { id: string; title: string; kind: string; /** What stopped it, if something did. */ wrong: string; /** New ideas in it. */ ideas: number; /** A file that was brought in, not a topic. */ file?: true }
const and = new Intl.ListFormat('en', { type: 'conjunction' });

/** What the notification says, and where it leads. */
export function say(made: Made[]): { title: string; body: string; to: string } {
  const [one] = made, fine = made.filter((m) => !m.wrong), stuck = made.filter((m) => m.wrong), names = (list: Made[]) => and.format(list.map((m) => m.title));
  if (one && made.length === 1) {
    const count = `${one.ideas.toLocaleString('en')} ${one.kind === 'text' ? (one.ideas === 1 ? 'line' : 'lines') : one.ideas === 1 ? 'idea' : 'ideas'}`;
    return { title: one.title, to: one.file ? 'bring' : `topic/${one.id}`, body: one.wrong || (one.file ? `${count} brought in.` : one.ideas > 1 ? `${count}, ready to learn.` : 'Ready to learn.') };
  }
  const title = fine.length ? `${fine.length} ${fine.length === 1 ? 'topic is' : 'topics are'} ready` : `${stuck.length} topics are not finished`;
  return { title, to: 'library', body: [fine.length ? `${names(fine)}.` : '', stuck.length ? (fine.length ? `${names(stuck)} ${stuck.length === 1 ? 'needs' : 'need'} another try.` : `${names(stuck)}.`) : ''].filter(Boolean).join(' ') };
}

interface Row { id: string; title: string; kind: string; state: string; note: string; since: number; going: number; ended: number }
interface File { id: string; name: string; state: string; error: string; tally: string }

async function consider(env: Env, owner: number, left: number, now: number): Promise<void> {
  const db = env.DB, early = left - LONG, late = left + SLACK;
  // Take the turn first, so that nobody is told twice.
  const done = () => db.prepare('UPDATE prefs SET away_at=0 WHERE owner=? AND away_at=?').bind(owner, left).run().then((r) => r.meta.changes > 0);
  if (now - left > LONG) { await done(); return; }
  const [topics, files] = await Promise.all([
    db.prepare(`SELECT t.id, t.title, t.kind, t.state, t.note, MIN(o.created_at) since,
        EXISTS(SELECT 1 FROM job w WHERE w.topic=t.id AND w.kind IN ('outline','write') AND w.state IN ('waiting','running')) going,
        (SELECT MAX(w.ended_at) FROM job w WHERE w.topic=t.id AND w.kind IN ('outline','write')) ended
      FROM job o JOIN topic t ON t.id=o.topic WHERE o.owner=? AND o.kind='outline' AND o.created_at BETWEEN ? AND ? AND t.deleted_at=0 AND t.archived_at=0 GROUP BY t.id ORDER BY since`).bind(owner, early, late).all<Row>().then((r) => r.results.filter((t) => t.going || t.ended >= left)),
    db.prepare(`SELECT id, name, state, error, tally FROM brought WHERE owner=? AND kind NOT IN ('covered','hard') AND created_at BETWEEN ? AND ? AND (ended_at=0 OR ended_at>=?) ORDER BY created_at`).bind(owner, early, late, left).all<File>().then((r) => r.results),
  ]);
  if (topics.some((t) => t.going) || files.some((f) => f.state === 'waiting' || f.state === 'running')) return;
  if (!topics.length && !files.length) { if (now - left > SLACK) await done(); return; }
  if (!(await done()) || (await db.prepare('SELECT stopped FROM reminder_settings WHERE user_id=?').bind(owner).first<number>('stopped'))) return;
  const fresh = await Promise.all(topics.map((t) => db.prepare('SELECT COUNT(*) n FROM idea WHERE topic=? AND deleted_at=0 AND created_at>=?').bind(t.id, t.since).first<number>('n')));
  const { title, body, to } = say([
    ...topics.map((t, n): Made => ({ id: t.id, title: bare(t.title), kind: t.kind, ideas: fresh[n] ?? 0, wrong: t.state === 'failed' ? t.note || 'This is not finished. Open it to try again.' : '' })),
    ...files.map((f): Made => ({ id: f.id, title: f.name || 'Your cards', kind: '', file: true, ideas: json<{ ideas?: number }>(f.tally, {}).ideas ?? 0, wrong: f.state === 'failed' ? f.error || 'This did not come in.' : '' })),
  ]);
  const told: Promise<void>[] = []; await pushAll(env, owner, (home) => ({ web_push: 8030, notification: { title, body, navigate: home + to, lang: 'en', silent: false }, scry: { tag: 'ready' } }), (e) => told.push(report(env, e, { route: 'cron/ready', part: 'cron' }))); await Promise.all(told);
}

/** Every minute: whoever left something behind that is now made. One small query when nobody did. */
export async function ready(env: Env, now: number): Promise<void> {
  if (!env.VAPID_PUBLIC || !env.VAPID_PRIVATE) return;
  const left = await env.DB.prepare('SELECT owner, away_at at FROM prefs WHERE away_at>0 AND EXISTS (SELECT 1 FROM push_subscriptions d WHERE d.user_id=prefs.owner) ORDER BY away_at LIMIT 40').all<{ owner: number; at: number }>();
  await Promise.all(left.results.map((p) => consider(env, p.owner, p.at, now).catch((e: unknown) => { console.error('ready', p.owner, e); return report(env, e, { route: 'cron/ready', part: 'cron' }); })));
}

import { z } from 'zod';
import type { MyMe, Note } from '../../shared/account.ts';
import { PLAN } from '../../shared/account.ts';
import { DAY } from '../../shared/memory.ts';
import { VOICES } from '../../shared/voices.ts';
import { insert } from '../db/changes.ts';
import { Fault, type Ctx } from '../env.ts';
import { MIND, mindFrom, type MindRow } from '../learn/mind.ts';
import { allowance } from '../models/meter.ts';
import { op } from '../ops/define.ts';
import { report } from '../telemetry.ts';
import { keepNote, notes, runsIt } from './feedback.ts';
import { leave } from './leave.ts';
import { canPushTo, pushAll } from './push.ts';
import { any, message, move, pick, schedule } from './reminders.ts';
import { checkout, portal, stripeMode } from './stripe.ts';
import { makeToken, revokeToken } from './tokens.ts';

// ── Who is here ──────────────────────────────────────────────────────────────

interface PlanRow { status: string; customer_ref: string; subscription_ref: string; period_end: number; past_due_since: number; cancel_at_period_end: number; allowance_micros: number; period_used_micros: number; topup_micros: number }
/** What a person is told about their plan. Whether it is open is the meter's to say, so what Scry tells them and what it lets them do never differ. */
function planOf(sub: PlanRow | null, open: boolean): MyMe['plan'] {
  if (!sub) return { state: 'ended', until: 0, cancels: false, open: false, allowance: 0, used: 0, pays: false };
  const state = sub.status === 'active' || sub.status === 'past_due' ? sub.status : sub.status === 'trialing' && open ? 'trial' : 'ended';
  return { state, until: (state === 'past_due' ? sub.past_due_since + PLAN.graceDays * 86_400 : sub.period_end) * 1000, cancels: !!sub.cancel_at_period_end, open, allowance: sub.allowance_micros + sub.topup_micros, used: sub.period_used_micros, pays: sub.customer_ref.startsWith('cus_') };
}

async function reminderOf(ctx: Ctx): Promise<MyMe['reminder']> {
  const [r, devices, paused] = await Promise.all([
    ctx.db.prepare('SELECT minute, chosen, stopped FROM reminder_settings WHERE user_id=?').bind(ctx.owner).first<{ minute: number; chosen: number; stopped: number }>(),
    ctx.db.prepare('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id=?').bind(ctx.owner).first<number>('n'), ctx.db.prepare('SELECT reminders_paused_until p FROM prefs WHERE owner=?').bind(ctx.owner).first<number>('p'),
  ]);
  return { on: !!r && !r.stopped, asked: !!r, chosen: !!r?.chosen, minute: r?.minute ?? 480, pausedUntil: paused && paused > ctx.now ? paused : 0, devices: devices ?? 0, key: ctx.env.VAPID_PUBLIC ?? '' };
}

const me = op({
  name: 'me', summary: 'Who is signed in, their plan, preferences and counts.', reach: 'core', writes: false, free: true,
  detail: '`plan.open` is false once a plan has ended: what they have can still be read and exported, and nothing new is made or judged.',
  input: z.object({}),
  async run(ctx): Promise<MyMe> {
    const one = <T>(sql: string) => ctx.db.prepare(sql).bind(ctx.owner).first<T>();
    const [prefs, sub, reminder, agents, readwise, counts, zone, runs, { open }, mind] = await Promise.all([
      one<{ minutes: number; voice: string; rate: number; read_aloud: number; sound: number; touch: number; zone_chosen: number }>('SELECT * FROM prefs WHERE owner=?'),
      one<PlanRow>('SELECT * FROM subscriptions WHERE user_id=?'), reminderOf(ctx),
      ctx.db.prepare('SELECT id,name,can_add,created_at,last_used FROM agent_tokens WHERE user_id=? AND revoked_at=0 ORDER BY id').bind(ctx.owner).all<{ id: number; name: string; can_add: number; created_at: number; last_used: number }>(),
      one<{ sealed: string | null; synced_at: string | null }>('SELECT sealed, synced_at FROM readwise_connections WHERE user_id=?'),
      one<{ topics: number; ideas: number; answers: number }>('SELECT (SELECT COUNT(*) FROM topic WHERE owner=?1 AND deleted_at=0 AND archived_at=0) topics, (SELECT COUNT(*) FROM idea i JOIN topic t ON t.id=i.topic WHERE i.owner=?1 AND i.deleted_at=0 AND i.archived_at=0 AND t.deleted_at=0 AND t.archived_at=0) ideas, (SELECT COUNT(*) FROM answer WHERE owner=?1 AND void=0) answers'),
      one<{ tz: string }>('SELECT tz FROM users WHERE id=?'), runsIt(ctx), allowance(ctx), one<MindRow>(MIND),
    ]);
    return {
      email: ctx.email, tz: ctx.tz, zone: { kept: zone?.tz ?? 'UTC', chosen: !!prefs?.zone_chosen }, local: ctx.env.LOCAL === '1', runs, reminder, plan: planOf(sub, open),
      prefs: { minutes: prefs?.minutes ?? 10, voice: prefs && isVoice(prefs.voice) ? prefs.voice : VOICES[0].id, rate: prefs?.rate ?? 1, readAloud: !!prefs?.read_aloud, sound: prefs ? !!prefs.sound : true, touch: prefs ? !!prefs.touch : true },
      agents: agents.results.map((a) => ({ id: a.id, name: a.name, writes: !!a.can_add, added: a.created_at * 1000, lastUsed: a.last_used * 1000 })), readwise: { connected: !!readwise?.sealed, syncedAt: readwise?.synced_at ? Date.parse(readwise.synced_at) : 0 }, counts: counts ?? { topics: 0, ideas: 0, answers: 0 }, mind: mind?.weights ? mindFrom(mind) : null,
    };
  },
});

const isVoice = (id: string) => VOICES.some((v) => v.id === id);
/** Asked of the clock itself: browsers name some zones differently (Asia/Kolkata, Asia/Calcutta) and both are right. */
const isZone = (tz: string) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };
const set_prefs = op({
  name: 'set_prefs', summary: 'Change minutes a day, voice, sound, touch or time zone.', reach: 'core', writes: true, free: true,
  input: z.object({
    minutes: z.number().int().min(1).max(240).optional(), voice: z.string().refine(isVoice, `That is not a voice. Use ${VOICES.map((v) => v.id).join(' or ')}.`).optional(), rate: z.number().min(0.5).max(2).optional(), readAloud: z.boolean().optional(), sound: z.boolean().optional(), touch: z.boolean().optional(),
    tz: z.string().max(60).refine(isZone, 'That is not a time zone. Use a name like America/Chicago.').optional().describe('IANA time zone, like America/Chicago'),
    follow: z.boolean().default(false).describe('With tz: where the device is now. Keep following it instead of staying with this one'),
  }),
  async run(ctx, { tz, follow, readAloud, ...rest }) {
    const set = Object.entries({ ...rest, read_aloud: readAloud, zone_chosen: tz === undefined ? undefined : !follow }).filter(([, v]) => v !== undefined).map(([k, v]) => [k, typeof v === 'boolean' ? Number(v) : v] as const);
    await ctx.db.batch([
      insert(ctx.db, 'prefs', { owner: ctx.owner }, 'OR IGNORE'),
      ...(set.length ? [ctx.db.prepare(`UPDATE prefs SET ${set.map(([k]) => k + '=?').join(',')} WHERE owner=?`).bind(...set.map(([, v]) => v), ctx.owner)] : []),
    ]);
    if (tz) await move(ctx.db, ctx.owner, tz === 'UTC' ? 'Etc/UTC' : tz, ctx.now);   // plain UTC in the column means nobody has said yet
    return { ok: true };
  },
});

// ── The daily question ───────────────────────────────────────────────────────

const remind = op({
  name: 'remind', summary: 'Set when the daily question arrives, turn it off, or pause it.', reach: 'core', writes: true, free: true,
  detail: 'One question a day at most, on the person’s own devices. Without a time it comes when they usually study. It cannot reach a device until they allow notifications there, in the app.',
  input: z.object({ on: z.boolean().optional(), minute: z.number().int().min(0).max(1439).nullable().optional().describe('Minutes after midnight, local time. null: when they usually study'), pause: z.number().int().min(0).max(365).optional().describe('Days to stay quiet. 0 ends a pause.') }),
  async run(ctx, { on, minute, pause }): Promise<MyMe['reminder']> {
    const stopped = on === undefined ? (minute === undefined ? 1 : 0) : Number(!on);
    await ctx.db.batch([
      ctx.db.prepare('INSERT INTO reminder_settings(user_id,minute,timezone,threshold,stopped) VALUES(?,480,?,1,?) ON CONFLICT(user_id) DO NOTHING').bind(ctx.owner, ctx.tz, stopped),
      ...(on === undefined ? [] : [ctx.db.prepare('UPDATE reminder_settings SET stopped=? WHERE user_id=?').bind(stopped, ctx.owner)]),
      ...(minute === undefined ? [] : [ctx.db.prepare('UPDATE reminder_settings SET minute=COALESCE(?,minute), chosen=? WHERE user_id=?').bind(minute, Number(minute !== null), ctx.owner)]),
      // Someone who changes this has come back to it, so it starts daily again.
      ctx.db.prepare('INSERT INTO prefs(owner) VALUES(?1) ON CONFLICT(owner) DO UPDATE SET reminders_ignored=0').bind(ctx.owner),
      ...(pause === undefined ? [] : [ctx.db.prepare('UPDATE prefs SET reminders_paused_until=? WHERE owner=?').bind(pause ? ctx.now + pause * DAY : 0, ctx.owner)]),
    ]);
    await schedule(ctx.db, ctx.owner, ctx.now);
    return reminderOf(ctx);
  },
});

const push_subscribe = op({
  name: 'push_subscribe', summary: 'Let this device receive the daily question.', reach: 'app', writes: true, free: true,
  input: z.object({ endpoint: z.url().max(2000), keys: z.object({ p256dh: z.string().regex(/^[\w-]{80,100}=*$/), auth: z.string().regex(/^[\w-]{20,30}=*$/) }), again: z.boolean().default(false).describe('Only the address of this device is new. Nothing else changes.') }),
  async run(ctx, { endpoint, keys, again }): Promise<MyMe['reminder']> {
    if (!canPushTo(ctx.env, endpoint)) throw new Fault('bad_input', 'That is not an address a notification can be sent to.');
    // A device belongs to whoever signed up on it. The next person on the same browser gets an address of their own.
    const kept = await ctx.db.prepare('INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth_secret,home) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(endpoint) DO UPDATE SET p256dh=?3, auth_secret=?4, home=?5 WHERE user_id=?1 RETURNING id').bind(ctx.owner, endpoint, keys.p256dh, keys.auth, ctx.home).first();
    if (!kept) throw new Fault('clash', 'This device already receives someone else’s questions.', 'Turn notifications off and on again.');
    return again ? reminderOf(ctx) : remind.run(ctx, { on: true });
  },
});
const push_unsubscribe = op({
  name: 'push_unsubscribe', summary: 'Stop a device receiving the daily question.', reach: 'app', writes: true, free: true, input: z.object({ endpoint: z.url().max(2000).optional().describe('Leave it out for every device') }),
  async run(ctx, { endpoint }): Promise<MyMe['reminder']> { await ctx.db.prepare('DELETE FROM push_subscriptions WHERE user_id=?1 AND (?2 IS NULL OR endpoint=?2)').bind(ctx.owner, endpoint ?? null).run(); return reminderOf(ctx); },
});
const push_test = op({
  name: 'push_test', summary: 'Send today’s question to your devices now.', reach: 'app', writes: true, free: true, input: z.object({}),
  async run(ctx): Promise<{ sent: number }> {
    const again = await ctx.db.prepare('UPDATE push_subscriptions SET test_at=unixepoch() WHERE user_id=? AND test_at<unixepoch()-5 RETURNING id').bind(ctx.owner).all();
    if (!again.results.length) { if ((await reminderOf(ctx)).devices) throw new Fault('slow_down', 'One was sent a moment ago.', 'Give it a few seconds.'); throw new Fault('not_found', 'No device here receives questions yet.', 'Turn the daily question on.'); }
    const ask = (await pick(ctx)) ?? (await any(ctx));
    if (!ask) throw new Fault('not_found', 'There is nothing to ask yet.', 'Learn something first.');
    return { sent: await pushAll(ctx.env, ctx.owner, message(ask, ctx.now), (e) => ctx.later(report(ctx.env, e, { route: '/api/v2/push_test', part: 'request' }))) };
  },
});

// ── Agents ───────────────────────────────────────────────────────────────────

const create_token = op({
  name: 'create_token', summary: 'Make a token for an agent.', reach: 'app', writes: true, free: true,
  input: z.object({ name: z.string().trim().min(1).max(60), writes: z.boolean().default(true) }),
  run: (ctx, { name, writes }): Promise<{ id: number; token: string }> => makeToken(ctx.db, ctx.owner, name, writes),
});
const revoke_token = op({
  name: 'revoke_token', summary: 'Stop a token working.', reach: 'app', writes: true, free: true,
  input: z.object({ id: z.number().int(), undo: z.boolean().default(false).describe('Take it back, within a minute') }),
  async run(ctx, { id, undo }): Promise<{ ok: true }> { await revokeToken(ctx.db, ctx.owner, id, undo); return { ok: true }; },
});

// ── Money ────────────────────────────────────────────────────────────────────

const billing = op({
  name: 'billing', summary: 'Open the page to subscribe or manage a plan.', reach: 'app', writes: true, free: true,
  input: z.object({ to: z.enum(['subscribe', 'manage']) }),
  async run(ctx, { to }): Promise<{ url: string }> {
    const sub = await ctx.db.prepare('SELECT customer_ref, subscription_ref, status FROM subscriptions WHERE user_id=?').bind(ctx.owner).first<PlanRow>(), pays = !!sub?.customer_ref.startsWith('cus_');
    if (!sub) throw new Fault('not_found', 'There is no plan here.', 'Sign out and in again.');
    if (stripeMode(ctx.env) === 'off') throw new Fault('busy', 'Billing is closed right now. Nothing about your plan has changed.', 'Try again later.');
    if (to === 'subscribe' && pays && sub.status !== 'ended') throw new Fault('clash', 'You already have a subscription.', 'Open Manage plan.');
    if (to === 'manage' && !pays) throw new Fault('clash', 'No payment method is connected.', 'Subscribe first.');
    try { return { url: to === 'manage' ? await portal(ctx.env, ctx.home, sub.customer_ref) : await checkout(ctx.env, ctx.home, { id: ctx.owner, email: ctx.email, customer: sub.customer_ref, subscription: sub.subscription_ref }) }; }
    catch (e) { console.error('billing', e); throw new Fault('busy', 'The payment page would not open. You have not been charged.', 'Try again in a minute.', e); }
  },
});

// ── Saying something, and leaving ────────────────────────────────────────────

const feedback = op({
  name: 'feedback', summary: 'Tell the people who make Scry something, with a picture of the screen if you like.', reach: 'more', writes: true, free: true,
  input: z.object({ say: z.string().trim().max(4000).default(''), screenshot: z.string().max(3_000_000).optional().describe('A PNG under 512 KB as a data: URL'), at: z.string().max(300).default('').describe('Where in the app') }).refine((n) => n.say || n.screenshot, { path: ['say'], message: 'Say something, or send a picture.' }),
  async run(ctx, note): Promise<{ ok: true }> { await keepNote(ctx, note); return { ok: true }; },
});
const read_feedback = op({
  name: 'read_feedback', summary: 'What people have sent, newest first. Only for whoever runs this Scry; null for everyone else.', reach: 'app', writes: false, free: true,
  input: z.object({ before: z.number().int().default(Number.MAX_SAFE_INTEGER) }),
  async run(ctx, { before }): Promise<{ notes: Note[] | null }> { return { notes: (await runsIt(ctx)) ? await notes(ctx, before) : null }; },
});

const delete_account = op({
  name: 'delete_account', summary: 'Delete everything, for good.', reach: 'app', writes: true, free: true, input: z.object({ email: z.string().describe('Typed again, to be sure') }),
  async run(ctx, { email }): Promise<{ ok: true }> {
    if (email.trim().toLowerCase() !== ctx.email.toLowerCase()) throw new Fault('bad_input', 'That is not the address you sign in with.', `Type ${ctx.email} to delete everything.`);
    await leave(ctx); return { ok: true };
  },
});

export const ops = { me, set_prefs, remind, push_subscribe, push_unsubscribe, push_test, create_token, revoke_token, billing, feedback, read_feedback, delete_account };

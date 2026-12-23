import { Fault, type Ctx } from '../env.ts';
import type { Route } from './routes.ts';

/** Production's rules: a call holds money first, then settles to what it really cost. A hold older than ten minutes is a crashed call and no longer counts. */
const STALE = 600;
/** A visitor answering the question on the home page. They have no allowance; `account/sample.ts` limits how many there can be in a day. */
export const NOBODY = -1;

export interface Allowance { open: boolean; left: number; state: string; until: number }

export async function allowance(ctx: Ctx): Promise<Allowance> {
  const now = Math.floor(ctx.now / 1000);
  const row = await ctx.db.prepare(`SELECT status, customer_ref, period_end, past_due_since, allowance_micros a, period_used_micros u, topup_micros t, period_overage_micros o,
    (SELECT COALESCE(SUM(amount),0) FROM reservations r WHERE r.user_id=s.user_id AND r.created_at>?1) held FROM subscriptions s WHERE user_id=?2`).bind(now - STALE, ctx.owner)
    .first<{ status: string; customer_ref: string; period_end: number; past_due_since: number; a: number; u: number; t: number; o: number; held: number }>();
  if (!row) return { open: false, left: 0, state: 'none', until: 0 };
  const open = row.status === 'active' || (row.status === 'trialing' && (row.customer_ref !== '' || row.period_end > now)) || (row.status === 'past_due' && row.past_due_since >= now - 604_800);
  return { open, left: row.a - row.u + (row.t || (row.customer_ref ? 0 : -row.o)) - row.held, state: row.status, until: row.period_end * 1000 };
}

/** What may be used without being asked. Never the last third of a month: that is for what the person asks for. */
export async function unasked(ctx: Ctx): Promise<number> {
  const [a, month] = await Promise.all([allowance(ctx), ctx.db.prepare('SELECT allowance_micros FROM subscriptions WHERE user_id=?').bind(ctx.owner).first<number>('allowance_micros')]);
  return a.open ? a.left - (month ?? 0) / 3 : 0;
}

export async function hold(ctx: Ctx, amount: number): Promise<string> {
  if (ctx.owner === NOBODY) return '';
  const a = await allowance(ctx);
  if (!a.open) throw new Fault('plan', 'Your plan has ended.', 'Open Settings, then Plan.');
  if (a.left < amount) throw new Fault('plan', 'This month’s allowance is used up.', 'Studying what you have still works. New material starts again when your plan renews.');
  const id = crypto.randomUUID();
  await ctx.db.prepare('INSERT INTO reservations(id,user_id,amount,created_at) VALUES(?,?,?,?)').bind(id, ctx.owner, amount, Math.floor(Date.now() / 1000)).run();
  return id;
}

export async function settle(ctx: Ctx, id: string, route: Route, cost: number, tokens: { in: number; out: number } = { in: 0, out: 0 }) {
  if (ctx.owner === NOBODY) return;
  const micros = Math.max(0, Math.ceil(cost * 1e6));
  await ctx.db.batch([
    ctx.db.prepare('DELETE FROM reservations WHERE id=?').bind(id),
    ctx.db.prepare('INSERT INTO usage(user_id,at,kind,model,input_tokens,output_tokens,cost_micros) VALUES(?,?,?,?,?,?,?)').bind(ctx.owner, Math.floor(Date.now() / 1000), route.kind, route.model, tokens.in, tokens.out, micros),
    ctx.db.prepare(`UPDATE subscriptions SET topup_micros=MAX(0,topup_micros-MAX(0,period_used_micros+?1-allowance_micros)), period_overage_micros=period_overage_micros+MAX(0,MAX(0,period_used_micros+?1-allowance_micros)-topup_micros),
      period_used_micros=MIN(allowance_micros,period_used_micros+?1) WHERE user_id=?2`).bind(micros, ctx.owner),
  ]);
}
export const release = (ctx: Ctx, id: string) => ctx.db.prepare('DELETE FROM reservations WHERE id=?').bind(id).run();

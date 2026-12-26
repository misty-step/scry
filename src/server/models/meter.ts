import { Fault, type Ctx } from '../env.ts';
import type { Route } from './routes.ts';

/** Production's rules: a call holds money first, then settles to what it really cost. A hold older than ten minutes is a crashed call and no longer counts. */
const STALE = 600;
/** A visitor answering the question on the home page. They have no allowance; `account/sample.ts` limits how many there can be in a day. */
export const NOBODY = -1;

export interface Allowance { open: boolean; left: number; state: string; until: number }

// Checking the balance and putting money aside must be one statement. Two jobs may start at once.
const BALANCE = `SELECT status, period_end,
  (status='active' OR (status='trialing' AND (customer_ref<>'' OR period_end>?1)) OR (status='past_due' AND past_due_since>=?1-604800)) AS open,
  allowance_micros - period_used_micros + CASE WHEN topup_micros<>0 THEN topup_micros WHEN customer_ref='' THEN -period_overage_micros ELSE 0 END AS remaining,
  (SELECT COALESCE(SUM(amount),0) FROM reservations r WHERE r.user_id=s.user_id AND r.created_at>?1-${STALE}) AS held
  FROM subscriptions s WHERE user_id=?2`;

async function balance(ctx: Ctx) {
  return ctx.db.prepare(BALANCE).bind(Math.floor(ctx.now / 1000), ctx.owner)
    .first<{ status: string; period_end: number; open: number; remaining: number; held: number }>();
}

export async function allowance(ctx: Ctx): Promise<Allowance> {
  const row = await balance(ctx);
  if (!row) return { open: false, left: 0, state: 'none', until: 0 };
  return { open: !!row.open, left: row.remaining - row.held, state: row.status, until: row.period_end * 1000 };
}

/** What may be used without being asked. Never the last third of a month: that is for what the person asks for. */
export async function unasked(ctx: Ctx): Promise<number> {
  const [a, month] = await Promise.all([allowance(ctx), ctx.db.prepare('SELECT allowance_micros FROM subscriptions WHERE user_id=?').bind(ctx.owner).first<number>('allowance_micros')]);
  return a.open ? a.left - (month ?? 0) / 3 : 0;
}

/** A job can try again when another call settles, even if it settled before the job saw this error. */
export class Reserved extends Fault {}

export async function hold(ctx: Ctx, amount: number): Promise<string> {
  if (ctx.owner === NOBODY) return '';
  const id = crypto.randomUUID();
  const made = await ctx.db.prepare(`INSERT INTO reservations(id,user_id,amount,created_at)
    SELECT ?3,?2,?4,?5 FROM (${BALANCE}) WHERE open AND remaining-held>=?4 RETURNING id`)
    .bind(Math.floor(ctx.now / 1000), ctx.owner, id, amount, Math.floor(Date.now() / 1000)).first();
  if (made) return id;
  const row = await balance(ctx);
  if (!row?.open) throw new Fault('plan', 'Your plan has ended.', 'Open Settings, then Plan.');
  if (row.remaining >= amount) throw new Reserved('plan', 'Some of your allowance is set aside for work in progress.', 'Try again in a moment.');
  if (row.remaining > 0) throw new Fault('plan', 'There is not enough allowance left for this.', 'Try a smaller part or wait until your plan renews.');
  throw new Fault('plan', 'This month’s allowance is used up.', 'Studying what you have still works. New material starts again when your plan renews.');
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

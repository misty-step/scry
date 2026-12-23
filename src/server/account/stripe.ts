import { PLAN } from '../../shared/account.ts';
import { Declined, type Env } from '../env.ts';
import { localSecret, verify } from './signature.ts';
import { standIn } from './simulator.ts';

/**
 * Production's money code, kept rule for rule. Plans change only through signed events, and only to what Stripe says now.
 *
 * One mode, never two. A live address needs a live key unless STRIPE_MODE=test asks for Stripe's test side, which never takes a live key.
 * On someone's own machine it is always the stand-in, whatever keys are lying around.
 */
export type Mode = 'live' | 'test' | 'local' | 'off';
export function stripeMode(env: Env & { STRIPE_MODE?: string }): Mode {
  if (env.LOCAL === '1') return 'local';
  const key = env.STRIPE_SECRET_KEY ?? '', test = /^(sk|rk)_test_/.test(key), live = /^(sk|rk)_live_/.test(key);
  if (!env.STRIPE_PRICE_ID?.startsWith('price_') || !env.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_')) return 'off';
  if (env.STRIPE_MODE === 'test') return test ? 'test' : 'off';
  return live ? 'live' : 'off';
}
const webhookSecret = async (env: Env) => { const mode = stripeMode(env); return mode === 'local' ? localSecret(env) : mode === 'off' ? '' : env.STRIPE_WEBHOOK_SECRET!; };
/** What a paid month may cost. On someone's own machine they pay the provider themselves, so it is only a guard against runaway spending. */
export const monthly = (env: Env) => Number(env.ALLOWANCE_MICROS) || (env.LOCAL === '1' ? 25_000_000 : PLAN.allowanceMicros);

async function call<T>(env: Env, method: 'GET' | 'POST' | 'DELETE', path: string, form?: Record<string, string>, once?: string): Promise<T> {
  const request = new Request(`${env.STRIPE_API ?? 'https://api.stripe.com'}/v1/${path}`, {
    // Nothing here ever moves. "manual" hands a redirect back as it is, which is not ok, so it fails below. The Workers runtime refuses "error".
    method, redirect: 'manual', signal: AbortSignal.timeout(8000), body: form ? new URLSearchParams(form) : undefined,
    headers: { authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, ...(once ? { 'idempotency-key': once } : {}) },
  });
  const r = await (stripeMode(env) === 'local' ? standIn(env, request) : fetch(request));
  if (!r.ok) { const code = (await r.json<{ error?: { code?: string } }>().catch(() => null))?.error?.code ?? ''; throw new Declined('Stripe', r.status, /^[a-z_]{3,60}$/.test(code) ? code : ''); }
  return r.json<T>();
}

interface Hosted { url: string; livemode: boolean }
/** Only ever send someone to Stripe's own page, in the mode we asked in. */
function hosted(env: Env, page: Hosted, where: string) {
  const mode = stripeMode(env), ok = page.livemode === (mode === 'live') && (mode === 'local' ? new URL(page.url).pathname.includes('/api/local/stripe/') : new URL(page.url).origin === where);
  if (!ok) throw new Error('Unexpected Stripe page');
  return page.url;
}

export interface Payer { id: number; email: string; customer: string; subscription: string }
export async function checkout(env: Env, home: string, who: Payer): Promise<string> {
  const uid = String(who.id);
  // The same tap twice within ten minutes is one checkout. A plan that has ended since makes it a new one.
  const once = `scry-checkout-${uid}-${who.subscription}-${Math.floor(Date.now() / 600_000)}`;
  return hosted(env, await call<Hosted>(env, 'POST', 'checkout/sessions', {
    mode: 'subscription', 'line_items[0][price]': env.STRIPE_PRICE_ID ?? 'price_local', 'line_items[0][quantity]': '1',
    success_url: home + 'settings/plan?checkout=done', cancel_url: home + 'settings/plan',
    client_reference_id: uid, 'metadata[scry_user]': uid, 'subscription_data[metadata][scry_user]': uid,
    ...(who.customer.startsWith('cus_') ? { customer: who.customer } : { customer_email: who.email }),
  }, once), 'https://checkout.stripe.com');
}
export const portal = async (env: Env, home: string, customer: string) =>
  hosted(env, await call<Hosted>(env, 'POST', 'billing_portal/sessions', { customer, return_url: home + 'settings/plan' }), 'https://billing.stripe.com');
/** Someone is leaving for good: end what they pay for, at once, and forget their card and address. Stripe keeps its own receipts. */
export const forget = (env: Env, customer: string) => call(env, 'DELETE', 'customers/' + encodeURIComponent(customer));

export interface Subscription {
  id: string; object?: 'subscription'; customer: string; status: string; cancel_at_period_end: boolean; cancel_at?: number | null;
  current_period_start?: number; current_period_end?: number; items?: { data: { current_period_start?: number; current_period_end?: number; price?: { id: string } }[] }; metadata?: Record<string, string> | null;
}
export interface StripeEvent { id: string; type: string; created: number; livemode: boolean; data: { object: Record<string, any> } }

const STATUS: Record<string, string> = { trialing: 'trialing', active: 'active', past_due: 'past_due', unpaid: 'past_due', incomplete: 'past_due', canceled: 'ended', incomplete_expired: 'ended' };

/** What Stripe holds now, never the copy inside an event, which may be old or out of order. */
const latest = (env: Env, ref: string | Subscription) => call<Subscription>(env, 'GET', 'subscriptions/' + encodeURIComponent(typeof ref === 'string' ? ref : ref.id));

/** Whether it stops by itself. Stripe says so in one of two ways: newer subscriptions ("flexible" billing) get a day to end on, and their flag stays false. */
export const ends = (sub: Pick<Subscription, 'cancel_at_period_end' | 'cancel_at'>) => sub.cancel_at_period_end || !!sub.cancel_at;

/**
 * Bring one person's plan up to Stripe's. Every guard is inside the UPDATE, so two deliveries at once cannot both grant a fresh allowance:
 * that needs a new subscription or a later paid period. An ended subscription never returns, and an unrelated one can only attach to someone who is not paying.
 */
export function sync(env: Env, sub: Subscription, hint: unknown, now: number): D1PreparedStatement | null {
  const status = STATUS[sub.status], item = sub.items?.data?.[0], start = sub.current_period_start ?? item?.current_period_start ?? 0, end = sub.current_period_end ?? item?.current_period_end ?? 0;
  const uid = /^\d{1,15}$/.test(String(hint ?? '')) ? Number(hint) : 0;
  if (!status || !sub.id || !sub.customer || !end) return null;
  const fresh = `(subscription_ref<>?3 OR (?4 IN ('active','trialing') AND ?6>period_end))`;
  // An unpaid renewal keeps the period it failed to pay for, so a late payment that moves the period on still starts a fresh allowance.
  const on = `(subscription_ref<>?3 OR (?6>=period_end AND ?4<>'past_due'))`;
  return env.DB.prepare(`UPDATE subscriptions SET
    allowance_micros=CASE WHEN ${fresh} THEN ?9 ELSE allowance_micros END,
    period_used_micros=CASE WHEN ${fresh} THEN 0 ELSE period_used_micros END,
    period_overage_micros=CASE WHEN ${fresh} THEN 0 ELSE period_overage_micros END,
    past_due_since=CASE WHEN ?4<>'past_due' THEN 0 WHEN past_due_since>0 AND subscription_ref=?3 THEN past_due_since ELSE ?8 END,
    card_error=CASE WHEN ?4='past_due' THEN card_error ELSE '' END,
    trial_end=CASE WHEN ?4='trialing' THEN ?6 ELSE 0 END,
    period_start=CASE WHEN ${on} THEN ?5 ELSE period_start END,
    period_end=CASE WHEN ${on} THEN ?6 ELSE period_end END,
    customer_ref=?2, subscription_ref=?3, status=?4, cancel_at_period_end=?7
    WHERE user_id=COALESCE((SELECT user_id FROM subscriptions WHERE subscription_ref=?3),?1) AND (
      (subscription_ref=?3 AND status<>'ended' AND (?6>=period_end OR ?4='ended')) OR
      (subscription_ref<>?3 AND ?4<>'ended' AND (customer_ref NOT LIKE 'cus\\_%' ESCAPE '\\' OR status='ended')))`)
    .bind(uid, sub.customer, sub.id, status, start, end, ends(sub) ? 1 : 0, now, monthly(env));
}

/**
 * Several products share one Stripe account, and every address is told about all of them. Someone else's `client_reference_id` can be the same number
 * as one of our people, so what a thing is comes before whose it is: it has our price, or we made it and said so, or it is a plan we already know.
 */
export const about = (env: Env, sub: Subscription) => !!sub.metadata?.scry_user || !!sub.items?.data.some((i) => i.price?.id === env.STRIPE_PRICE_ID);
/** Told from the event alone, so that nothing is asked of Stripe about another product. */
async function ours(env: Env, payload: string, o: Record<string, any>, ref: string | null): Promise<boolean> {
  return !!o.metadata?.scry_user || !!o.parent?.subscription_details?.metadata?.scry_user || !!o.subscription_details?.metadata?.scry_user || (!!env.STRIPE_PRICE_ID && payload.includes(`"${env.STRIPE_PRICE_ID}"`)) || !!(ref && (await env.DB.prepare('SELECT 1 FROM subscriptions WHERE subscription_ref=?').bind(ref).first()));
}

/** Newer versions of Stripe's API moved an invoice's subscription. Take it from either place. */
const billed = (o: Record<string, any>): string | null => [o.subscription, o.parent?.subscription_details?.subscription].find((x) => typeof x === 'string') ?? null;
const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

export interface Receipt { event: string; type: string; result: string }
/**
 * The one way in for signed events, from Stripe or the stand-in. An event is recorded in the same transaction as what it does,
 * so the same event again is acknowledged and changes nothing.
 */
export async function receive(env: Env, payload: string, header: string): Promise<{ status: 200 | 400; receipt: Receipt }> {
  const mode = stripeMode(env), refuse = (result: string, seen: Partial<Receipt> = {}) => ({ status: 400 as const, receipt: { event: '', type: '', ...seen, result } });
  if (mode === 'off') return refuse('billing-disabled');
  if (!(await verify(await webhookSecret(env), payload, header))) return refuse('bad-signature');
  let ev: StripeEvent; try { ev = JSON.parse(payload); } catch { return refuse('malformed'); }
  const seen = { event: String(ev.id), type: String(ev.type) }, done = (result: string) => ({ status: 200 as const, receipt: { ...seen, result } });
  if (!/^evt_\w+$/.test(seen.event) || !ev.data?.object) return refuse('malformed', seen);
  if (ev.livemode !== (mode === 'live')) return refuse('wrong-mode', seen);
  const db = env.DB, o = ev.data.object, now = Math.floor(Date.now() / 1000), work: D1PreparedStatement[] = [];
  if (await db.prepare('SELECT 1 FROM processed_events WHERE id=?').bind(ev.id).first()) return done('duplicate');

  const ref = ev.type.startsWith('customer.subscription.') ? String(o.id) : ev.type.startsWith('invoice.') ? billed(o) : typeof o.subscription === 'string' ? o.subscription : null;
  if (!(await ours(env, payload, o, ref))) return done('not-ours');

  let sub: Subscription | null = null, hint: unknown;
  if (ev.type === 'checkout.session.completed') {
    if (o.mode === 'subscription' && ref) { sub = await latest(env, ref); hint = o.client_reference_id; }
  } else if (ev.type.startsWith('customer.subscription.')) {
    sub = await latest(env, o as Subscription); hint = o.metadata?.scry_user;
  } else if (ev.type === 'invoice.paid' || ev.type === 'invoice.payment_failed') {
    const paid = ev.type === 'invoice.paid', cents = paid ? o.amount_paid : o.amount_due, span = o.lines?.data?.[0]?.period;
    if (ref) {
      if (Number.isSafeInteger(cents) && cents > 0) work.push(db.prepare(`INSERT INTO ledger(user_id,at,kind,description,amount_cents,status,ref) SELECT user_id,?,'charge',?,?,?,? FROM subscriptions WHERE subscription_ref=? ON CONFLICT(ref) DO NOTHING`)
        .bind(ev.created || now, `Scry, ${span?.end ? `${day(span.start)} to ${day(span.end)}` : 'one month'}${paid ? '' : ' (card failed)'}`, cents, paid ? 'paid' : 'failed', ev.id, ref));
      sub = await latest(env, ref);
      if (!paid) work.push(db.prepare(`UPDATE subscriptions SET card_error=? WHERE subscription_ref=? AND status='past_due'`).bind('Your card was declined. Replace it in Manage plan.', ref));
    }
  }
  if (sub && !about(env, sub) && !(await env.DB.prepare('SELECT 1 FROM subscriptions WHERE subscription_ref=?').bind(sub.id).first())) return done('not-ours');
  // Events come in any order. An invoice does not say whose it is, but the plan it is for does, so the first payment is in the ledger even when it comes first.
  const update = sub && sync(env, sub, hint ?? sub.metadata?.scry_user, now);
  // The record first; the card's error after the status it explains.
  const [first] = await db.batch([db.prepare('INSERT INTO processed_events(id,at) VALUES(?,?) ON CONFLICT DO NOTHING').bind(ev.id, now), ...(update ? [update] : []), ...work]);
  if (!first!.meta.changes) return done('duplicate');
  // "processed" means checked against the plan once. The guards in the SQL decide whether it changed anything.
  return done(update || work.length ? 'processed' : 'ignored');
}

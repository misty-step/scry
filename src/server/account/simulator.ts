import { PLAN, price } from '../../shared/account.ts';
import type { Env } from '../env.ts';
import type { StripeEvent, Subscription } from './stripe.ts';

/**
 * Stands in for Stripe on someone's own machine: it answers the calls Scry makes and has two pages that plainly are not Stripe's.
 * It never changes a plan itself. Each choice becomes an event, signed and sent to the same address the real ones come to.
 * Every function goes through `shelf`, which refuses anywhere but on someone's own machine.
 */
const MONTH = 30 * 86_400, seconds = () => Math.floor(Date.now() / 1000), newId = (kind: string) => `${kind}_local${crypto.randomUUID().replaceAll('-', '')}`;
interface Checkout { customer: string; email: string; to: string; back: string; paid: boolean }
interface Portal { customer: string; back: string }

async function shelf(env: Env) {
  if (env.LOCAL !== '1') throw new Error('The payment stand-in only exists on someone’s own machine.');
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS local_stripe(id TEXT PRIMARY KEY, owner INTEGER NOT NULL, body TEXT NOT NULL)').run();
  return env.DB;
}
async function get<T>(env: Env, id: string): Promise<{ owner: number; body: T } | null> { const r = await (await shelf(env)).prepare('SELECT owner, body FROM local_stripe WHERE id=?').bind(id).first<{ owner: number; body: string }>(); return r && { owner: r.owner, body: JSON.parse(r.body) as T }; }
const put = async (env: Env, id: string, owner: number, body: object) => { await (await shelf(env)).prepare('INSERT OR REPLACE INTO local_stripe(id,owner,body) VALUES(?,?,?)').bind(id, owner, JSON.stringify(body)).run(); };
const subscriptionOf = async (env: Env, customer: string) => { const r = await (await shelf(env)).prepare(`SELECT body FROM local_stripe WHERE id LIKE 'sub\\_%' ESCAPE '\\' AND json_extract(body,'$.customer')=? ORDER BY rowid DESC LIMIT 1`).bind(customer).first<string>('body'); return r ? (JSON.parse(r) as Subscription) : null; };

/** The few calls Scry makes, answered in Stripe's shapes. */
export async function standIn(env: Env, request: Request): Promise<Response> {
  const url = new URL(request.url), path = url.pathname.replace(/^\/v1\//, ''), form = new URLSearchParams(request.method === 'POST' ? await request.text() : ''), f = (k: string) => form.get(k) ?? '';
  const no = (status: number, message: string) => Response.json({ error: { type: 'invalid_request_error', message } }, { status }), here = (id: string, from: string) => new URL('../api/local/stripe/' + id, from).href;
  if (request.method === 'POST' && path === 'checkout/sessions') {
    const owner = Number(f('client_reference_id'));
    if (f('mode') !== 'subscription' || !f('line_items[0][price]') || f('line_items[0][quantity]') !== '1' || !owner || f('subscription_data[metadata][scry_user]') !== String(owner) || !f('success_url')) return no(400, 'A required parameter is missing.');
    const customer = f('customer'), email = customer ? ((await get<{ email: string }>(env, customer))?.body.email ?? '') : f('customer_email');
    if (!email) return no(400, 'No such customer.');
    const id = 'cs_local_' + (request.headers.get('idempotency-key') ?? crypto.randomUUID()).replace(/\W/g, '_');
    if (!(await get(env, id))) await put(env, id, owner, { customer, email, to: f('success_url'), back: f('cancel_url'), paid: false } satisfies Checkout);
    return Response.json({ id, object: 'checkout.session', livemode: false, url: here(id, f('success_url')) });
  }
  if (request.method === 'POST' && path === 'billing_portal/sessions') {
    const c = await get(env, f('customer')); if (!c) return no(400, 'No such customer.');
    const id = newId('bps'); await put(env, id, c.owner, { customer: f('customer'), back: f('return_url') } satisfies Portal);
    return Response.json({ id, object: 'billing_portal.session', livemode: false, url: here(id, f('return_url')) });
  }
  const ref = decodeURIComponent(path.split('/')[1] ?? '');
  if (request.method === 'GET' && path.startsWith('subscriptions/sub_')) { const s = await get<Subscription>(env, ref); return s ? Response.json(s.body) : no(404, 'No such subscription.'); }
  if (request.method === 'DELETE' && path.startsWith('customers/cus_')) {
    const c = await get(env, ref); if (!c) return no(404, 'No such customer.');
    await (await shelf(env)).prepare('DELETE FROM local_stripe WHERE owner=?').bind(c.owner).run();
    return Response.json({ id: ref, object: 'customer', deleted: true });
  }
  return no(404, 'Unrecognized request URL.');
}

export interface Desk { title: string; says: string; choices: { do: string; say: string; main?: boolean }[]; later?: { do: string; say: string }[]; back: string }
const date = (t: number, timeZone: string) => new Date(t * 1000).toLocaleDateString('en-US', { day: 'numeric', month: 'long', timeZone });
const ends = (s: Subscription) => s.items?.data[0]?.current_period_end ?? 0;

/** What the page for a checkout or a plan says and offers. Only the person it was made for can open it. */
export async function desk(env: Env, owner: number, id: string): Promise<Desk | null> {
  const row = await get<Checkout & Portal>(env, id); if (!row || row.owner !== owner) return null;
  if (id.startsWith('cs_')) return row.body.paid ? { title: 'Paid', says: 'This payment is already made.', choices: [], back: row.body.to } : { title: `Scry, ${price} a month`, says: row.body.email, choices: [{ do: 'pay', say: 'Pay', main: true }, { do: 'decline', say: 'Card declined' }], back: row.body.back };
  const s = await subscriptionOf(env, row.body.customer); if (!s) return null;
  const { back } = row.body, off = s.cancel_at_period_end, tz = (await env.DB.prepare('SELECT tz FROM users WHERE id=?').bind(owner).first<string>('tz')) ?? 'UTC';
  if (s.status === 'canceled') return { title: 'Your plan has ended', says: 'Subscribe again from Scry.', choices: [], back };
  if (s.status === 'past_due') return { title: 'Your card was declined', says: `${price} is owed.`, choices: [{ do: 'card', say: 'Pay with a new card', main: true }], later: [{ do: 'end', say: 'It is never paid' }], back };
  return { title: `Scry, ${price} a month`, says: `${off ? 'Ends' : 'Renews'} on ${date(ends(s), tz)}.`, choices: off ? [{ do: 'resume', say: 'Keep the plan', main: true }] : [{ do: 'cancel', say: 'Cancel' }], later: off ? [{ do: 'end', say: 'It ends' }] : [{ do: 'renew', say: 'It renews' }, { do: 'fail', say: 'The card is declined' }], back };
}

const invoice = (s: Subscription, paid: boolean) => {
  const period = s.items!.data[0]!;
  return { id: newId('in'), object: 'invoice', customer: s.customer, parent: { type: 'subscription_details', subscription_details: { subscription: s.id } }, amount_paid: paid ? PLAN.cents : 0, amount_due: PLAN.cents, lines: { data: [{ period: { start: period.current_period_start, end: period.current_period_end } }] } };
};
const made = (owner: number, customer: string, start: number): Subscription => ({ id: newId('sub'), object: 'subscription', customer, status: 'active', cancel_at_period_end: false, items: { data: [{ current_period_start: start, current_period_end: start + MONTH }] }, metadata: { scry_user: String(owner) } });

/** Make a choice. Returns the events Stripe would send for it, and where the browser goes next. */
export async function choose(env: Env, owner: number, id: string, choice: string): Promise<{ events: StripeEvent[]; to: string }> {
  const at = await desk(env, owner, id), row = (await get<Checkout & Portal>(env, id))!, stay = 'api/local/stripe/' + id;
  if (!at || ![...at.choices, ...(at.later ?? [])].some((c) => c.do === choice)) return { events: [], to: stay };
  const event = (type: string, object: object): StripeEvent => ({ id: newId('evt'), type, created: seconds(), livemode: false, data: { object } });
  if (choice === 'decline') return { events: [], to: stay + '?declined' };
  if (choice === 'pay') {
    const customer = row.body.customer || newId('cus'), s = made(owner, customer, seconds());
    await put(env, customer, owner, { id: customer, email: row.body.email }); await put(env, s.id, owner, s); await put(env, id, owner, { ...row.body, paid: true });
    return { events: [event('checkout.session.completed', { id, object: 'checkout.session', mode: 'subscription', client_reference_id: String(owner), customer, subscription: s.id, metadata: { scry_user: String(owner) } }), event('customer.subscription.created', s), event('invoice.paid', invoice(s, true))], to: row.body.to };
  }
  const s = (await subscriptionOf(env, row.body.customer))!, next = structuredClone(s), period = next.items!.data[0]!;
  if (choice === 'cancel' || choice === 'resume') next.cancel_at_period_end = choice === 'cancel';
  if (choice === 'end') next.status = 'canceled';
  if (choice === 'renew' || choice === 'fail') { period.current_period_start = period.current_period_end!; period.current_period_end! += MONTH; next.status = choice === 'fail' ? 'past_due' : 'active'; }
  if (choice === 'card') next.status = 'active';
  await put(env, s.id, owner, next);
  const paid = choice === 'renew' || choice === 'card';
  return { events: [event(choice === 'end' ? 'customer.subscription.deleted' : 'customer.subscription.updated', next), ...(paid || choice === 'fail' ? [event(paid ? 'invoice.paid' : 'invoice.payment_failed', invoice(next, paid))] : [])], to: stay };
}

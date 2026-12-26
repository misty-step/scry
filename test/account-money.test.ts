/** Production's money rules, held by the same cases production tests, and the whole life of a plan through the stand-in on this machine. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Env } from '../src/server/env.ts';
import { sign, verify } from '../src/server/account/signature.ts';
import { checkout, portal, receive, stripeMode, type Subscription } from '../src/server/account/stripe.ts';
import { world, type Person, type World } from './world.ts';

const DAY = 86_400, MONTH = 30 * DAY, now = Math.floor(Date.now() / 1000);
let w: World;
beforeAll(async () => { w = await world(); }, 60_000);
afterAll(() => w.stop());
const row = (id: number) => w.db.prepare('SELECT customer_ref, subscription_ref, status, period_end, cancel_at_period_end cancels, allowance_micros allowance, period_used_micros used, card_error, past_due_since>0 overdue FROM subscriptions WHERE user_id=?').bind(id).first<Record<string, any>>().then((r) => r!);

describe('Stripe', () => {
  /** Answers as Stripe does, from what it holds right now. */
  const holds = new Map<string, Subscription>(), asked: { path: string; form: URLSearchParams; headers: Record<string, unknown> }[] = []; let livemode = true, live: Env;
  const server = createServer((q, r) => { let body = ''; q.on('data', (d) => (body += d)).on('end', () => {
    const path = q.url!.replace('/v1/', ''), sub = holds.get(path.split('/')[1]!); asked.push({ path, form: new URLSearchParams(body), headers: q.headers });
    const say = path === 'checkout/sessions' ? { url: 'https://checkout.stripe.com/c/pay/cs_1', livemode } : path === 'billing_portal/sessions' ? { url: 'https://billing.stripe.com/p/session/1', livemode } : sub;
    r.writeHead(say ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(say ?? {}));
  }); });
  beforeAll(async () => { await new Promise<void>((r) => server.listen(0, r)); live = { DB: w.db, LOCAL: '0', STRIPE_API: `http://localhost:${(server.address() as AddressInfo).port}`, STRIPE_SECRET_KEY: 'sk_live_fixture', STRIPE_PRICE_ID: 'price_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_fixture' } as unknown as Env; });
  afterAll(() => { server.close(); });

  const sub = (id: string, uid: number, status: string, start: number, more: Partial<Subscription> = {}): Subscription => ({ id, customer: 'cus_' + uid, status, cancel_at_period_end: false, items: { data: [{ current_period_start: start, current_period_end: start + MONTH }] }, metadata: { scry_user: String(uid) }, ...more });
  const event = async (id: string, type: string, object: object, o: { secret?: string; t?: number; livemode?: boolean } = {}) => { const t = o.t ?? now, payload = JSON.stringify({ id, type, created: t, livemode: o.livemode ?? true, data: { object } }); return receive(live, payload, await sign(o.secret ?? 'whsec_fixture', payload, t)); };

  test('one mode, never two: live needs a live key, test takes no live key, this machine takes neither', () => {
    const ready = { STRIPE_PRICE_ID: 'price_1', STRIPE_WEBHOOK_SECRET: 'whsec_1' };
    for (const [env, mode] of [
      [{ STRIPE_SECRET_KEY: 'sk_live_1', ...ready }, 'live'], [{ STRIPE_SECRET_KEY: 'rk_live_1', ...ready }, 'live'], [{ STRIPE_SECRET_KEY: 'sk_test_1', ...ready }, 'off'], [{ STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_MODE: 'test', ...ready }, 'test'],
      [{ STRIPE_SECRET_KEY: 'sk_live_1', STRIPE_MODE: 'test', ...ready }, 'off'], [{ STRIPE_SECRET_KEY: 'sk_live_1' }, 'off'], [{}, 'off'], [{ LOCAL: '1', STRIPE_SECRET_KEY: 'sk_live_1', ...ready }, 'local'], [{ LOCAL: '1' }, 'local'],
    ] as const) expect(stripeMode(env as unknown as Env), JSON.stringify(env)).toBe(mode);
  });

  test('a signature must be ours, recent and for exactly this message', async () => {
    const payload = '{"id":"evt_1"}', T = 1_900_000_000, header = await sign('whsec_a', payload, T);
    expect(await verify('whsec_a', payload, header, T + 299)).toBe(true); expect(await verify('whsec_a', payload, 'v1=00,' + header, T)).toBe(true);
    for (const [secret, text, h, at] of [['whsec_b', payload, header, T], ['whsec_a', payload + ' ', header, T], ['whsec_a', payload, header, T + 301], ['whsec_a', payload, header, T - 301], ['whsec_a', payload, `t=${T}`, T], ['', payload, header, T]] as const) expect(await verify(secret, text, h, at)).toBe(false);
  });

  test('a plan follows Stripe once, however often and in whatever order events arrive', async () => {
    const { id } = await w.person(), first = sub('sub_1', id, 'active', now); holds.set('sub_1', first);
    for (const [why, o] of [['bad-signature', { secret: 'whsec_other' }], ['bad-signature', { t: now - 3600 }], ['wrong-mode', { livemode: false }]] as const) { const r = await event('evt_bad', 'customer.subscription.created', first, o); expect([r.status, r.receipt.result]).toEqual([400, why]); }
    expect((await row(id)).status).toBe('trialing');

    const paid = { mode: 'subscription', client_reference_id: String(id), customer: 'cus_' + id, subscription: 'sub_1', metadata: { scry_user: String(id) } };
    expect((await event('evt_checkout', 'checkout.session.completed', paid)).receipt.result).toBe('processed');
    expect(await row(id)).toMatchObject({ customer_ref: 'cus_' + id, subscription_ref: 'sub_1', status: 'active', allowance: 3_000_000, used: 0 });
    await w.db.prepare('UPDATE subscriptions SET period_used_micros=250000 WHERE user_id=?').bind(id).run();
    expect((await event('evt_checkout', 'checkout.session.completed', paid)).receipt.result).toBe('duplicate');
    // Older versions of Stripe's API name the subscription on the invoice itself, newer ones inside its parent.
    const bill = (n: string, more: object = {}) => ({ id: n, amount_paid: 500, amount_due: 500, lines: { data: [{ period: { start: now, end: now + MONTH } }] }, subscription: 'sub_1', ...more });
    await event('evt_created', 'customer.subscription.created', first); await event('evt_paid', 'invoice.paid', bill('in_1')); await event('evt_paid', 'invoice.paid', bill('in_1'));
    expect((await row(id)).used).toBe(250_000);
    expect(await w.db.prepare('SELECT COUNT(*) n, SUM(amount_cents) cents FROM ledger WHERE user_id=?').bind(id).first()).toEqual({ n: 1, cents: 500 });

    holds.set('sub_1', { ...first, cancel_at_period_end: true }); await event('evt_cancel', 'customer.subscription.updated', holds.get('sub_1')!);
    await event('evt_old', 'customer.subscription.updated', first);                                  // an older copy arrives late
    expect((await row(id)).cancels).toBe(1);

    // Newer subscriptions say it with a day to end on, and the flag stays false. Taken back, the day is gone again.
    for (const [n, cancel_at, says] of [['a', null, 0], ['b', now + MONTH, 1], ['c', null, 0]] as const) { holds.set('sub_1', { ...first, cancel_at }); await event('evt_flex_' + n, 'customer.subscription.updated', holds.get('sub_1')!); expect((await row(id)).cancels, n).toBe(says); }

    holds.set('sub_1', sub('sub_1', id, 'past_due', now + MONTH)); await event('evt_fail', 'invoice.payment_failed', bill('in_2', { amount_paid: 0, subscription: undefined, parent: { subscription_details: { subscription: 'sub_1' } } }));
    expect(await row(id)).toMatchObject({ status: 'past_due', period_end: now + MONTH, used: 250_000, overdue: 1, card_error: 'Your card was declined. Replace it in Manage plan.' });
    holds.set('sub_1', sub('sub_1', id, 'active', now + MONTH)); await event('evt_paid_2', 'invoice.paid', bill('in_2'));
    expect(await row(id)).toMatchObject({ status: 'active', period_end: now + 2 * MONTH, used: 0, overdue: 0, card_error: '' });

    holds.set('sub_1', sub('sub_1', id, 'canceled', now + MONTH)); await event('evt_end', 'customer.subscription.deleted', holds.get('sub_1')!);
    holds.set('sub_1', sub('sub_1', id, 'active', now + MONTH)); await event('evt_late', 'customer.subscription.updated', holds.get('sub_1')!);
    expect((await row(id)).status).toBe('ended');
    holds.set('sub_2', sub('sub_2', id, 'active', now + 2 * MONTH)); await event('evt_new', 'customer.subscription.created', holds.get('sub_2')!);
    expect(await row(id)).toMatchObject({ subscription_ref: 'sub_2', status: 'active' });
  });

  test('nobody else’s subscription can attach to someone who pays', async () => {
    const { id } = await w.person(); holds.set('sub_a', sub('sub_a', id, 'active', now)); await event('evt_a', 'customer.subscription.created', holds.get('sub_a')!);
    holds.set('sub_x', sub('sub_x', id, 'active', now, { customer: 'cus_x' })); await event('evt_x', 'customer.subscription.created', holds.get('sub_x')!);
    expect((await row(id)).subscription_ref).toBe('sub_a');
  });

  // One Stripe account, several products, and every address hears about all of them.
  const FOREIGN = 'price_moku', theirs = (id: string, more: object = {}) => ({ id, object: 'subscription', customer: 'cus_them', status: 'active', cancel_at_period_end: false, items: { object: 'list', data: [{ id: 'si_1', current_period_start: now, current_period_end: now + MONTH, price: { id: FOREIGN, product: 'prod_moku' } }] }, metadata: {}, ...more }) as unknown as Subscription;
  test('what belongs to another product is answered and touches nobody, even when it carries one of our numbers', async () => {
    const { id } = await w.person(), before = await row(id), calls = asked.length; holds.set('sub_moku', theirs('sub_moku'));
    const invoice = { id: 'in_moku', object: 'invoice', customer: 'cus_them', amount_paid: 900, amount_due: 900, metadata: {}, parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_moku', metadata: {} } }, lines: { data: [{ period: { start: now, end: now + MONTH }, pricing: { price_details: { price: FOREIGN } } }] } };
    const all: [string, object][] = [['checkout.session.completed', { id: 'cs_live_1', object: 'checkout.session', mode: 'subscription', client_reference_id: String(id), customer: 'cus_them', subscription: 'sub_moku', metadata: { user: String(id) } }], ['customer.subscription.created', theirs('sub_moku', { metadata: { userId: String(id) } })], ['customer.subscription.deleted', theirs('sub_moku', { status: 'canceled' })], ['invoice.paid', invoice], ['invoice.payment_failed', { ...invoice, amount_paid: 0 }], ['checkout.session.completed', { id: 'cs_live_2', mode: 'payment', client_reference_id: String(id), subscription: null, metadata: null }], ['charge.refunded', { id: 'ch_1', metadata: {} }], ['payment_intent.succeeded', { id: 'pi_1' }]];
    for (const [n, [type, object]] of all.entries()) expect(await event(`evt_moku_${n}`, type, object), type).toMatchObject({ status: 200, receipt: { result: 'not-ours' } });
    expect(await row(id)).toEqual(before); expect(asked.length).toBe(calls); expect(await w.db.prepare(`SELECT COUNT(*) n FROM processed_events WHERE id LIKE 'evt_moku%'`).first('n')).toBe(0); expect(await w.db.prepare('SELECT COUNT(*) n FROM ledger WHERE user_id=?').bind(id).first('n')).toBe(0);
    // Our words on it, and yet the plan it points to is another product's.
    expect((await event('evt_moku_x', 'invoice.paid', { ...invoice, metadata: { note: 'price_fixture' } })).receipt.result).toBe('not-ours'); expect(await row(id)).toEqual(before);
  });

  test('a plan for our price is followed without our words on it, in either of the shapes Stripe sends, and the first payment is kept whatever comes first', async () => {
    const { id } = await w.person(), price = { id: 'price_fixture', object: 'price', product: 'prod_scry' };
    // As an older version of Stripe's API has it: the dates on the plan, the plan on the invoice.
    const old = { id: 'sub_old', object: 'subscription', customer: 'cus_old', status: 'active', cancel_at_period_end: false, current_period_start: now, current_period_end: now + MONTH, items: { object: 'list', data: [{ id: 'si_1', price }] }, metadata: { scry_user: String(id) } } as unknown as Subscription; holds.set('sub_old', old);
    const bill = (at: number, more: object) => ({ id: 'in_' + at, object: 'invoice', customer: 'cus_old', amount_paid: 500, amount_due: 500, metadata: {}, lines: { data: [{ period: { start: at, end: at + MONTH }, price }] }, ...more });
    expect((await event('evt_o1', 'invoice.paid', bill(now, { subscription: 'sub_old' }))).receipt.result).toBe('processed'); expect(await row(id)).toMatchObject({ subscription_ref: 'sub_old', customer_ref: 'cus_old', status: 'active', allowance: 3_000_000 });
    await event('evt_o2', 'customer.subscription.created', old); await event('evt_o3', 'checkout.session.completed', { id: 'cs_live_3', mode: 'subscription', client_reference_id: String(id), customer: 'cus_old', subscription: 'sub_old', metadata: { scry_user: String(id) } });
    expect(await w.db.prepare('SELECT COUNT(*) n, SUM(amount_cents) cents FROM ledger WHERE user_id=?').bind(id).first()).toEqual({ n: 1, cents: 500 });
    // Renewed, as a newer version has it, and with nothing of ours on any of it.
    await w.db.prepare('UPDATE subscriptions SET period_used_micros=9 WHERE user_id=?').bind(id).run();
    holds.set('sub_old', { ...old, current_period_start: undefined, current_period_end: undefined, metadata: {}, items: { data: [{ current_period_start: now + MONTH, current_period_end: now + 2 * MONTH, price }] } } as unknown as Subscription);
    expect((await event('evt_o4', 'invoice.paid', bill(now + MONTH, { parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_old', metadata: null } }, lines: { data: [{ period: { start: now + MONTH, end: now + 2 * MONTH }, pricing: { type: 'price_details', price_details: { price: 'price_fixture' } } }] } }))).receipt.result).toBe('processed');
    expect(await row(id)).toMatchObject({ status: 'active', used: 0, period_end: now + 2 * MONTH });
    // Moved to another price since: it is still the plan this person has, and still followed.
    holds.set('sub_old', theirs('sub_old', { customer: 'cus_old', status: 'canceled' })); expect((await event('evt_o5', 'customer.subscription.deleted', holds.get('sub_old')!)).receipt.result).toBe('processed'); expect((await row(id)).status).toBe('ended');
  });

  test('checkout and the portal ask for exactly our plan and only open Stripe’s own pages', async () => {
    const home = 'https://scry.example/', who = { id: 3, email: 'c@example.test', customer: '', subscription: 'trial:3' };
    expect(await checkout(live, home, who)).toBe('https://checkout.stripe.com/c/pay/cs_1');
    const { form, headers } = asked.at(-1)!;
    expect(Object.fromEntries(form)).toMatchObject({ mode: 'subscription', 'line_items[0][price]': 'price_fixture', 'line_items[0][quantity]': '1', client_reference_id: '3', 'subscription_data[metadata][scry_user]': '3', customer_email: 'c@example.test', success_url: home + 'settings/plan?checkout=done' });
    expect(headers).toMatchObject({ authorization: 'Bearer sk_live_fixture', 'idempotency-key': expect.stringMatching(/^scry-checkout-3-trial:3-\d+$/) });
    expect(await portal(live, home, 'cus_A')).toBe('https://billing.stripe.com/p/session/1'); expect(asked.at(-1)!.form.get('customer')).toBe('cus_A');
    livemode = false; await expect(checkout(live, home, who)).rejects.toThrow('Unexpected'); await expect(portal(live, home, 'cus_A')).rejects.toThrow('Unexpected'); livemode = true;
  });
});

describe('the payment stand-in', () => {
  /** Press a button on the stand-in's page, as a browser would. */
  const press = async (p: Person, url: string, choice: string) => { const r = await p.raw(new URL(url).pathname, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'do=' + choice }); expect(r.status, choice).toBe(303); return r.headers.get('location')!; };
  const plan = async (p: Person, at = 0) => { w.clock(at && Date.now() + at * DAY * 1000); const { plan: x } = await p.call('me', {}); w.clock(0); return x; };

  test('the whole life of a plan: trial, declined, paid, renewed, declined again, seven days of grace, a new card, cancelled, kept, ended, back', async () => {
    const p = await w.person();
    expect(await plan(p)).toMatchObject({ state: 'trial', open: true }); expect(await plan(p, 8)).toMatchObject({ state: 'ended', open: false });
    await expect(p.call('billing', { to: 'manage' })).rejects.toMatchObject({ code: 'clash' });
    const { url } = await p.call('billing', { to: 'subscribe' }), html = await (await p.raw(new URL(url).pathname)).text();
    expect(html).toContain('No money moves'); expect(html).not.toMatch(/stripe/i);
    expect(await press(p, url, 'decline')).toContain('declined'); expect((await plan(p)).state).toBe('trial');
    expect(await press(p, url, 'pay')).toBe(w.url + 'settings/plan?checkout=done');
    const paid = await plan(p); expect(paid).toMatchObject({ state: 'active', open: true, cancels: false }); expect(Math.round((paid.until - Date.now()) / 86_400_000)).toBe(30);
    await press(p, url, 'pay'); expect((await plan(p)).until).toBe(paid.until);                              // a second tap pays nothing
    await expect(p.call('billing', { to: 'subscribe' })).rejects.toMatchObject({ code: 'clash' });

    const desk = (await p.call('billing', { to: 'manage' })).url; await w.db.prepare('UPDATE subscriptions SET period_used_micros=900000 WHERE user_id=?').bind(p.id).run();
    await press(p, desk, 'renew'); expect(await plan(p)).toMatchObject({ state: 'active', used: 0, until: paid.until + MONTH * 1000 });
    await press(p, desk, 'fail'); expect(await plan(p)).toMatchObject({ state: 'past_due', open: true }); expect(await plan(p, 6.9)).toMatchObject({ open: true }); expect(await plan(p, 7.1)).toMatchObject({ state: 'past_due', open: false });
    await press(p, desk, 'card'); expect(await plan(p)).toMatchObject({ state: 'active', open: true, until: paid.until + 2 * MONTH * 1000 });
    await press(p, desk, 'cancel'); expect(await plan(p)).toMatchObject({ state: 'active', cancels: true }); await press(p, desk, 'resume'); expect((await plan(p)).cancels).toBe(false);
    await press(p, desk, 'cancel'); await press(p, desk, 'end'); expect(await plan(p)).toMatchObject({ state: 'ended', open: false });
    await press(p, (await p.call('billing', { to: 'subscribe' })).url, 'pay'); expect(await plan(p)).toMatchObject({ state: 'active', open: true, used: 0 });
    // Every event came twice and was signed. Each was kept once, and each payment is in the ledger once.
    expect(await w.db.prepare(`SELECT SUM(status='paid') paid, SUM(status='failed') failed FROM ledger WHERE user_id=?`).bind(p.id).first()).toEqual({ paid: 4, failed: 1 });
  });

  test('a plan that has ended stops studying and nothing else', async () => {
    const p = await w.person(); w.clock(Date.now() + 8 * DAY * 1000);
    await expect(p.call('study', {})).rejects.toMatchObject({ code: 'plan', status: 402 });
    for (const [name, input] of [['me', {}], ['set_prefs', { minutes: 5 }], ['create_token', { name: 'a' }], ['feedback', { say: 'hello' }], ['billing', { to: 'subscribe' }], ['remind', { on: false }]] as const) await p.call(name, input as never);
    w.clock(0);
  });

  test('only the person it was made for can open it, and a page elsewhere cannot press its buttons', async () => {
    const [a, b] = [await w.person(), await w.person()], { url } = await a.call('billing', { to: 'subscribe' }), path = new URL(url).pathname;
    expect((await b.raw(path)).status).toBe(404); expect((await fetch(url)).status).toBe(401);
    expect((await a.raw(path, { method: 'POST', headers: { origin: 'https://elsewhere.example', 'content-type': 'application/x-www-form-urlencoded' }, body: 'do=pay' })).status).toBe(403);
    expect((await plan(a)).state).toBe('trial');
  });

  test('older links to billing land on the plan', async () => { const r = await fetch(w.url + 'billing?checkout=done', { redirect: 'manual' }); expect([r.status, r.headers.get('location')]).toEqual([302, '/settings/plan?checkout=done']); });
});

test('nowhere but on someone’s own machine does the stand-in exist', async () => {
  const live = await world({ LOCAL: '0', STRIPE_SECRET_KEY: 'sk_live_fixture', STRIPE_PRICE_ID: 'price_1', STRIPE_WEBHOOK_SECRET: 'whsec_fixture' });
  try {
    for (const method of ['GET', 'POST']) expect((await fetch(live.url + 'api/local/stripe/cs_local_1', { method, headers: { origin: live.url.slice(0, -1) } })).status).toBe(404);
    const payload = '{"id":"evt_1"}', r = await fetch(live.url + 'webhooks/stripe', { method: 'POST', body: payload, headers: { 'stripe-signature': await sign('whsec_guess', payload, now) } });
    expect([r.status, await r.json()]).toEqual([400, { received: false, event: '', type: '', result: 'bad-signature' }]);
    expect(await live.db.prepare(`SELECT name FROM sqlite_master WHERE name='local_stripe'`).first()).toBeNull();
  } finally { await live.stop(); }
}, 60_000);

test('money held by a call that never came back is free again after ten minutes', async () => {
  const p = await w.person(), hold = (ago: number, amount: number) => w.db.prepare('INSERT INTO reservations(id,user_id,amount,created_at) VALUES(?,?,?,unixepoch()-?)').bind(crypto.randomUUID(), p.id, amount, ago).run();
  const { allowance } = await import('../src/server/models/meter.ts'), left = async () => (await allowance({ db: w.db, now: Date.now(), owner: p.id } as never)).left, whole = await left();
  await hold(60, 400_000); expect(await left()).toBe(whole - 400_000);
  await w.db.prepare('UPDATE reservations SET created_at=unixepoch()-601 WHERE user_id=?').bind(p.id).run(); expect(await left()).toBe(whole);
});

test('two calls cannot reserve the same allowance, and only a temporary shortfall can be retried', async () => {
  const { allowance, hold, release, Reserved } = await import('../src/server/models/meter.ts');
  const p = await w.person(), ctx = { db: w.db, now: Date.now(), owner: p.id } as never;
  const whole = (await allowance(ctx)).left;
  const attempts = await Promise.allSettled([hold(ctx, whole), hold(ctx, whole)]);
  const won = attempts.filter((a) => a.status === 'fulfilled');
  expect(won).toHaveLength(1);
  expect(attempts.find((a) => a.status === 'rejected')?.reason).toBeInstanceOf(Reserved);
  expect((await allowance(ctx)).left).toBe(0);
  await expect(hold(ctx, whole + 1)).rejects.toThrow('not enough allowance');
  await release(ctx, won[0]!.value);
  await release(ctx, await hold(ctx, whole));
  expect((await allowance(ctx)).left).toBe(whole);
});

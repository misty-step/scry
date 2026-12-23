import { writeFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { setup } from "./api-fixture.mts";
import api from "../src/api.ts";
import fixture from "../src/stripe-fixture.ts";
import { receive, sign, stripeMode, verify } from "../src/stripe.ts";

const LIVE = {
  PREVIEW: "0",
  ORIGIN: "https://scry.example",
  STRIPE_SECRET_KEY: "sk_live_fixture",
  STRIPE_PRICE_ID: "price_fixture",
  STRIPE_WEBHOOK_SECRET: "whsec_fixture",
  AUTH_SECRET: "x".repeat(32),
};
const T0 = 1_900_000_000;

// A signed webhook exactly as Stripe sends it (fixtures, no network).
async function event(
  env: Record<string, any>,
  id: string,
  type: string,
  object: Record<string, any>,
  opts: { secret?: string; t?: number; livemode?: boolean } = {},
) {
  const t = opts.t ?? Math.floor(Date.now() / 1000);
  const payload = JSON.stringify({
    id,
    object: "event",
    type,
    created: t,
    livemode: opts.livemode ?? env.STRIPE_SECRET_KEY?.startsWith("sk_live_"),
    data: { object },
  });
  return receive(
    env as any,
    payload,
    await sign(opts.secret ?? env.STRIPE_WEBHOOK_SECRET, payload, t),
  );
}
const sub = (
  id: string,
  status: string,
  start: number,
  end: number,
  user = "3",
  cancel = false,
) => ({
  id,
  object: "subscription",
  customer: "cus_three",
  status,
  cancel_at_period_end: cancel,
  items: { data: [{ current_period_start: start, current_period_end: end }] },
  metadata: { scry_user: user },
});

// Stripe's API answers from `stripe`, the subscriptions it currently holds.
function stripeApi(t: TestContext, stripe: Map<string, any>, sent: any[]) {
  t.mock.method(globalThis, "fetch", async (url: string, init: any = {}) => {
    const u = new URL(String(url));
    assert.equal(u.origin, "https://api.stripe.com");
    // Node accepts "error"; the Workers runtime throws before sending.
    assert.notEqual(init.redirect, "error");
    sent.push({ path: u.pathname, body: String(init.body ?? ""), init });
    const subId = u.pathname.match(/^\/v1\/subscriptions\/(.+)$/)?.[1];
    if (subId)
      return stripe.has(subId)
        ? Response.json(stripe.get(subId))
        : Response.json({ error: {} }, { status: 404 });
    if (u.pathname === "/v1/checkout/sessions")
      return Response.json({
        url: "https://checkout.stripe.com/c/pay/cs_live_1",
        livemode: true,
      });
    if (u.pathname === "/v1/billing_portal/sessions")
      return Response.json({
        url: "https://billing.stripe.com/p/session/live_1",
        livemode: true,
      });
    return Response.json({}, { status: 404 });
  });
}

async function plan(DB: D1Database, user = 3) {
  return DB.prepare(
    "SELECT customer_ref,subscription_ref,status,period_start,period_end,cancel_at_period_end,allowance_micros,period_used_micros,card_error,past_due_since>0 overdue FROM subscriptions WHERE user_id=?",
  )
    .bind(user)
    .first<Record<string, any>>();
}

async function trialist(DB: D1Database) {
  await DB.batch([
    DB.prepare(
      "INSERT INTO users(id,email,auth_subject,created_at) VALUES(3,'c@example.test','C',1)",
    ),
    DB.prepare(
      "INSERT INTO subscriptions(user_id,customer_ref,subscription_ref,status,trial_end,period_start,period_end,allowance_micros,period_used_micros) VALUES(3,'','trial:3','trialing',?1,1,?1,500000,420000)",
    ).bind(T0),
  ]);
}

test("Stripe mode is pinned: live needs a live key, previews never take one", () => {
  const ready = {
    STRIPE_PRICE_ID: "price_1",
    STRIPE_WEBHOOK_SECRET: "whsec_1",
  };
  const cases: [Record<string, string>, string][] = [
    [{ PREVIEW: "0", STRIPE_SECRET_KEY: "sk_live_1", ...ready }, "live"],
    [{ PREVIEW: "0", STRIPE_SECRET_KEY: "rk_live_1", ...ready }, "live"],
    [{ PREVIEW: "0", STRIPE_SECRET_KEY: "sk_test_1", ...ready }, "disabled"],
    [
      {
        PREVIEW: "0",
        STRIPE_SECRET_KEY: "sk_test_1",
        STRIPE_MODE: "test",
        ...ready,
      },
      "test",
    ],
    [
      {
        PREVIEW: "0",
        STRIPE_SECRET_KEY: "sk_live_1",
        STRIPE_MODE: "test",
        ...ready,
      },
      "disabled",
    ],
    [{ PREVIEW: "0", STRIPE_SECRET_KEY: "sk_live_1" }, "disabled"],
    [{ STRIPE_SECRET_KEY: "sk_live_1", ...ready }, "live"],
    [{ PREVIEW: "1", STRIPE_SECRET_KEY: "sk_test_1", ...ready }, "test"],
    [{ PREVIEW: "1", STRIPE_SECRET_KEY: "sk_live_1", ...ready }, "disabled"],
    [{ PREVIEW: "1" }, "fixture"],
    [{ PREVIEW: "0" }, "disabled"],
  ];
  for (const [env, mode] of cases)
    assert.equal(stripeMode(env as any), mode, JSON.stringify(env));
});

test("webhook signatures: HMAC, tolerance and every v1 candidate", async () => {
  const payload = '{"id":"evt_1"}';
  const header = await sign("whsec_a", payload, T0);
  assert.ok(await verify("whsec_a", payload, header, T0 + 299));
  assert.ok(await verify("whsec_a", payload, "v1=00," + header, T0));
  assert.equal(await verify("whsec_b", payload, header, T0), false);
  assert.equal(await verify("whsec_a", payload + " ", header, T0), false);
  assert.equal(await verify("whsec_a", payload, header, T0 + 301), false);
  assert.equal(await verify("whsec_a", payload, header, T0 - 301), false);
  assert.equal(await verify("whsec_a", payload, "t=1900000000", T0), false);
  assert.equal(await verify("", payload, header, T0), false);
});

// The stateful model: a learner's plan under Stripe's at-least-once,
// unordered delivery. STRIPE_HISTORY records each step for replay.
test("subscription lifecycle applies once under retries and reordering", async (t) => {
  const DB = await setup(t);
  await trialist(DB);
  const env = { ...LIVE, DB };
  const stripe = new Map<string, any>(),
    sent: any[] = [],
    events: [string, unknown][] = [];
  if (process.env.STRIPE_HISTORY)
    t.after(() =>
      writeFileSync(
        process.env.STRIPE_HISTORY!,
        JSON.stringify(
          { model: "stripe-webhook-plan", events, passed: t.passed },
          null,
          1,
        ),
      ),
    );
  stripeApi(t, stripe, sent);
  const step = (label: string, value: unknown) => events.push([label, value]);
  const now = Math.floor(Date.now() / 1000),
    month = 30 * 86400;

  // Forged, stale and wrong-mode events change nothing.
  const s1 = sub("sub_1", "active", now, now + month);
  stripe.set("sub_1", s1);
  for (const [label, opts] of [
    ["forged", { secret: "whsec_other" }],
    ["stale", { t: now - 3600 }],
    ["test-mode event", { livemode: false }],
  ] as const) {
    const r = await event(
      env,
      "evt_bad",
      "customer.subscription.created",
      s1,
      opts,
    );
    assert.equal(r.status, 400, label);
    step(label + " refused", r.receipt.result);
  }
  assert.equal((await plan(DB))!.status, "trialing");

  // Checkout completes: the trial becomes the paid plan with a fresh allowance.
  const done = {
    id: "cs_1",
    object: "checkout.session",
    mode: "subscription",
    client_reference_id: "3",
    customer: "cus_three",
    subscription: "sub_1",
  };
  const first = await event(
    env,
    "evt_checkout",
    "checkout.session.completed",
    done,
  );
  assert.equal(first.receipt.result, "processed");
  let p = (await plan(DB))!;
  assert.deepEqual(
    [
      p.customer_ref,
      p.subscription_ref,
      p.status,
      p.allowance_micros,
      p.period_used_micros,
    ],
    ["cus_three", "sub_1", "active", 3_000_000, 0],
  );
  step("checkout linked", p.status);
  await DB.prepare(
    "UPDATE subscriptions SET period_used_micros=250000 WHERE user_id=3",
  ).run();

  // Retries of every event are acknowledged and not applied again.
  const retry = await event(
    env,
    "evt_checkout",
    "checkout.session.completed",
    done,
  );
  assert.equal(retry.receipt.result, "duplicate");
  await event(env, "evt_created", "customer.subscription.created", s1);
  const inv = {
    id: "in_1",
    object: "invoice",
    subscription: "sub_1",
    amount_paid: 500,
    amount_due: 500,
    lines: { data: [{ period: { start: now, end: now + month } }] },
  };
  await event(env, "evt_paid_1", "invoice.paid", inv);
  await event(env, "evt_paid_1", "invoice.paid", inv);
  p = (await plan(DB))!;
  assert.equal(p.period_used_micros, 250000, "retry must not reset usage");
  const ledger = await DB.prepare(
    "SELECT count(*) n,sum(amount_cents) cents FROM ledger WHERE user_id=3",
  ).first<any>();
  assert.deepEqual([ledger.n, ledger.cents], [1, 500]);
  step("retries ignored", { used: p.period_used_micros, receipts: ledger.n });

  // The learner cancels in the portal; a reordered older event can't undo it.
  stripe.set("sub_1", { ...s1, cancel_at_period_end: true });
  await event(
    env,
    "evt_cancel",
    "customer.subscription.updated",
    stripe.get("sub_1"),
  );
  // A delayed copy of the earlier state is re-read from Stripe, not trusted.
  await event(env, "evt_old", "customer.subscription.updated", s1);
  assert.equal((await plan(DB))!.cancel_at_period_end, 1);
  step("cancel survives reordering", 1);

  // Renewal fails: past due, period held, usage kept; late payment renews.
  stripe.set("sub_1", {
    ...sub("sub_1", "past_due", now + month, now + 2 * month),
  });
  await event(env, "evt_fail", "invoice.payment_failed", {
    ...inv,
    id: "in_2",
    amount_paid: 0,
  });
  p = (await plan(DB))!;
  assert.deepEqual(
    [p.status, p.period_end, p.period_used_micros, p.overdue, !!p.card_error],
    ["past_due", now + month, 250000, 1, true],
  );
  stripe.set("sub_1", sub("sub_1", "active", now + month, now + 2 * month));
  await event(env, "evt_paid_2", "invoice.paid", { ...inv, id: "in_2" });
  p = (await plan(DB))!;
  assert.deepEqual(
    [p.status, p.period_end, p.period_used_micros, p.overdue, p.card_error],
    ["active", now + 2 * month, 0, 0, ""],
  );
  step("late payment renews allowance", p.allowance_micros);

  // Ending is final: a delayed earlier event never revives the plan.
  stripe.set("sub_1", sub("sub_1", "canceled", now + month, now + 2 * month));
  await event(
    env,
    "evt_end",
    "customer.subscription.deleted",
    stripe.get("sub_1"),
  );
  stripe.set("sub_1", sub("sub_1", "active", now + month, now + 3 * month));
  await event(
    env,
    "evt_late",
    "customer.subscription.updated",
    stripe.get("sub_1"),
  );
  assert.equal((await plan(DB))!.status, "ended");
  step("ended stays ended", "ended");

  // A subscription for another learner can't attach to a paying plan.
  stripe.set("sub_x", {
    ...sub("sub_x", "active", now, now + month, "1"),
    customer: "cus_x",
  });
  await DB.prepare(
    "UPDATE subscriptions SET customer_ref='cus_one' WHERE user_id=1",
  ).run();
  await event(
    env,
    "evt_x",
    "customer.subscription.created",
    stripe.get("sub_x"),
  );
  assert.equal((await plan(DB, 1))!.subscription_ref, "one");
  step("no hijack", "one");

  // Resubscribing after the end links the new subscription.
  stripe.set("sub_2", sub("sub_2", "active", now + 2 * month, now + 3 * month));
  await event(
    env,
    "evt_new",
    "customer.subscription.created",
    stripe.get("sub_2"),
  );
  p = (await plan(DB))!;
  assert.deepEqual([p.subscription_ref, p.status], ["sub_2", "active"]);
  step("resubscribe", p.subscription_ref);
  assert.ok(
    sent.every(
      (s) => s.init.headers.authorization === "Bearer sk_live_fixture",
    ),
  );
});

test("checkout and portal open Stripe only for the signed-in owner", async (t) => {
  const DB = await setup(t);
  await trialist(DB);
  const app = new Hono();
  let uid = 3;
  app.use("*", async (c, next) => {
    c.set("uid", uid);
    c.set("token", null);
    await next();
  });
  app.route("/", api);
  const env: Record<string, any> = { ...LIVE, DB };
  const post = (path: string, body = "{}") =>
    app.request("/api/billing/" + path, { method: "POST", body }, env);
  const sent: any[] = [];
  stripeApi(t, new Map(), sent);

  const view = await (await app.request("/api/billing", {}, env)).json();
  assert.deepEqual(
    [view.mode, view.checkout, view.portal],
    ["live", true, false],
  );
  assert.equal((await post("portal")).status, 409);
  const open = await post(
    "checkout",
    '{"price":"price_cheap","customer":"cus_B"}',
  );
  assert.equal(
    (await open.json()).url,
    "https://checkout.stripe.com/c/pay/cs_live_1",
  );
  const form = new URLSearchParams(sent[0].body);
  assert.deepEqual(
    [
      form.get("line_items[0][price]"),
      form.get("client_reference_id"),
      form.get("subscription_data[metadata][scry_user]"),
      form.get("customer_email"),
      form.get("customer"),
    ],
    ["price_fixture", "3", "3", "c@example.test", null],
  );
  assert.match(sent[0].init.headers["idempotency-key"], /^scry-checkout-3-/);

  // User 1 pays already: no second checkout; the portal uses their customer only.
  uid = 1;
  await DB.prepare(
    "UPDATE subscriptions SET customer_ref='cus_A' WHERE user_id=1",
  ).run();
  assert.equal((await post("checkout")).status, 409);
  const portal = await post("portal", '{"customer":"cus_B"}');
  assert.equal(
    (await portal.json()).url,
    "https://billing.stripe.com/p/session/live_1",
  );
  assert.equal(new URLSearchParams(sent.at(-1).body).get("customer"), "cus_A");

  // A test-mode answer to a live request is refused, and so is a missing setup.
  env.STRIPE_SECRET_KEY = "sk_test_wrong";
  assert.equal((await post("portal")).status, 503);
  env.STRIPE_SECRET_KEY = LIVE.STRIPE_SECRET_KEY;
  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ url: "https://billing.stripe.com/p/x", livemode: false }),
  );
  assert.equal((await post("portal")).status, 502);
});

test("preview test billing runs signed events through the real webhook path", async (t) => {
  const DB = await setup(t);
  await trialist(DB);
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.set("uid", 3);
    c.set("token", null);
    await next();
  });
  app.route("/", fixture);
  app.route("/", api);
  const env = {
    DB,
    PREVIEW: "1",
    ORIGIN: "https://p.example",
    AUTH_SECRET: "y".repeat(32),
  };
  const call = async (path: string, body?: object) => {
    const r = await app.request(
      path,
      body ? { method: "POST", body: JSON.stringify(body) } : {},
      env,
    );
    return { status: r.status, json: await r.json<any>() };
  };
  t.mock.method(globalThis, "fetch", async () => {
    throw Error("no network in fixture mode");
  });
  const start = await call("/api/billing/checkout", {});
  assert.equal(start.json.url, "https://p.example/preview/stripe/checkout");
  assert.equal(
    (await call("/api/preview/stripe/checkout", { card: "decline" })).status,
    402,
  );
  assert.equal((await plan(DB))!.status, "trialing");
  const paid = await call("/api/preview/stripe/checkout", { card: "pay" });
  assert.deepEqual(
    paid.json.receipts.map((r: any) => [r.type, r.result, r.retry]),
    [
      ["checkout.session.completed", "processed", "duplicate"],
      ["customer.subscription.created", "processed", "duplicate"],
      ["invoice.paid", "processed", "duplicate"],
    ],
  );
  let p = (await plan(DB))!;
  assert.deepEqual(
    [p.status, p.allowance_micros, p.customer_ref],
    ["active", 3_000_000, "cus_test_3"],
  );
  assert.equal(
    (await call("/api/preview/stripe/checkout", { card: "pay" })).status,
    409,
  );
  assert.equal(
    (await call("/api/billing/portal", {})).json.url,
    "https://p.example/preview/stripe/portal",
  );
  await call("/api/preview/stripe/portal", { action: "cancel" });
  assert.equal((await call("/api/billing")).json.cancels, true);
  await call("/api/preview/stripe/portal", { action: "resume" });
  await call("/api/preview/stripe/portal", { action: "fail" });
  assert.equal((await plan(DB))!.status, "past_due");
  assert.equal(
    (await call("/api/preview/stripe/portal", { action: "card" })).json.receipts
      .length,
    2,
  );
  assert.equal((await plan(DB))!.status, "active");
  assert.deepEqual(
    (
      await call("/api/preview/stripe/portal", { action: "card" })
    ).json.receipts.map((r: any) => r.result),
    ["ignored"],
  );
  // A reviewer signs the example with the shown test secret themselves.
  const hook = (await call("/api/preview/stripe/webhook")).json;
  const own = JSON.stringify(hook.example);
  const t1 = Math.floor(Date.now() / 1000);
  const mine = await receive(env as any, own, await sign(hook.secret, own, t1));
  assert.deepEqual([mine.status, mine.receipt.result], [200, "processed"]);
  assert.equal((await plan(DB))!.cancel_at_period_end, 1);
  const again = await receive(
    env as any,
    own,
    await sign(hook.secret, own, t1),
  );
  assert.equal(again.receipt.result, "duplicate");
  const tampered = own.replace(
    '"cancel_at_period_end":true',
    '"cancel_at_period_end":false',
  );
  assert.equal(
    (await receive(env as any, tampered, await sign(hook.secret, own, t1)))
      .status,
    400,
  );
  await call("/api/preview/stripe/portal", { action: "resume" });
  await call("/api/preview/stripe/portal", { action: "fail" });
  await call("/api/preview/stripe/portal", { action: "renew" });
  p = (await plan(DB))!;
  assert.equal(p.status, "active");
  await call("/api/preview/stripe/portal", { action: "end" });
  assert.equal((await plan(DB))!.status, "ended");
  // An outsider's unsigned event is refused by the same endpoint logic.
  const forged = await event(
    { ...env },
    "evt_f",
    "customer.subscription.created",
    sub("sub_f", "active", 1, 2),
    {
      secret: "whsec_guess",
      livemode: false,
    },
  );
  assert.equal(forged.status, 400);
});

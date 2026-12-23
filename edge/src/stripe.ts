import type { Bindings } from "./types";

// One plan, matching the Go service: $5 a month with $3 of metered usage.
export const PLAN = { cents: 500, allowanceMicros: 3_000_000 } as const;
const API = "https://api.stripe.com/v1/";
const TOLERANCE = 300; // seconds a signed webhook may be early or late

// Stripe is pinned to exactly one mode. Production needs a live key unless
// STRIPE_MODE=test asks for test Stripe; a test deployment never accepts a
// live key. A preview without a complete test key set runs the in-Worker
// fixture (signed events through the same webhook path), never real money.
export type Mode = "live" | "test" | "fixture" | "disabled";
export function stripeMode(env: Bindings): Mode {
  const key = env.STRIPE_SECRET_KEY ?? "",
    test = /^(sk|rk)_test_/.test(key),
    live = /^(sk|rk)_live_/.test(key),
    ready =
      !!env.STRIPE_PRICE_ID?.startsWith("price_") &&
      !!env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_");
  if (env.PREVIEW === "1")
    return test && ready ? "test" : live ? "disabled" : "fixture";
  if (!ready) return "disabled";
  if (env.STRIPE_MODE === "test") return test ? "test" : "disabled";
  return live && env.STRIPE_MODE !== "test" ? "live" : "disabled";
}

const enc = new TextEncoder();
async function hmac(secret: string, text: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(text));
  return Array.from(new Uint8Array(mac), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// The fixture signs with a key derived from the preview's own auth secret,
// so only this Worker can produce events it will accept.
export async function webhookSecret(env: Bindings) {
  const mode = stripeMode(env);
  if (mode === "live" || mode === "test") return env.STRIPE_WEBHOOK_SECRET!;
  if (mode === "fixture")
    return "whsec_" + (await hmac(env.AUTH_SECRET, "stripe-fixture-webhook"));
  return "";
}

// Stripe-Signature: t=<unix>,v1=<hex hmac of "t.payload">[,v1=...]
export async function sign(secret: string, payload: string, t: number) {
  return `t=${t},v1=${await hmac(secret, t + "." + payload)}`;
}
export async function verify(
  secret: string,
  payload: string,
  header: string,
  now = Math.floor(Date.now() / 1000),
) {
  if (!secret) return false;
  let t = NaN;
  const sigs: string[] = [];
  for (const part of header.split(",")) {
    const [k, v = ""] = part.trim().split("=", 2);
    if (k === "t" && /^\d+$/.test(v)) t = Number(v);
    if (k === "v1") sigs.push(v);
  }
  if (!Number.isSafeInteger(t) || !sigs.length || Math.abs(now - t) > TOLERANCE)
    return false;
  const want = await hmac(secret, t + "." + payload);
  return sigs.some((s) => same(s, want));
}

async function call<T>(
  env: Bindings,
  method: "GET" | "POST",
  path: string,
  form?: Record<string, string>,
  idempotency?: string,
) {
  const res = await fetch(API + path, {
    method,
    // The Workers runtime throws on "error" before sending. A redirect is not ok.
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
    headers: {
      authorization: "Bearer " + env.STRIPE_SECRET_KEY,
      ...(idempotency ? { "idempotency-key": idempotency } : {}),
    },
    body: form ? new URLSearchParams(form) : undefined,
  });
  if (!res.ok) throw Error("Stripe " + path + " " + res.status);
  return res.json<T>();
}

type Hosted = { url: string; livemode: boolean };
function hosted(env: Bindings, payload: Hosted, host: string) {
  const ok =
    payload.livemode === (stripeMode(env) === "live") &&
    new URL(payload.url).origin === host;
  if (!ok) throw Error("Unexpected Stripe page");
  return payload.url;
}

export async function checkout(
  env: Bindings,
  uid: number,
  email: string,
  customer: string,
) {
  if (stripeMode(env) === "fixture")
    return env.ORIGIN + "/preview/stripe/checkout";
  const form: Record<string, string> = {
    mode: "subscription",
    "line_items[0][price]": env.STRIPE_PRICE_ID!,
    "line_items[0][quantity]": "1",
    success_url: env.ORIGIN + "/billing?checkout=done",
    cancel_url: env.ORIGIN + "/billing?checkout=cancelled",
    client_reference_id: String(uid),
    "metadata[scry_user]": String(uid),
    "subscription_data[metadata][scry_user]": String(uid),
  };
  if (customer.startsWith("cus_")) form.customer = customer;
  else form.customer_email = email;
  const bucket = Math.floor(Date.now() / 600_000);
  const session = await call<Hosted>(
    env,
    "POST",
    "checkout/sessions",
    form,
    `scry-checkout-${uid}-${customer || "new"}-${bucket}`,
  );
  return hosted(env, session, "https://checkout.stripe.com");
}

export async function portal(env: Bindings, customer: string) {
  if (stripeMode(env) === "fixture")
    return env.ORIGIN + "/preview/stripe/portal";
  const session = await call<Hosted>(env, "POST", "billing_portal/sessions", {
    customer,
    return_url: env.ORIGIN + "/billing",
  });
  return hosted(env, session, "https://billing.stripe.com");
}

export type Subscription = {
  id: string;
  object?: "subscription";
  customer: string;
  status: string;
  cancel_at_period_end: boolean;
  current_period_start?: number;
  current_period_end?: number;
  items?: {
    data: { current_period_start?: number; current_period_end?: number }[];
  };
  metadata?: Record<string, string>;
};
export type Event = {
  id: string;
  type: string;
  created: number;
  livemode: boolean;
  data: { object: Record<string, any> };
};

const STATUS: Record<string, string> = {
  trialing: "trialing",
  active: "active",
  past_due: "past_due",
  unpaid: "past_due",
  incomplete: "past_due",
  canceled: "ended",
  incomplete_expired: "ended",
};

// The current subscription, never the copy inside a possibly stale or
// reordered event. The fixture has no API: it delivers its subscription
// events in order, so it trusts their copy and skips invoice lookups.
async function latest(
  env: Bindings,
  ref: string | Subscription,
): Promise<Subscription | null> {
  if (stripeMode(env) === "fixture")
    return typeof ref === "string" ? null : ref;
  if (typeof ref !== "string") return latest(env, ref.id);
  return call<Subscription>(
    env,
    "GET",
    "subscriptions/" + encodeURIComponent(ref),
  );
}

// Bring one learner's plan up to Stripe's current subscription. Every
// guard is evaluated inside the UPDATE so concurrent retries can't both
// grant a fresh allowance: a new allowance needs a new subscription or a
// later paid period. An ended subscription never returns; an unrelated
// subscription can only attach to a learner without a paying one.
function sync(env: Bindings, sub: Subscription, hint: unknown, now: number) {
  const status = STATUS[sub.status];
  const item = sub.items?.data?.[0];
  const start = sub.current_period_start ?? item?.current_period_start ?? 0;
  const end = sub.current_period_end ?? item?.current_period_end ?? 0;
  const uid = /^\d{1,15}$/.test(String(hint ?? "")) ? Number(hint) : 0;
  if (!status || !sub.id || !sub.customer || !end) return null;
  const fresh = `(subscription_ref<>?3 OR (?4 IN ('active','trialing') AND ?6>period_end))`;
  // An unpaid renewal keeps the period it failed to pay for, so a late
  // payment that moves the period on still starts a fresh allowance.
  const adv = `(subscription_ref<>?3 OR (?6>=period_end AND ?4<>'past_due'))`;
  return env.DB.prepare(
    `UPDATE subscriptions SET
 allowance_micros=CASE WHEN ${fresh} THEN ?9 ELSE allowance_micros END,
 period_used_micros=CASE WHEN ${fresh} THEN 0 ELSE period_used_micros END,
 period_overage_micros=CASE WHEN ${fresh} THEN 0 ELSE period_overage_micros END,
 past_due_since=CASE WHEN ?4<>'past_due' THEN 0 WHEN past_due_since>0 AND subscription_ref=?3 THEN past_due_since ELSE ?8 END,
 card_error=CASE WHEN ?4='past_due' THEN card_error ELSE '' END,
 trial_end=CASE WHEN ?4='trialing' THEN ?6 ELSE 0 END,
 period_start=CASE WHEN ${adv} THEN ?5 ELSE period_start END,
 period_end=CASE WHEN ${adv} THEN ?6 ELSE period_end END,
 customer_ref=?2,subscription_ref=?3,status=?4,cancel_at_period_end=?7
 WHERE user_id=coalesce((SELECT user_id FROM subscriptions WHERE subscription_ref=?3),?1) AND (
 (subscription_ref=?3 AND status<>'ended' AND (?6>=period_end OR ?4='ended')) OR
 (subscription_ref<>?3 AND ?4<>'ended' AND (customer_ref NOT LIKE 'cus\\_%' ESCAPE '\\' OR status='ended')))`,
  ).bind(
    uid,
    sub.customer,
    sub.id,
    status,
    start,
    end,
    sub.cancel_at_period_end ? 1 : 0,
    now,
    PLAN.allowanceMicros,
  );
}

export type Receipt = { event: string; type: string; result: string };

// The single entry point for signed events, from Stripe or the fixture.
// An event is recorded in processed_events in the same transaction as its
// effects; a repeat is acknowledged without being applied again.
export async function receive(
  env: Bindings,
  payload: string,
  header: string,
): Promise<{ status: 200 | 400; receipt: Receipt }> {
  const mode = stripeMode(env);
  const nothing = { event: "", type: "", result: "" };
  if (mode === "disabled")
    return { status: 400, receipt: { ...nothing, result: "billing-disabled" } };
  if (!(await verify(await webhookSecret(env), payload, header)))
    return { status: 400, receipt: { ...nothing, result: "bad-signature" } };
  let ev: Event;
  try {
    ev = JSON.parse(payload);
  } catch {
    return { status: 400, receipt: { ...nothing, result: "malformed" } };
  }
  const receipt = { event: String(ev.id), type: String(ev.type), result: "" };
  if (!/^evt_\w+$/.test(receipt.event) || !ev.data?.object)
    return { status: 400, receipt: { ...receipt, result: "malformed" } };
  if (ev.livemode !== (mode === "live"))
    return { status: 400, receipt: { ...receipt, result: "wrong-mode" } };
  const db = env.DB;
  if (
    await db
      .prepare("SELECT 1 FROM processed_events WHERE id=?")
      .bind(ev.id)
      .first()
  )
    return { status: 200, receipt: { ...receipt, result: "duplicate" } };
  const o = ev.data.object,
    now = Math.floor(Date.now() / 1000),
    at = ev.created || now;
  const work: D1PreparedStatement[] = [];
  let sub: Subscription | null = null,
    hint: unknown;
  if (ev.type === "checkout.session.completed") {
    if (o.mode === "subscription" && o.subscription) {
      sub = await latest(env, o.subscription);
      hint = o.client_reference_id;
    }
  } else if (ev.type.startsWith("customer.subscription.")) {
    sub = await latest(env, o as Subscription);
    hint = o.metadata?.scry_user;
  } else if (
    (ev.type === "invoice.paid" || ev.type === "invoice.payment_failed") &&
    typeof o.subscription === "string"
  ) {
    const paid = ev.type === "invoice.paid";
    const cents = paid ? o.amount_paid : o.amount_due;
    if (Number.isSafeInteger(cents) && cents > 0) {
      const line = o.lines?.data?.[0]?.period;
      const span = line?.end
        ? new Date(line.start * 1000).toISOString().slice(0, 10) +
          " to " +
          new Date(line.end * 1000).toISOString().slice(0, 10)
        : "one month";
      work.push(
        db
          .prepare(
            `INSERT INTO ledger(user_id,at,kind,description,amount_cents,status,ref)
 SELECT user_id,?,'charge',?,?,?,? FROM subscriptions WHERE subscription_ref=? ON CONFLICT(ref) DO NOTHING`,
          )
          .bind(
            at,
            "Scry, " + span + (paid ? "" : " (card failed)"),
            cents,
            paid ? "paid" : "failed",
            ev.id,
            o.subscription,
          ),
      );
    }
    sub = await latest(env, o.subscription);
    if (!paid)
      work.push(
        db
          .prepare(
            "UPDATE subscriptions SET card_error=? WHERE subscription_ref=? AND status='past_due'",
          )
          .bind(
            "Your card was declined. Replace it in Manage plan.",
            o.subscription,
          ),
      );
  }
  const update = sub && sync(env, sub, hint, now);
  // processed_events first; the card error follows the status it explains.
  const batch = [
    db
      .prepare(
        "INSERT INTO processed_events(id,at) VALUES(?,?) ON CONFLICT DO NOTHING",
      )
      .bind(ev.id, now),
    ...(update ? [update] : []),
    ...work,
  ];
  const results = await db.batch(batch);
  if (!results[0].meta.changes)
    return { status: 200, receipt: { ...receipt, result: "duplicate" } };
  // "processed" means checked against the plan once; guards in the SQL
  // decide whether it changed anything (a stale event changes nothing).
  receipt.result = update || work.length ? "processed" : "ignored";
  return { status: 200, receipt };
}

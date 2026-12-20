import { Hono } from "hono";
import { z } from "zod";
import type { App } from "./types";
import { body } from "./api-common.ts";
import {
  PLAN,
  receive,
  sign,
  stripeMode,
  webhookSecret,
  type Receipt,
  type Subscription,
} from "./stripe.ts";

// Preview-only stand-in for Stripe's hosted Checkout and Customer Portal.
// It never changes a plan directly: each choice becomes Stripe-shaped,
// signed events delivered through the production webhook handler, and
// each is delivered twice, as Stripe does on a retry, to show the second
// delivery changes nothing. index.ts 404s these paths unless PREVIEW=1.
const app = new Hono<App>();
const MONTH = 30 * 86400;

app.use("/api/preview/stripe/*", async (c, next) => {
  if (stripeMode(c.env) !== "fixture")
    return c.json({ error: "Test billing is off in this copy." }, 404);
  if (!c.get("uid") || c.get("token"))
    return c.json({ error: "Sign in to manage billing." }, 401);
  await next();
});

async function plan(c: { env: App["Bindings"] }, uid: number) {
  return c.env.DB.prepare(
    "SELECT customer_ref,subscription_ref,status,period_start,period_end,cancel_at_period_end FROM subscriptions WHERE user_id=?",
  )
    .bind(uid)
    .first<Record<string, any>>();
}

async function deliver(
  env: App["Bindings"],
  events: [string, Record<string, any>][],
) {
  const secret = await webhookSecret(env);
  const receipts: (Receipt & { retry: string })[] = [];
  for (const [type, object] of events) {
    const t = Math.floor(Date.now() / 1000);
    const payload = JSON.stringify({
      id: "evt_test_" + crypto.randomUUID().replaceAll("-", ""),
      object: "event",
      type,
      created: t,
      livemode: false,
      data: { object },
    });
    const header = await sign(secret, payload, t);
    const first = await receive(env, payload, header);
    const retry = await receive(env, payload, header);
    receipts.push({ ...first.receipt, retry: retry.receipt.result });
  }
  return receipts;
}

const subscription = (
  uid: number,
  id: string,
  customer: string,
  status: string,
  start: number,
  end: number,
  cancel = false,
): Subscription => ({
  id,
  object: "subscription",
  customer,
  status,
  cancel_at_period_end: cancel,
  items: { data: [{ current_period_start: start, current_period_end: end }] },
  metadata: { scry_user: String(uid) },
});
const invoice = (
  sub: Subscription,
  paid: boolean,
  start: number,
  end: number,
) => ({
  id: "in_test_" + crypto.randomUUID().slice(0, 12),
  object: "invoice",
  customer: sub.customer,
  subscription: sub.id,
  amount_paid: paid ? PLAN.cents : 0,
  amount_due: PLAN.cents,
  lines: { data: [{ period: { start, end } }] },
});

app.post("/api/preview/stripe/checkout", (c) =>
  body(
    c,
    z.strictObject({ card: z.enum(["pay", "decline"]) }),
    async ({ card }) => {
      const uid = c.get("uid");
      const row = await plan(c, uid);
      if (!row) return c.json({ error: "No plan found." }, 404);
      if (row.customer_ref.startsWith("cus_") && row.status !== "ended")
        return c.json({ error: "You already have a subscription." }, 409);
      if (card === "decline")
        return c.json(
          {
            error:
              "Your card was declined. You have not been charged and your plan hasn’t changed.",
          },
          402,
        );
      const now = Math.floor(Date.now() / 1000);
      const customer = row.customer_ref.startsWith("cus_")
        ? row.customer_ref
        : "cus_test_" + uid;
      const sub = subscription(
        uid,
        "sub_test_" + crypto.randomUUID().replaceAll("-", "").slice(0, 16),
        customer,
        "active",
        now,
        now + MONTH,
      );
      const receipts = await deliver(c.env, [
        [
          "checkout.session.completed",
          {
            id: "cs_test_" + crypto.randomUUID().slice(0, 12),
            object: "checkout.session",
            mode: "subscription",
            client_reference_id: String(uid),
            customer,
            subscription: sub,
          },
        ],
        ["customer.subscription.created", sub],
        ["invoice.paid", invoice(sub, true, now, now + MONTH)],
      ]);
      return c.json({ receipts });
    },
  ),
);

app.get("/api/preview/stripe/portal", async (c) => {
  const row = await plan(c, c.get("uid"));
  if (!row?.customer_ref.startsWith("cus_"))
    return c.json({ error: "No payment method is connected." }, 409);
  return c.json({
    status: row.status,
    cancels: !!row.cancel_at_period_end,
    period_end: new Date(row.period_end * 1000).toISOString(),
    price_cents: PLAN.cents,
  });
});

app.post("/api/preview/stripe/portal", (c) =>
  body(
    c,
    z.strictObject({
      action: z.enum(["cancel", "resume", "end", "renew", "fail", "card"]),
    }),
    async ({ action }) => {
      const uid = c.get("uid");
      const row = await plan(c, uid);
      if (!row?.customer_ref.startsWith("cus_"))
        return c.json({ error: "No payment method is connected." }, 409);
      if (row.status === "ended")
        return c.json({ error: "This subscription has already ended." }, 409);
      // A new card retries an open invoice, as Stripe's portal does;
      // otherwise Stripe only reports the customer changed.
      if (action === "card" && row.status !== "past_due")
        return c.json({
          receipts: await deliver(c.env, [
            ["customer.updated", { id: row.customer_ref, object: "customer" }],
          ]),
        });
      if (action === "card") action = "renew";
      const at = (
        status: string,
        start: number,
        end: number,
        cancel: boolean,
      ) =>
        subscription(
          uid,
          row.subscription_ref,
          row.customer_ref,
          status,
          start,
          end,
          cancel,
        );
      const { period_start: start, period_end: end } = row,
        cancels = !!row.cancel_at_period_end;
      const events: [string, Record<string, any>][] =
        action === "cancel" || action === "resume"
          ? [
              [
                "customer.subscription.updated",
                at(row.status, start, end, action === "cancel"),
              ],
            ]
          : action === "end" || (action === "renew" && cancels)
            ? [
                [
                  "customer.subscription.deleted",
                  at("canceled", start, end, cancels),
                ],
              ]
            : action === "renew"
              ? [
                  [
                    "customer.subscription.updated",
                    at("active", end, end + MONTH, false),
                  ],
                  [
                    "invoice.paid",
                    invoice(
                      at("active", end, end + MONTH, false),
                      true,
                      end,
                      end + MONTH,
                    ),
                  ],
                ]
              : [
                  [
                    "customer.subscription.updated",
                    at("past_due", end, end + MONTH, cancels),
                  ],
                  [
                    "invoice.payment_failed",
                    invoice(
                      at("past_due", end, end + MONTH, cancels),
                      false,
                      end,
                      end + MONTH,
                    ),
                  ],
                ];
      return c.json({ receipts: await deliver(c.env, events) });
    },
  ),
);

// Lets a reviewer sign their own events for this learner and send them to
// the real endpoint. The secret is this preview's test signing secret
// (derived, never AUTH_SECRET itself); production has no such page.
app.get("/api/preview/stripe/webhook", async (c) => {
  const uid = c.get("uid");
  const row = await plan(c, uid);
  const now = Math.floor(Date.now() / 1000);
  const sub = row?.customer_ref.startsWith("cus_")
    ? subscription(
        uid,
        row.subscription_ref,
        row.customer_ref,
        row.status === "ended" ? "canceled" : "active",
        row.period_start,
        row.period_end,
        !row.cancel_at_period_end,
      )
    : null;
  return c.json({
    endpoint: c.env.ORIGIN + "/webhooks/stripe",
    secret: await webhookSecret(c.env),
    example: sub && {
      id: "evt_test_yours_" + now,
      object: "event",
      type: "customer.subscription.updated",
      created: now,
      livemode: false,
      data: { object: sub },
    },
  });
});

export default app;

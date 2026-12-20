import type { DatabaseSync } from "node:sqlite";

// The SQLite copy can be internally consistent yet behind Stripe. Do not
// "repair" it in D1: reconcile at the source, then take another snapshot.
export async function verifyEntitlements(
  source: DatabaseSync,
  { STRIPE_SECRET_KEY: secret, STRIPE_PRICE_ID: price }: NodeJS.ProcessEnv,
) {
  if (
    source
      .prepare(
        `SELECT 1 WHERE
      EXISTS(SELECT 1 FROM subscription_attempts WHERE status='pending')
      OR EXISTS(SELECT 1 FROM topups WHERE status IN ('pending','refund_due'))
      OR EXISTS(SELECT 1 FROM reservations)
      OR EXISTS(SELECT 1 FROM users u LEFT JOIN subscriptions s ON s.user_id=u.id WHERE s.user_id IS NULL)`,
      )
      .get()
  )
    throw new Error("unresolved billing or usage; reconcile before transfer");

  const customers = new Set<string>();
  for (const row of source
    .prepare(
      `SELECT user_id,customer_ref,subscription_ref,status,period_end,cancel_at_period_end FROM subscriptions`,
    )
    .all()) {
    const customer = String(row.customer_ref),
      sub = String(row.subscription_ref);
    if (
      !customer &&
      ["trial-nocard-" + row.user_id, "trial:" + row.user_id].includes(sub) &&
      ["trialing", "ended"].includes(String(row.status))
    )
      continue;
    if (
      !/^cus_[A-Za-z0-9]+$/.test(customer) ||
      !/^sub_[A-Za-z0-9]+$/.test(sub) ||
      customers.has(customer)
    )
      throw new Error("unexpected or shared Stripe mapping");
    if (
      !secret ||
      !/^[sr]k_live_[A-Za-z0-9]+$/.test(secret) ||
      !price ||
      !/^price_[A-Za-z0-9]+$/.test(price)
    )
      throw new Error("live Stripe read access and price required");

    // Same pinned response shape as internal/billing/stripe.go. No
    // checkout, charges, webhook replays, or customer/plan mutations.
    const response = await fetch(
      "https://api.stripe.com/v1/subscriptions/" + sub,
      {
        method: "GET",
        headers: {
          Authorization: "Bearer " + secret,
          "Stripe-Version": "2024-06-20",
        },
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      },
    ).catch(() => null);
    if (!response?.ok) throw new Error("live Stripe lookup failed");
    const plan = (await response.json().catch(() => null)) as {
      id: string;
      customer: string;
      livemode: boolean;
      status: string;
      current_period_end: number;
      cancel_at_period_end: boolean;
      items: {
        has_more: boolean;
        data: { price: { id: string }; quantity: number }[];
      };
    } | null;
    const items = plan?.items;
    if (
      !plan ||
      plan.livemode !== true ||
      plan.id !== sub ||
      plan.customer !== customer ||
      (plan.status === "canceled" ? "ended" : plan.status) !== row.status ||
      plan.current_period_end !== row.period_end ||
      plan.cancel_at_period_end !== Boolean(row.cancel_at_period_end) ||
      items?.has_more !== false ||
      items.data?.length !== 1 ||
      items.data[0]?.price?.id !== price ||
      items.data[0]?.quantity !== 1
    )
      throw new Error("Stripe entitlement mismatch; do not switch traffic");
    customers.add(customer);
  }
  return customers.size;
}

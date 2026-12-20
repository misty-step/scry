import { URL } from "node:url";
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { verifyEntitlements } from "./entitlements.mts";

test("check each paid entitlement against live Stripe without a mutation", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  db.exec(`INSERT INTO users(id,email,auth_subject,created_at) VALUES(1,'first@example.test','A',1),(2,'second@example.test','B',1);
  INSERT INTO subscriptions(user_id,customer_ref,subscription_ref,status,period_start,period_end,allowance_micros)
   VALUES(1,'cus_A','sub_A','active',1,21,400),(2,'','trial-nocard-2','trialing',1,10,200);`);
  const settings = {
    STRIPE_SECRET_KEY: "rk_live_fixture",
    STRIPE_PRICE_ID: "price_A",
  };
  let change: Record<string, unknown> = {};
  let calls = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      calls++;
      assert.equal(url, "https://api.stripe.com/v1/subscriptions/sub_A");
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "error");
      assert.equal(
        new Headers(options.headers).get("Stripe-Version"),
        "2024-06-20",
      );
      return Response.json({
        id: "sub_A",
        customer: "cus_A",
        status: "active",
        livemode: true,
        current_period_end: 21,
        cancel_at_period_end: false,
        items: {
          has_more: false,
          data: [{ price: { id: "price_A" }, quantity: 1 }],
        },
        ...change,
      });
    },
  );
  await assert.rejects(
    verifyEntitlements(db, {
      ...settings,
      STRIPE_SECRET_KEY: "sk_test_fixture",
    }),
    /live Stripe read access/,
  );
  assert.equal(calls, 0);
  assert.equal(await verifyEntitlements(db, settings), 1);
  assert.equal(calls, 1);
  for (change of [
    { customer: "cus_B" },
    { livemode: false },
    { status: "canceled" },
    { cancel_at_period_end: true },
    { current_period_end: 22 },
    {
      items: {
        has_more: false,
        data: [{ price: { id: "price_B" }, quantity: 1 }],
      },
    },
  ])
    await assert.rejects(
      verifyEntitlements(db, settings),
      /entitlement mismatch/,
    );
  db.exec("INSERT INTO reservations VALUES('job',1,2,1)");
  await assert.rejects(verifyEntitlements(db, settings), /unresolved billing/);
});

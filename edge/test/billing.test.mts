import { writeFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { setup } from "./api-fixture.mts";
import api from "../src/api.ts";
test("billing uses only the signed-in owner’s mapped test customer", async (t) => {
  const DB = await setup(t);
  const events: string[] = [];
  if (process.env.PORTAL_HISTORY)
    t.after(() =>
      writeFileSync(
        process.env.PORTAL_HISTORY!,
        JSON.stringify({ model: "billing-scope", events, passed: t.passed }),
      ),
    );
  const app = new Hono();
  let token = false;
  app.use("*", async (c, next) => {
    c.set("uid", 1);
    c.set("token", token ? { can_add: 1 } : null);
    await next();
  });
  app.route("/", api);
  const env = {
    DB,
    PREVIEW: "1",
    STRIPE_TEST_KEY: "disabled",
    ORIGIN: "https://example.test",
  };
  const portal = () =>
    app.request(
      "/api/billing/portal",
      { method: "POST", body: '{"customer":"B"}' },
      env,
    );
  let customer = "";
  const send = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (String(url) !== "https://api.stripe.com/v1/billing_portal/sessions")
      return send(url, init);
    customer = new URLSearchParams(String(init.body)).get("customer") || "";
    return Response.json({
      url: "https://billing.stripe.com/test",
      livemode: false,
    });
  });
  assert.equal((await portal()).status, 503);
  events.push("Missing provider blocked");
  env.STRIPE_TEST_KEY = "sk_test_fixture";
  token = true;
  assert.equal((await portal()).status, 403);
  assert.equal(customer, "");
  events.push("Bearer cannot manage billing");
  token = false;
  assert.equal((await portal()).status, 200);
  assert.equal(customer, "A");
  events.push("Client-supplied customer ignored");
});

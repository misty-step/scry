import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getPlatformProxy, unstable_startWorker } from "wrangler";
import { sign } from "../src/stripe.ts";
import { VERSION } from "../src/version.ts";

const here = new URL("..", import.meta.url).pathname;
const SHA = "0123456789abcdef0123456789abcdef01234567";

// The whole Worker, as wrangler runs it, on a fresh local D1 and R2.
async function worker(vars: Record<string, string>) {
  const persist = mkdtempSync(join(tmpdir(), "scry-boundary-"));
  const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({
    configPath: join(here, "wrangler.jsonc"),
    persist: { path: join(persist, "v3") },
    remoteBindings: false,
    envFiles: [],
  });
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(join(here, "migration/schema.sql"), "utf8"));
  const ddl = db
    .prepare(
      "SELECT sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' AND sql IS NOT NULL ORDER BY rowid",
    )
    .all();
  await env.DB.batch(ddl.map((d) => env.DB.prepare(String(d.sql))));
  await dispose();
  const bindings = Object.fromEntries(
    Object.entries({ AUTH_SECRET: "s".repeat(40), ...vars }).map(([k, v]) => [
      k,
      { type: "plain_text" as const, value: v },
    ]),
  );
  const w = await unstable_startWorker({
    config: join(here, "wrangler.jsonc"),
    bindings,
    dev: {
      server: { port: 0 },
      inspector: false,
      persist,
      logLevel: "none",
    } as any,
  });
  await w.ready;
  return {
    fetch: (path: string, init?: RequestInit) =>
      w.fetch("http://local" + path, init as any),
    async close() {
      await w.dispose();
      rmSync(persist, { recursive: true, force: true });
    },
  };
}

const helpers: [string, string][] = [
  ["POST", "/api/auth/try"],
  ["POST", "/api/preview/mailbox"],
  ["GET", "/api/preview/mailbox"],
  ["GET", "/preview/stripe/checkout"],
  ["GET", "/preview/stripe/portal"],
  ["GET", "/preview/stripe/webhook"],
  ["GET", "/api/preview/stripe/webhook"],
  ["POST", "/api/preview/stripe/checkout"],
  ["GET", "/api/preview/stripe/portal"],
  ["POST", "/api/preview/stripe/portal"],
];

test("production exposes no test helpers, no Clerk and an honest health", async (t) => {
  const origin = "https://scry.example";
  for (const vars of [{ PREVIEW: "0" }, { PREVIEW: "" }, { PREVIEW: "true" }]) {
    const w = await worker({ ...vars, ORIGIN: origin, RELEASE: SHA });
    t.after(() => w.close());
    for (const [method, path] of helpers) {
      const r = await w.fetch(path, {
        method,
        headers: { origin, "content-type": "application/json" },
        body: method === "POST" ? '{"library":"new","card":"pay"}' : undefined,
      });
      assert.equal(r.status, 404, `${JSON.stringify(vars)} ${method} ${path}`);
      await r.body?.cancel();
    }
    // The test inbox can't be used to obtain a link for any address.
    const link = await w.fetch("/api/auth/sign-in/magic-link", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: '{"email":"someone@example.org"}',
    });
    assert.equal(link.status, 503);
    const signin = await (await w.fetch("/signin")).text();
    assert.doesNotMatch(signin, /test inbox|mailbox|empty library/i);
    const health = await (await w.fetch("/api/health")).json<any>();
    assert.deepEqual(
      [
        health.version,
        health.commit,
        health.environment,
        health.preview,
        health.test_routes,
        health.mailbox,
        health.clerk,
        health.auth,
        health.stripe,
      ],
      [
        VERSION,
        SHA,
        "production",
        false,
        false,
        false,
        false,
        "better-auth",
        "disabled",
      ],
    );
    // Without billing configured a signed-looking webhook is refused.
    const body =
      '{"id":"evt_1","type":"invoice.paid","livemode":true,"data":{"object":{}}}';
    const hook = await w.fetch("/webhooks/stripe", {
      method: "POST",
      headers: {
        "stripe-signature": await sign(
          "whsec_x",
          body,
          Math.floor(Date.now() / 1000),
        ),
      },
      body,
    });
    assert.equal(hook.status, 400);
    await hook.body?.cancel();
  }
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
});

test("webhooks are accepted cross-origin only with a valid signature", async (t) => {
  const origin = "https://scry.example";
  const w = await worker({
    PREVIEW: "0",
    ORIGIN: origin,
    STRIPE_SECRET_KEY: "sk_live_unused",
    STRIPE_PRICE_ID: "price_1",
    STRIPE_WEBHOOK_SECRET: "whsec_live",
  });
  t.after(() => w.close());
  const body = JSON.stringify({
    id: "evt_unknown_kind",
    type: "customer.created",
    created: 1,
    livemode: true,
    data: { object: { id: "cus_1" } },
  });
  const t0 = Math.floor(Date.now() / 1000);
  const post = async (secret: string) =>
    w.fetch("/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": await sign(secret, body, t0) },
      body,
    });
  const forged = await post("whsec_guess");
  assert.equal(forged.status, 400);
  await forged.body?.cancel();
  const ok = await post("whsec_live");
  assert.deepEqual(await ok.json(), {
    received: true,
    event: "evt_unknown_kind",
    type: "customer.created",
    result: "ignored",
  });
  const again = await (await post("whsec_live")).json<any>();
  assert.equal(again.result, "duplicate");
  const health = await (await w.fetch("/api/health")).json<any>();
  assert.deepEqual(
    [health.stripe, health.mode, health.commit],
    ["live", "live", null],
  );
});

test("no Clerk code or endpoint ships in the Worker or its browser assets", () => {
  for (const dir of ["src", "public"])
    for (const f of readdirSync(join(here, dir), { recursive: true }))
      if (/\.(ts|js|html|css)$/.test(String(f)))
        assert.doesNotMatch(
          readFileSync(join(here, dir, String(f)), "utf8"),
          /clerk\.(com|dev|accounts)|@clerk\/|clerk-js/i,
          String(f),
        );
});

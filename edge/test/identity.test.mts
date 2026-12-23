import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { setup } from "./api-fixture.mts";
import { identity, learner } from "../src/auth.ts";
test("one-use Better Auth link recovers existing numeric library and subscription without minting a new trial", async (t) => {
  const DB = await setup(t);
  const events: string[] = [];
  if (process.env.RECOVERY_HISTORY)
    t.after(() =>
      writeFileSync(
        process.env.RECOVERY_HISTORY!,
        JSON.stringify({ model: "mailbox-recovery", events, passed: t.passed }),
      ),
    );
  const sql = readFileSync(new URL("../auth.sql", import.meta.url), "utf8");
  await DB.batch(
    sql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => DB.prepare(s)),
  );
  const env = {
    AUTH_SECRET: randomBytes(32).toString("hex"),
    DB,
    ORIGIN: "https://test.example",
    BUCKET: {} as R2Bucket,
  };
  // Only substitute an in-memory mailbox. The Better Auth token, D1 verification
  // and session cookie are real. No outgoing email or local browser bypass.
  let link = "";
  const auth = identity({ ...env, PREVIEW: "1" }, (url) => {
    link = url;
  });
  const headers = new Headers({
    Origin: env.ORIGIN,
    "cf-connecting-ip": "192.0.2.1",
  });
  await auth.api.signInMagicLink({
    headers,
    body: { email: "a@example.test", callbackURL: "/study" },
  });
  assert(link);
  assert.equal(await learner(env, headers), 0);
  events.push("Before following link: no session");
  const result = await auth.handler(new Request(link, { headers }));
  assert.equal(result.status, 302);
  const cookies = result.headers
    .getSetCookie()
    .map((s) => s.split(";")[0])
    .join(";");
  assert(cookies);
  const verified = new Headers(headers);
  verified.set("Cookie", cookies);
  assert.equal(await learner({ ...env, PREVIEW: "1" }, verified), 0);
  events.push("Public preview cannot claim an imported library");
  assert.equal(await learner(env, verified), 1);
  assert.equal(await learner(env, verified), 1);
  events.push(
    "Verified private mailbox linked twice to the same numeric owner",
  );
  const row = await DB.prepare(
    "SELECT subscription_ref,customer_ref,status FROM subscriptions WHERE user_id=1",
  ).first();
  assert.deepEqual(row, {
    subscription_ref: "one",
    customer_ref: "A",
    status: "active",
  });
  events.push("Existing subscription retained");
  const again = await auth.handler(new Request(link, { headers }));
  assert.equal(again.headers.getSetCookie().length, 0);
  events.push("Link consumed; second request denied");
});

test("test inbox is not served for live mode or a different origin", async () => {
  const preview = (await import("../src/preview.ts")).default;
  for (const [PREVIEW, ORIGIN] of [
    ["0", "https://example.test"],
    ["1", "https://not-example.test"],
  ]) {
    const env = { PREVIEW, ORIGIN };
    for (const method of ["GET", "POST"]) {
      const r = await preview.request(
        "https://example.test/api/preview/mailbox",
        { method },
        env,
      );
      assert.equal(r.status, 404);
    }
  }
});

test("only explicit live mode delivers Better Auth links through Resend; errors cannot look like success", async (t) => {
  const { sendLink, mailReady } = await import("../src/auth.ts");
  const DB = await setup(t);
  const sql = readFileSync(new URL("../auth.sql", import.meta.url), "utf8");
  await DB.batch(
    sql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => DB.prepare(s)),
  );
  const env = {
    AUTH_SECRET: randomBytes(32).toString("hex"),
    ORIGIN: "https://scry.mistystep.io",
    PREVIEW: "0",
    RESEND_API_KEY: "re_fixture",
    FROM: "study@example.test",
    DB,
    BUCKET: {} as R2Bucket,
    ASSETS: {} as Fetcher,
  };
  let envelope: any,
    accepted = true;
  const fetchOriginal = globalThis.fetch;
  t.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo, init: RequestInit) => {
      if (url !== "https://api.resend.com/emails")
        return fetchOriginal(url, init);
      assert.equal(init.method, "POST");
      assert.equal(init.redirect, "manual");
      assert.equal(
        new Headers(init.headers).get("authorization"),
        "Bearer re_fixture",
      );
      envelope = JSON.parse(String(init.body));
      return accepted
        ? Response.json({ id: "test-receipt" })
        : new Response("denied", { status: 403 });
    },
  );
  for (const flags of [
    { PREVIEW: "1" },
    { PREVIEW: undefined },
    { ORIGIN: "https://example.test" },
    { RESEND_API_KEY: undefined },
    { FROM: "" },
  ]) {
    assert.equal(mailReady({ ...env, ...flags }), false);
  }
  await assert.rejects(
    sendLink(
      env,
      "a@example.test",
      "https://other.example.test/api/auth/magic-link/verify?token=invalid",
    ),
  );
  assert.equal(envelope, undefined);
  const headers = new Headers({
    Origin: env.ORIGIN,
    "cf-connecting-ip": "192.0.2.1",
  });
  const auth = identity(env);
  await auth.api.signInMagicLink({
    headers,
    body: { email: "a@example.test", callbackURL: "/study" },
  });
  assert.equal(envelope.from, "Scry <study@example.test>");
  assert.deepEqual(envelope.to, ["a@example.test"]);
  const link = envelope.text.split("\n")[2];
  const verified = await auth.handler(new Request(link, { headers }));
  assert.equal(verified.status, 302);
  assert(verified.headers.getSetCookie().length > 0);
  accepted = false;
  await assert.rejects(
    sendLink(env, "b@example.test", link),
    /delivery unavailable/,
  );
});

test("Cloudflare SEND_EMAIL is primary live delivery, prefers SEND_EMAIL over Resend, and fails closed on errors or missing transport", async (t) => {
  const { sendLink, mailReady } = await import("../src/auth.ts");
  const DB = await setup(t);
  const sql = readFileSync(new URL("../auth.sql", import.meta.url), "utf8");
  await DB.batch(
    sql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => DB.prepare(s)),
  );
  let sent: any;
  let shouldFail = false;
  const SEND_EMAIL = {
    async send(message: any) {
      if (shouldFail) throw new Error("smtp failure");
      sent = message;
      return { messageId: "cf-msg-1" };
    },
  } as unknown as SendEmail;
  const env = {
    AUTH_SECRET: randomBytes(32).toString("hex"),
    ORIGIN: "https://scry.mistystep.io",
    PREVIEW: "0",
    FROM: "scry@forms.mistystep.io",
    SEND_EMAIL,
    DB,
    BUCKET: {} as R2Bucket,
    ASSETS: {} as Fetcher,
  };
  assert.equal(mailReady(env), true);
  assert.equal(
    mailReady({ ...env, ORIGIN: "https://staging.example.test" }),
    true,
  );
  for (const flags of [
    { PREVIEW: "1" },
    { PREVIEW: undefined },
    { ORIGIN: "http://localhost:8787" },
    { ORIGIN: "https://scry.mistystep.io/extra" },
    { ORIGIN: "" },
    { FROM: "" },
    { FROM: undefined },
    { SEND_EMAIL: undefined },
    { SEND_EMAIL: undefined, RESEND_API_KEY: "not_a_resend_key" },
  ]) {
    assert.equal(mailReady({ ...env, ...flags }), false);
  }
  await assert.rejects(
    sendLink(
      { ...env, SEND_EMAIL: undefined },
      "a@example.test",
      "https://scry.mistystep.io/api/auth/magic-link/verify?token=abc",
    ),
    /delivery unavailable/,
  );
  let resendCalled = false;
  const fetchOriginal = globalThis.fetch;
  t.mock.method(
    globalThis,
    "fetch",
    async (url: RequestInfo, init: RequestInit) => {
      if (url === "https://api.resend.com/emails") {
        resendCalled = true;
        return Response.json({ id: "should-not-be-used" });
      }
      return fetchOriginal(url, init);
    },
  );
  const headers = new Headers({
    Origin: env.ORIGIN,
    "cf-connecting-ip": "192.0.2.2",
  });
  // Even when RESEND_API_KEY is also present, SEND_EMAIL takes precedence.
  const auth = identity({ ...env, RESEND_API_KEY: "re_fallback" });
  await auth.api.signInMagicLink({
    headers,
    body: { email: "a@example.test", callbackURL: "/study" },
  });
  assert.equal(resendCalled, false);
  assert.deepEqual(sent.from, {
    email: "scry@forms.mistystep.io",
    name: "Scry",
  });
  assert.equal(sent.to, "a@example.test");
  assert.equal(sent.subject, "Sign in to Scry");
  const link = sent.text.split("\n")[2];
  assert(
    link.startsWith(
      "https://scry.mistystep.io/api/auth/magic-link/verify?token=",
    ),
  );
  assert(sent.html.includes("Sign in to Scry"));
  const verified = await auth.handler(new Request(link, { headers }));
  assert.equal(verified.status, 302);
  assert(verified.headers.getSetCookie().length > 0);
  shouldFail = true;
  await assert.rejects(
    sendLink(env, "b@example.test", link),
    /delivery unavailable/,
  );
});

test("a Better Auth session survives new requests and ends at sign-out, with the library intact", async (t) => {
  const DB = await setup(t);
  const sql = readFileSync(new URL("../auth.sql", import.meta.url), "utf8");
  await DB.batch(
    sql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => DB.prepare(s)),
  );
  const env = {
    AUTH_SECRET: randomBytes(32).toString("hex"),
    DB,
    ORIGIN: "https://test.example",
    BUCKET: {} as R2Bucket,
  };
  let link = "";
  const auth = identity({ ...env, PREVIEW: "1" }, (url) => {
    link = url;
  });
  const headers = new Headers({
    Origin: env.ORIGIN,
    "cf-connecting-ip": "192.0.2.7",
  });
  await auth.api.signInMagicLink({
    headers,
    body: { email: "a@example.test", callbackURL: "/study" },
  });
  const result = await auth.handler(new Request(link, { headers }));
  const signedIn = new Headers(headers);
  signedIn.set(
    "Cookie",
    result.headers
      .getSetCookie()
      .map((s) => s.split(";")[0])
      .join(";"),
  );
  assert.equal(await learner(env, signedIn), 1);
  // A redeployed Worker builds a new auth instance over the same D1.
  assert.equal(await learner({ ...env }, signedIn), 1);
  const out = await identity(env).handler(
    new Request(env.ORIGIN + "/api/auth/sign-out", {
      method: "POST",
      headers: signedIn,
    }),
  );
  assert.equal(out.status, 200);
  assert.equal(await learner(env, signedIn), 0);
  assert.equal(
    await DB.prepare("SELECT count(*) n FROM users WHERE id=1").first<number>(
      "n",
    ),
    1,
  );
});

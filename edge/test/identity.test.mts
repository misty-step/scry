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

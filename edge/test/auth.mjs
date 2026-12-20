import { request } from "../../scripts/node_modules/playwright-core/index.mjs";
import assert from "node:assert/strict";
const origin = "http://localhost:8787";
const events = [];
const history = async () => {
  const ctx = await request.newContext({
    baseURL: origin,
    extraHTTPHeaders: { Origin: origin },
  });
  const issue = await ctx.post("/api/auth/try", {
    data: { email: "other@example.org" },
  });
  assert.equal(issue.status(), 200);
  const { link } = await issue.json();
  await ctx.get(link);
  const user = await (await ctx.get("/api/settings")).json();
  assert(user.email.endsWith("@preview.invalid"));
  events.push("Server assigned a new synthetic mailbox");
  const second = await request.newContext({ baseURL: origin });
  await second.get(link);
  assert.equal((await second.get("/api/settings")).status(), 401);
  events.push("Replayed link did not open a second session");
  const bad = await ctx.post("/api/keys", {
    headers: { Origin: "https://example.org" },
    data: { name: "untrusted" },
  });
  assert.equal(bad.status(), 403);
  events.push("Cross-origin write rejected");
  await ctx.post("/api/auth/sign-out", { data: {} });
  assert.equal((await ctx.get("/api/settings")).status(), 401);
  events.push("No access after sign-out");
  await ctx.dispose();
  await second.dispose();
};
try {
  await history();
} catch (e) {
  events.push("Failed assertion: " + e.code);
  process.exitCode = 1;
}
console.log(
  JSON.stringify({
    model: "mailbox-session",
    events,
    passed: !process.exitCode,
  }),
);

import { chromium } from "../../scripts/node_modules/playwright-core/index.mjs";
import assert from "node:assert/strict";
const origin = process.argv[2] || "http://localhost:8787";
assert(
  [
    "http://localhost:8787",
    "https://scry-cf-preview-20433793.misty-step.workers.dev",
  ].includes(origin),
);
const chrome = await chromium.launch({
  channel: "chrome",
  headless: false,
  args: ["--user-agent=Mozilla/5.0 MistyStep-QA/1.0", "--no-sandbox"],
});
const events = [];
const model = "mailbox-migration-entitlement";
try {
  const a = await chrome.newContext({ baseURL: origin });
  const b = await chrome.newContext({ baseURL: origin });
  const post = (ctx, url, data) =>
    ctx.request.post(url, { data, headers: { Origin: origin } });
  const get = (ctx, url) => ctx.request.get(url);
  const expect = async (r, status, label) => {
    const res = await r;
    events.push([label, res.status()]);
    assert.equal(res.status(), status, label);
    return res;
  };
  const sink = "/api/preview/mailbox",
    send = "/api/auth/sign-in/magic-link",
    checkout = "/api/preview/stripe/checkout",
    portal = "/api/preview/stripe/portal";
  await expect(
    post(a, sink, { library: "ended", email: "a@example.org" }),
    400,
    "address injection",
  );
  const { email } = await (
    await expect(post(a, sink, { library: "ended" }), 200, "assign")
  ).json();
  await expect(post(b, send, { email }), 403, "foreign mailbox");
  await expect(post(a, send, { email }), 200, "send");
  await expect(get(b, sink), 404, "other browser");
  const { link } = await (await expect(get(a, sink), 200, "inbox")).json();
  await expect(get(a, sink), 404, "consumed inbox");
  await get(a, link);
  const replay = await get(b, link);
  assert.match(await replay.text(), /expired or was already used/);
  events.push("Replay explained");
  await expect(get(b, "/api/settings"), 401, "link replay");
  const plan = async (status) =>
    assert.equal((await (await get(a, "/api/billing")).json()).status, status);
  await plan("ended");
  await expect(get(a, "/api/v1/due"), 402, "imported plan expired");
  await expect(post(a, checkout, { card: "decline" }), 402, "decline");
  await plan("ended");
  await expect(post(a, checkout, { card: "pay" }), 200, "signed checkout");
  await expect(post(a, checkout, { card: "pay" }), 409, "replay");
  await plan("active");
  const due = await (
    await expect(get(a, "/api/v1/due"), 200, "study unlocked")
  ).json();
  assert.match(due.current.question, /prism/);
  const stats = await (await get(a, "/api/v1/stats")).json();
  assert.equal(stats.reviews.all.total, 1);
  events.push("original card and history");
  await expect(post(b, portal, { action: "end" }), 401, "foreign portal");
  await expect(post(a, portal, { action: "end" }), 200, "cancel");
  await expect(get(a, "/api/v1/due"), 402, "study locked");
} catch (e) {
  events.push("failed: " + e.code);
  process.exitCode = 1;
} finally {
  await chrome.close();
  console.log(JSON.stringify({ model, events, passed: !process.exitCode }));
}

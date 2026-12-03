#!/usr/bin/env node
// [FB-1] Feedback arrives as an event: headed walkthrough of the real
// feedback form on a running test-mode Scry whose SCRY_FEEDBACK_WEBHOOK_URL
// points at scripts/fb1-receiver.mjs (a signature-checking Chimera stand-in).
// Nothing in the page, server or receiver is mocked.
//
// DISPLAY=:0 node scripts/verify-fb1-events.mjs http://127.0.0.1:18090 http://127.0.0.1:18091 ~/chief-evidence/media
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

const [origin, receiver, out] = process.argv.slice(2);
if (!origin || !receiver || !out) throw Error("Usage: verify-fb1-events.mjs <scry-origin> <receiver-origin> <media-dir>");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: false, executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome" });
const results = [];

async function account() {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  const email = `fb1-events-${randomUUID()}@example.test`;
  await p.goto(origin + "/signup");
  await p.locator("#email").fill(email);
  await p.locator("#password").fill(randomUUID());
  await Promise.all([p.waitForURL("**/shelf"), p.locator("main form button.btn-accent").click()]);
  await p.goto(origin + "/settings");
  await p.locator('input[name="name"]').fill("Event verifier");
  await p.getByRole("button", { name: "Create token" }).click();
  const token = (await p.locator(".token-value").textContent()).trim();
  const api = async (method, route, data) => {
    const res = await fetch(origin + "/api/v1/" + route, { method, body: data && JSON.stringify(data),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" } });
    assert.ok(res.ok, `${method} ${route}: HTTP ${res.status}`);
    return res.json();
  };
  const { ids } = await api("POST", "items", { items: [{ idea: "Decision making", question: "What is a sunk cost?", answer: "A cost you cannot recover." }] });
  const state = await ctx.storageState();
  await ctx.close();
  return { email, token, api, item: ids[0], state };
}

async function events() {
  const r = await fetch(receiver + "/events.json");
  return r.json();
}

async function run(mobile, colorScheme) {
  const name = `fb1-events-${mobile ? "mobile" : "desktop"}-${colorScheme}`;
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const fx = await account();
  const ctx = await browser.newContext({ viewport, colorScheme, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    storageState: fx.state, recordVideo: { dir: out, size: viewport } });
  await ctx.addInitScript(() => {
    window.fb1CSP = [];
    document.addEventListener("securitypolicyviolation", e => window.fb1CSP.push(e.violatedDirective));
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const problems = [];
  page.on("console", m => { if (m.type() === "error") problems.push(`console: ${m.text()}`); });
  page.on("pageerror", e => problems.push(`page: ${e.message}`));
  page.on("response", r => { if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`); });
  page.on("requestfailed", r => problems.push(`failed: ${r.url()} ${r.failure()?.errorText}`));
  const press = l => mobile ? l.tap() : l.click();
  const check = async () => {
    const d = await page.evaluate(async () => ({
      overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      styles: [...document.styleSheets].length,
      imgs: await Promise.all([...document.images].filter(i => i.getBoundingClientRect().width > 0)
        .map(async i => { try { await i.decode(); return i.naturalWidth > 0; } catch { return false; } })),
      csp: window.fb1CSP || []
    }));
    assert.equal(d.overflow, 0, `${name}: horizontal overflow ${d.overflow}px`);
    assert.ok(d.styles > 0, `${name}: no stylesheet`);
    assert.ok(d.imgs.every(Boolean), `${name}: undecoded image`);
    assert.deepEqual(d.csp, [], `${name}: CSP violations`);
    return d;
  };
  const shot = async label => { await page.waitForTimeout(300); await check(); await page.screenshot({ path: path.join(out, `${name}-${label}.png`) }); await page.waitForTimeout(400); };
  const open = () => press(page.getByRole("button", { name: "Feedback", exact: true }));
  const dialog = page.getByRole("dialog", { name: "Feedback" });
  const before = (await events()).events.length;

  // 1. On Study, the Feedback control captures the view; send it with the card reference.
  await page.goto(origin + "/study");
  await page.locator("#answer").waitFor();
  await shot("1-study");
  await open();
  await dialog.getByRole("img", { name: /Preview/ }).waitFor();
  const noteA = `Event check ${name}: the Study card reads clearly.`;
  await dialog.getByRole("textbox").fill(noteA);
  await shot("2-feedback-with-screenshot");
  let t0 = Date.now();
  const [resA] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith("/settings/feedback") && r.request().method() === "POST"),
    press(dialog.getByRole("button", { name: "Send feedback" }))
  ]);
  const msA = Date.now() - t0;
  assert.equal(resA.status(), 201);
  await dialog.waitFor({ state: "hidden" });
  const fidA = (await fx.api("GET", "feedback")).feedback[0].id;

  // 2. From Library, without the screenshot.
  await page.goto(origin + "/library");
  await open();
  await dialog.getByRole("img", { name: /Preview/ }).waitFor();
  const noteB = `Event check ${name}: second note, screenshot removed.`;
  await dialog.getByRole("textbox").fill(noteB);
  await press(dialog.getByRole("button", { name: "Remove screenshot" }));
  await dialog.getByText("Screenshot removed.", { exact: true }).waitFor();
  await shot("3-feedback-screenshot-removed");
  t0 = Date.now();
  const [resB] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith("/settings/feedback") && r.request().method() === "POST"),
    press(dialog.getByRole("button", { name: "Send feedback" }))
  ]);
  const msB = Date.now() - t0;
  assert.equal(resB.status(), 201);
  await dialog.waitFor({ state: "hidden" });
  const fidB = (await fx.api("GET", "feedback")).feedback[0].id;
  assert.ok(fidB > fidA);

  // 3. The events reach the receiver, signed, with only their fields.
  let got = [];
  for (let i = 0; i < 100 && got.length < 2; i++) {
    got = (await events()).events.map(e => e.event).filter(e => e.feedback_id === fidA || e.feedback_id === fidB);
    if (got.length < 2) await page.waitForTimeout(200);
  }
  assert.equal(got.length, 2, `${name}: receiver saw ${got.length} events`);
  const a = got.find(e => e.feedback_id === fidA), b = got.find(e => e.feedback_id === fidB);
  assert.deepEqual(Object.keys(a).sort(), ["card_ref", "created_at", "feedback_id", "has_screenshot", "id", "note", "path", "type"]);
  assert.deepEqual(Object.keys(b).sort(), ["created_at", "feedback_id", "has_screenshot", "id", "note", "path", "type"]);
  assert.equal(a.type, "feedback.created");
  assert.equal(a.note, noteA); assert.equal(a.path, "/study"); assert.equal(a.card_ref, `scry#${fx.item}`); assert.equal(a.has_screenshot, true);
  assert.equal(b.note, noteB); assert.equal(b.path, "/library"); assert.equal(b.has_screenshot, false);
  const raw = JSON.stringify(got);
  assert.ok(!raw.includes(fx.email) && !raw.includes(fx.token) && !raw.includes("iVBORw0KGgo"), "payload leaks");
  const deliveries = (await events()).deliveries.filter(d => d.event && (d.event.feedback_id === fidA || d.event.feedback_id === fidB));
  assert.ok(deliveries.every(d => d.sigOk && d.method === "POST" && d.contentType === "application/json" && d.eventIdHeader === d.event.id));

  // 4. Read unchanged: the screenshot comes back through /api/v1/feedback.
  const { feedback } = await fx.api("GET", "feedback");
  assert.equal(feedback.length, 2);
  assert.equal(feedback[0].screenshot_png, undefined);
  assert.ok(feedback[1].screenshot_png.startsWith("iVBORw0KGgo"));
  for (const f of feedback) for (const k of ["status", "attempts", "event_id"]) assert.equal(f[k], undefined);

  // 5. Show the receiver's view of what arrived.
  // feedback.js reads only the 201's status, so Chrome aborts the unread body
  // when the page navigates on (net::ERR_ABORTED after a 201; the same on
  // master). That is recorded, not counted as a failed request.
  const unreadBodyAborts = problems.filter(p => p.includes("/settings/feedback net::ERR_ABORTED")).length;
  const scryProblems = problems.filter(p => !p.includes(receiver) && !p.includes("/settings/feedback net::ERR_ABORTED"));
  await page.goto(receiver + "/");
  await page.getByText(a.id, { exact: true }).waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, `${name}-4-receiver.png`), fullPage: true });
  await page.waitForTimeout(800);
  assert.deepEqual(scryProblems, [], `${name}: ${scryProblems.join("; ")}`);
  const video = page.video();
  await ctx.close();
  await rename(await video.path(), path.join(out, `${name}.webm`));
  results.push({ name, viewport, colorScheme, submitMs: [msA, msB], feedbackIds: [fidA, fidB], eventIds: [a.id, b.id],
    payloadFields: [Object.keys(a).sort(), Object.keys(b).sort()], signaturesVerified: deliveries.length, problems: scryProblems, unreadBodyAborts,
    newReceiverEvents: (await events()).events.length - before });
}

try {
  await run(false, "light");
  await run(true, "light");
  await run(false, "dark");
  await run(true, "dark");
} finally {
  await writeFile(path.join(out, "fb1-events-headed.json"), JSON.stringify({ origin, receiver, ranAt: new Date().toISOString(), results }, null, 2));
  await browser.close();
}
console.log(JSON.stringify(results, null, 1));

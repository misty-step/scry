#!/usr/bin/env node
// Run against a fresh test server with SCRY_TEST_WEB_PUSH=1 and
// SCRY_TEST_EXPLAIN=slow and SCRY_TEST_JUDGMENTS=close,close,close,close.
// No outbound push messages are sent.
// DISPLAY=:0 node scripts/verify-fb1.mjs http://127.0.0.1:18081 ~/chief-evidence/media
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, webkit } from "playwright-core";

const [origin, out, mode] = process.argv.slice(2);
const webkitOnly = mode === "--webkit-feedback";
if (!origin || !out) throw Error("Usage: verify-fb1.mjs <test-origin> <media-directory>");
await mkdir(out, { recursive: true });
const browser = webkitOnly ? await webkit.launch() : await chromium.launch({
  headless: false, executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome"
});

async function account() {
  const ctx = await browser.newContext();
  try {
    const p = await ctx.newPage();
    await p.goto(origin + "/signup");
    await p.locator("#email").fill(`fb1-${randomUUID()}@example.test`);
    await p.locator("#password").fill(randomUUID());
    await Promise.all([p.waitForURL("**/study"), p.locator("main form button.btn-accent").click()]);
    await p.goto(origin + "/settings");
    await p.locator('input[name="name"]').fill("Feedback verifier");
    await p.getByRole("button", { name: "Create token" }).click();
    const token = (await p.locator(".token-value").textContent()).trim();
    const api = async (method, route, data) => {
      const res = await ctx.request.fetch(origin + "/api/v1/" + route, {
        method, headers: { Authorization: "Bearer " + token }, data
      });
      assert.ok(res.ok(), `${method} ${route}: HTTP ${res.status()}`);
      return res.json();
    };
    const { ids } = await api("POST", "items", { items: [{
      idea: "Decision making", question: "What is a sunk cost?",
      answer: "A cost you cannot recover."
    }] });
    return { ctx, api, item: ids[0], storageState: await ctx.storageState() };
  } catch (err) {
    await ctx.close();
    throw err;
  }
}

// Shim only the browser's device/push provider interface. The worker,
// rendered page, permission gesture, HTTP handlers and SQLite are real.
function offlinePushDevice() {
  if (window !== window.top || !/^https?:$/.test(location.protocol)) return;
  let permission = sessionStorage.getItem("fb1-fixture-permission") || "default";
  Object.defineProperty(Notification, "permission", { get: () => permission });
  window.revokeFixturePermission = () => {
    permission = "denied";
    sessionStorage.setItem("fb1-fixture-permission", permission);
    window.dispatchEvent(new Event("focus"));
  };
  Notification.requestPermission = async () => {
    permission = "granted";
    sessionStorage.setItem("fb1-fixture-permission", permission);
    return permission;
  };
  const storage = "fb1-fixture-sub";
  const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  function current() {
    const data = JSON.parse(sessionStorage.getItem(storage));
    return data ? {
      endpoint: data.endpoint, toJSON: () => data,
      unsubscribe: async () => { sessionStorage.removeItem(storage); return true; }
    } : null;
  }
  PushManager.prototype.getSubscription = async () => current();
  PushManager.prototype.subscribe = async options => {
    if (!options.userVisibleOnly || options.applicationServerKey.length !== 65) throw Error("Invalid Web Push options");
    const key = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey"]);
    const data = {
      endpoint: "https://fcm.googleapis.com/wp/fb1-" + crypto.randomUUID(),
      keys: {
        p256dh: encode(await crypto.subtle.exportKey("raw", key.publicKey)),
        auth: encode(crypto.getRandomValues(new Uint8Array(16)))
      }
    };
    sessionStorage.setItem(storage, JSON.stringify(data));
    return current();
  };
}

async function verify(mobile, colorScheme) {
  const name = `${mobile ? "mobile" : "desktop"}-${colorScheme}`;
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const fixture = await account();
  const ctx = await browser.newContext({
    viewport, colorScheme, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    storageState: fixture.storageState, ...(webkitOnly ? {} : { recordVideo: { dir: out, size: viewport } })
  });
  try {
    await ctx.addInitScript(() => {
      window.fb1CSP = [];
      document.addEventListener("securitypolicyviolation", e => window.fb1CSP.push(e.violatedDirective));
    });
    if (!webkitOnly) await ctx.addInitScript(offlinePushDevice);
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    const video = page.video();
    const problems = [];
    page.on("console", m => { if (m.type() === "error") problems.push(`console: ${m.text()} at ${m.location().url.split("?")[0]}`); });
    page.on("pageerror", e => problems.push(`page: ${e.message}`));
    page.on("response", r => { if (r.status() >= 500) problems.push(`HTTP ${r.status()}: ${new URL(r.url()).pathname}`); });
    const press = locator => mobile ? locator.tap() : locator.click();
    const fits = async () => {
      const dims = await page.evaluate(() => ({
        viewport: [innerWidth, innerHeight],
        overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth,
          document.body.scrollWidth - document.body.clientWidth),
        outside: [...document.querySelectorAll("header.top *, main *")].filter(el => {
          if (el.closest(".sr")) return false;
          const { left, right, width } = el.getBoundingClientRect();
          return width > 1 && (left < -0.5 || right > document.documentElement.clientWidth + 0.5);
        }).length,
        dialog: (() => { const d = document.querySelector("dialog[open]"); return d ? d.scrollWidth - d.clientWidth : 0; })(),
        csp: window.fb1CSP
      }));
      assert.deepEqual(dims.viewport, [viewport.width, viewport.height]);
      assert.ok(dims.overflow === 0 && dims.dialog <= 0 && dims.outside === 0, `${name}: ${JSON.stringify(dims)}`);
      assert.deepEqual(dims.csp, []);
    };
    const shot = async label => {
      if (webkitOnly) return fits();
      await page.waitForTimeout(300); // capture the settled sheet and navigation
      await fits();
      await page.screenshot({ path: path.join(out, `${name}-${label}.png`), caret: "initial" });
      await page.waitForTimeout(400); // keep the end state readable in the video
    };
    const open = () => press(page.getByRole("button", { name: "Feedback", exact: true }));
    const dialog = page.getByRole("dialog", { name: "Feedback" });
    const note = dialog.getByRole("textbox");
    const preview = dialog.getByRole("img", { name: /Preview/ });

    await page.goto(origin + "/study");
    if (await page.locator("[data-learn]").count()) {
      await press(page.getByRole("button", { name: "Try from memory" }));
    }
    await page.locator("#answer").waitFor();
    // Finish the first lesson transition and Study prefetch before disconnecting.
    await page.waitForLoadState("networkidle");
    await ctx.setOffline(true);
    await open();
    await preview.waitFor();
    assert.ok(await preview.evaluate(async img => { await img.decode(); return img.naturalWidth > 0 && img.naturalHeight > 0; }));
    assert.match(await dialog.locator("[data-feedback-context]").innerText(), new RegExp(`/study · scry#${fixture.item}$`));
    if (!mobile) {
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => document.activeElement.matches("[data-feedback-open]")), true);
      await open();
      await preview.waitFor();
    }
    await note.fill("The review prompt and controls are clear on this screen.");
    await shot("feedback-preview");
    await ctx.setOffline(false);
    if (!mobile && colorScheme === "light") {
      // An unexpected response should leave the draft intact and retryable.
      await page.route("**/settings/feedback", route => route.fulfill({ status: 200, body: "Try again" }), { times: 1 });
      await press(dialog.getByRole("button", { name: "Send feedback" }));
      await dialog.getByText(/Your note is still here/).waitFor();
      assert.equal(await note.inputValue(), "The review prompt and controls are clear on this screen.");
      assert.equal(await preview.isVisible(), true);
    }
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/settings/feedback") && r.status() === 201),
      press(dialog.getByRole("button", { name: "Send feedback" }))
    ]);

    let whyRequests = 0;
    page.on("request", r => { if (r.url().endsWith("/study/explain")) whyRequests++; });
    await page.locator("#answer").fill("A cost paid in the past.");
    await press(page.getByRole("button", { name: "Check", exact: true }));
    const why = page.locator("[data-explain]");
    const whyWord = why.locator("[data-explain-label]");
    await why.waitFor();
    if (!mobile && colorScheme === "light") {
      // REV-2: the pending explanation opens by itself. The learner can
      // continue or close it and reopen it without starting a second call.
      await page.waitForFunction(() => document.querySelector("[data-explain-note]")?.textContent === "Explaining");
      assert.equal(await whyWord.innerText(), "Why?");
      assert.equal(await why.getAttribute("aria-busy"), "true");
      assert.equal(await why.getAttribute("aria-expanded"), "true");
      assert.ok(await page.locator("[data-next]").isEnabled());
      await why.focus();
      await page.keyboard.press("Escape");
      assert.equal(await why.getAttribute("aria-expanded"), "false");
      assert.equal(await why.evaluate(el => document.activeElement === el), true);
      await press(why);
      assert.equal(await why.getAttribute("aria-expanded"), "true");
      // SCRY_TEST_EXPLAIN=slow passes the deadline: the retryable fallback.
      await page.waitForFunction(() => !document.querySelector("[data-explain]").hasAttribute("aria-busy"), null, { timeout: 60000 });
      assert.equal(whyRequests, 1);
      assert.ok(await page.locator("[data-explain-retry]").isVisible());
      assert.ok(await page.locator("[data-core-answer]").isVisible());
      assert.ok(await page.locator("[data-next]").isEnabled());
    }
    await open();
    await preview.waitFor();
    await note.fill("I can send this second note without sharing the view.");
    await press(dialog.getByRole("button", { name: "Remove screenshot" }));
    assert.equal(await preview.isVisible(), false);
    await dialog.getByText("Screenshot removed.", { exact: true }).waitFor();
    await shot("feedback-removed");
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/settings/feedback") && r.status() === 201),
      press(dialog.getByRole("button", { name: "Send feedback" }))
    ]);
    const { feedback } = await fixture.api("GET", "feedback");
    assert.equal(feedback.length, 2);
    assert.equal(feedback[0].screenshot_png, undefined);
    assert.ok(feedback[1].screenshot_png.startsWith("iVBORw0KGgo"));
    assert.ok(feedback.every(f => f.path === "/study" && f.card_ref === `scry#${fixture.item}`));

    if (webkitOnly) {
      assert.deepEqual(problems, []);
      console.log(`PASS WebKit headless ${name}: offline preview, removal and persisted feedback; 0 console/page/CSP errors, 0 overflow`);
      return;
    }
    await press(page.getByRole("navigation", { name: "Footer" }).getByRole("link", { name: "Settings" }));
    await page.waitForURL("**/settings");
    const toggle = page.getByRole("switch", { name: "Review reminders" });
    await toggle.waitFor();
    await page.waitForFunction(() => !document.querySelector("[data-reminders-toggle]").disabled);
    assert.equal(await toggle.isChecked(), false);
    await page.locator("#reminders").scrollIntoViewIfNeeded();
    await shot("reminders-off");
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/settings/reminders") && r.status() === 204),
      press(toggle)
    ]);
    await page.getByText("On for your account. Turning off stops reminders on all devices.").waitFor();
    assert.equal(await toggle.isChecked(), true);
    assert.equal(await page.evaluate(async () => new URL((await navigator.serviceWorker.ready).active.scriptURL).pathname), "/sw.js");
    await shot("reminders-on");
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith("/settings/reminders") && r.status() === 204),
      press(toggle)
    ]);
    await page.getByText("Off. Turn on to allow notifications on this device.").waitFor();
    assert.equal(await toggle.isChecked(), false);
    await fits();

    if (mobile && colorScheme === "light") {
      await press(toggle);
      await page.getByText("On for your account. Turning off stops reminders on all devices.").waitFor();
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith("/settings/reminders/revoke") && r.status() === 204),
        page.evaluate(() => window.revokeFixturePermission())
      ]);
      await page.getByText(/Notifications are blocked on this device/).waitFor();
      assert.equal(await toggle.isChecked(), false);
      await shot("reminders-revoked");
    }
    const other = await account();
    try { assert.deepEqual((await other.api("GET", "feedback")).feedback, []); }
    finally { await other.ctx.close(); }
    assert.deepEqual(problems, [], `${name}: ${problems.join(" | ")}`);
    await page.close();
    await video.saveAs(path.join(out, `${name}-walkthrough.webm`));
    await video.delete();
    console.log(`PASS ${name}: ${viewport.width}×${viewport.height}, offline preview, removed/sent, two learners, opt-in/off, 0 console/page/CSP errors, 0 overflow`);
  } finally {
    await ctx.close();
    await fixture.ctx.close();
  }
}

try {
  const health = await (await fetch(origin + "/healthz")).json();
  assert.equal(health.mode, "test", "Refusing to run against a non-test app");
  for (const mobile of (webkitOnly ? [true] : [false, true])) {
    for (const scheme of ["light", "dark"]) await verify(mobile, scheme);
  }
} finally { await browser.close(); }

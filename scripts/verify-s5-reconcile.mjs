#!/usr/bin/env node
// verify-s5-reconcile.mjs: headed walkthrough of the S5 intent (NOTES.md,
// "S5 mobile Study, offline launch and reminders") on the compiled binary.
//
//   make build BUILD_SHA=$(git rev-parse HEAD)
//   DISPLAY=:0 node scripts/verify-s5-reconcile.mjs bin/scry <media-dir> [sha]
//
// For desktop 1440x900 and phone 390x844 (touch, iOS safe-area insets), in
// light and dark, it starts its own seeded test-mode Scry with the test push
// adapter on a fresh SQLite file, records a video and walks: landing, typed
// sign-in, Check, Next card, Reveal (a graded blank attempt), an exact text's
// Reveal with Again in the review dock beside Next card, Again, simulated
// keyboard geometry (phone), the reminder schedule, the manifest identity and
// offline launch. Every page is checked for 0 px sideways overflow, loaded
// styles, decoded visible images and 0 CSP violations; the run fails on any
// console error, page error, failed request or HTTP status >= 400.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { chromium } from "playwright-core";

const bin = path.resolve(process.argv[2] || "bin/scry");
const media = path.resolve(process.argv[3] || "evidence/s5-reconcile");
const sha = process.argv[4] || "";
const only = process.env.S5_ONLY ? process.env.S5_ONLY.split(",") : null;
fs.mkdirSync(media, { recursive: true });
const configs = ["desktop-light", "desktop-dark", "phone-light", "phone-dark"].filter(c => !only || only.includes(c));
const results = [];
let failures = 0;

function check(config, name, ok, detail) {
  results.push({ config, name, ok: !!ok, detail: detail === undefined ? null : detail });
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} [${config}] ${name}${detail === undefined ? "" : " — " + JSON.stringify(detail)}`);
}

async function surface(page, config, label, width) {
  const m = await page.evaluate(async () => {
    // Measure the settled page, not a view transition's full-viewport snapshot.
    // A cross-document view transition's snapshot briefly spans the scrollbar
    // gutter (about 300 ms); poll up to 3 s for the settled layout.
    for (let t = 0; t < 30 && document.documentElement.scrollWidth > document.documentElement.clientWidth; t++) await new Promise(r => setTimeout(r, 100));
    const imgs = [...document.images].filter(i => i.getClientRects().length && getComputedStyle(i).visibility !== "hidden");
    await Promise.all(imgs.map(i => i.decode().catch(() => null)));
    const sheets = [...document.styleSheets];
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      bodyOverflow: document.body.scrollWidth - document.documentElement.clientWidth,
      sheets: sheets.length,
      rules: sheets.reduce((n, s) => { try { return n + s.cssRules.length; } catch (_) { return n; } }, 0),
      images: imgs.length,
      undecoded: imgs.filter(i => !i.complete || i.naturalWidth === 0).map(i => i.getAttribute("src")),
      csp: window.__csp || [],
      bg: getComputedStyle(document.body).backgroundColor,
    };
  });
  check(config, `${label}: 0 px sideways overflow, styles loaded, visible images decoded, 0 CSP violations`,
    m.overflow === 0 && m.bodyOverflow <= 0 && m.sheets > 0 && m.rules > 0 && m.undecoded.length === 0 && m.csp.length === 0,
    { overflow: m.overflow, sheets: m.sheets, rules: m.rules, images: m.images, undecoded: m.undecoded, csp: m.csp, width });
  return m;
}

async function start(port, tmp) {
  if (await fetch(`http://127.0.0.1:${port}/healthz`).then(() => true, () => false)) throw Error(`port ${port} is already serving`);
  const child = spawn(bin, [], {
    env: {
      PATH: process.env.PATH, HOME: tmp, PORT: String(port), SCRY_DB: path.join(tmp, "s5.db"),
      SCRY_MODE: "test", SCRY_SEED_DEMO: "1", SCRY_TEST_WEB_PUSH: "1", SCRY_TEST_JUDGMENTS: "right,missed,missed,right"
    },
    stdio: ["ignore", "ignore", "pipe"]
  });
  let log = "";
  child.stderr.on("data", d => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i === 150) throw Error("Scry failed to start");
    if (await fetch(base + "/healthz").then(r => r.ok, () => false)) break;
    await pause(100);
  }
  return { child, base, log: () => log };
}

const chrome = process.env.CHROME_BIN || "/usr/bin/google-chrome";
for (const [i, config] of configs.entries()) {
  const phone = config.startsWith("phone");
  const colorScheme = config.endsWith("dark") ? "dark" : "light";
  const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-s5r-"));
  const { child, base } = await start(18460 + i, tmp);
  const browser = await chromium.launch({ executablePath: chrome, headless: false,
    args: ["--no-sandbox", "--disable-background-networking", `--window-size=${viewport.width},${viewport.height + 140}`] });
  const ctx = await browser.newContext({ viewport, colorScheme, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1,
    recordVideo: { dir: tmp, size: viewport } });
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", e => window.__csp.push(e.violatedDirective));
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const video = page.video();
  const problems = [];
  let offline = false;
  page.on("console", m => { if (m.type() === "error" && !offline) problems.push("console: " + m.text()); });
  page.on("pageerror", e => problems.push(`pageerror at ${new URL(page.url()).pathname}: ${e.name}: ${e.message}`));
  page.on("response", r => { if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  page.on("requestfailed", r => {
    const f = r.failure()?.errorText || "";
    if (offline && /INTERNET_DISCONNECTED|FAILED/.test(f)) return; // expected while the context is offline
    if (f === "net::ERR_ABORTED") return; // superseded navigations/beacons
    problems.push(`requestfailed ${new URL(r.url()).pathname} ${f}`);
  });
  if (phone) {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, topMax: 47, bottom: 34, bottomMax: 34 } });
  }
  // Each key moment holds briefly so the recorded walkthrough can be followed by eye.
  const shot = async name => { await page.screenshot({ path: path.join(media, `${config}-${name}.png`) }); await pause(1200); };
  const press = loc => phone ? loc.tap() : loc.click();
  const bottomLimit = viewport.height - (phone ? 34 : 0);
  try {
    // Health: status ok, environment and release, no secrets.
    const health = await (await fetch(base + "/healthz")).json();
    const flat = JSON.stringify(health);
    check(config, "/healthz is 200 JSON with status ok, environment test and release == build SHA",
      health.status === "ok" && health.environment === "test" && health.release && (!sha || health.release === sha) &&
      !/sk_|whsec_|secret|password|private/i.test(flat.replace(/"[a-z_]*secret[a-z_]*"\s*:\s*(true|false)/gi, "")),
      { status: health.status, environment: health.environment, release: health.release });

    // Manifest identity.
    const manifest = await (await fetch(base + "/static/manifest.webmanifest")).json();
    check(config, "manifest id equals its start URL /study and keeps the Scry icons",
      manifest.id === "/study" && manifest.start_url === "/study" && manifest.icons.some(x => x.src === "/static/icon-192.png") &&
      manifest.icons.some(x => x.purpose === "maskable"), { id: manifest.id, start_url: manifest.start_url, icons: manifest.icons.length });

    // Landing, then a typed sign-in.
    await page.goto(base + "/");
    await pause(900);
    await surface(page, config, "landing", viewport.width);
    await shot("landing");
    await Promise.all([page.waitForURL(/\/signin/), press(page.locator("header a[href='/signin']"))]);
    await page.locator("#email").fill("phaedrus@example.com");
    await page.locator("#password").fill("know-thyself");
    await Promise.all([page.waitForURL(/\/study/), press(page.locator("main form button.btn-accent"))]);
    await page.locator("[data-answer-input]").waitFor();
    await surface(page, config, "study waiting card", viewport.width);
    const actions = await page.evaluate(() => [...document.querySelectorAll("[data-answer-form] button")].map(b => b.textContent.trim()).filter(Boolean));
    check(config, "the answer form offers Check and Reveal", actions.includes("Check") && actions.includes("Reveal"), actions);
    if (phone) {
      const pinned = await page.evaluate(() => ["[data-check]", "[data-reveal]"].map(s => document.querySelector(s).getBoundingClientRect()).map(r => ({ top: r.top, bottom: r.bottom, h: r.height })));
      check(config, "Check and Reveal are pinned above the bottom safe area in the thumb zone",
        pinned.every(r => r.bottom <= bottomLimit && r.top >= bottomLimit - 110 && r.h >= 44), pinned);
    }

    // Check a typed answer, then Next card.
    const prompt = await page.locator("#prompt").innerText();
    await press(page.locator("[data-answer-input]"));
    await page.keyboard.type(/NATO|phonetic/i.test(prompt) ? "Alpha" : "Time or money already spent that you cannot get back.", { delay: 12 });
    await press(page.locator("[data-check]"));
    await page.locator("[data-review]").waitFor();
    await pause(500);
    await surface(page, config, "review after Check", viewport.width);
    await shot("review-check");
    await press(page.locator("[data-next]"));
    await page.locator("[data-answer-input]").waitFor();
    await pause(400);

    // Reveal: a graded blank attempt through the same form.
    await page.locator("[data-answer-input]").fill("an unsent draft that Reveal must not submit");
    const reveal = page.waitForRequest(r => r.url().endsWith("/study/answer") && r.method() === "POST");
    reveal.catch(() => null);
    await press(page.locator("[data-reveal]"));
    const revealBody = new URLSearchParams((await reveal).postData() || "");
    await page.getByText("No answer given.").waitFor();
    await pause(500);
    const verdict = await page.evaluate(() => {
      const review = document.querySelector("[data-review]");
      return { verdict: review?.dataset.verdict || review?.querySelector("[data-verdict], .verdict")?.textContent.trim() || "", text: review?.innerText.slice(0, 400) };
    });
    check(config, "Reveal posts the existing Study form with reveal=1 and lands on a graded review of a blank attempt",
      revealBody.get("reveal") === "1" && revealBody.has("item_id") && /No answer given\./.test(verdict.text) && !/unsent draft/.test(verdict.text),
      { reveal: revealBody.get("reveal"), verdict: verdict.verdict });
    await surface(page, config, "review after Reveal", viewport.width);
    await shot("review-reveal");

    // Exact text: Reveal, then Again sits in the review dock beside Next card.
    const ideas = await (await fetch(base + "/api/v1/ideas?q=Apostles", { headers: { Authorization: "Bearer scry_demo_reading_agent_token" } })).json();
    const deck = ideas.ideas.find(x => x.title === "Apostles' Creed");
    await page.goto(base + "/study/idea/" + deck.id);
    await page.locator("[data-answer-input]").waitFor();
    await press(page.locator("[data-reveal]"));
    await page.locator('[data-review][data-kind="exact"]').waitFor();
    await pause(500);
    const dock = await page.evaluate(() => {
      const again = document.querySelector("[data-again]"), next = document.querySelector("[data-next]");
      const d = again?.closest(".review-dock");
      const a = again?.getBoundingClientRect(), n = next?.getBoundingClientRect();
      return { inDock: !!d && d.contains(next), againText: again?.textContent.trim(), a: a && { top: a.top, bottom: a.bottom, h: a.height, w: a.width },
        n: n && { top: n.top, bottom: n.bottom, h: n.height }, inComparison: !!again?.closest("#word-comparison"), dockH: d?.getBoundingClientRect().height,
        measured: document.body.style.getPropertyValue("--measured-review-dock"), dockPadBottom: d && getComputedStyle(d).paddingBottom,
        reserve: parseFloat(getComputedStyle(document.body).paddingBottom) };
    });
    check(config, "exact-text Again is in the review dock with Next card, not in the word comparison",
      dock.inDock && dock.againText === "Again" && !dock.inComparison && dock.a.bottom <= bottomLimit && dock.n.bottom <= bottomLimit, dock);
    if (phone) {
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      await pause(200);
      const last = await page.evaluate(() => {
        const dockTop = document.querySelector(".review-dock").getBoundingClientRect().top;
        // The last in-flow content at the bottom of the scrolled page is the footer.
        const foot = document.querySelector("body > footer, footer");
        return { dockTop, contentBottom: foot.getBoundingClientRect().bottom };
      });
      check(config, "the page reserves the measured dock height including its bottom safe-area clearance, so nothing hides under it",
        dock.measured === Math.round(dock.dockH) + "px" && dock.dockPadBottom === "42px" && dock.reserve >= dock.dockH && last.contentBottom <= last.dockTop + 0.5,
        { measured: dock.measured, dockHeight: dock.dockH, dockPadBottom: dock.dockPadBottom, bodyPadBottom: dock.reserve, ...last });
      await page.evaluate(() => scrollTo(0, 0));
    }
    await surface(page, config, "exact-text review", viewport.width);
    await shot("exact-again-dock");
    await press(page.locator("[data-again]"));
    await page.locator("[data-answer-input]").waitFor();
    check(config, "Again returns to the same exact-text line for another attempt", await page.locator("[data-answer-input]").isVisible());

    // Phone: the composer follows the visual viewport as a keyboard opens and closes.
    if (phone) {
      await press(page.locator("[data-answer-input]"));
      await page.evaluate(() => {
        Object.defineProperty(visualViewport, "height", { configurable: true, value: innerHeight - 300 });
        visualViewport.dispatchEvent(new Event("resize"));
      });
      await page.locator("[data-answer-input]").fill("a longer multiline answer\n".repeat(10));
      await pause(250);
      const open = await page.evaluate(() => ({
        inset: document.body.style.getPropertyValue("--keyboard-inset"),
        bar: document.querySelector(".answer-actions").getBoundingClientRect().bottom,
        barTop: document.querySelector(".answer-actions").getBoundingClientRect().top,
        answer: document.querySelector("[data-answer-input]").getBoundingClientRect().bottom, limit: innerHeight - 300
      }));
      await shot("keyboard-open");
      await page.evaluate(() => { delete visualViewport.height; visualViewport.dispatchEvent(new Event("resize")); });
      await pause(250);
      const closed = await page.evaluate(() => ({
        inset: document.body.style.getPropertyValue("--keyboard-inset"),
        bar: document.querySelector(".answer-actions").getBoundingClientRect().bottom,
        check: document.querySelector("[data-check]").getBoundingClientRect().bottom
      }));
      check(config, "keyboard opens: the answer bar rides the visual viewport and the field stays above it; closes: the bar returns",
        open.inset === "300px" && Math.abs(open.bar - open.limit) <= 1 && open.answer <= open.barTop && closed.inset === "" && closed.bar === viewport.height && closed.check <= bottomLimit,
        { open, closed });
      await page.locator("[data-answer-input]").fill("");
    }

    // Reminder schedule: saved, shown, and private to this account.
    await page.goto(base + "/settings#reminders");
    await page.getByLabel("Daily reminder time").waitFor();
    const defaults = { time: await page.getByLabel("Daily reminder time").inputValue(), threshold: await page.getByLabel("Minimum due cards").inputValue() };
    check(config, "reminders default to 09:00 and a minimum of one due review", defaults.time === "09:00" && defaults.threshold === "1", defaults);
    await page.getByLabel("Daily reminder time").fill("07:30");
    await page.getByLabel("Time zone", { exact: true }).fill("Europe/London");
    await page.getByLabel("Minimum due cards").fill("2");
    await press(page.getByRole("button", { name: "Save schedule" }));
    await page.getByText("Reminder schedule saved.").waitFor();
    await page.reload();
    const saved = { time: await page.getByLabel("Daily reminder time").inputValue(), zone: await page.getByLabel("Time zone", { exact: true }).inputValue(), threshold: await page.getByLabel("Minimum due cards").inputValue() };
    check(config, "the reminder schedule persists across reload", saved.time === "07:30" && saved.zone === "Europe/London" && saved.threshold === "2", saved);
    await page.locator("#reminders").evaluate(n => n.scrollIntoView({ block: "start" }));
    await pause(300);
    await surface(page, config, "settings reminders", viewport.width);
    await shot("settings-reminders");

    // Offline launch: three public assets; every failed navigation gets the notice.
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    const cached = await page.evaluate(async () => {
      const names = (await caches.keys()).filter(n => n.startsWith("scry-offline-"));
      return (await (await caches.open(names[0])).keys()).map(r => new URL(r.url).pathname).sort();
    });
    check(config, "the offline cache holds exactly three public assets", JSON.stringify(cached) === JSON.stringify(["/offline", "/static/icon-192.png", "/static/offline.css"]), cached);
    offline = true;
    await ctx.setOffline(true);
    const seen = [];
    for (const route of ["/library", "/study", "/settings"]) {
      await page.goto(base + route).catch(() => null);
      await page.getByRole("heading", { name: "You’re offline." }).waitFor();
      seen.push({ route, private: await page.locator("[name=csrf], .nav, [data-reminders]").count(), bg: await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor) });
    }
    const wantBg = colorScheme === "dark" ? "rgb(18, 16, 26)" : "rgb(255, 255, 255)";
    check(config, "offline: every failed navigation shows the same notice in the system appearance with no private page",
      seen.every(s => s.private === 0 && s.bg === wantBg), seen);
    const icon = await page.locator("main img").evaluate(img => img.naturalWidth);
    check(config, "offline notice icon decoded from the cache", icon === 192, icon);
    await surface(page, config, "offline notice", viewport.width);
    await shot("offline");
    await ctx.setOffline(false);
    await pause(200);
    offline = false;
    await press(page.getByRole("link", { name: "Try again" }));
    await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
    check(config, "Try again returns to the live page when back online", new URL(page.url()).pathname === "/settings");
    await pause(600);
    check(config, "0 console errors, page errors, failed requests or HTTP >= 400", problems.length === 0, problems);
  } catch (err) {
    check(config, "walkthrough ran to the end", false, String(err && err.message || err).slice(0, 400));
  } finally {
    await ctx.close();
    const src = await video.path().catch(() => null);
    if (src && fs.existsSync(src)) fs.copyFileSync(src, path.join(media, `${config}-walkthrough.webm`));
    await browser.close();
    child.kill();
    await once(child, "exit").catch(() => null);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
fs.writeFileSync(path.join(media, "s5-reconcile-results.json"), JSON.stringify({ sha, bin: path.basename(bin), results }, null, 2));
const passed = results.filter(r => r.ok).length;
console.log(`\n${passed}/${results.length} checks PASS`);
process.exit(failures ? 1 : 0);

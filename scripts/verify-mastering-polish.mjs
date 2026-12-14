#!/usr/bin/env node
// verify-mastering-polish.mjs: the 2026-12-09 owner ruling, proved on the
// real running path in a real headed Chrome.
//
//   make build
//   DISPLAY=:0 node scripts/verify-mastering-polish.mjs <media-dir> [desktop,phone]
//
// For each viewport (desktop 1440x900, phone 390x844 with touch) it starts
// its own Scry (bin/scry, or SCRY_BIN) in SCRY_MODE=test with the seeded
// demo on a fresh SQLite file (no provider keys; nothing leaves the
// machine) and checks:
//
//   1. Topics says "Queued N · Learning N · Mastering N"; no page says
//      "Maintaining".
//   2. Teach me is one bulb and its word (no <kbd>, one <svg>) with equal
//      inner padding on both sides; Snooze draws the alarm clock.
//   3. A fresh learner's never-studied astronomy card opens its Learn stage;
//      "Teach me" opens the micro-intuition; the plate's generating
//      skeleton holds a 4:3 frame (the plate request is held 2.5 s so the
//      state is visible), and the drawn diagram replaces it with zero layout
//      shift (frame and reading column unmoved; CLS from PerformanceObserver
//      without recent input = 0).
//   4. The demo's curated NATO plate is drawn large (desktop >= 560 px) or
//      full column width (phone), enlarges in a dialog, and Escape closes it
//      with focus back on the plate.
//   5. P0 (#598): with the session cleared mid-question, Teach me goes
//      to sign-in, and signing in lands on Study (never "Not here"); the
//      Learn stage then still answers Teach me. GET of the action URL
//      answers 303 to /study.
//
// Every page: 0 px sideways overflow, 0 console errors, 0 page errors,
// 0 CSP violations, 0 failed same-origin requests. Exit 0 only when every
// check passes. Screenshots and report.json go to <media-dir>.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const media = path.resolve(process.argv[2] || "evidence/mastering-polish-local");
const cases = process.argv[3]?.split(",") || ["desktop", "phone"];
const bin = path.resolve(process.env.SCRY_BIN || "bin/scry");
const port0 = Number(process.env.SCRY_PROOF_PORT || 18291);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-mastering-"));
fs.mkdirSync(media, { recursive: true });
// VIDEO=1 records a walkthrough per browser context into <media-dir>.
const video = process.env.VIDEO === "1" ? { recordVideo: { dir: media, size: { width: 1440, height: 900 } } } : {};
const viewports = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 },
};

async function healthy(base) {
  for (let i = 0; i < 200; i++) {
    try { const r = await fetch(base + "/healthz"); if (r.ok) return; } catch {}
    await new Promise(r => setTimeout(r, 60));
  }
  throw new Error("Scry didn't become healthy");
}

const countCSP = ctx => ctx.addInitScript(() => {
  window.__cspViolations = 0;
  document.addEventListener("securitypolicyviolation", () => { window.__cspViolations++; });
});

function watch(page, base, log) {
  page.on("console", m => { if (m.type() === "error") log.push("console: " + m.text()); });
  page.on("pageerror", e => log.push("pageerror: " + e.message));
  page.on("requestfailed", r => {
    if (r.url().startsWith(base) && !/net::ERR_ABORTED/.test(r.failure()?.errorText || "")) log.push("requestfailed: " + r.url());
  });
  page.on("response", r => { if (r.url().startsWith(base) && r.status() >= 400) log.push(`http ${r.status()}: ${r.url()}`); });
}

// Sideways overflow of the document, in CSS px.
const overflow = page => page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));

// Starts a layout-shift observer; read() returns CLS (entries without recent input).
async function startCLS(page) {
  await page.evaluate(() => {
    window.__cls = 0; window.__shifts = [];
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        window.__shifts.push({ v: e.value, input: e.hadRecentInput });
        if (!e.hadRecentInput) window.__cls += e.value;
      }
    }).observe({ type: "layout-shift", buffered: false });
  });
}
const readCLS = page => page.evaluate(() => ({ cls: window.__cls, shifts: window.__shifts }));
const box = (page, sel) => page.locator(sel).first().boundingBox();

async function signIn(page, base, email, password) {
  await page.goto(base + "/signin");
  await page.fill("#email", email);
  await page.fill("#password", password);
  await Promise.all([page.waitForURL(u => !u.pathname.startsWith("/signin")), page.locator("main form button[type=submit], main button.btn-accent").first().click()]);
}

async function run(name, port) {
  const base = `http://127.0.0.1:${port}`;
  const db = path.join(tmp, name + ".db");
  const server = spawn(bin, [], {
    env: { PATH: process.env.PATH, HOME: tmp, SCRY_MODE: "test", SCRY_SEED_DEMO: "1", SCRY_DB: db, PORT: String(port) },
    stdio: ["ignore", fs.openSync(path.join(tmp, name + ".log"), "w"), "inherit"],
  });
  const r = { name, checks: {}, log: [] };
  const ok = (k, v, detail) => { r.checks[k] = detail === undefined ? v : { pass: v, ...detail }; if (!v) r.log.push("FAIL " + k + " " + JSON.stringify(detail ?? "")); };
  try {
    await healthy(base);
    const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", headless: process.env.HEADLESS === "1" });
    const ctx = await browser.newContext({ ...viewports[name], ...video });
    await countCSP(ctx);
    const page = await ctx.newPage();
    watch(page, base, r.log);
    const shot = f => page.screenshot({ path: path.join(media, `${name}-${f}.png`) });

    // 1. Topics as the demo learner: Queued · Learning · Mastering.
    await signIn(page, base, "phaedrus@example.com", "know-thyself");
    await page.goto(base + "/library");
    const states = await page.locator("[data-states] a").evaluateAll(links =>
      links.map(a => [a.getAttribute("aria-label"), a.search]));
    const total = parseInt((await page.locator("[data-totals] span").nth(1).innerText()).replaceAll(",", ""));
    ok("topics_states", states.length === 3 && ["Queued","Learning","Mastering"].every((name, i) =>
      states[i][0].startsWith(name + " ") && states[i][1] === "?state=" + name.toLowerCase()) &&
      states.reduce((n, [label]) => n + Number(label.split(" ")[1].replaceAll(",", "")), 0) === total, { states, total });
    const html = await page.content();
    ok("no_maintaining_topics", !/Maintaining/.test(html));
    ok("topics_overflow_0", (await overflow(page)) === 0, { px: await overflow(page) });
    await shot("1-topics");

    // 2. Teach me and Snooze on the waiting card.
    await page.goto(base + "/study");
    const teach = page.locator("[data-teach]");
    await teach.waitFor();
    const t = await teach.evaluate(b => {
      const br = b.getBoundingClientRect(), ir = b.querySelector("svg").getBoundingClientRect(), lr = b.querySelector("span").getBoundingClientRect();
      return { svgs: b.querySelectorAll("svg").length, kbds: b.querySelectorAll("kbd").length, text: b.textContent.trim(),
        left: ir.left - br.left, right: br.right - lr.right, iconMid: ir.top + ir.height / 2 - br.top, labelMid: lr.top + lr.height / 2 - br.top };
    });
    ok("teach_one_icon_no_kbd", t.svgs === 1 && t.kbds === 0 && t.text === "Teach me", t);
    ok("teach_balanced_padding", Math.abs(t.left - t.right) <= 1.5 && Math.abs(t.iconMid - t.labelMid) <= 1.5, t);
    await page.locator("[data-card-tools] > summary").click();
    const snooze = await page.locator("[data-snooze] svg").evaluate(s => s.innerHTML);
    ok("snooze_alarm_clock", /r="7.5"/.test(snooze) && /M9.75 10.5h4.5l-4.5 5h4.5/.test(snooze), { snooze });
    ok("study_overflow_0", (await overflow(page)) === 0);
    await shot("2-study-teachme-snooze");
    await page.locator(".answer-actions").screenshot({ path: path.join(media, `${name}-2a-answer-actions.png`) });
    await page.locator("[data-snooze]").screenshot({ path: path.join(media, `${name}-2b-snooze.png`) });

    // 4. The curated NATO plate, large, and Enlarge.
    await startCLS(page);
    await teach.click();
    await page.locator("[data-learn-plate] img").waitFor();
    await page.waitForTimeout(400);
    const frame = await box(page, "[data-plate-frame]");
    const col = await box(page, "[data-learn-what]");
    const recallButton = await box(page, "[data-learn-done]");
    const vw = viewports[name].viewport.width;
    if (name === "phone") {
      ok("phone_recall_before_plate", recallButton.y + recallButton.height <= frame.y, { recallButton, frame });
      const original = page.viewportSize();
      await page.setViewportSize({ width: 320, height: 568 });
      const caption = await box(page, "[data-learn-plate] figcaption");
      const feedback = await box(page, "[data-feedback-open]");
      const action = await box(page, "[data-learn-done]");
      ok("small_phone_first_action_visible", action.y + action.height <= 568);
      ok("small_phone_feedback_clear", feedback.y + feedback.height <= action.y && feedback.y + feedback.height <= caption.y);
      ok("small_phone_overflow_0", (await overflow(page)) === 0);
      await page.setViewportSize(original);
    }
    ok("plate_4_3", Math.abs(frame.width / frame.height - 4 / 3) < 0.02, frame);
    ok(name === "desktop" ? "plate_large_desktop" : "plate_full_width_below_answer_phone",
      name === "desktop" ? frame.width >= 560 && frame.x < col.x : frame.width >= vw - 90 && frame.y >= col.y + col.height, { frame, col });
    ok("learn_overflow_0", (await overflow(page)) === 0);
    ok("learn_no_maintaining", !/Maintaining/.test(await page.content()));
    await shot("4-learn-curated-plate");
    await page.locator("[data-plate-zoom]").click();
    const dialog = page.locator("dialog.plate-dialog[open]");
    await dialog.waitFor();
    await page.waitForTimeout(250);
    const dbox = await box(page, "dialog.plate-dialog img");
    ok("enlarge_bigger", dbox.width > frame.width * (name === "desktop" ? 1.4 : 0.95), { dialog: dbox, frame });
    await shot("4b-plate-enlarged");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    ok("enlarge_escape_closes_focus_returns", await page.evaluate(() => document.activeElement?.hasAttribute("data-plate-zoom")));
    // The other two close paths: the Close button, then a backdrop click.
    await page.locator("[data-plate-zoom]").click();
    await dialog.waitFor();
    await page.locator("dialog.plate-dialog .plate-dialog-close").click();
    await dialog.waitFor({ state: "detached" });
    ok("enlarge_close_button_focus_returns", await page.evaluate(() => document.activeElement?.hasAttribute("data-plate-zoom")));
    await page.locator("[data-plate-zoom]").click();
    await dialog.waitFor();
    await page.mouse.click(4, viewports[name].viewport.height - 4);
    await page.locator("dialog.plate-dialog").waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
    ok("enlarge_backdrop_closes", (await page.locator("dialog.plate-dialog").count()) === 0);

    // 3 + 5. A fresh learner: Queued card, P0 lapse, Teach me, generating plate.
    const ctx2 = await browser.newContext({ ...viewports[name], ...video });
    await countCSP(ctx2);
    const p2 = await ctx2.newPage();
    watch(p2, base, r.log);
    const shot2 = f => p2.screenshot({ path: path.join(media, `${name}-${f}.png`) });
    const email = `learner-${name}@example.test`, password = randomBytes(18).toString("hex");
    await p2.goto(base + "/signup");
    await p2.fill("#email", email);
    await p2.fill("#password", password);
    await Promise.all([p2.waitForURL("**/shelf"), p2.locator("main button.btn-accent").click()]);
    await p2.locator('form[data-add] button[aria-label="Add Core ideas in astronomy"]').click();
    await p2.waitForTimeout(600);
    await p2.goto(base + "/study");
    await p2.locator("[data-learn]").waitFor();
    const preview = p2.locator('[data-learn][data-phase="preview"]');
    ok("queued_card_opens_learn", await preview.isVisible() &&
      await preview.getByRole("button", { name: "Teach me" }).isVisible() &&
      await preview.getByRole("button", { name: "Try from memory" }).isVisible() &&
      await p2.locator("[data-answer-form], [data-learn-input], [data-learn-what]").count() === 0);
    await shot2("3-learn-preview");

    // P0: the session lapses while the learner reads the question.
    await ctx2.clearCookies();
    await Promise.all([p2.waitForURL(u => u.pathname === "/signin"), p2.locator("[data-learn-stuck]").click()]);
    const next = new URL(p2.url()).searchParams.get("next") || "";
    ok("p0_lapsed_goes_to_signin_with_page_next", !next.startsWith("/study/learn/"), { url: p2.url() });
    await p2.fill("#email", email);
    await p2.fill("#password", password);
    const [nav] = await Promise.all([p2.waitForNavigation(), p2.locator("main form button[type=submit], main button.btn-accent").first().click()]);
    const landed = new URL(p2.url()).pathname;
    ok("p0_signin_lands_on_study", landed === "/study" && (await p2.locator("[data-learn]").count()) === 1 && !/Not here/.test(await p2.content()), { landed, status: nav?.status() });
    const getMove = await ctx2.request.get(base + "/study/learn/move", { maxRedirects: 0 });
    ok("p0_get_action_303_study", getMove.status() === 303 && getMove.headers()["location"] === "/study", { status: getMove.status(), location: getMove.headers()["location"] });

    // Teach me, with the plate request held so its generating state shows.
    let release;
    const held = new Promise(res => { release = res; });
    await p2.route("**/study/learn/plate", async route => { await held; await route.continue(); });
    await startCLS(p2);
    await p2.locator("[data-learn-stuck]").click();
    await p2.locator("[data-plate-wait]").waitFor();
    await p2.waitForTimeout(700);
    const f1 = await box(p2, "[data-plate-frame]");
    const h1 = await box(p2, "#learn-title");
    const status = (await p2.locator("[data-plate-status]").innerText()).trim();
    ok("tell_opens_teach", (await p2.locator('[data-learn][data-phase="teach"]').count()) === 1);
    ok("skeleton_4_3_with_status", Math.abs(f1.width / f1.height - 4 / 3) < 0.02 && status === "Drawing a diagram…" &&
      (await p2.locator("[data-learn-plate][aria-busy=true]").count()) === 1, { f1, status });
    ok("skeleton_overflow_0", (await overflow(p2)) === 0);
    await shot2("3b-plate-generating");
    await p2.locator("[data-learn-plate]").screenshot({ path: path.join(media, `${name}-3c-plate-generating-close.png`) });
    const before = await readCLS(p2);
    release();
    await p2.locator("[data-plate-frame] img[data-plate-arrived]").waitFor();
    await p2.waitForTimeout(600);
    const f2 = await box(p2, "[data-plate-frame]");
    const h2 = await box(p2, "#learn-title");
    const after = await readCLS(p2);
    const shiftAfter = after.shifts.slice(before.shifts.length);
    ok("diagram_arrives_without_moving", JSON.stringify(f1) === JSON.stringify(f2) && JSON.stringify(h1) === JSON.stringify(h2), { f1, f2, h1, h2 });
    ok("cls_zero_on_arrival", shiftAfter.reduce((a, e) => a + e.v, 0) === 0 && after.cls === 0, { cls: after.cls, shifts: after.shifts });
    ok("arrived_not_busy", (await p2.locator("[data-learn-plate][aria-busy]").count()) === 0 && (await p2.locator("[data-plate-zoom]").count()) === 1);
    ok("learn_loaded_overflow_0", (await overflow(p2)) === 0);
    await shot2("3d-plate-drawn");
    const csp = await p2.evaluate(() => window.__cspViolations || 0);
    ok("csp_0", csp === 0, { csp });
    await ctx.close();
    await ctx2.close();
    await browser.close();
  } catch (e) {
    r.log.push("error: " + (e.stack || e.message));
  } finally {
    server.kill();
  }
  const errors = r.log.filter(l => !l.startsWith("FAIL"));
  r.checks.zero_console_page_http_errors = errors.length === 0;
  r.pass = Object.values(r.checks).every(v => v === true || v?.pass === true) && r.log.length === 0;
  return r;
}

const report = {};
let port = port0;
for (const c of cases) report[c] = await run(c, port++);
fs.writeFileSync(path.join(media, "report.json"), JSON.stringify(report, null, 2));
for (const [k, v] of Object.entries(report)) {
  console.log(`${k}: ${v.pass ? "PASS" : "FAIL"}`);
  for (const [c, val] of Object.entries(v.checks)) console.log(`  ${val === true || val?.pass ? "ok  " : "FAIL"} ${c}`);
  for (const l of v.log) console.log("  " + l);
}
assert.ok(Object.values(report).every(v => v.pass), "some checks failed");

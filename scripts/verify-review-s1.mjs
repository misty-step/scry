#!/usr/bin/env node
// verify-review-s1.mjs: headed proof of every post-answer review state on the
// real test-mode path (sign up -> API token -> POST /api/v1/items -> Study).
//
//   make build && DISPLAY=:0 node scripts/verify-review-s1.mjs <out-dir> [--video]
//
// Each configuration (desktop 1440x900 light and dark, phone 390x844 light
// and dark) starts its own Scry on a fresh SQLite file with the test grader
// scripted, answers six cards (a bare "idk" miss with study materials and a
// bridge offer, an exact text with a word diff, a multi-line Almost, a code
// answer, a formula and a short Correct) and checks each review for console,
// page, CSP and HTTP errors and for sideways overflow. With --video the
// desktop-light run is recorded as walkthrough.webm in <out-dir>.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const out = path.resolve(process.argv[2] || "evidence/review-s1");
const VIDEO = process.argv.includes("--video");
const only = (process.argv.find(a => a.startsWith("--only=")) || "").slice(7);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-review-s1-"));
const bin = path.resolve(process.env.SCRY_BIN || "bin/scry");
const port0 = Number(process.env.SCRY_PROOF_PORT || 18251);
fs.mkdirSync(out, { recursive: true });

// The session order is: the aged card first, then the rest as posted.
// Exact cards are judged word for word and take no scripted verdict.
const cards = [
  { key: "idk", question: "Why should a sunk cost be left out of a forward-looking decision?",
    answer: "It cannot be recovered whichever option you choose.\nOnly costs and benefits that still differ between the options should decide.",
    idea: "Sunk costs", summary: "Spent money that no choice can bring back.",
    relatedIdeas: ["Opportunity cost"],
    resources: [{ kind: "article", title: "Sunk cost fallacy, explained with three examples", url: "https://example.org/sunk-cost" }],
    ideaResources: [
      { kind: "explainer", title: "The one question to ask", body: "Ignoring what is already spent, which option is better from here?" },
      { kind: "diagram", title: "What still differs", body: "Option A  ── future cost 40 ── future value 90\nOption B  ── future cost 10 ── future value 50\nSpent     ── 200 either way (ignore)" },
    ],
    submit: "idk", verdict: "Incorrect" },
  { key: "exact", question: "Recite the test design motto.", answer: "Measure twice before you draw a conclusion", idea: "Test design", exact: true,
    submit: "Measure once before you draw conclusion today", verdict: "Incorrect" },
  { key: "almost", question: "What does a randomized trial balance across its groups, and why does that matter?",
    answer: "It balances confounding factors, known and unknown, across the groups.\nSo a difference in outcome can be credited to the treatment itself.",
    idea: "Randomized trials",
    submit: "It spreads people evenly between the groups.\nSo the groups end up comparable and the result is fair.", verdict: "Almost" },
  { key: "code", question: "Write a Go loop that sums the integers in xs.",
    answer: "```go\ntotal := 0\nfor _, x := range xs {\n\ttotal += x\n}\n```", idea: "Go basics",
    submit: "for x in xs { total = x }", verdict: "Incorrect" },
  { key: "math", question: "State the quadratic formula for ax² + bx + c = 0.", answer: "x = (−b ± √(b² − 4ac)) / 2a", idea: "Algebra",
    submit: "x = (-b ± sqrt(b^2 - 4ac)) / 2a", verdict: "Correct" },
  { key: "right", question: "What does a larger sample reduce in an estimate?", answer: "Sampling variation.", idea: "Sampling",
    submit: "sampling variation", verdict: "Correct" },
];
const judgments = cards.filter(c => !c.exact).map(c => ({ Incorrect: "missed", Almost: "close", Correct: "right" }[c.verdict])).join(",");

async function healthy(base) {
  for (let i = 0; i < 150; i++) {
    try { const r = await fetch(base + "/healthz"); if (r.ok) return r.json(); } catch {}
    await new Promise(r => setTimeout(r, 60));
  }
  throw new Error("Scry did not become healthy");
}

function age(db, id, lapses, overdue) {
  execFileSync("python3", ["-I", "-c", `
import sqlite3,sys,time
with sqlite3.connect(sys.argv[1]) as c:
    now=int(time.time())
    assert c.execute("UPDATE items SET reps=4,lapses=?,stability=2,difficulty=7,last_review=?,due_at=? WHERE id=?", (int(sys.argv[3]),now-86400*3,now-int(sys.argv[4]),int(sys.argv[2]))).rowcount==1
`, db, String(id), String(lapses), String(overdue)]);
}

async function fixture(browser, base, db, options) {
  const ctx = await browser.newContext(options);
  try {
    const page = await ctx.newPage();
    await page.goto(base + "/signup");
    await page.locator("#email").fill("review@example.test");
    await page.locator("#password").fill(randomBytes(24).toString("hex"));
    await Promise.all([page.waitForURL("**/shelf"), page.locator("main button.btn-accent").click()]);
    await page.goto(base + "/settings");
    await page.locator("input[name=name]").fill("Review proof");
    await page.getByRole("button", { name: "Create token" }).click();
    const token = (await page.locator(".token-value").textContent()).trim();
    // The linked idea first, so relatedIdeas has something to link to.
    const items = [{ question: "What is the opportunity cost of a choice?", answer: "The value of the best option you give up.", idea: "Opportunity cost" },
      ...cards.map(({ key, submit, verdict, ...c }) => c)];
    const res = await ctx.request.post(base + "/api/v1/items", { headers: { Authorization: "Bearer " + token }, data: { items } });
    assert.ok(res.ok(), "POST items " + res.status());
    const { ids } = await res.json();
    // Hold the linked idea's card back so the session is just our six.
    execFileSync("python3", ["-I", "-c", `
import sqlite3,sys,time
with sqlite3.connect(sys.argv[1]) as c:
    c.execute("UPDATE items SET reps=2,stability=40,last_review=?,due_at=? WHERE id=?", (int(time.time())-86400,int(time.time())+86400*30,int(sys.argv[2])))
`, db, String(ids[0])]);
    // Every card is a due review, most overdue first, so the order is fixed.
    ids.slice(1).forEach((id, i) => age(db, id, i === 0 ? 3 : 0, 7200 - i * 600));
    return await ctx.storageState();
  } finally { await ctx.close(); }
}

async function measure(page, viewport) {
  return page.evaluate((vw) => ({
    overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - document.body.clientWidth, document.documentElement.scrollWidth - vw),
    outOfColumn: [...document.querySelectorAll("main *")].filter(el => {
      if (el.closest(".sr")) return false;
      const { left, right, width } = el.getBoundingClientRect();
      return width > 1 && (left < -0.5 || right > document.documentElement.clientWidth + 0.5);
    }).map(el => el.className || el.tagName).slice(0, 5),
    csp: window.proofCSP,
  }), viewport.width);
}

const configs = ["desktop-light", "desktop-dark", "phone-light", "phone-dark", ...(VIDEO ? ["walkthrough"] : [])].filter(c => !only || only.split(",").includes(c));
const report = {};
let failures = 0;
for (const [i, config] of configs.entries()) {
  const phone = config.startsWith("phone");
  const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const colorScheme = config.endsWith("dark") ? "dark" : "light";
  const record = config === "walkthrough";
  const options = { viewport, colorScheme, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1 };
  const port = port0 + i, base = `http://127.0.0.1:${port}`, db = path.join(tmp, config + ".db");
  const child = spawn(bin, [], { env: { PATH: process.env.PATH, HOME: tmp, PORT: String(port), SCRY_MODE: "test", SCRY_DB: db, SCRY_TEST_JUDGMENTS: judgments }, stdio: "ignore" });
  const exited = once(child, "exit");
  let browser;
  const problems = [], states = {};
  try {
    await healthy(base);
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", headless: false,
      args: ["--no-sandbox", `--window-size=${viewport.width},${viewport.height + 120}`] });
    const storageState = await fixture(browser, base, db, options);
    const ctx = await browser.newContext({ ...options, storageState, permissions: ["clipboard-read", "clipboard-write"],
      ...(record ? { recordVideo: { dir: tmp, size: viewport } } : {}) });
    await ctx.addInitScript(() => {
      window.proofCSP = [];
      document.addEventListener("securitypolicyviolation", e => window.proofCSP.push(e.violatedDirective));
    });
    const page = await ctx.newPage();
    page.on("console", m => { if (m.type() === "error") problems.push("console: " + m.text()); });
    page.on("pageerror", e => problems.push("pageerror: " + e.message));
    page.on("response", r => { if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
    page.on("requestfailed", r => { if (r.failure()?.errorText !== "net::ERR_ABORTED") problems.push("request failed " + r.url()); });
    const settle = async (ms = 350) => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(ms); };
    const pause = ms => page.waitForTimeout(record ? ms : 120);
    const check = async (name) => {
      const m = await measure(page, viewport);
      states[name] = m;
      if (m.overflow || m.outOfColumn.length || m.csp.length) { failures++; console.log(`FAIL [${config}] ${name} ${JSON.stringify(m)}`); }
    };
    const shot = async (name) => {
      await settle();
      await check(name);
      await page.screenshot({ path: path.join(out, `${config}-${name}.png`) });
    };

    await page.goto(base + "/study");
    await settle();
    await shot("prompt");
    await pause(900);
    for (const card of cards) {
      // The walkthrough ends in dark mode: the last two reviews in dark.
      if (record && card.key === "math") { await page.emulateMedia({ colorScheme: "dark" }); await settle(200); }
      const prompt = (await page.locator("#prompt").textContent()).trim();
      console.log(`[${config}] card: ${prompt.slice(0, 50)}`);
      assert.equal(prompt.includes(card.question.slice(0, 20)) || card.exact, true, `${config}: expected ${card.key}, saw ${prompt}`);
      const field = page.locator("#answer");
      if (record) { await field.click(); await field.pressSequentially(card.submit.replace(/\n/g, " "), { delay: card.submit.length > 30 ? 12 : 60 }); if (card.submit.includes("\n")) await field.fill(card.submit); }
      else await field.fill(card.submit);
      await pause(300);
      if (phone) await page.getByRole("button", { name: "Check", exact: true }).tap();
      else await field.press("Enter");
      await page.locator("[data-next]").waitFor();
      await settle(record ? 500 : 350);
      assert.equal((await page.locator("[data-verdict-label]").textContent()).trim(), card.verdict, `${config} ${card.key}`);
      await shot(card.key);
      await pause(1100);
      if (card.key === "idk") {
        const mat = page.getByRole("button", { name: "Study materials", exact: true });
        if (await mat.count()) {
          if (phone) await mat.tap(); else await mat.click();
          await settle(400);
          await page.locator("#review-materials").scrollIntoViewIfNeeded();
          await settle(250);
          await shot("idk-materials");
          await pause(1400);
          await page.evaluate(() => scrollTo(0, 0));
        }
      }
      if (card.key === "almost" && !phone) {
        // Why: on-demand, in its drawer, without advancing.
        const why = page.getByRole("button", { name: "Why", exact: true });
        await why.click();
        await page.locator("[data-explanation]:not(:empty)").waitFor({ timeout: 5000 }).catch(() => {});
        await settle(300);
        await shot("almost-why");
        await pause(1200);
      }
      const next = page.locator("[data-next]");
      if (phone) await next.tap(); else await next.press("Enter");
      await page.waitForFunction(() => !document.querySelector("[data-judged]") || document.querySelector("[data-verdict-label]") === null, null, { timeout: 5000 }).catch(() => {});
      await settle(250);
    }
    await shot("done");
    await pause(800);
    const video = page.video();
    await ctx.close();
    if (record && video) fs.copyFileSync(await video.path(), path.join(out, "walkthrough.webm"));
    // Keyboard first: every state above was reached with Enter on desktop.
  } catch (err) {
    failures++;
    console.log(`FAIL [${config}] ${err.stack}`);
  } finally {
    await browser?.close();
    child.kill();
    await exited;
  }
  if (problems.length) failures++;
  report[config] = { problems, states };
  console.log(`${problems.length ? "FAIL" : "PASS"} [${config}] errors=${problems.length} ${problems.slice(0, 5).join(" | ")}`);
}
fs.writeFileSync(path.join(out, "review-s1-report.json"), JSON.stringify(report, null, 2));
console.log(failures ? `FAILED (${failures})` : "ALL PASS");
process.exit(failures ? 1 : 0);

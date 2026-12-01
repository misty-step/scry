#!/usr/bin/env node
// Build bin/scry, then run with DISPLAY (or xvfb-run -a), Playwright's ffmpeg,
// and system Chrome. The only direct fixture write ages two synthetic cards.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const media = path.resolve(process.argv[2] || "evidence/active-folio-local");
const cases = process.argv[3]?.split(",") || ["desktop-light", "desktop-dark", "phone-light", "phone-dark"];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-folio-"));
const bin = path.resolve(process.env.SCRY_BIN || "bin/scry");
const port0 = Number(process.env.SCRY_PROOF_PORT || 18171);
fs.mkdirSync(media, { recursive: true });

const reviewQuestion = "What is the opportunity cost of a choice?";
const reviewAnswer = "It is the value of the best alternative you give up. That alternative might use the same time, money or attention in a different way.";
const shapes = [
  { question: reviewQuestion, answer: reviewAnswer, idea: "Decision making",
    resources: [{ kind: "article", title: "Opportunity cost — Wikipedia", url: "https://en.wikipedia.org/wiki/Opportunity_cost" }],
    ideaResources: [{ kind: "diagram", title: "One choice, two paths", body: "Chosen: spend an hour reading.\nBest forgone alternative: spend it practicing." }] },
  { question: "What should you exclude from a forward-looking decision?", answer: "Costs you cannot recover.", idea: "Decision making" },
  { question: "What does a larger sample reduce in an estimate?", answer: "Sampling variation.", idea: "Evidence and uncertainty" },
  { question: "What does a randomized trial try to balance across groups?", answer: "Confounding factors.", idea: "Evidence and uncertainty" },
];

async function start(base) {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(base + "/healthz");
      if (res.ok) return res.json();
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  throw new Error("Local Scry server didn't become healthy");
}

async function fixture(browser, base, db, options) {
  const ctx = await browser.newContext(options);
  try {
    const page = await ctx.newPage(); // deliberately not recorded: includes throwaway credentials
    await page.goto(base + "/signup");
    await page.locator("#email").fill("folio@example.test");
    await page.locator("#password").fill("synthetic fixture password");
    await Promise.all([page.waitForURL("**/shelf"), page.locator("main button.btn-accent").click()]);
    await page.goto(base + "/settings");
    await page.locator("input[name=name]").fill("Reading agent");
    await page.getByRole("button", { name: "Create token" }).click();
    const token = (await page.locator(".token-value").textContent()).trim();
    const api = async (method, route, data) => {
      const res = await ctx.request.fetch(base + "/api/v1/" + route,
        { method, headers: { Authorization: "Bearer " + token }, data });
      assert.ok(res.ok(), `${method} ${route}: HTTP ${res.status()}`);
      return res.json();
    };
    const { ids } = await api("POST", "items", { items: shapes });
    const { item } = await api("GET", `items/scry%23${ids[0]}`);
    assert.equal(item.created_by, "Reading agent");
    assert.ok(item.created_at);
    assert.equal(item.ref, `scry#${ids[0]}`);
    // One overdue card in the focused idea, plus one more due today outside it.
    execFileSync("python3", ["-c", `
import sqlite3,sys,time
with sqlite3.connect(sys.argv[1]) as conn:
    now=int(time.time())
    for id,due in ((int(sys.argv[2]),now-3600),(int(sys.argv[3]),now+120)):
        assert conn.execute("UPDATE items SET reps=1,stability=3,difficulty=5,last_review=?,due_at=? WHERE id=?", (now-86400*4,due,id)).rowcount==1
`, db, String(ids[0]), String(ids[2])]);
    return { state: await ctx.storageState(), id: item.id, idea: item.idea_id, api, ctx };
  } catch (err) {
    await ctx.close();
    throw err;
  }
}

async function dimensions(page, viewport) {
  const d = await page.evaluate(() => {
    const bounds = sel => {
      const box = document.querySelector(sel).getBoundingClientRect();
      return [Math.round(box.top * 100) / 100, Math.round(box.bottom * 100) / 100];
    };
    const present = ["[data-next]", ".review-subject", "[data-core-prompt]", ".verdict", ".review-compare", ".review-schedule",
      "[data-copy-ref]", "[data-explain]", "[data-connected-toggle]", "[data-done-continue]"];
    return {
      viewport: [innerWidth, innerHeight],
      // Chromium can include the native vertical scrollbar in the
      // root scroll width during the view-transition tail. Check both
      // the viewport and the rendered body, not that gutter.
      overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth,
        document.body.scrollWidth - document.body.clientWidth),
      outOfColumn: [...document.querySelectorAll("main *")].filter(el => {
        if (el.classList.contains("sr")) return false;
        const { left, right, width } = el.getBoundingClientRect();
        return width > 1 && (left < -0.5 || right > document.documentElement.clientWidth + 0.5);
      }).length,
      scrollY,
      bounds: Object.fromEntries(present.filter(sel => document.querySelector(sel)).map(sel => [sel, bounds(sel)])),
      csp: window.proofCSP,
    };
  });
  assert.deepEqual(d.viewport, [viewport.width, viewport.height]);
  assert.equal(d.overflow, 0);
  assert.equal(d.outOfColumn, 0);
  assert.deepEqual(d.csp, []);
  return d;
}

const report = {};
try {
  for (const [i, config] of cases.entries()) {
    const phone = config.startsWith("phone");
    const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
    const colorScheme = config.endsWith("dark") ? "dark" : "light";
    const options = { viewport, colorScheme, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 };
    const port = port0 + i, base = `http://127.0.0.1:${port}`, db = path.join(tmp, config + ".db");
    const child = spawn(bin, [], {
      env: { PATH: process.env.PATH, HOME: tmp, PORT: String(port), SCRY_MODE: "test", SCRY_DB: db, SCRY_TEST_JUDGMENTS: "missed,right,right" },
      stdio: "ignore",
    });
    const childExit = once(child, "exit");
    let browser;
    try {
      const health = await start(base);
      const skill = await fetch(base + "/skill.md");
      assert.equal(skill.status, 200);
      const skillText = await skill.text();
      assert.match(skillText, /One independently gradable atomic concept per card/);
      assert.equal(await (await fetch(base + "/skills/scry/SKILL.md")).text(), skillText);
      assert.match(await (await fetch(base + "/llms.txt")).text(), /Agent Skill\]\(\/skill\.md\)/);
      assert.equal((await (await fetch(base + "/openapi.json")).json()).openapi, "3.1.0");
      browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", headless: false,
        args: ["--no-sandbox", `--window-size=${viewport.width},${viewport.height + 120}`] });
      const data = await fixture(browser, base, db, options);
      const ctx = await browser.newContext({ ...options, storageState: data.state, permissions: ["clipboard-read", "clipboard-write"],
        recordVideo: { dir: tmp, size: viewport } });
      await ctx.addInitScript(() => {
        window.proofCSP = [];
        document.addEventListener("securitypolicyviolation", e => window.proofCSP.push(e.violatedDirective));
      });
      const page = await ctx.newPage(), problems = [];
      const video = page.video();
      page.on("console", m => { if (m.type() === "error") problems.push("console: " + m.text()); });
      page.on("pageerror", e => problems.push("page: " + e.message));
      page.on("response", r => { if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
      const settle = async () => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(260); };
      const activate = locator => phone ? locator.tap() : locator.click();

      await page.goto(base + `/library/ideas/${data.idea}`);
      assert.equal(await page.locator(".item-row [data-copy-ref]").count(), 2);
      await activate(page.getByRole("link", { name: "Study this idea" }));
      assert.equal(await page.locator("#prompt").textContent(), reviewQuestion);
      assert.equal(await page.locator("[data-connected]").count(), 0);
      const answer = page.locator("#answer");
      const longMiss = "I thought it was just the amount paid at the register.\n" +
        "For example, if a ticket costs twelve dollars, I assumed that was the whole cost and there was nothing else to compare.\n" +
        "I did not account for the best alternative use of my time or money when I chose the ticket.";
      await answer.pressSequentially(longMiss.split("\n")[0], { delay: 13 });
      await answer.fill(longMiss);
      await activate(page.getByRole("button", { name: "Check", exact: true }));
      await page.getByRole("button", { name: "Next card" }).waitFor();
      await settle();
      const review = await dimensions(page, viewport);
      assert.equal(review.scrollY, 0);
      for (const [sel, [top, bottom]] of Object.entries(review.bounds)) {
        assert.ok(top >= 0 && bottom <= viewport.height && bottom > top, `${config}: ${sel} ${top}..${bottom}`);
        if (sel !== "[data-next]" && phone) assert.ok(bottom <= review.bounds["[data-next]"][0] - 7, `${sel} overlaps bar`);
      }
      assert.match(await page.locator("[data-core-answer]").textContent(), /best alternative/);
      assert.equal(await page.locator("[data-submitted-lead]").textContent(), longMiss.split("\n")[0]);
      assert.equal(await page.locator("[data-submitted]").textContent(), longMiss);
      assert.equal(await page.locator(".card-creator").textContent(), "By Reading agent");
      await page.screenshot({ path: path.join(media, config + "-review.png") });

      const chip = page.getByRole("button", { name: `Copy scry#${data.id}` });
      await activate(chip);
      await page.getByRole("status").filter({ hasText: /^Copied$/ }).waitFor();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `scry#${data.id}`);
      assert.equal(await page.locator("[data-connected]").evaluate(el => el.open), false);
      await activate(page.locator("[data-connected-toggle]"));
      await page.getByRole("link", { name: "Opportunity cost — Wikipedia" }).waitFor();
      assert.equal(await page.locator("[data-connected] a[href^='/library/items/']").count(), 0);
      await page.waitForTimeout(350);
      await activate(page.locator("[data-connected-toggle]"));
      await activate(page.getByRole("button", { name: /Why/ }));
      const explanation = page.locator("[data-explanation]");
      await explanation.waitFor();
      assert.match(await explanation.textContent(), /Rebuild:/);
      const reviewID = await page.locator("input[name=review_id]").inputValue();
      const cached = await data.api("POST", `reviews/${reviewID}/explain`);
      assert.equal(cached.text, await explanation.textContent());
      assert.equal(cached.fallback, false);
      await settle();
      await page.reload();
      await explanation.waitFor();
      assert.equal(await explanation.textContent(), cached.text);
      await settle();

      await activate(page.getByRole("button", { name: "Next card" }));
      await settle();
      await page.locator("#answer").fill("Costs that cannot be recovered.");
      await activate(page.getByRole("button", { name: "Check", exact: true }));
      const { ids: [continuation] } = await data.api("POST", "items", { items: [{ ...shapes[2], idea: "Decision making" }] });
      execFileSync("python3", ["-c", `
import sqlite3,sys,time
with sqlite3.connect(sys.argv[1]) as conn:
    now=int(time.time())
    conn.execute("UPDATE items SET reps=1,stability=3,difficulty=5,last_review=?,due_at=? WHERE id=?", (now-86400*4,now-1,sys.argv[2]))
`, db, String(continuation)]);
      await page.getByRole("button", { name: "Finish session" }).waitFor();
      await settle();
      await activate(page.getByRole("button", { name: "Finish session" }));
      const action = page.getByRole("link", { name: "Continue due reviews" });
      await action.waitFor();
      await settle();
      assert.equal(await page.locator("[data-done-reviews]").textContent(), "1");
      assert.equal(await page.locator("[data-done-new]").textContent(), "1");
      assert.deepEqual(await page.locator(".done-outcomes li").allTextContents(), ["1 correct", "0 almost", "1 incorrect"]);
      assert.ok(await page.locator(".done-next time").getAttribute("datetime"));
      const done = await dimensions(page, viewport);
      await page.screenshot({ path: path.join(media, config + "-done.png") });
      await page.waitForTimeout(500);
      await activate(action);
      assert.equal(await page.locator("#prompt").textContent(), shapes[2].question);
      await settle();
      await dimensions(page, viewport);
      assert.deepEqual(problems, []);
      await ctx.close();
      await video.saveAs(path.join(media, config + "-walkthrough.webm"));
      await data.ctx.close();
      report[config] = { chromium: browser.version(), build: health.build_sha, review, done, problems };
      console.log(config + " PASS: " + JSON.stringify(report[config]));
    } finally {
      if (browser) await browser.close();
      child.kill();
      await childExit;
    }
  }
  fs.writeFileSync(path.join(media, "headed-checks.json"), JSON.stringify(report, null, 2) + "\n");
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

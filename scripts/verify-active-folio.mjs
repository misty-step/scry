#!/usr/bin/env node
// Build bin/scry, then run with a display (or HEADLESS=1), Playwright's ffmpeg,
// and system Chrome. The only direct fixture write ages two synthetic cards.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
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

const questionLead = "What did J. Rivera find at 2.5 seconds?";
const reviewQuestion = questionLead + " " + "The imported lab notes describe the timing and conditions in detail. ".repeat(3).trim();
const answerLead = "Dr. Rivera found a measurable delay.";
// Only the first sentence fits in the 320-character inline allowance.
const reviewAnswer = answerLead + " The control group showed no change in timing after the researchers repeated the measurement at each baseline interval, adjusted for the starting conditions and the rate of the intervention, checked the timing instrument against a second clock, and evaluated the results from every site using the same measurement procedure.";
const longMiss = "Dr. Rivera compared the results.\n" + "unbroken".repeat(34) + "\nI missed the delay.";
const practiceNote = "Practice only. Your review schedule hasn't changed.";
const shapes = [
  { question: reviewQuestion, answer: reviewAnswer, idea: "Decision making",
    resources: [{ kind: "article", title: "Test design handbook", url: "https://example.org/test-design" }],
    ideaResources: [{ kind: "diagram", title: "One test, two groups", body: "Test group: compare the timing.\nControl group: compare against baseline." }] },
  { question: "What should you exclude from a forward-looking decision?", answer: "Costs you cannot recover.", idea: "Decision making" },
  { question: "What does a larger sample reduce in an estimate?", answer: "Sampling variation.", idea: "Decision making" },
  { question: "What does a randomized trial try to balance across groups?", answer: "Confounding factors.", idea: "Decision making" },
  { question: "Recite the test design motto.", answer: "Measure twice before you conclude", idea: "Decision making", exact: true },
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
    await page.locator("#password").fill(randomBytes(24).toString("hex"));
    await Promise.all([page.waitForURL("**/study"), page.locator("main button.btn-accent").click()]);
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
    // Age one synthetic card so the walkthrough must review it before introducing the other four.
    age(db, ids[0]);
    return { state: await ctx.storageState(), id: item.id, idea: item.idea_id, api, ctx };
  } catch (err) {
    await ctx.close();
    throw err;
  }
}

function age(db, id) {
  execFileSync("python3", ["-c", `
import sqlite3,sys,time
with sqlite3.connect(sys.argv[1]) as conn:
    now=int(time.time())
    assert conn.execute("UPDATE items SET reps=1,stability=3,difficulty=5,last_review=?,due_at=? WHERE id=?", (now-86400*4,now-3600,int(sys.argv[2]))).rowcount==1
`, db, String(id)]);
}

async function dimensions(page, viewport) {
  const d = await page.evaluate(() => ({
    viewport: [innerWidth, innerHeight],
    overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - document.body.clientWidth),
    outOfColumn: [...document.querySelectorAll("main *")].filter(el => {
      if (el.classList.contains("sr")) return false;
      const { left, right, width } = el.getBoundingClientRect();
      return width > 1 && (left < -0.5 || right > document.documentElement.clientWidth + 0.5);
    }).map(el => [el.tagName, el.className, el.getBoundingClientRect().toJSON()]),
    csp: window.proofCSP,
    styles: Array.from(document.styleSheets).some(sheet => (sheet.href && new URL(sheet.href).pathname === "/static/app.css") && sheet.cssRules.length > 10),
    imageFailures: [...document.images].filter(el => el.getBoundingClientRect().width && !(el.complete && el.naturalWidth > 0)).length,
  }));
  assert.deepEqual(d, { viewport: [viewport.width, viewport.height], overflow: 0, outOfColumn: [], csp: [], styles: true, imageFailures: 0 });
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
      env: { PATH: process.env.PATH, HOME: tmp, PORT: String(port), SCRY_MODE: "test", SCRY_DB: db, SCRY_TEST_JUDGMENTS: "missed,right,close,missed,right,right" },
      stdio: "ignore",
    });
    const childExit = once(child, "exit");
    let browser;
    try {
      const health = await start(base);
      assert.equal(health.status, "ok");
      assert.equal(health.environment, "test");
      assert.equal(health.release, health.build_sha);
      if (process.env.SCRY_VERIFY_SHA) assert.equal(health.release, process.env.SCRY_VERIFY_SHA);
      browser = await chromium.launch({ channel: "chrome", executablePath: process.env.CHROME_BIN, headless: process.env.HEADLESS === "1",
        args: ["--no-sandbox", `--window-size=${viewport.width},${viewport.height + 120}`] });
      const data = await fixture(browser, base, db, options);
      const ctx = await browser.newContext({ ...options, storageState: data.state, permissions: ["clipboard-read", "clipboard-write"],
        recordVideo: { dir: tmp, size: viewport } });
      await ctx.addInitScript(() => {
        window.proofCSP = [];
        document.addEventListener("securitypolicyviolation", e => window.proofCSP.push(e.violatedDirective));
      });
      const page = await ctx.newPage(), problems = [], journey = [];
      const video = page.video();
      page.on("console", m => { if (m.type() === "error") problems.push("console: " + m.text()); });
      page.on("pageerror", e => problems.push("page at " + new URL(page.url()).pathname + ": " + e.name + ": " + e.message + " " + e.stack));
      page.on("response", r => { if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
      page.on("requestfailed", r => { if (r.failure()?.errorText !== "net::ERR_ABORTED") problems.push("request failed " + r.failure()?.errorText); });
      const cdp = await ctx.newCDPSession(page);
      if (phone) await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: 24 } });
      const settle = async () => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(280); };
      const activate = (loc, key = null) => phone ? loc.tap() : key ? loc.press(key) : loc.click();
      const shot = async name => {
        await settle();
        await dimensions(page, viewport);
        await page.screenshot({ path: path.join(media, config + "-" + name + ".png") });
        await page.waitForTimeout(550);
      };
      const schedule = page.locator(".schedule-strip");
      const next = () => page.locator("[data-next]");
      const why = page.getByRole("button", { name: "Why?", exact: true });
      const explanation = page.locator("[data-explanation]");
      const quickCheck = page.locator(".verdict [data-review-check]");
      const materials = page.locator("#review-materials > summary");
      let whyRequests = 0;
      page.on("request", r => { if (r.url().endsWith("/study/explain")) whyRequests++; });
      const submit = async (answer, verdict, { autoWhy = false } = {}) => {
        await page.locator("[data-learn], [data-answer-form]").first().waitFor();
        if (await page.locator("[data-learn]").isVisible()) {
          await activate(page.locator("[data-learn-done]"), "Enter");
        }
        await page.locator("[data-session]:not([data-unconfirmed-card]) #answer").fill(answer);
        if (phone) await activate(page.getByRole("button", { name: "Check", exact: true }));
        else await page.locator("#answer").press("Enter");
        await next().waitFor();
        await settle();
        assert.equal(await page.locator("[data-verdict-grade]").textContent(), verdict);
        if (answer.trim()) assert.equal(await page.locator("[data-verdict-label]").innerText(), verdict);
        // REV-2: only a fresh, nonblank conceptual miss with a generic
        // grading reason should request an explanation without a click.
        if (autoWhy) {
          assert.equal(await why.getAttribute("aria-expanded"), "true");
          await page.locator("[data-explanation]:not(:empty)").waitFor();
          assert.equal(await page.locator(".verdict .why").isVisible(), false);
          assert.ok(await quickCheck.isVisible());
          const box = await quickCheck.boundingBox();
          assert.ok(box.width >= 44 && box.height >= 44);
        } else {
          assert.equal(await explanation.isVisible(), false);
          assert.equal(await quickCheck.isVisible(), false);
        }
      };
      const assertArrival = async () => {
        const d = await dimensions(page, viewport);
        const details = page.locator("[data-review-more]");
        const kind = await page.locator("[data-review]").getAttribute("data-kind");
        assert.equal(await page.evaluate(() => scrollY), 0);
        assert.equal(await details.evaluate(el => el.open), false);
        assert.ok(await page.locator(".review-mark").isVisible());
        assert.ok(await next().isVisible());
        assert.equal(await schedule.isVisible(), false);
        assert.equal(await page.locator("[data-submitted]").isVisible(), kind === "exact");
        assert.equal(await page.locator("[data-core-answer]").isVisible(), kind !== "right");
        await activate(page.locator("[data-review-more] > summary"), "Enter");
        await settle();
        assert.ok(await schedule.isVisible());
        assert.ok(await page.locator("[data-core-answer]").isVisible());
        const info = await page.evaluate(() => {
          const box = el => { const r = el.getBoundingClientRect(); return { x:r.x, y:r.y, w:r.width, h:r.height, bottom:r.bottom }; };
          const boxes = Object.fromEntries([...document.querySelectorAll(".review-subject, .review-schedule, .review-dock, .review-compare, .review-mark, main h1, .compare-cell:not([hidden]), [data-next], .dock-secondary:not([hidden])")]
            .map((el, i) => [el.className + "-" + i, box(el)]));
          return {
            boxes, scrollY, h1: document.querySelectorAll("h1").length,
            grid: getComputedStyle(document.querySelector("main"), "::before").content,
            paper: getComputedStyle(document.body).backgroundColor,
            compareBackground: getComputedStyle(document.querySelector(".review-compare")).backgroundColor,
            cells: [...document.querySelectorAll(".compare-cell:not([hidden])")].map(box),
            questions: box(document.querySelector("main h1")),
            breadcrumb: box(document.querySelector(".review-subject")),
            verdict: box(document.querySelector(".review-mark")),
            targetSizes: [...document.querySelectorAll("[data-review] :is(button, a, summary)")]
              .filter(el => el.getClientRects().length).map(el => [el.textContent.trim(), box(el)]),
          };
        });
        assert.equal(info.h1, 1);
        assert.equal(info.grid, "none");
        assert.equal(info.paper, colorScheme === "dark" ? "rgb(14, 17, 21)" : "rgb(236, 231, 219)");
        assert.equal(info.compareBackground, "rgba(0, 0, 0, 0)");
        assert.ok(info.breadcrumb.bottom <= info.questions.y && info.questions.bottom <= info.verdict.y);
        for (const [name, b] of Object.entries(info.boxes)) assert.ok(b.y + info.scrollY >= 0 && b.h > 0, `${config}: ${name} ${JSON.stringify(b)}`);
        for (const [name, b] of info.targetSizes) assert.ok(b.w >= 44 && b.h >= 44, `undersized ${name} (${b.w}×${b.h})`);
        const [canonical, your] = info.cells;
        if (your) {
          assert.ok(canonical.bottom <= your.y);
          assert.equal(your.x, canonical.x);
          assert.equal(your.w, canonical.w);
        } else {
          assert.equal(kind, "right");
          assert.equal(await page.locator("[data-same-answer][hidden]").count(), 1);
          assert.equal(await page.locator("[data-submitted]").textContent(), await page.locator("[data-canonical]").textContent());
        }
        assert.ok(await page.locator(".compare-cell").first().locator("[data-core-answer]").count());
        return { ...d, ...info };
      };

      // MAP-1: old bookmarks open Topics. Materials live on the selected concept.
      await page.goto(base + "/library?view=map");
      assert.equal(page.url(), base + "/library");
      assert.ok(await page.getByRole("heading", { name: "Topics", exact: true }).isVisible());
      await activate(page.locator("[data-browse-topics]"), "Enter");
      await page.waitForURL(base + "/library?view=topics");
      if (phone) await activate(page.locator("[data-idea-picker] summary"));
      await activate(page.locator(`.outline-row[href="/library/ideas/${data.idea}"]:visible`), "Enter");
      await page.waitForURL(base + "/library/ideas/" + data.idea);
      // Only the aged card has a scheduled review. Introductions use spare capacity.
      assert.equal(await page.locator("[data-topic-count]").innerText(), "5 cards · 4 new · 1 review due today");
      assert.equal(await page.locator(`.item-row:has([href="/library/items/${data.id}"]) .due`).innerText(), "due today");
      await page.getByRole("heading", { name: "Study materials" }).scrollIntoViewIfNeeded();
      assert.ok(await page.locator("#study-materials").getByText("One test, two groups", { exact: true }).isVisible());
      const chip = page.getByRole("button", { name: `Copy ID scry#${data.id}` });
      await activate(chip, "Enter");
      await page.getByRole("status").filter({ hasText: new RegExp(`^Copied scry#${data.id}$`) }).waitFor();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `scry#${data.id}`);
      await settle();
      await activate(page.getByRole("link", { name: "Study this idea" }));
      assert.equal(await page.locator("#prompt").textContent(), reviewQuestion);
      assert.equal(await page.locator("main [data-review-materials], [data-copy-id]").count(), 0);
      assert.equal(await page.locator(".waiting-deck .icon").count(), 1);
      journey.push("Topics shows counts and concept materials. The overdue review comes first without spoilers.");

      await submit(longMiss, "Incorrect", { autoWhy: true });
      assert.equal(whyRequests, 1);
      assert.equal(await page.locator("[data-review-path]").textContent(), "Decision making");
      assert.equal(await page.locator("h1").innerText(), questionLead);
      assert.equal(await page.locator("[data-submitted]").textContent(), longMiss);
      assert.equal(await page.locator("[data-core-answer]").textContent(), reviewAnswer);
      assert.equal(await materials.evaluate(el => el.parentElement.open), false);
      await shot("review");
      const review = await assertArrival();
      await shot("review-expanded");
      const show = page.locator(".review-compare .answer-length");
      assert.equal(await show.count(), 2);
      for (const toggle of await show.all()) {
        await activate(toggle, "Enter");
        assert.equal(await toggle.getAttribute("aria-expanded"), "true");
        const content = toggle.locator("../..").locator(".compare-answer");
        assert.ok(await content.evaluate(el => el.scrollHeight <= el.clientHeight + 1));
        await activate(toggle, "Enter");
        assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      }
      await activate(schedule, "Space");
      assert.ok(await page.locator(".schedule-list").isVisible());
      assert.equal(await schedule.locator(".schedule-facts svg").count(), 1);
      assert.equal(await schedule.locator(".schedule-label svg").count(), 1);
      const reviewID = await page.locator("[data-next-form] input[name=review_id]").inputValue();
      const judged = await data.api("GET", `reviews/${reviewID}`);
      assert.equal(await page.locator(".verdict .why").textContent(), judged.review.reason);
      assert.equal(Date.parse(await page.locator(".schedule-list time").getAttribute("datetime")), Date.parse(judged.schedule.due_at));
      await activate(schedule, "Enter");
      assert.equal(await page.locator(".schedule-list").isVisible(), false);
      await activate(materials, "Enter");
      assert.equal(await materials.evaluate(el => el.parentElement.open), true);
      assert.ok(await page.getByRole("link", { name: "Test design handbook" }).isVisible());
      assert.equal(await page.locator("#review-materials [data-save-source], #review-materials .source-actions").count(), 0);
      assert.doesNotMatch(await page.locator("#review-materials").innerText(), /Save[d]? to concept|Add source|All materials/);
      assert.equal(await page.locator(".schedule-breakdown[open]").count(), 0);
      await shot("reading");
      assert.equal(await page.locator("#review-materials a[href^='/library/items/']").count(), 0);
      if (!phone) assert.equal(await materials.evaluate(el => document.activeElement === el), true);
      await activate(schedule, "Enter");
      assert.equal(await materials.evaluate(el => el.parentElement.open), false);
      assert.ok(await page.locator(".schedule-list").isVisible());
      await activate(why, "Enter");
      assert.equal(whyRequests, 1);
      assert.doesNotMatch(await explanation.textContent(), /Rebuild:|…/);
      assert.equal(await page.locator(".verdict .why").isVisible(), false);
      if (!phone) assert.equal(await why.evaluate(el => document.activeElement === el), true);
      assert.equal(await page.locator("[data-review-more]").evaluate(el => el.open), false);
      assert.equal(await why.getAttribute("aria-expanded"), "true");
      assert.equal(await page.locator(".verdict [data-explanation]:visible").count(), 1);
      const anchor = await why.boundingBox(), result = await explanation.boundingBox();
      assert.ok(result.y >= anchor.y + anchor.height - 1 && result.y - anchor.y - anchor.height < 20);
      assert.ok(anchor.x >= result.x && anchor.x + anchor.width <= result.x + result.width);
      await shot("why");
      const cached = await data.api("POST", `reviews/${reviewID}/explain`);
      assert.equal(cached.text, await explanation.textContent());
      await activate(why, "Space");
      await activate(why, "Enter");
      assert.equal(await explanation.textContent(), cached.text);
      await page.reload();
      assert.equal(await why.getAttribute("aria-expanded"), "false");
      await activate(why, "Enter");
      assert.equal(await explanation.textContent(), cached.text);
      assert.equal(whyRequests, 1);
      await activate(page.locator("[data-review-more] > summary"), "Enter");
      await page.locator("[data-explanation-block]").waitFor({ state: "hidden" });
      assert.equal(await why.getAttribute("aria-expanded"), "false");
      assert.equal(await page.locator("[data-explanation]").textContent(), cached.text);
      assert.equal(await page.locator("[data-copy-id]").count(), 0);
      assert.equal(await page.getByRole("link", { name: "Full answer", exact: true }).count(), 0);
      assert.equal(await page.locator("#full-question .long-text").textContent(), reviewQuestion);
      assert.equal(await page.locator("[data-core-answer]").textContent(), reviewAnswer);
      journey.push("Long intact text, target sizes, schedule facts and accessible drawers; stable clipboard ref and API/Why parity.");

      // Return to the top without changing the pending review or its state.
      await page.evaluate(() => window.scrollTo(0, 0));
      await activate(next(), "Space");
      await submit(shapes[1].answer, "Correct");
      await assertArrival();
      assert.equal(whyRequests, 1);
      await activate(next(), "Enter");
      await submit("Some variation.", "Almost", { autoWhy: true });
      assert.equal(whyRequests, 2);
      const pending = page.locator("[data-next-form] input[name=review_id]");
      const almostID = await pending.inputValue(), almostWhy = await explanation.textContent();
      const ask = page.getByRole("textbox", { name: "Ask a follow-up" });
      for (const question of ["Can you give an example?", "Why does that matter?"]) {
        await ask.fill(question);
        if (phone) await page.locator("[data-review-ask] button:not([formaction])").tap();
        else await ask.press("Enter");
        await page.locator("[data-last-reply]").getByText(question, { exact: true }).waitFor();
        assert.ok((await page.locator("[data-last-reply] .learn-reply").innerText()).length);
        assert.equal(await ask.inputValue(), "");
        assert.equal(await pending.inputValue(), almostID);
      }
      assert.ok(await page.getByText("Earlier questions", { exact: true }).isVisible());
      await shot("follow-up");
      await activate(quickCheck, "Enter");
      await page.locator("[data-fit-form]").waitFor();
      await activate(page.getByRole("link", { name: "Back to review", exact: true }), "Enter");
      await next().waitFor();
      await settle();
      assert.equal(await pending.inputValue(), almostID);
      assert.equal(await explanation.textContent(), almostWhy);
      await activate(why, "Enter");
      assert.equal(await page.locator("[data-last-reply] .learn-asked").innerText(), "Why does that matter?");
      assert.equal(whyRequests, 2);
      journey.push("Incorrect and Almost explain the gap on arrival. Quick check returns to the same review.");
      await assertArrival();
      await activate(next(), "Enter");
      await submit("", "Incorrect");
      assert.equal(await page.locator("[data-skipped]").textContent(), "No answer given.");
      assert.equal(await page.locator("[data-verdict-label]").innerText(), "Revealed");
      assert.equal(await why.getAttribute("aria-expanded"), "false");
      await assertArrival();
      await activate(next(), "Enter");
      await submit("Measure before you conclude", "Incorrect");
      await assertArrival();
      assert.equal(await why.count(), 0);
      await page.locator("#word-comparison").scrollIntoViewIfNeeded();
      assert.equal(await page.locator("#word-comparison ins").count(), 1);
      assert.match(await page.locator(".verdict").textContent(), /missing/i);
      const exactID = await page.locator("[data-review]").evaluate(el => Number(el.closest("[data-session]").dataset.feedbackCard));
      const exact = await data.api("GET", `items/${exactID}`);
      await activate(page.getByRole("button", { name: "Again", exact: true }), "Enter");
      await submit(shapes[4].answer, "Correct");
      assert.equal(whyRequests, 2);
      assert.match(await page.locator(".practice-note").textContent(), /schedule did not move/);
      assert.deepEqual((await data.api("GET", `items/${exactID}`)).item.schedule, exact.item.schedule);
      journey.push("Correct, Almost, blank and exact text; exact Again preserves its schedule.");

      const continuation = { question: "Which review still falls due?", answer: "The stored due card.", idea: "Decision making" };
      const { ids: [dueID] } = await data.api("POST", "items", { items: [continuation] });
      age(db, dueID);
      await activate(next(), "Enter");
      await activate(page.getByRole("link", { name: "Continue due reviews" }), "Enter");
      assert.equal(await page.locator("#prompt").textContent(), continuation.question);
      await submit(continuation.answer, "Correct");
      await activate(next(), "Enter");
      await activate(page.locator(".continue-fold > summary"), "Enter");
      await activate(page.getByRole("link", { name: "Keep practicing" }), "Enter");
      const askingID = await page.locator("#answer").evaluate(el => Number(el.closest("[data-session]").dataset.feedbackCard));
      const before = (await data.api("GET", `items/${askingID}`)).item;
      await submit(before.answer, "Correct");
      assert.equal(await page.locator(".practice-note").count(), 1);
      assert.equal(await page.locator(".practice-note").textContent(), practiceNote);
      assert.equal(await page.getByText("Study new cards", {exact:true}).count(), 0);
      await assertArrival();
      await activate(schedule, "Space");
      assert.equal(await page.locator(".practice-note").textContent(), practiceNote);
      assert.ok(await page.locator(".schedule-list").isVisible());
      assert.ok(await page.locator(".schedule-breakdown[open]").isVisible());
      assert.ok(await page.locator(".practice-note").evaluate(el => !el.closest("details") && el.getClientRects().length > 0));
      assert.deepEqual((await data.api("GET", `items/${askingID}`)).item.schedule, before.schedule);
      await shot("practice");
      await activate(next(), "Enter");
      journey.push("Finish, continue due reviews first, then active-set practice with one note and unchanged schedule.");
      assert.deepEqual(problems, []);
      await ctx.close();
      await video.saveAs(path.join(media, config + "-walkthrough.webm"));
      await data.ctx.close();
      report[config] = { chromium: browser.version(), release: health.release, review, journey, problems };
      const checks = process.env.HEADLESS === "1" ? "headless-checks.json" : "headed-checks.json";
      fs.writeFileSync(path.join(media, checks), JSON.stringify(report, null, 2) + "\n");
      console.log(config + " PASS: " + journey.join(" "));
    } finally {
      if (browser) await browser.close();
      child.kill();
      await childExit;
    }
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

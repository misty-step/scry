#!/usr/bin/env node
// Run against a fresh test-mode Scry database with SCRY_TEST_JUDGMENTS=right,close,missed.
// Pass --concept-only after the URL to verify only the zero-overlap review with a live grader.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "playwright-core";

const base = process.argv[2] || "http://127.0.0.1:18192";
const conceptOnly = process.argv[3] === "--concept-only";
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
  headless: true,
});
const browserVersion = browser.version();
const report = { browser: `Chrome ${browserVersion}`, headless: true, base, runs: [] };
const conceptualAnswer = "When everything gets through, send more at once. If something goes missing, back off.";
const cards = [
  { question: "How does loss-based TCP congestion control adjust how much it sends?", answer: "The congestion window grows during successful transmission and shrinks upon packet loss." },
  { question: "Which term comes second?", answer: "Beta" },
  { question: "Which term comes third?", answer: "Gamma" },
  { question: "Recite the line.", answer: "Measure twice", exact: true },
].map(card => ({ ...card, idea: "Recall" }));

async function inspect(page, surface, viewport) {
  const result = await page.locator(surface).evaluate(root => {
    const ratings = [];
    const numbers = new Set();
    let exactTextRetryControls = 0;
    for (const control of root.querySelectorAll('button, input:not([type=hidden]), a, option, [role=button], [role=radio]')) {
      if (control.matches('button[data-again][name=again][form=review-next][value="1"]')) {
        exactTextRetryControls++;
        continue;
      }
      const labels = [control.textContent, control.getAttribute("aria-label"), control.title, control.value]
        .filter(Boolean).map(label => label.trim().replace(/\s+/g, " "));
      for (const label of labels) {
        if (/^(again|hard|good|easy|knew it|missed it)\b/i.test(label)) ratings.push(label);
        if (!control.matches("a") && /^[1-4]$/.test(label)) numbers.add(label);
      }
      if (/^(rating|self[-_]?rat(e|ing)|self[-_]?grad(e|ing)|fsrs[-_]?rating)$/i.test(control.name || "")) {
        ratings.push(control.name);
      }
    }
    if (numbers.size === 4) ratings.push("1–4");
    return {
      viewport: [innerWidth, innerHeight],
      horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth,
        document.body.scrollWidth - document.body.clientWidth),
      manualRatings: ratings,
      exactTextRetryControls,
    };
  });
  assert.deepEqual(result.viewport, [viewport.width, viewport.height]);
  assert.equal(result.horizontalOverflow, 0);
  assert.deepEqual(result.manualRatings, []);
  return result;
}

try {
  const words = text => text.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  const referenceWords = new Set(words(cards[0].answer));
  const sharedWords = words(conceptualAnswer).filter(word => referenceWords.has(word));
  assert.deepEqual(sharedWords, []);
  report.conceptual = { reference: cards[0].answer, answer: conceptualAnswer, sharedWords };
  assert.match(browserVersion, /^151\./);
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    for (const colorScheme of ["light", "dark"]) {
      const context = await browser.newContext({ viewport, colorScheme, reducedMotion: "reduce",
        isMobile: viewport.width === 390, hasTouch: viewport.width === 390 });
      try {
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
        await page.addInitScript(() => {
          document.addEventListener("securitypolicyviolation", event => console.error("CSP", event.violatedDirective));
        });

        await page.goto(base + "/");
        await page.locator("[data-specimen-step=answer]:enabled").click();
        await page.locator("[data-specimen-stage=answer].is-shown .specimen-typed").first().waitFor({ state: "attached" });
        await page.locator("[data-specimen-step=judged]").click();
        await page.locator("[data-specimen-stage=judged].is-shown").getByText("Correct", { exact: true }).waitFor();
        const landing = await inspect(page, "main", viewport);

        await page.goto(base + "/signup");
        await page.locator("#email").fill(`recall-${randomBytes(8).toString("hex")}@example.test`);
        await page.locator("#password").fill(randomBytes(24).toString("hex"));
        await Promise.all([page.waitForURL("**/study"), page.locator("main button.btn-accent").click()]);
        await page.goto(base + "/settings");
        await page.locator("input[name=name]").fill("Browser fixture");
        await page.getByRole("button", { name: "Create token" }).click();
        const token = (await page.locator(".token-value").textContent()).trim();
        const added = await context.request.post(base + "/api/v1/items", {
          headers: { Authorization: "Bearer " + token }, data: { items: conceptOnly ? cards.slice(0, 1) : cards },
        });
        assert.equal(added.status(), 201);

        await page.goto(base + "/study");
        const attempts = [];
        const verdicts = conceptOnly ? ["Correct"] : ["Correct", "Almost", "Incorrect", "exact word diff"];
        for (const verdict of verdicts) {
          const field = page.locator("[data-answer-input]");
          await field.waitFor();
          const waiting = await inspect(page, "main", viewport);
          const answer = {
            Correct: conceptualAnswer,
            "exact word diff": "Measure once",
          }[verdict] || "A recalled answer.";
          await field.fill(answer);
          await page.getByRole("button", { name: "Check", exact: true }).click();
          await page.locator("[data-verdict-label]").waitFor();
          assert.equal((await page.locator("[data-submitted]").textContent()).trim(), answer);
          const diff = page.locator('main :is(#word-comparison, [href="#word-comparison"], .exact-line, del, ins, .diff-del, .diff-ins, .word-diff, .x-same, .x-wrong, .x-missing)');
          const wordDiffElements = await diff.count();
          if (verdict === "exact word diff") {
            const disclosure = page.locator("#word-comparison summary");
            const deletion = page.locator("#word-comparison del.x-wrong");
            const insertion = page.locator("#word-comparison ins.x-missing");
            await deletion.waitFor({ state: "visible" });
            await insertion.waitFor({ state: "visible" });
            await disclosure.click();
            await insertion.waitFor({ state: "hidden" });
            await disclosure.click();
            await insertion.waitFor({ state: "visible" });
            assert.match(await deletion.textContent(), /once$/);
            assert.match(await insertion.textContent(), /twice$/);
          } else {
            assert.equal(wordDiffElements, 0);
            assert.equal(await page.locator("[data-verdict-grade]").textContent(), verdict);
            if (verdict === "Correct") {
              assert.equal(await page.locator("[data-canonical]").textContent(), cards[0].answer);
            }
          }
          assert.equal(await page.locator("[data-review-more]").getAttribute("open"), null);
          await page.locator("[data-review-more] > summary").click();
          await page.locator("[data-next-rel]").waitFor();
          const review = await inspect(page, "main", viewport);
          assert.equal(review.exactTextRetryControls, verdict === "exact word diff" ? 1 : 0);
          const attempt = { verdict, waiting, review, wordDiffElements };
          attempts.push(attempt);
          if (verdict === "exact word diff") {
            await page.getByRole("button", { name: "Again", exact: true }).click();
            await field.waitFor();
            assert.equal(await page.locator("[data-verdict-label]").count(), 0);
            attempt.retry = await inspect(page, "main", viewport);
          } else if (!conceptOnly) {
            await page.getByRole("button", { name: "Next card" }).click();
          }
        }
        assert.deepEqual(errors, []);
        report.runs.push({ colorScheme, landing, attempts, errors });
      } finally {
        await context.close();
      }
    }
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}

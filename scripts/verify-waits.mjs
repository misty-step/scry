#!/usr/bin/env node
// [WAIT-1] Run against a disposable SCRY_MODE=test instance with local auth.
// SCRY_TEST_JUDGMENTS=close,close,close also exercises the Why request.
// node scripts/verify-waits.mjs http://127.0.0.1:9911 /tmp/scry-waits
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";

const [base, out] = process.argv.slice(2);
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
assert.equal((await (await fetch(base + "/healthz")).json()).environment, "test");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", headless: true });

// Prepare the learner outside any screenshots or video.
async function learner() {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(base + "/signup");
    await page.fill("#email", `wait-${randomUUID()}@example.test`);
    await page.fill("#password", randomUUID());
    await Promise.all([page.waitForURL("**/study"), page.click("main form button.btn-accent")]);
    await page.click("#mental-models button.tile-add");
    await page.waitForSelector("#mental-models [data-added]");
    return await context.storageState();
  } finally {
    await context.close();
  }
}

async function exercise(width, height, colorScheme, reducedMotion) {
  const mobile = width < 760;
  const context = await browser.newContext({
    storageState: await learner(), viewport: { width, height }, colorScheme, reducedMotion,
    isMobile: mobile, hasTouch: mobile, serviceWorkers: "block",
    ...(process.env.SCRY_RECORD_WAITS ? { recordVideo: { dir: out, size: { width, height } } } : {})
  });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(8000);
    const q = s => page.locator(s);
    const shot = name => page.screenshot({ path: join(out, `${width}-${name}.png`) });
    const settle = async () => {
      await page.waitForFunction(() => !document.documentElement.hasAttribute("data-vt"));
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(270);
    };
    const card = () => q("[data-session]").getAttribute("data-feedback-card");
    // The gate controls latency only. Each success uses the actual HTML response.
    async function hold(selector, routePath, prompt, message, image, fail = false) {
      const trigger = q(selector);
      await trigger.waitFor();
      await settle();
      await trigger.scrollIntoViewIfNeeded();
      const start = await trigger.boundingBox(), before = await q(prompt).boundingBox();
      let release, posts = 0;
      const gate = new Promise(resolve => { release = resolve; });
      const handler = async route => {
        posts++;
        await gate;
        if (fail) return route.abort();
        return route.continue();
      };
      const url = base + routePath;
      await page.route(url, handler);
      const active = await trigger.evaluate(el => {
        el.click();
        el.click(); // Repeated presses cannot issue another mutation.
        return [el.disabled, el.getAttribute("aria-busy"), !!document.querySelector(".session .thinking")];
      });
      assert.deepEqual(active, [true, "true", false], "immediate choice and no loading flash");
      const line = q(".session .thinking");
      await line.waitFor();
      await page.waitForTimeout(230);
      assert.equal(await line.innerText(), message);
      assert.equal(await line.locator("i").count(), 12);
      assert.equal(await line.locator("i").first().evaluate(i => getComputedStyle(i).animationName),
        reducedMotion === "reduce" ? "none" : "think-wave");
      assert.ok(await q("[data-card-feedback]").isDisabled(), "cannot flag a departing card");
      assert.ok(await q("[data-study-topic] button").isDisabled(), "cannot pause while changing steps");
      assert.deepEqual(await trigger.boundingBox(), start, "the chosen action moved");
      assert.deepEqual(await q(prompt).boundingBox(), before, "the question moved");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.equal(posts, 1, "one POST per decision");
      await shot(image);
      release();
      await line.waitFor({ state: "detached" });
      await page.unroute(url, handler);
      if (fail) {
        await q("[data-failed]").first().waitFor();
        assert.ok(await trigger.isEnabled());
        assert.ok(await q("[data-card-feedback]").isEnabled());
        assert.ok(await q("[data-study-topic] button").isEnabled());
      }
    }

    await page.goto(base + "/study");
    const first = await card(), preview = '[data-phase="preview"] .prompt';
    await hold("[data-learn-stuck]", "/study/learn/move", preview, "Opening lesson", "lesson", true);
    assert.equal(await card(), first);
    if (width === 320) {
      // Under reduced motion open a lesson and recover a failed tutor follow-up.
      await q("[data-learn-stuck]").click();
      await q("[data-learn-chat] summary").click();
      const ask = q("[data-learn-ask]");
      await ask.fill("Show me one example.");
      await hold("[data-learn-ask-send]", "/study/learn/ask", "[data-learn-ask]", "Answering", "question", true);
      assert.equal(await ask.inputValue(), "Show me one example.");
      assert.ok(await ask.isEditable());
      await q("[data-learn-done]").click();
    } else {
      await hold("[data-learn-done]", "/study/learn/done", preview, "Opening recall", "recall");
    }
    await q("#answer").fill("Keeping the assumptions that sound right.");
    await hold("[data-check]", "/study/answer", "#prompt", "Checking answer", "check", true);
    assert.equal(await q("#answer").inputValue(), "Keeping the assumptions that sound right.");
    assert.ok(await q("#answer").isEditable());

    let explain;
    const whyGate = new Promise(resolve => { explain = resolve; });
    await page.route(base + "/study/explain", async route => {
      await whyGate;
      await route.continue();
    });
    await q("[data-check]").click();
    await q("[data-review]").waitFor();
    assert.equal(await card(), first);
    if (await q("[data-explain]").count()) {
      const why = q("[data-explain]");
      if (await why.getAttribute("aria-expanded") !== "true") await why.click();
      await q("[data-explain-note] .thinking").waitFor();
      assert.ok(await q("[data-next]").isEnabled(), "Why does not block Next");
      await shot("why");
      explain();
      await q("[data-explain-note] .thinking").waitFor({ state: "detached" });
    } else explain();
    const label = await q("[data-next]").getAttribute("data-last") === null ? "Loading next card" : "Finishing session";
    await hold("[data-next]", "/study/next", "[data-core-prompt]", label, "next", true);
    assert.equal(await card(), first);
    await q("[data-next]").click();
    await page.waitForFunction(id => document.querySelector("[data-session]")?.dataset.feedbackCard !== id, first);
    assert.deepEqual(errors, []);
    console.log(`WAIT-1 passed at ${width}×${height} · ${colorScheme} · ${reducedMotion}`);
  } finally {
    await context.close();
  }
}

try {
  await exercise(390, 844, "light", "no-preference");
  await exercise(320, 640, "dark", "reduce");
  await exercise(1440, 900, "dark", "no-preference");
} finally {
  await browser.close();
}

const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

const base = process.argv[2];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
    headless: true,
    args: ["--no-sandbox"],
  });
  try {
    for (const [device, width, height, reducedMotion] of [
      ["desktop", 1440, 900, "no-preference"],
      ["phone", 390, 844, "reduce"],
    ]) {
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
      page.on("response", res => { if (res.status() >= 400) errors.push(`${res.status()} ${res.url()}`); });
      const goto = path => page.goto(base + path);
      const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      const grid = () => page.locator("main").evaluate(main => {
        const texture = getComputedStyle(main, "::before");
        return { mask: texture.maskImage, opacity: texture.opacity, animation: texture.animationName };
      });
      await goto("/signin");
      await page.locator("#email").fill(`walkthrough-${device}@example.com`);
      await page.locator("#password").fill("correct horse");
      await Promise.all([page.waitForURL(url => url.pathname !== "/signin"), page.locator("main form button").click()]);
      await goto("/settings");
      assert.equal(await page.locator('nav[aria-label="Settings sections"] a[href="/billing"]').count(), 1);
      assert.equal(await page.locator('footer a[href="/billing"]').count(), 0);
      assert(await overflow() <= 0);

      await page.route("**/study/answer", async route => {
        await delay(1050);
        await route.continue();
      });
      const fetched = page.waitForResponse(res => new URL(res.url()).pathname === "/study/prefetch");
      await goto("/study");
      const previews = await (await fetched).json();
      assert.equal(previews.length, 3);
      assert.equal(await page.locator('[data-mic], [aria-label="Speak your answer"]').count(), 0);
      assert.equal(await page.locator("footer a[href='/billing']").count(), 0);
      assert.equal(await page.locator("[data-asking]").count(), 1);
      assert(await overflow() <= 0);
      const waiting = await grid();
      assert(waiting.mask.includes("/static/grid.svg"));
      assert.equal(waiting.animation, "none");

      // Keep the response in flight past the live label and sample all action
      // bounds from the submit event through the checking status update.
      const bounds = await page.evaluate(() => {
        const rects = () => [...document.querySelectorAll(".answer-actions button, [data-snooze], [data-delete]")]
          .map(button => button.getBoundingClientRect().top);
        const initial = rects();
        const samples = [];
        const status = document.querySelector("[data-status]");
        window.checkingBounds = new Promise(resolve => {
          const observer = new MutationObserver(() => {
            if (!status.querySelector('[data-wait-word="checking"]')) return;
            observer.disconnect();
            requestAnimationFrame(() => { samples.push(rects()); resolve(samples); });
          });
          observer.observe(status, { childList: true, subtree: true });
        });
        document.querySelector("[data-reveal]").click();
        return initial;
      });
      assert.deepEqual(await page.evaluate(() => window.checkingBounds), [bounds]);
      const checking = await grid();
      assert.equal(checking.mask, waiting.mask);
      assert.equal(checking.animation, reducedMotion === "reduce" ? "none" : "dot-ripple");
      await page.locator("[data-review]").waitFor();
      assert.deepEqual(await grid(), waiting);
      assert(await overflow() <= 0);
      await page.locator("[data-explain]").click();
      await page.locator("[data-explanation]").filter({ hasText: /the (value|cost)|paid|benefit|additional unit/i }).waitFor();
      const why = await page.locator("[data-explanation]").textContent();
      assert(!/was blank|gave no answer|didn.t enter/i.test(why));

      await page.route("**/study/edit", async route => {
        await delay(1050);
        await route.continue();
      });
      await page.locator("[data-edit-toggle]").click();
      const save = page.locator("[data-edit-save]");
      await save.scrollIntoViewIfNeeded();
      const saveTop = await save.evaluate(button => {
        const top = button.getBoundingClientRect().top + scrollY;
        button.click();
        return top;
      });
      await page.locator('[data-wait-word="saving"]').waitFor();
      assert.equal(await save.evaluate(button => button.getBoundingClientRect().top + scrollY), saveTop);
      assert.equal((await grid()).animation, reducedMotion === "reduce" ? "none" : "dot-ripple");
      await page.locator("[data-edit-status]").waitFor();

      // A prepared card must reach the DOM before the Next request is even
      // allowed to reach the server.
      let unlock;
      const gate = new Promise(resolve => { unlock = resolve; });
      await page.route("**/study/next", async route => {
        await gate;
        await route.continue();
      });
      const timing = await page.evaluate(() => {
        const start = performance.now();
        document.querySelector("[data-next]").click();
        const prompt = document.querySelector("[data-asking] .prompt");
        const visible = prompt?.getBoundingClientRect().height > 0;
        return {
          elapsed: performance.now() - start,
          item: +document.querySelector("[data-answer-form] [name=item_id]")?.value,
          unconfirmed: !!document.querySelector("[data-unconfirmed-card]"),
          visible,
        };
      });
      assert.equal(timing.item, previews[0].item);
      assert(timing.unconfirmed && timing.visible && timing.elapsed < 50, JSON.stringify(timing));
      assert(await overflow() <= 0);
      await page.locator("[data-answer-input]").fill("draft entered during confirmation");
      unlock();
      await page.waitForFunction(() => !document.querySelector("[data-unconfirmed-card]"));
      assert.equal(await page.locator("[data-answer-input]").inputValue(), "draft entered during confirmation");
      await page.reload();
      assert.equal(+(await page.locator("[data-answer-form] [name=item_id]").inputValue()), timing.item);
      assert(await overflow() <= 0);
      assert.deepEqual(errors, []);
      console.log(`${width}×${height} (${reducedMotion}): ${timing.elapsed.toFixed(2)} ms click-to-render, 0 px grading and saving shift, no overflow or browser errors`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});

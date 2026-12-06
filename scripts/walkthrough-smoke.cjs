const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

const base = process.argv[2];
const headed = process.env.SCRY_CHROME_HEADED === "1";
const output = process.env.SCRY_WALKTHROUGH_SCREENSHOTS;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  if (output) fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
    headless: !headed,
    args: ["--no-sandbox"],
  });
  try {
    const runs = [];
    for (const [device, width, height, touch] of [
      ["desktop", 1440, 900, false],
      ["mobile", 390, 844, true],
    ]) for (const colorScheme of ["light", "dark"]) {
      const variant = `${device}-${colorScheme}`;
      const reducedMotion = touch ? "reduce" : "no-preference";
      const context = await browser.newContext({
        viewport: { width, height }, colorScheme, isMobile: touch, hasTouch: touch, reducedMotion,
      });
      await context.addInitScript(() => {
        window.scryCspViolations = [];
        document.addEventListener("securitypolicyviolation", event => {
          window.scryCspViolations.push(event.violatedDirective);
        });
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
      page.on("response", res => { if (res.status() >= 400) errors.push(`${res.status()} ${res.url()}`); });
      const goto = path => page.goto(base + path);
      const overflow = () => page.evaluate(() => Math.max(
        0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - document.body.clientWidth,
      ));
      const settle = async () => {
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
      };
      const screenshot = async name => {
        if (!output || !name) return;
        await settle();
        await page.screenshot({ path: path.join(output, name), animations: "disabled" });
      };
      const promptBox = () => page.locator(".current .prompt").evaluate(prompt => {
        const { left, top, width, height } = prompt.getBoundingClientRect();
        return [left + scrollX, top + scrollY, width, height];
      });
      const gauge = async (position, total) => {
        const progress = page.locator("[data-session-gauge]");
        assert.equal(await progress.locator("[data-session-count]").textContent(), `Card ${position} of ${total}`);
        assert.equal(await progress.locator(".session-tick").count(), total);
        assert.equal(await progress.locator(".session-tick.is-complete").count(), position - 1);
        assert.equal(await progress.locator(".session-tick.is-current").count(), 1);
        assert.equal(await progress.locator(".session-tick.is-current")
          .evaluate(tick => [...tick.parentElement.children].indexOf(tick)), position - 1);
        assert.equal(await progress.locator(".session-gauge-label").evaluate(el => getComputedStyle(el).textTransform), "uppercase");
        assert.equal(await progress.locator("[data-session-count]").evaluate(el => getComputedStyle(el).clipPath), "inset(50%)");
        assert(await progress.evaluate(el => el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right));
      };
      const grid = () => page.locator("main").evaluate(main => {
        const texture = getComputedStyle(main, "::before");
        return { mask: texture.maskImage, size: texture.maskSize, opacity: texture.opacity, animation: texture.animationName };
      });
      await goto("/signin");
      await page.locator("#email").fill(`walkthrough-${variant}@example.com`);
      await page.locator("#password").fill("correct horse");
      await Promise.all([page.waitForURL(url => url.pathname !== "/signin"), page.locator("main form button").click()]);
      await goto("/settings");
      assert.equal(await page.locator('nav[aria-label="Settings sections"] a[href="/billing"]').count(), 1);
      assert.equal(await page.locator('footer a[href="/billing"]').count(), 0);
      assert.equal(await overflow(), 0);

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
      assert.equal(await overflow(), 0);
      await settle();
      const nav = page.getByRole("navigation", { name: "Main", exact: true });
      const destinations = nav.getByRole("link");
      assert.deepEqual(await destinations.evaluateAll(links => links.map(link => link.getAttribute("aria-label"))),
        ["Study", "Library", "Create", "Settings"]);
      for (const link of await destinations.all()) {
        assert.equal(await link.locator("svg[aria-hidden=true]").count(), 1);
        assert.equal(await link.locator(".nav-tooltip").isVisible(), false);
        const box = await link.boundingBox();
        assert.equal(box.width, 40);
        assert.equal(box.height, 40);
      }
      const mainNavBox = await nav.boundingBox();
      assert.equal(mainNavBox.x + mainNavBox.width / 2, await page.evaluate(() => document.body.clientWidth / 2));
      const active = nav.locator('[aria-current="page"]');
      assert.equal(await active.getAttribute("aria-label"), "Study");
      assert.deepEqual(await active.evaluate(link => {
        const dot = getComputedStyle(link, "::after");
        return [dot.width, dot.height, dot.backgroundColor];
      }), ["4px", "4px", colorScheme === "dark" ? "rgb(128, 169, 255)" : "rgb(10, 88, 255)"]);
      const library = nav.getByRole("link", { name: "Library" });
      if (!touch) {
        await library.hover();
        assert(await library.locator(".nav-tooltip").isVisible());
        await page.mouse.move(0, 200);
        assert.equal(await library.locator(".nav-tooltip").isVisible(), false);
      }
      await library.focus();
      await page.keyboard.press("Tab");
      const createTooltip = nav.getByRole("link", { name: "Create" }).locator(".nav-tooltip");
      assert(await createTooltip.isVisible());
      assert.equal(await createTooltip.evaluate(el => getComputedStyle(el).backgroundColor), "rgb(34, 34, 32)");
      await page.locator("[data-answer-input]").focus();
      await gauge(1, 4);
      const waiting = await grid();
      assert(waiting.mask.includes("/static/grid.svg"));
      assert.equal(waiting.size, "16px 16px");
      assert.equal(waiting.opacity, "0.1");
      assert.equal(waiting.animation, "none");
      assert.equal(await page.locator("body").evaluate(el => getComputedStyle(el).backgroundColor),
        colorScheme === "dark" ? "rgb(23, 23, 21)" : "rgb(247, 247, 245)");
      if (variant === "desktop-light") await screenshot("s06-desktop-study.png");
      const submission = "The next best option you give up by making a choice.";
      await page.locator("[data-answer-input]").fill(submission);
      const beforePrompt = await promptBox();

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
        document.querySelector("[data-check]").click();
        return initial;
      });
      assert.deepEqual(await page.evaluate(() => window.checkingBounds), [bounds]);
      const checking = await grid();
      assert.equal(checking.mask, waiting.mask);
      assert.equal(checking.animation, reducedMotion === "reduce" ? "none" : "dot-ripple");
      await page.locator("[data-review]").waitFor();
      await settle();
      assert.deepEqual(await grid(), waiting);
      const afterPrompt = await promptBox();
      assert.deepEqual(afterPrompt, beforePrompt, "grading keeps the prompt in the same box");
      assert.equal(await overflow(), 0);
      await gauge(1, 4);
      assert.equal(await page.locator("[data-verdict-label]").textContent(), "Understood");
      if (touch) assert(await page.locator("[data-review-path]").evaluate(path =>
        path.scrollWidth > path.clientWidth && getComputedStyle(path).textOverflow === "ellipsis"));
      assert.equal(await page.locator("[data-submitted]").textContent(), submission);
      assert.equal(await page.locator("[data-review]").getByText(submission, { exact: true }).count(), 1);
      assert.equal(await page.getByText("Full answer", { exact: true }).count(), 0);
      assert.equal(await page.locator("[data-review] [data-again], [data-review] #word-comparison").count(), 0);
      const contrast = await page.locator(".review-card").evaluate(card => {
        const color = value => value.match(/[\d.]+/g).map(Number);
        const luminance = rgb => rgb.slice(0, 3).map(v => {
          v /= 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const background = color(getComputedStyle(document.body).backgroundColor);
        const panel = color(getComputedStyle(card).backgroundColor);
        const surface = (panel[3] ?? 1);
        const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        const paper = luminance(panel.slice(0, 3).map((value, i) => value * surface + background[i] * (1 - surface)));
        const text = selector => luminance(color(getComputedStyle(card.querySelector(selector)).color));
        const primary = card.querySelector("[data-next]");
        return Math.min(...[".review-path", ".review-mark", ".compare-cell dt", ".compare-answer", ".why"].map(selector =>
          ratio(text(selector), paper)),
          ratio(text("[data-next]"), luminance(color(getComputedStyle(primary).backgroundColor))));
      });
      assert(contrast >= 4.5, `review text contrast ${contrast}:1`);
      const [learner, core] = await page.locator(".review-compare .compare-cell").evaluateAll(cells => cells.map(cell => {
        const box = cell.getBoundingClientRect(), style = getComputedStyle(cell);
        return { x: box.x, y: box.y, width: box.width, divider: [style.borderLeftWidth, style.borderTopWidth] };
      }));
      if (touch) {
        assert.equal(core.x, learner.x);
        assert(core.y > learner.y);
        assert.deepEqual(core.divider, ["0px", "1px"]);
      } else {
        assert.equal(core.y, learner.y);
        assert(Math.abs(core.width - learner.width) <= 1);
        assert.deepEqual(core.divider, ["1px", "0px"]);
      }
      assert.equal(await page.locator(".review-card + .studio-launch").count(), 1);
      const bridge = page.getByRole("button", { name: "Break into smaller steps", exact: true });
      assert.equal(await bridge.count(), 1);
      assert.equal(await bridge.evaluate(button => button.closest(".review-dock") !== null), true);
      await screenshot({
        "desktop-light": "s06-desktop-review.png", "mobile-light": "s06-mobile-review.png",
        "desktop-dark": "s06-desktop-dark.png",
      }[variant]);
      const whyButton = page.getByRole("button", { name: "Why?", exact: true });
      assert.equal(await whyButton.count(), 0, "Correct answers omit Why?");
      const details = page.locator("details.schedule-breakdown");
      assert.equal(await details.evaluate(el => el.open), false);
      assert.equal(await details.locator("[data-stability]").isVisible(), false);
      await details.locator("summary").click();
      assert.equal(await details.locator("[data-stability]").isVisible(), true);
      assert.equal(await details.locator("[data-trail-verdict]").count(), 5);
      await details.locator("summary").click();
      assert.equal(await overflow(), 0);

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
        const next = document.querySelector("[data-next]");
        next.focus({ preventScroll: true });
        const start = performance.now();
        next.click();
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
      assert.equal(await overflow(), 0);
      await page.locator("[data-answer-input]").fill("draft entered during confirmation");
      unlock();
      await page.waitForFunction(() => !document.querySelector("[data-unconfirmed-card]"));
      assert.equal(await page.locator("[data-answer-input]").inputValue(), "draft entered during confirmation");
      await page.reload();
      assert.equal(+(await page.locator("[data-answer-form] [name=item_id]").inputValue()), timing.item);
      assert.equal(await overflow(), 0);
      await gauge(2, 4);
      assert.deepEqual(errors, []);
      assert.deepEqual(await page.evaluate(() => window.scryCspViolations), []);
      runs.push({
        viewport: [width, height], colorScheme, reducedMotion, prefetchedNextMs: timing.elapsed,
        gradingPromptShiftPx: 0, savingShiftPx: 0, horizontalOverflowPx: 0, minimumSampledTextContrast: contrast, browserErrors: errors,
      });
      console.log(`Chrome ${browser.version()} (${headed ? "headed" : "headless"}) · ${width}×${height} ${colorScheme} · ${timing.elapsed.toFixed(2)} ms click-to-render · 0 px grading and saving shift · 0 px overflow · 0 browser errors`);
      await context.close();
    }
    if (output) fs.writeFileSync(path.join(output, "walkthrough-chrome.json"),
      JSON.stringify({ browser: `Chrome ${browser.version()}`, headed, runs }, null, 2) + "\n");
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});

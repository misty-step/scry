const assert = require("node:assert/strict");
const assertStudyProgress = require("./study-progress.cjs");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

const base = process.argv[2];
const headed = process.env.SCRY_CHROME_HEADED === "1";
const output = process.env.SCRY_WALKTHROUGH_SCREENSHOTS;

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
      // Hold a request until the pending state has been measured, even when
      // a slow or busy machine needs several frames to finish the checks.
      const pauseRequest = async endpoint => {
        let release;
        const pending = new Promise(resolve => { release = resolve; });
        await page.route("**/study/" + endpoint, async route => {
          await pending;
          await route.continue();
        });
        return release;
      };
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
        await assertStudyProgress(page, position, total);
        const box = await progress.locator("summary").boundingBox();
        assert(Math.min(box.width, box.height) >= 44);
        const tucked = await page.locator("[data-review-more]:not([open])").count();
        assert.equal(await page.locator(".shortcuts-trigger").isVisible(), !touch && !tucked);
        assert(await progress.evaluate(el => el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right));
      };
      const paper = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      await goto("/signin");
      await page.locator("#email").fill(`walkthrough-${variant}@example.com`);
      await page.locator("#password").fill("correct horse");
      await Promise.all([page.waitForURL(url => url.pathname !== "/signin"), page.locator("main form button").click()]);
      await goto("/settings");
      assert.equal(await page.locator('nav[aria-label="Settings sections"] a[href="/billing"]').count(), 1);
      assert.equal(await page.locator('footer a[href="/billing"]').count(), 0);
      assert.equal(await overflow(), 0);

      const grade = await pauseRequest("answer");
      const fetched = page.waitForResponse(res => new URL(res.url()).pathname === "/study/prefetch");
      await goto("/study");
      const previews = await (await fetched).json();
      assert.equal(previews.length, 3);
      const microphone = page.getByRole("button", { name: "Speak answer", exact: true });
      await microphone.waitFor();
      await settle();
      const mic = await microphone.boundingBox();
      const field = await page.locator("[data-answer-input]").boundingBox();
      assert(Math.min(mic.width, mic.height) >= 44);
      const top = mic.y - field.y, right = field.x + field.width - mic.x - mic.width;
      assert(Math.abs(top - (field.height - mic.height) / 2) <= 1, "Center the mic on the first line");
      assert(Math.abs(top - right) <= 1, "Keep the mic inset even");
      assert.equal(await microphone.getAttribute("type"), "button");
      assert.equal(await page.locator("[data-voice-state]").count(), 0);
      assert.equal(await page.locator("footer a[href='/billing']").count(), 0);
      assert.equal(await page.locator("[data-asking]").count(), 1);
      assert.equal(await overflow(), 0);
      await settle();
      // [DAILY-1, DAILY-4] The 15 December ruling supersedes the two-tab layout.
      const nav = page.getByRole("navigation", { name: "Main", exact: true });
      const destinations = nav.getByRole("link");
      assert.deepEqual(await destinations.evaluateAll(links => links.map(link => link.getAttribute("aria-label"))),
        ["Study", "Topics", "Create"]);
      assert.equal(await destinations.last().getAttribute("href"), "/learn");
      const footer = page.getByRole("navigation", { name: "Footer", exact: true });
      assert.deepEqual(await footer.getByRole("link").allInnerTexts(), ["Starter sets", "Settings"]);
      assert.equal(await page.locator(".foot-app .mb-credit a").getAttribute("href"), "https://mistystep.io/");
      for (const link of await destinations.all()) {
        assert.equal(await link.locator("svg[aria-hidden=true]").count(), 1);
        assert.equal(await link.locator(".nav-word").innerText(), await link.getAttribute("aria-label"));
        const box = await link.boundingBox();
        assert(Math.min(box.width, box.height) >= 44);
      }
      const mainNavBox = await nav.boundingBox();
      if (!touch) assert(Math.abs(mainNavBox.x + mainNavBox.width / 2 -
        await page.evaluate(() => document.body.clientWidth / 2)) < 1);
      const active = nav.locator('[aria-current="page"]');
      assert.equal(await active.getAttribute("aria-label"), "Study");
      const expectPill = async (control, navigation = false) => {
        const [fg, bg, radius] = await control.evaluate(el => {
          const style = getComputedStyle(el);
          return [style.color, style.backgroundColor, parseFloat(style.borderTopLeftRadius)];
        });
        const dark = colorScheme === "dark";
        if (navigation) {
          assert.equal(fg, dark ? "rgb(14, 17, 21)" : "rgb(236, 231, 219)");
          const blues = await control.evaluate(el => {
            const swatch = el.appendChild(document.createElement("span"));
            try {
              return ["--plate", "--cobalt"].map(token => {
                swatch.style.color = "var(" + token + ")";
                return getComputedStyle(swatch).color;
              });
            } finally { swatch.remove(); }
          });
          assert(blues.includes(bg), "The active destination uses the theme’s cobalt ink");
        } else {
          assert.equal(fg, dark ? "rgb(14, 17, 21)" : "rgb(243, 239, 229)");
          assert.equal(bg, dark ? "rgb(236, 232, 222)" : "rgb(27, 26, 22)");
        }
        assert(radius >= 22);
      };
      await expectPill(active, true);
      await expectPill(page.locator("[data-check]"));
      const phase = page.locator(".study-phase summary");
      const label = page.locator("[data-card-state]");
      if (touch) await phase.tap(); else await phase.hover();
      await label.waitFor();
      assert.equal(await label.innerText(), await phase.getAttribute("aria-label"));
      if (touch) await page.locator("#prompt").tap(); else await page.mouse.move(0, 200);
      await label.waitFor({ state: "hidden" });
      await page.locator("[data-session-gauge] summary").focus();
      await page.keyboard.press("Shift+Tab");
      await label.waitFor();
      await page.keyboard.press("Escape");
      await label.waitFor({ state: "hidden" });
      assert(await phase.evaluate(el => document.activeElement === el));
      await page.locator("[data-answer-input]").focus();
      await gauge(1, 4);
      const waiting = await paper();
      assert.equal(waiting, colorScheme === "dark" ? "rgb(14, 17, 21)" : "rgb(236, 231, 219)");
      if (variant === "desktop-light") await screenshot("s06-desktop-study.png");
      const submission = "The next best option you give up by making a choice.";
      await page.locator("[data-answer-input]").fill(submission);
      const beforePrompt = await promptBox();

      // Keep the response in flight past the live label and sample all action
      // bounds from the submit event through the checking status update.
      const actionTops = () => page.locator(".answer-actions button, [data-card-tools] > summary")
        .evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().top));
      const bounds = await actionTops();
      await page.locator("[data-check]").evaluate(button => button.click());
      const wave = page.locator("[data-status] .think-wave");
      await wave.waitFor({ timeout: 2500 });
      assert.deepEqual(await actionTops(), bounds);
      assert.equal(await page.locator("[data-check]").getAttribute("aria-busy"), "true");
      assert.equal(await wave.locator("i").count(), 12);
      assert.match(await wave.locator("i").first().evaluate(el => getComputedStyle(el).maskImage), /\/static\/dither\.svg/);
      assert.equal(await wave.locator("i").first().evaluate(el => getComputedStyle(el).animationName),
        reducedMotion === "reduce" ? "none" : "think-wave");
      assert.equal(await paper(), waiting);
      grade();
      await page.locator("[data-review]").waitFor();
      await settle();
      assert.equal(await wave.count(), 0);
      assert.equal(await paper(), waiting);
      const afterPrompt = await promptBox();
      assert.deepEqual(afterPrompt, beforePrompt, "grading keeps the prompt in the same box");
      assert.equal(await overflow(), 0);
      await gauge(1, 4);
      assert.equal(await page.locator("[data-verdict-label]").textContent(), "Correct");
      if (touch) assert(await page.locator("[data-review-path]").evaluate(path =>
        path.scrollWidth <= path.clientWidth && path.clientHeight <= 2 * parseFloat(getComputedStyle(path).lineHeight) + 1));
      const more = page.locator("[data-review-more] > summary");
      assert(await more.locator("[data-verdict-label]").isVisible());
      assert.equal(await page.locator("[data-review-more]").evaluate(el => el.open), false);
      const nextBox = await page.locator("[data-next]").boundingBox();
      await expectPill(page.locator("[data-next]"));
      const verdictBox = await more.boundingBox();
      assert(nextBox && nextBox.y + nextBox.height <= height);
      assert(verdictBox.width >= 44 && verdictBox.height >= 44);
      assert(verdictBox.x + verdictBox.width <= nextBox.x);
      assert(Math.abs(verdictBox.y - nextBox.y) <= 1, "Keep verdict and next action on one row");
      for (const selector of ["[data-core-answer]", "[data-submitted]", "[data-learn-concept]",
        "[data-build-bridges]", "[data-next-rel]", "[data-card-tools] > summary"]) {
        assert.equal(await page.locator(selector).isVisible(), false, selector + " distracted from a correct reply");
      }
      assert.doesNotMatch(await page.locator("[data-review]").innerText(), /Try a smaller step first/);
      await screenshot(variant + "-correct.png");
      if (touch) await more.tap(); else await more.press("Space");
      assert.equal(await page.locator("[data-review-more]").evaluate(el => el.open), true);
      assert.equal(await page.locator(".shortcuts-trigger").isVisible(), !touch);
      assert(await page.locator("[data-submitted]").isVisible());
      assert.equal(await page.locator("[data-submitted]").textContent(), submission);
      assert.equal(await page.locator("[data-review]").getByText(submission, { exact: true }).count(), 1);
      assert.equal(await page.getByText("Full answer", { exact: true }).count(), 0);
      assert.equal(await page.locator("[data-review] [data-again], [data-review] #word-comparison").count(), 0);
      const contrast = await page.locator(".review-card").evaluate(card => {
        // Ask Chrome to composite color-mix() and translucent ink in sRGB.
        // Its computed color(srgb ...) channels use 0..1, unlike rgb(...).
        const swatch = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
        const luminance = rgb => rgb.slice(0, 3).map(v => {
          v /= 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
        const paint = value => {
          swatch.fillStyle = value;
          swatch.fillRect(0, 0, 1, 1);
          return luminance([...swatch.getImageData(0, 0, 1, 1).data]);
        };
        const elements = [...card.querySelectorAll(".review-path, .review-mark, .compare-cell dt, .compare-answer, .why, [data-next]"),
          document.querySelector('.top-app .nav [aria-current="page"]')];
        return Math.min(...Array.from(elements, el => {
          paint(getComputedStyle(document.body).backgroundColor);
          paint(getComputedStyle(card).backgroundColor);
          const paper = paint(getComputedStyle(el).backgroundColor);
          const ink = paint(getComputedStyle(el).color);
          return (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05);
        }));
      });
      assert(contrast >= 4.5, `review and navigation text contrast ${contrast}:1`);
      const [core, learner] = await page.locator(".review-compare .compare-cell").evaluateAll(cells => cells.map(cell => {
        const box = cell.getBoundingClientRect(), style = getComputedStyle(cell);
        return { x: box.x, y: box.y, width: box.width, divider: [style.borderLeftWidth, style.borderTopWidth] };
      }));
      assert.deepEqual(await page.locator(".review-compare dt").allTextContents(), ["Correct answer", "Your answer"]);
      assert.equal(core.x, learner.x);
      assert.equal(core.width, learner.width);
      assert(learner.y > core.y);
      assert.deepEqual(learner.divider, ["0px", "1px"]);
      assert(await page.locator(".review-dock [data-learn-concept]").isVisible());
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

      const finishSave = await pauseRequest("edit");
      await page.locator("[data-card-tools] > summary").click();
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
      assert.equal(await save.getAttribute("aria-busy"), "true");
      assert.equal(await paper(), waiting);
      finishSave();
      await page.locator("[data-edit-status]").waitFor();

      // A prepared card must reach the DOM before the Next request is even
      // allowed to reach the server.
      const unlock = await pauseRequest("next");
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

const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
    args: ["--no-sandbox"],
  });
  const base = process.argv[2];
  try {
    for (const [device, width, height] of [["desktop", 1440, 900], ["mobile", 390, 844]]) {
      const touch = device === "mobile";
      const context = await browser.newContext({
        viewport: { width, height }, isMobile: touch, hasTouch: touch,
        reducedMotion: touch ? "reduce" : "no-preference",
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
      await page.addInitScript(() => {
        const original = CanvasRenderingContext2D.prototype.fillText;
        window.captureWords = new Map();
        CanvasRenderingContext2D.prototype.fillText = function (word, ...args) {
          if (!window.captureWords.has(this.canvas)) window.captureWords.set(this.canvas, []);
          window.captureWords.get(this.canvas).push(word);
          original.call(this, word, ...args);
        };
      });
      const noOverflow = () => page.evaluate(() => Math.max(
        document.documentElement.scrollWidth - innerWidth,
        document.body.scrollWidth - document.body.clientWidth,
      ));
      const click = locator => touch ? locator.tap() : locator.click();
      const feedback = page.getByRole("button", { name: "Feedback", exact: true });
      const feedbackSheet = page.locator("#feedback-sheet");
      const dockClear = async selector => {
        await page.waitForFunction(selector => {
          const fixed = document.querySelector("[data-feedback-open]").getBoundingClientRect();
          const dock = document.querySelector(selector).getBoundingClientRect();
          return fixed.bottom <= dock.top || fixed.top >= dock.bottom ||
            fixed.right <= dock.left || fixed.left >= dock.right;
        }, selector);
      };

      await page.goto(base + "/signin");
      await page.locator("#email").fill(`tutor-${device}@example.com`);
      await page.locator("#password").fill("correct horse");
      await Promise.all([
        page.waitForURL(url => url.pathname === "/study"),
        click(page.getByRole("button", { name: "Sign in", exact: true })),
      ]);
      await page.goto(base + "/library");
      const footer = page.locator(".foot-app");
      assert.deepEqual(await footer.getByRole("heading").allTextContents(), ["Study", "Library", "Account", "Colophon"]);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await footer.getByRole("button", { name: "Sign out" }).click({ trial: true });
      await feedback.click({ trial: true });
      assert.equal(await noOverflow(), 0);
      const scroll = await page.evaluate(() => {
        const main = document.querySelector("main");
        const fixture = document.createElement("section");
        fixture.innerHTML = '<p>OFFSCREENMARKER</p><div></div>' +
          '<p>VISIBLEMARKER</p><p data-capture-private>PRIVATEMARKER</p>' +
          '<div></div>';
        fixture.children[1].style.height = "120vh";
        fixture.children[4].style.height = "180vh";
        main.prepend(fixture);
        window.scrollTo(0, window.scrollY + fixture.children[2].getBoundingClientRect().top - 100);
        return window.scrollY;
      });
      assert(scroll > 500);
      assert.equal(await noOverflow(), 0);
      assert.equal(await feedback.evaluate(el => getComputedStyle(el).position), "fixed");
      await click(feedback);
      await feedbackSheet.waitFor();
      assert.equal(await page.evaluate(() => scrollY), scroll);
      const capture = await page.evaluate(() => Array.from(captureWords, ([canvas, words]) => ({
        width: canvas.width, height: canvas.height,
        visible: words.includes("VISIBLEMARKER"), offscreen: words.includes("OFFSCREENMARKER"),
        private: words.includes("PRIVATEMARKER"),
      })).filter(shot => shot.visible));
      assert.deepEqual(capture.map(shot => [shot.offscreen, shot.private]), [[false, false], [true, false]]);
      const scale = Math.min(1, 960 / Math.max(width, height));
      assert.deepEqual([capture[0].width, capture[0].height], [Math.floor(width * scale), Math.floor(height * scale)]);
      const preview = feedbackSheet.locator("img");
      const viewportPNG = await preview.getAttribute("src");
      assert(viewportPNG?.startsWith("data:image/png;base64,"));
      await click(feedbackSheet.getByText("Capture full page"));
      const fullPNG = await preview.getAttribute("src");
      assert(fullPNG?.startsWith("data:image/png;base64,") && fullPNG !== viewportPNG);
      await feedbackSheet.locator("textarea").fill("Viewport feedback smoke test");
      const [submission] = await Promise.all([
        page.waitForResponse(response => response.url().endsWith("/settings/feedback") && response.status() === 201),
        click(feedbackSheet.getByRole("button", { name: "Send feedback" })),
      ]);
      assert.equal(submission.request().postDataJSON().screenshot_png, fullPNG.split(",")[1]);
      assert.equal(submission.request().postDataJSON().path, "/library");
      await feedbackSheet.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => scrollY), scroll);

      await page.goto(base + "/study");
      await dockClear(".answer-actions");
      await page.locator("#answer").fill("idk");
      const check = page.getByRole("button", { name: "Check", exact: true });
      const before = await check.boundingBox();
      let releaseGrade;
      const gradeGate = new Promise(resolve => { releaseGrade = resolve; });
      await page.route("**/study/answer", async route => {
        await gradeGate;
        await route.continue();
      }, { times: 1 });
      await click(check);
      try {
        const status = page.locator("#status");
        await status.getByText("Reviewing your answer…").waitFor();
        assert.equal(await status.getAttribute("aria-live"), "polite");
        assert.deepEqual(await check.boundingBox(), before);
        assert.equal(await page.locator(".grading-mark").evaluate(
          el => getComputedStyle(el).animationName), touch ? "none" : "grading-pulse");
        await status.getByText("Taking a little longer…").waitFor();
        assert.deepEqual(await check.boundingBox(), before);
        assert.equal(await noOverflow(), 0);
      } finally {
        releaseGrade();
      }
      const launch = page.locator("[data-learn-concept]");
      await launch.waitFor();
      const review = page.locator("[data-review]");
      await page.waitForFunction(() => window.scrollY === 0);
      for (const selector of ["[data-learn-concept]", "[data-edit-toggle]", "[data-snooze]", "[data-delete]", "[data-copy-id]"]) {
        const rect = await review.locator(selector).evaluate(el => el.getBoundingClientRect().toJSON());
        assert(rect.top >= 0 && rect.bottom <= height, `${device} ${selector} ends at ${rect.bottom} (fold ${height})`);
      }
      await review.locator(".review-dock").scrollIntoViewIfNeeded();
      await dockClear(".review-dock");
      assert.equal(await noOverflow(), 0);
      const url = page.url();
      const card = await page.locator("[data-feedback-card]").getAttribute("data-feedback-card");
      const drawer = page.getByRole("dialog", { name: "Concept tutor" });
      const open = async () => {
        await click(launch);
        await drawer.getByRole("heading", { name: "Anders Ericsson’s deliberate practice", exact: true }).waitFor();
        assert.equal(page.url(), url);
        assert.equal(await noOverflow(), 0);
        assert.doesNotMatch(await drawer.innerText(), /Card explorer|Add study materials|Further study|Knowledge neighborhood|Builds on this|\d+ cards · \d+ reviews/i);
        assert.equal(await drawer.locator("img").count(), 0);
        assert.doesNotMatch(await drawer.innerText(), /reverses cause and effect|test fixture:|dunlosky|retrieval practice|interleaving/i);
        assert.equal(await drawer.locator("details").count(), 0);
        assert(await drawer.getByText("Isolate the hard part", { exact: true }).isVisible());
        assert(await drawer.getByText("Use feedback and repeat", { exact: true }).isVisible());
        assert(await drawer.getByText(/You skipped this one/).isVisible());
        const links = await drawer.locator(".tutor-resources a").evaluateAll(anchors => anchors.map(a => [a.target, a.rel]));
        assert.equal(links.length, 3);
        assert.equal(await drawer.locator('.tutor-resources a[href*="0033-295X"]').count(), 1);
        for (const link of links) assert.deepEqual(link, ["_blank", "noopener noreferrer"]);
      };
      // Hold the response briefly so the loading state and reduced motion are testable.
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      await page.route(/\/concepts\/\d+\/tutor\?/, async route => {
        await gate;
        await route.continue();
      }, { times: 1 });
      await launch.scrollIntoViewIfNeeded();
      const reviewScroll = await page.evaluate(() => scrollY);
      const opening = open();
      try {
        await drawer.getByRole("status").waitFor();
        assert.equal(await drawer.locator(".tutor-skeleton span").first().evaluate(
          el => getComputedStyle(el, "::after").animationName), touch ? "none" : "slide");
      } finally {
        release();
      }
      await opening;
      await page.keyboard.press("Escape");
      await drawer.waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.activeElement.matches("[data-learn-concept]"));
      assert.equal(await page.evaluate(() => scrollY), reviewScroll);
      await open();
      await click(drawer.getByRole("button", { name: "Close", exact: true }));
      await drawer.waitFor({ state: "hidden" });
      await open();
      await page.mouse.click(4, height / 2);
      await drawer.waitFor({ state: "hidden" });
      assert.equal(await page.locator("[data-feedback-card]").getAttribute("data-feedback-card"), card);
      assert.equal(await review.locator("[data-submitted]").textContent(), "idk");

      await page.goto(new URL(await launch.getAttribute("href"), base).href);
      const direct = page.locator("[data-tutor-page]");
      await direct.getByRole("heading", { name: "Anders Ericsson’s deliberate practice", exact: true }).waitFor();
      assert.doesNotMatch(await direct.innerText(), /Card explorer|Add study materials|Knowledge neighborhood/);
      assert.equal(await noOverflow(), 0);
      assert.deepEqual(errors, []);
      console.log(`${width}×${height}: zero horizontal overflow and browser errors; checking, above-fold actions, footer, feedback and tutor passed`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

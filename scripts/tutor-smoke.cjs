const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");

(async () => {
  const output = process.env.SCRY_TUTOR_SCREENSHOTS;
  if (output) fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
    headless: process.env.SCRY_CHROME_HEADED !== "1",
    args: ["--no-sandbox"],
  });
  const base = process.argv[2];
  try {
    for (const [device, width, height] of [["mobile", 390, 844], ["desktop", 1440, 900]]) for (const colorScheme of ["light", "dark"]) {
      const touch = device === "mobile";
      const context = await browser.newContext({
        viewport: { width, height }, colorScheme, isMobile: touch, hasTouch: touch,
        reducedMotion: touch ? "reduce" : "no-preference",
      });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(page.url() + " " + error.message));
      page.on("response", response => {
        if (response.status() >= 400) errors.push(response.status() + " " + response.url());
      });
      page.on("console", msg => { if (msg.type() === "error") errors.push(page.url() + " " + msg.text()); });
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
      const settle = () => page.waitForFunction(() => document.readyState === "complete" && !document.documentElement.matches(":active-view-transition"));
      const click = async locator => {
        await settle();
        return touch ? locator.tap() : locator.click();
      };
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
      await settle();
      await page.locator("#email").fill(`tutor-${device}-${colorScheme}@example.com`);
      await page.locator("#password").fill("correct horse");
      await Promise.all([
        page.waitForURL(url => url.pathname === "/study"),
        click(page.getByRole("button", { name: "Sign in", exact: true })),
      ]);
      await settle();
      await page.goto(base + "/library");
      const footer = page.locator(".foot-app");
      assert(await footer.getByRole("link", { name: "Settings" }).isVisible());
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await footer.getByRole("button", { name: "Sign out" }).click({ trial: true });
      await feedback.click({ trial: true });
      assert.equal(await noOverflow(), 0);
      // Phone Topics anchors Feedback in the masthead. Use Settings to exercise
      // the fixed trigger and the scrolled viewport capture on both devices.
      await click(footer.getByRole("link", { name: "Settings" }));
      await settle();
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
      const [vw, vh] = await page.evaluate(() => [visualViewport.width, visualViewport.height]);
      await click(feedback);
      await feedbackSheet.waitFor();
      assert.equal(await page.evaluate(() => scrollY), scroll);
      const capture = await page.evaluate(() => Array.from(captureWords, ([canvas, words]) => ({
        width: canvas.width, height: canvas.height,
        visible: words.includes("VISIBLEMARKER"), offscreen: words.includes("OFFSCREENMARKER"),
        private: words.includes("PRIVATEMARKER"),
      })).filter(shot => shot.visible));
      assert.deepEqual(capture.map(shot => [shot.offscreen, shot.private]), [[false, false], [true, false]]);
      const scale = Math.min(1, 960 / Math.max(vw, vh));
      assert.deepEqual([capture[0].width, capture[0].height], [Math.floor(vw * scale), Math.floor(vh * scale)]);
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
      assert.equal(submission.request().postDataJSON().path, "/settings");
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
        await status.locator(".think-wave").waitFor();
        assert.equal(await status.getAttribute("aria-live"), "polite");
        assert.deepEqual(await check.boundingBox(), before);
        assert.equal(await page.locator(".think-wave i").first().evaluate(
          el => getComputedStyle(el).animationName), touch ? "none" : "think-wave");
        assert.deepEqual(await check.boundingBox(), before);
        assert.equal(await noOverflow(), 0);
      } finally {
        releaseGrade();
      }
      const launch = page.locator("[data-learn-concept]");
      const review = page.locator("[data-review]");
      await review.waitFor();
      await settle();
      await page.waitForFunction(() => window.scrollY === 0);
      assert.equal(await launch.isVisible(), false);
      assert(await review.locator("[data-verdict-label]").isVisible());
      for (const selector of ["[data-review-more] > summary", "[data-next]"]) {
        const rect = await review.locator(selector).evaluate(el => el.getBoundingClientRect().toJSON());
        assert(rect.top >= 0 && rect.bottom <= height, `${device} ${selector} ends at ${rect.bottom} (fold ${height})`);
      }
      await dockClear(".review-dock");
      await click(review.locator("[data-review-more] > summary"));
      await launch.waitFor();
      assert(await review.locator("[data-card-tools] > summary").isVisible());
      await launch.scrollIntoViewIfNeeded();
      await dockClear("[data-learn-concept]");
      assert.equal(await noOverflow(), 0);
      const url = new URL(await launch.getAttribute("href"), base).href;
      const card = await page.locator("[data-feedback-card]").getAttribute("data-feedback-card");
      const lesson = page.locator("[data-tutor-page]");
      const checkLesson = async () => {
        await lesson.getByRole("heading", { name: "Anders Ericsson’s deliberate practice", exact: true }).waitFor();
        assert.equal(page.url(), url);
        await dockClear("[data-tutor-page]");
        assert.equal(await page.locator("nav [aria-current=page]").getAttribute("aria-label"), "Study");
        assert.equal(await noOverflow(), 0);
        assert.equal(await page.locator("#concept-tutor, [data-review]").count(), 0);
        assert.doesNotMatch(await lesson.innerText(), /Card explorer|Add study materials|Knowledge neighborhood|reverses cause and effect|test fixture:|dunlosky|retrieval practice|interleaving/i);
        assert(await lesson.getByText("Isolate the hard part", { exact: true }).isVisible());
        assert(await lesson.getByText("Use feedback and repeat", { exact: true }).isVisible());
        assert(await lesson.getByText(/You skipped this one/).isVisible());
        assert.equal(await lesson.locator("details[open]").count(), 0);
        assert.equal(await lesson.locator(".tutor-action button").count(), 1);
        await lesson.getByRole("link", { name: "Quick check" }).waitFor();
      };
      const checkReturn = async () => {
        await review.waitFor();
        await settle();
        assert(await review.locator("[data-review-more][open]").isVisible());
        assert(await launch.evaluate(link => link === document.activeElement));
        assert.equal(await page.locator("[data-feedback-card]").getAttribute("data-feedback-card"), card);
        assert.equal(await review.locator("[data-submitted]").textContent(), "idk");
      };

      // Hold the real navigation until the learner can see its loading state.
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      await context.route("**/concepts/**", async route => {
        await gate;
        await route.continue();
      }, { times: 1 });
      // Observe in the original document. Playwright locators wait for the
      // new document and cannot see the old one during navigation.
      const loading = launch.evaluate(link => new Promise(resolve => {
        const before = [link.offsetWidth, link.offsetHeight];
        const observer = new MutationObserver(() => {
          const status = link.querySelector('[role="status"]');
          if (!status) return;
          observer.disconnect();
          const box = status.getBoundingClientRect(), bounds = link.getBoundingClientRect();
          resolve([status.innerText.trim(), box.height > 0 && box.left >= bounds.left &&
            box.top >= bounds.top && box.bottom <= bounds.bottom && box.right <= bounds.right &&
            link.offsetWidth === before[0] && link.offsetHeight === before[1],
            getComputedStyle(status.querySelector("span"), "::after").animationName]);
        });
        observer.observe(link, { childList: true });
        setTimeout(() => resolve([]), 5000);
      }));
      const opening = click(launch);
      try {
        assert.deepEqual(await loading, ["Preparing…", true, touch ? "none" : "slide"]);
      } finally {
        release();
      }
      await opening;
      await checkLesson();
      await settle();
      if (output) await page.screenshot({path: path.join(output, device + "-" + colorScheme + ".png"), fullPage: true});
      const simpler = lesson.locator("#simpler");
      await click(simpler.locator("summary"));
      await simpler.getByText(/Pick one thing/).waitFor();
      assert.equal(await noOverflow(), 0);
      assert.equal(page.url(), url);
      await click(simpler.locator("summary"));
      assert.equal(await simpler.locator("p").isVisible(), false);
      await page.keyboard.press("Escape");
      await checkReturn();
      await click(launch);
      await checkLesson();
      await settle();
      await page.goBack();
      await checkReturn();
      await click(launch);
      await checkLesson();
      await click(lesson.getByText("Why it matters", { exact: true }));
      await click(lesson.locator("[data-lesson-sources] summary"));
      assert.equal(await lesson.locator("details[open]").count(), 2);
      const links = await lesson.locator(".tutor-resources a").evaluateAll(anchors => anchors.map(a => [a.target, a.rel]));
      assert.equal(links.length, 3);
      assert.equal(await lesson.locator('.tutor-resources a[href*="0033-295X"]').count(), 1);
      for (const link of links) assert.deepEqual(link, ["_blank", "noopener noreferrer"]);
      const save = lesson.locator("[data-save-source]").first();
      await click(save.getByRole("button"));
      await save.getByText("Saved to concept").waitFor();
      assert.equal(await noOverflow(), 0);
      if (output) await page.screenshot({path: path.join(output, device + "-" + colorScheme + "-sources.png"), fullPage: true});
      const [topics] = await Promise.all([
        context.waitForEvent("page"),
        click(lesson.getByRole("link", { name: "Add source" })),
      ]);
      await topics.locator("#material-title").waitFor();
      await topics.close();
      await page.bringToFront();
      await click(lesson.locator(".tutor-return"));
      await checkReturn();
      await click(launch);
      await checkLesson();
      await click(lesson.locator("[data-lesson-sources] summary"));
      await lesson.getByText("Saved to concept").waitFor();
      await click(lesson.getByText("Question", { exact: true }));
      await click(lesson.getByRole("button", { name: "Try again" }));
      await page.locator("[data-learn-input]").waitFor();
      assert.equal(await noOverflow(), 0);
      await settle();
      // A bookmarked concept starts a fresh visit with no study origin.
      const direct = await context.newPage();
      direct.on("pageerror", error => errors.push(error.message));
      direct.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
      await direct.goto(url.split("?")[0]);
      const standalone = direct.locator("[data-tutor-page]");
      await standalone.getByRole("button", { name: "Practice concept" }).waitFor();
      assert.equal(await standalone.locator(".tutor-return").innerText(), "Back to Topics");
      await standalone.locator(".tutor-return").click();
      await direct.waitForURL(base + "/library");
      assert.deepEqual(errors, []);
      console.log(`${width}×${height} ${colorScheme}: zero horizontal overflow and browser errors; checking, above-fold actions, footer, feedback and tutor passed`);
      await context.close();
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

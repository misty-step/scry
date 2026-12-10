const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const path = require("node:path");
const { chromium } = require("playwright-core");

const base = process.argv[2];
const visits = JSON.parse(process.argv[3] || "{}");
const evokeOutput = process.env.EVOKE_OUT;
const output = process.env.SCRY_STUDIO_SCREENSHOTS || evokeOutput;
const proofPath = process.env.SCRY_STUDIO_PROOF || (output && path.join(output, "chrome.json"));
const headed = process.env.SCRY_CHROME_HEADED === "1";

(async () => {
  for (const dir of new Set([output, evokeOutput])) if (dir) fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
    headless: !headed,
    args: ["--no-sandbox"],
  });
  const proof = { browser: `Chrome ${browser.version()}`, headed, runs: [] };
  try {
    for (const [device, width, height, touch] of [
      ["desktop", 1440, 900, false],
      ["mobile", 390, 844, true],
    ]) {
      for (const colorScheme of ["light", "dark"]) {
        const name = `${device}-${colorScheme}`;
        const context = await browser.newContext({
          viewport: { width, height }, colorScheme, isMobile: touch, hasTouch: touch,
          reducedMotion: touch ? "reduce" : "no-preference",
        });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(`page error at ${new URL(page.url()).pathname}: ${error.stack || error.message}`));
        page.on("console", msg => { if (msg.type() === "error") errors.push(`console error at ${new URL(page.url()).pathname}: ${msg.text()}`); });
        page.on("response", res => { if (res.status() >= 400) errors.push(`${res.status()} ${res.url()}`); });

        const settle = () => page.waitForFunction(() =>
          document.readyState === "complete" &&
          !document.documentElement.matches(":active-view-transition") &&
          !document.querySelector("[data-unconfirmed-card]"));
        const image = page.locator(".studio-plate img");
        const verifyPlate = async plate => {
          assert(await image.isVisible());
          const { naturalWidth, naturalHeight, loading, decoding, src, width, height } = await image.evaluate(async img => {
            await img.decode();
            return {
              naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight,
              loading: img.loading, decoding: img.decoding, src: new URL(img.src).pathname,
              width: img.width, height: img.height,
            };
          });
          assert.deepEqual([naturalWidth, naturalHeight, loading, decoding], [960, 720, "eager", "async"]);
          assert.equal(src, `/static/studio-${plate}.webp`);
          assert(Math.abs(width * 3 / 4 - height) <= 1);
          assert.equal(await image.locator("..").evaluate(figure =>
            getComputedStyle(figure).borderRadius), "12px");
        };
        const verifyViewport = async () => {
          await settle();
          assert.deepEqual(await page.evaluate(() => ({
            width: innerWidth, height: innerHeight,
            overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - document.body.clientWidth),
          })), { width, height, overflow: 0 });
        };
        const activate = async locator => {
          await settle();
          return touch ? locator.tap() : locator.click();
        };
        const grid = () => page.locator("main").evaluate(main => {
          const texture = getComputedStyle(main, "::before");
          return [texture.maskImage, texture.maskSize, texture.opacity];
        });
        const recall = page.locator("[data-session]");
        const review = page.locator("[data-review]");
        const learn = page.getByRole("link", { name: "Learn this concept →" });
        const back = page.getByRole("link", { name: "← Review", exact: true });
        const practice = page.getByRole("button", { name: "Practice concept" });
        const reviewProgress = async () => ({
          session: await recall.getAttribute("data-study-id"),
          card: await recall.getAttribute("data-feedback-card"),
          review: await page.locator('[name="review_id"]').first().inputValue(),
          position: await page.locator("[data-session-count]").textContent(),
        });

        await page.goto(base + "/signin");
        await verifyViewport();
        if (output) await page.screenshot({path: path.join(output, `signin-${name}.png`)});
        await page.locator("#email").fill(`studio-${name}@example.com`);
        await page.locator("#password").fill("correct horse");
        await Promise.all([
          page.waitForURL(url => url.pathname === "/study"),
          activate(page.getByRole("button", { name: "Sign in", exact: true })),
        ]);
        const recallForm = page.locator("[data-answer-form]");
        await recallForm.waitFor();
        const texture = await grid();
        assert.match(texture[0], /\/static\/grid\.svg/);
        await verifyViewport();
        assert.equal(await learn.count(), 0);
        // Prose now offers Teach me, not a second Reveal affordance.
        // Set up the revealed review through its still-supported POST so
        // this Studio test keeps covering the same review round trip.
        assert.equal(await recallForm.locator("[data-teach]").count(), 1);
        assert.equal(await recallForm.locator("[data-reveal]").count(), 0);
        const revealed = await context.request.post(base + "/study/answer", { form: {
          csrf: await recallForm.locator("[name=csrf]").inputValue(),
          item_id: await recallForm.locator("[name=item_id]").inputValue(),
          reveal: "1",
        } });
        assert.ok(revealed.ok());
        await page.goto(revealed.url());
        await review.waitFor();
        assert.equal(await review.locator("[data-again], #word-comparison").count(), 0);
        assert.equal(await review.getByRole("button", { name: /^(again|hard|good|easy|knew it|missed it)$/i }).count(), 0);
        const original = await reviewProgress();
        assert.equal(original.position.trim(), "Card 1 of 2");
        assert.equal(await review.locator("[data-verdict-label]").textContent(), "Revealed");
        assert.equal(await review.locator("[data-skipped]").textContent(), "No answer given.");
        const launch = review.locator(".review-card + .studio-launch");
        assert.equal(await launch.getAttribute("aria-describedby"), "studio-launch-description");
        assert.match(await launch.textContent(), /Elaborative Interrogation/);
        assert.equal(await launch.locator(".studio-launch-icon svg, .signal-pip").count(), 2);
        await activate(review.getByRole("button", { name: "Why?", exact: true }));
        await review.locator("[data-explanation]").filter({ hasText: /elaborative|ask|connect|recall/i }).waitFor();
        await activate(review.getByRole("button", { name: "Why?", exact: true }));
        assert.deepEqual(await grid(), texture);
        await verifyViewport();

        const visitStudio = async () => {
          const legacy = new URL(await learn.getAttribute("href"), base);
          legacy.pathname += "/studio";
          await page.goto(legacy.href);
          await page.getByRole("heading", { name: "Elaborative Interrogation" }).waitFor();
        };
        await visitStudio();
        assert.equal(await page.locator(".studio-head h1").textContent(), "Elaborative Interrogation");
        assert.equal(await page.getByText("Concept Learning Studio", {exact: true}).count(), 0);
        await verifyPlate("learning-science");
        assert.deepEqual(await grid(), texture);
        assert.match(await page.locator(".studio-intuition").textContent(), /ask yourself why it is true/i);
        assert.match(await page.locator("#studio-why").textContent(), /another way to recall/i);
        assert.match(await page.locator("#studio-example").textContent(), /metal spoon/i);
        const diagram = page.locator("svg[data-studio-diagram]");
        assert.equal(await diagram.locator("a").count(), 3);
        const firstStep = diagram.getByRole("link", { name: "Read the fact" });
        const step = diagram.getByRole("link", { name: "Ask why" });
        const lastStep = diagram.getByRole("link", { name: "Make the link" });
        const verifyActive = async id => {
          await page.waitForFunction(target => {
            const active = document.querySelectorAll('[data-studio-step][data-active="true"]');
            return active.length === 1 && active[0].dataset.studioStep === target &&
              active[0].getAttribute("aria-current") === "step" &&
              getComputedStyle(document.getElementById(target), "::after").opacity === "0.65";
          }, id);
          assert.equal(new URL(page.url()).hash, `#${id}`);
          assert(await page.locator(`#${id}`).evaluate(el => {
            const box = el.getBoundingClientRect();
            return box.top >= 0 && box.top < innerHeight;
          }));
          const styles = await diagram.locator('[data-active="true"]').evaluate(active =>
            [".studio-dot", ".studio-connection-accent"].map(selector =>
              getComputedStyle(active.querySelector(selector)).animationName));
          assert.deepEqual(styles, touch ? ["none", "none"] : ["studio-pulse", "studio-pulse"]);
        };
        if (touch) {
          await step.tap();
        } else {
          const rect = step.locator("rect");
          const originalStroke = await rect.evaluate(el => getComputedStyle(el).stroke);
          await step.hover();
          await page.waitForFunction(stroke => {
            const rect = document.querySelector('[data-studio-step="studio-why"] rect');
            return getComputedStyle(rect).stroke !== stroke;
          }, originalStroke);
          await firstStep.focus();
          await page.keyboard.press("Tab");
          assert(await step.evaluate(el => el === document.activeElement));
          await page.keyboard.press("ArrowDown");
          assert(await lastStep.evaluate(el => el === document.activeElement));
          await page.keyboard.press("ArrowUp");
          await page.keyboard.press("Enter");
        }
        await verifyActive("studio-why");
        if (!touch) assert(await page.locator("#studio-why").evaluate(el => el === document.activeElement));
        await activate(lastStep);
        await verifyActive("studio-example");
        await activate(firstStep);
        await verifyActive("studio-intuition");
        await page.goBack();
        await verifyActive("studio-example");
        const references = page.locator("[data-studio-references] a");
        const links = () => references.evaluateAll(items => items.map(el => ({
          href: el.href, target: el.target, rel: el.rel, title: el.textContent.trim(),
        })));
        const originalLinks = await links();
        assert(originalLinks.length >= 3 && originalLinks.length <= 5);
        for (const link of originalLinks) {
          assert.match(link.href, /^https:\/\//);
          assert.equal(link.target, "_blank");
          assert.equal(link.rel, "noopener noreferrer");
          assert(link.title.length > 10);
        }
        await page.reload();
        assert.deepEqual(await links(), originalLinks);
        await verifyViewport();

        let screenshot;
        if (output) {
          await page.evaluate(() => window.scrollTo(0, 0));
          const file = `studio-${name}.png`;
          const pixels = await page.screenshot({ path: path.join(output, file), fullPage: true });
          screenshot = { file, sha256: createHash("sha256").update(pixels).digest("hex") };
        }

        await activate(back);
        await review.waitFor();
        assert.deepEqual(await reviewProgress(), original);
        await verifyViewport();
        await visitStudio();
        await activate(practice);
        await page.locator("[data-asking]").waitFor();
        assert.equal(await recall.getAttribute("data-feedback-card"), original.card);
        assert.notEqual(await recall.getAttribute("data-study-id"), original.session);
        assert.equal((await page.locator("[data-session-count]").textContent()).trim(), "Card 1 of 1");
        await verifyViewport();
        await activate(page.getByRole("link", {name: "← Back to review"}));
        await review.waitFor();
        assert.deepEqual(await reviewProgress(), original);
        assert.equal(await page.locator("[data-next]").innerText(), "Next card");
        await settle();
        await page.locator("[data-next]").press("Enter");
        await page.getByRole("heading", { name: "How do you decide what to prioritize?" }).waitFor();
        await verifyViewport();
        let plateShiftPx;
        for (const visit of visits[name] || []) {
          const checkShift = visit.Plate === "montessori-waldorf";
          const pattern = "**/static/studio-montessori-waldorf.webp*";
          let releaseImage;
          if (checkShift) {
            const gate = new Promise(resolve => { releaseImage = resolve; });
            await page.route(pattern, async route => {
              await gate;
              await route.continue();
            }, { times: 1 });
          }
          const layout = () => page.evaluate(() => [".studio-plate", ".studio-body", ".studio-references"].flatMap(selector => {
            const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
            return [x, y, width, height];
          }));
          let beforeImage;
          try {
            const response = await page.goto(base + visit.Path, { waitUntil: "domcontentloaded" });
            assert.equal(response.status(), 200);
            await page.getByRole("heading", { name: visit.Title, exact: true }).waitFor();
            if (checkShift) {
              await page.evaluate(() => document.fonts.ready);
              assert.equal(await image.evaluate(img => img.naturalWidth), 0);
              beforeImage = await layout();
            }
          } finally {
            releaseImage?.();
          }
          await verifyPlate(visit.Plate);
          await verifyViewport();
          if (beforeImage) {
            const afterImage = await layout();
            plateShiftPx = Math.max(...afterImage.map((value, i) => Math.abs(value - beforeImage[i])));
            assert.equal(plateShiftPx, 0);
          }
          assert(await page.locator("svg.studio-flow text").evaluateAll(labels =>
            labels.length === 3 && labels.every(label => label.getBBox().x + label.getBBox().width < 329)),
          `diagram labels overlap the chevrons for ${visit.Title}`);
          assert((await links()).length >= 3);
          if (evokeOutput && visit.Title === "Learning Science") {
            const file = name === "mobile-light" ? "mobile.png" : `${name}.png`;
            await page.screenshot({ path: path.join(evokeOutput, file), animations: "disabled" });
          }
        }
        assert.deepEqual(errors, []);
        proof.runs.push({
          viewport: [width, height], colorScheme, input: touch ? "touch" : "keyboard and pointer",
          reviewRestored: true, conceptScopedRecall: true, advancedOriginalQueue: true,
          diagramInteractive: true, localIllustrationLoaded: true, curatedReferences: originalLinks.length,
          curatedConceptsChecked: (visits[name] || []).length,
          plateShiftPx, horizontalOverflowPx: 0, browserErrors: errors, screenshot,
        });
        console.log(`Chrome ${browser.version()} (${headed ? "headed" : "headless"}) · ${width}×${height} ${colorScheme} · Reveal → Studio → same review → scoped practice → same review → next card · ${originalLinks.length} curated references · ${(visits[name] || []).length} curated concept pages checked · ${plateShiftPx ?? "unmeasured"}px plate shift · 0px overflow · 0 browser errors`);
        await context.close();
      }
    }
    if (proofPath) fs.writeFileSync(proofPath, JSON.stringify(proof, null, 2) + "\n");
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});

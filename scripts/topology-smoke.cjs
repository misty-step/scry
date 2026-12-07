const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

(async () => {
  const [base, desktop, mobile] = process.argv.slice(2);
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
    headless: false, args: ["--no-sandbox"],
  });
  try {
    for (const [width, height, id] of [[1440, 900, desktop], [390, 844, mobile]]) {
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: width === 390 ? "reduce" : "no-preference" });
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
      const overflow = async () => {
        await page.waitForFunction(() => document.readyState === "complete" && !document.documentElement.matches(":active-view-transition"));
        const size = await page.evaluate(() => ({
          viewport: innerWidth, height: innerHeight,
          html: document.documentElement.scrollWidth, client: document.documentElement.clientWidth,
          body: document.body.scrollWidth, bodyClient: document.body.clientWidth,
          wide: [...document.querySelectorAll("body *")].filter(el => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1).slice(0,8).map(el => el.tagName + "." + el.className),
        }));
        assert.equal(size.viewport,width);
        assert.equal(size.height,height);
        assert.equal(Math.max(0,size.html-size.client,size.body-size.bodyClient),0,JSON.stringify(size));
      };
      await page.goto(base + "/signin");
      await page.locator("#email").fill(`topology-${width}@example.com`);
      await page.locator("#password").fill("correct horse");
      await Promise.all([page.waitForURL(u => u.pathname !== "/signin"), page.locator("main form button").click()]);
      await page.goto(base + "/concepts/" + id);
      const strip = page.getByRole("navigation", {name: "Concept connections"});
      assert.match(await strip.innerText(), /Prerequisites[\s\S]*Event intake[\s\S]*1 of 1 reviewed[\s\S]*Delivery decisions[\s\S]*Builds on this[\s\S]*Interruptions/);
      await page.getByRole("navigation", {name: "Same concept"}).getByRole("link").click();
      assert.match(await page.locator(".studio-question").innerText(), /subscribes/);
      await overflow();
      await strip.getByRole("link", {name: "Event intake"}).click();
      assert.equal(await page.locator("h1").innerText(), "Event intake");
      await page.goto(base + "/study");
      const input = page.locator("[data-answer-input]");
      await input.fill("subscription");
      await input.press("Enter");
      const feedback = page.locator(".credit-feedback");
      await feedback.waitFor();
      assert.match(await feedback.innerText(), /Reinforced 2 connected concepts: Delivery decisions, Event intake/);
      await overflow();
      assert.deepEqual(errors, []);
      console.log(`${width}×${height}: upstream, downstream, variant, two committed credits; overflow 0px, console errors 0`);
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });

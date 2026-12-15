#!/usr/bin/env node
// PRINT-1. Run on Boat against a running Scry service with
// node scripts/verify-playground.mjs [base-url]
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const url = new URL("/playground", process.argv[2] || "http://localhost:8080");
const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", headless: true });
try {
  for (const mobile of [false, true]) {
    const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
    const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile,
      colorScheme: mobile ? "dark" : "light", reducedMotion: mobile ? "reduce" : "no-preference" });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    const q = selector => page.locator(selector);
    const press = selector => mobile ? q(selector).tap() : q(selector).click();
    const design = key => press(`[aria-label="Design ${key}"]`);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.exposeFunction("recordCSP", rule => errors.push(rule));
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", e => window.recordCSP(e.violatedDirective));
      // Exercise the outgoing link without altering a system clipboard.
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.copied = text; } } });
    });
    await context.route("**/*", route => {
      const req = route.request();
      if (req.method() === "GET" && new URL(req.url()).origin === url.origin) return route.continue();
      errors.push(`${req.method()} ${req.url()}`);
      return route.abort();
    });
    async function check(screen) {
      await q(`html[data-screen="${screen}"] ${screen === "footer" ? "#footer" : "#page:not(:empty)"}`).waitFor();
      const overflow = await page.evaluate(async () => {
        await document.fonts.ready;
        return document.documentElement.scrollWidth - window.innerWidth;
      });
      assert.ok(overflow <= 0, `${page.url()} overflows by ${overflow}px`);
      assert.deepEqual(errors, []);
    }
    async function open(screen) {
      await q("#screen").selectOption(screen);
      await check(screen);
    }

    assert.ok((await page.goto(url.href)).ok());
    for (const key of ["A", "B", "C"]) {
      await design(key);
      assert.equal(await q("html").getAttribute("data-edition"), key.toLowerCase());
      await open("cover");
      await q('#page canvas[width]:not([data-plate="moon"])').first().waitFor();
      await open("footer");
      await q("#footer canvas[data-plate][width]").waitFor();
      await open("phases");
      await press('.phase-list [data-phase="0"]');
      for (const i of [1, 2, 3]) await press(`.phase-copy [data-phase="${i}"]`);
      await q(".phase-copy [data-start]").waitFor();
      await open("marks");
      assert.equal(await q("[data-logo]").count(), 3);
    }
    await press('[data-logo="b"]');
    assert.equal(await q("#mark").inputValue(), "b");
    await open("cover");
    await press(".copy [data-start]");
    await check("study");
    await press('[data-ps-action="choose"][data-index="0"]');
    await check("answer");
    await q('[data-grade="Almost"]').waitFor();
    const response = await q(".ps-response").innerText();
    await design("A");
    assert.equal(await q(".ps-response").innerText(), response);
    await press('[data-ps-action="example"]');
    await check("lesson");
    await press('[data-ps-action="hide"]');
    await design("B");
    await q(".ps-blank").waitFor();
    await page.goBack();
    await check("answer");
    assert.equal(await q(".ps-response").innerText(), response);
    await press('[data-ps-action="next"]');
    await press('[data-ps-action="choose"][data-index="2"]');
    await page.reload();
    await q('[data-grade="Correct"]').waitFor();
    assert.match(await q(".ps-prompt").innerText(), /bosco/i);
    await press('[data-ps-action="next"]');
    await check("finish");
    await open("topics");
    for (const i of [0, 2, 1]) {
      await press(`[data-ps-action="phase"][data-index="${i}"]`);
      await check("topics");
      assert.equal(await q('.ps-filters [aria-pressed="true"]').getAttribute("data-index"), String(i));
    }
    await press('[data-ps-action="topic"][data-index="0"]');
    await check("study");
    await press("#switch");
    assert.equal(await q("html").getAttribute("data-mb-theme"), mobile ? "light" : "dark");
    await press("#tune");
    await q("#foot").selectOption("c");
    await q("#print").selectOption("coarse");
    await q("#still").check();
    await q("#note").fill("Private selection");
    await press("#favorite");
    const saved = page.url();
    assert.match(saved, /still=1/);
    assert.ok(!saved.includes("Private"));
    await press("#share");
    assert.equal(await page.evaluate(() => window.copied), saved);
    await open("cover");
    await page.reload();
    await press("#tune");
    assert.equal(await q("#note").inputValue(), "Private selection");
    await press("#defaults");
    await press("#recall");
    await check("study");
    assert.equal(page.url(), saved);
    await press("#tune");
    await press("#preview");
    assert.ok(await q("#tools").isHidden());
    await press("#restore");
    await open("footer");
    await q('html[data-still][data-print="coarse"] #footer.end-c canvas[width]').waitFor();
    assert.deepEqual(errors, []);
    console.log(`PRINT-1 passed at ${viewport.width}×${viewport.height}`);
    await context.close();
  }
} finally {
  await browser.close();
}

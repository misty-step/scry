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
    const plates = ["sappho", "delphi", "globe", "gate", "atlas", "owl"];
    async function check(letter) {
      const key = letter.toLowerCase();
      const name = plates["abcdef".indexOf(key)];
      await q(`body[data-edition="${key}"] .hero-art canvas[data-plate="${name}"].printed`).waitFor();
      await page.evaluate(() => document.fonts.ready);
      const metrics = await page.evaluate(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const button = rect(".hero-act a");
        const terms = rect("[data-trial-terms]");
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          tall: rect("footer").top + window.scrollY >= window.innerHeight - 1,
          visible: button.left >= 0 && button.right <= innerWidth && button.bottom <= terms.top &&
            terms.bottom <= rect("footer").top && button.height >= 44,
          tools: rect("#hide").right <= innerWidth && rect("#tools").left >= 0,
        };
      });
      assert.ok(metrics.overflow <= 0 && metrics.visible && metrics.tall && metrics.tools,
        `${page.url()} ${JSON.stringify(metrics)}`);
      assert.equal(await q("#tools [aria-current=page]").textContent(), letter);
      assert.equal(await q(".hero a").getAttribute("href"), "/signup");
      assert.equal(await q(".top .nav a").getAttribute("href"), "/signin");
      assert.deepEqual(errors, []);
    }

    await page.goto(url.href);
    await check("C");
    assert.equal(await q("html").getAttribute("data-print"), "fine");
    assert.equal(await q("[name=print]").inputValue(), "fine");
    assert.equal(await q(".ending canvas").getAttribute("data-plate"), "delphi");
    // A temporarily missing image height must not blank the previous print
    // or send a zero-sized buffer to getImageData. Then force a fresh print.
    const restored = await page.evaluate(() => {
      const image = document.querySelector(".hero-art img");
      const canvas = document.querySelector(".hero-art canvas");
      const sample = () => [canvas.width, canvas.height].join("x");
      const initial = sample();
      Object.defineProperty(image, "naturalHeight", { configurable:true, value:0 });
      document.documentElement.dataset.print = "coarse";
      window.printPlates();
      const pending = sample();
      delete image.naturalHeight;
      window.printPlates();
      const recovered = sample();
      document.documentElement.dataset.print = "fine";
      window.printPlates();
      return [initial, pending, recovered, sample()];
    });
    assert.match(restored[0], /^[1-9]\d*x[1-9]\d*$/);
    assert.equal(new Set(restored).size,1);
    for (const key of "ABCDEF") {
      await design(key);
      await check(key);
      if (key === "A") assert.ok(await q(".hero-art [data-fixed]").count());
      await press("#jump");
      await q(".ending .printed").waitFor();
      assert.match(page.url(), /\/footer/);
      await press("#jump");
      assert.match(page.url(), /\/cover/);
    }
    await q('[aria-label="Design E"]').focus();
    await page.keyboard.press("4");
    await page.keyboard.press("Enter");
    await check("D");
    await page.keyboard.press("3");
    await check("C");
    await press("#tune");
    await q("[name=art]").selectOption("gate");
    await q("[name=foot]").selectOption("b");
    await q("[name=print]").selectOption("regular");
    assert.match(page.url(), /print=regular/);
    assert.equal(await q("html").getAttribute("data-print"), "regular");
    await q("[name=print]").selectOption("coarse");
    await q("[name=motion]").selectOption("still");
    await press("#save");
    const saved = page.url();
    assert.match(saved, /art=gate&foot=b&print=coarse&motion=still/);
    await press("#copy");
    assert.equal(await page.evaluate(() => window.copied), saved);
    await press("#tune");
    await press("#settings [type=reset]");
    await check("C");
    assert.equal(await q("html").getAttribute("data-print"), "fine");
    await press("#restore");
    assert.equal(page.url(), saved);
    await page.reload();
    await q("html[data-still][data-print=coarse] .hero-art [data-plate=gate].printed").waitFor();
    await press("#jump");
    await q(".ending [data-plate=frieze].printed").waitFor();
    await design("E");
    assert.match(page.url(), /#e\/footer/);
    await page.reload();
    await q(".ending [data-plate=frieze].printed").waitFor();
    await press(".return");
    assert.match(page.url(), /#e\/cover/);
    await press("#hide");
    assert.ok(await q("#tools").isHidden());
    await page.keyboard.press("Escape");
    await q("#tools").waitFor();
    await page.setViewportSize({width: 320, height: 568});
    await press("#tune");
    await press("#settings [type=reset]");
    await press("#tune");
    for (const key of "ABCDEF") {
      await design(key);
      await check(key);
    }
    assert.deepEqual(errors, []);
    console.log(`PRINT-1 passed at ${viewport.width}×${viewport.height}`);
    await context.close();
  }
} finally {
  await browser.close();
}

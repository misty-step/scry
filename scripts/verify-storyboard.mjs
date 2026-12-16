#!/usr/bin/env node
// BOARD-1. On Boat, run node scripts/verify-storyboard.mjs [base-url] [screenshot-dir]
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";

const base = new URL(process.argv[2] || "http://localhost:8080");
const media = process.argv[3];
if (media) await mkdir(media, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", headless: true });
try {
  for (const [width,height] of [[700,570],[320,568],[1440,900],[390,844]]) {
    const viewport = {width,height};
    const mobile = width <= 650;
    const context = await browser.newContext({
      viewport, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block",
      reducedMotion: mobile ? "reduce" : "no-preference",
    });
    try {
      await walk(context, mobile);
      console.log(`BOARD-1 passed at ${viewport.width}×${viewport.height}`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}

async function walk(context, mobile) {
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const q = selector => page.locator(selector);
  const press = selector => mobile ? q(selector).tap() : q(selector).click();
  const tiles = q(".tile:visible");
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  await page.exposeFunction("recordCSP", rule => errors.push(rule));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", e => window.recordCSP(e.violatedDirective));
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.copied = text; } } });
  });
  await context.route("**/*", route => {
    const req = route.request();
    if (req.method() === "GET" && new URL(req.url()).origin === base.origin) return route.continue();
    errors.push(`${req.method()} ${req.url()}`);
    return route.abort();
  });

  async function check(name) {
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(async () => {
      const visible = [...document.querySelectorAll(".tile img")].filter(img => img.offsetWidth && img.getBoundingClientRect().top < innerHeight);
      if (!document.querySelector("dialog[open]")) await Promise.all(visible.map(img => img.decode()));
    });
    const overflow = await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll("dialog[open], dialog[open] .bar, dialog[open] #rail")]
        .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.id || el.tagName));
    assert.deepEqual(overflow, [], name + " overflow");
    assert.deepEqual(errors, []);
    if (media) await page.screenshot({
      path: join(media, (mobile ? "phone-" : "desk-") + name + ".png"), animations: "disabled",
    });
  }

  async function screen(id, variant) {
    await q("#viewer[open]").waitFor();
    assert.equal(new URL(page.url()).hash, "#" + id);
    const src = variant === "href" ? current : await q(`.tile[data-id="${id}"]`).getAttribute(variant);
    assert.ok(src);
    await q("#image").evaluate(img => img.decode());
    assert.equal(await q("#image").evaluate(img => img.currentSrc), new URL(src, base).href);
  }

  await page.goto(new URL("/playground", base).href);
  if (page.viewportSize().width <= 970) await press("#tune");
  await press('#tools a[href="/storyboard"]:visible');
  await q("#all").waitFor();
  assert.equal(await q(".mast a").getAttribute("href"), "/playground");
  assert.equal(await tiles.count(), 103);
  await check("overview");
  assert.equal(await q('.overview [aria-pressed="true"]').getAttribute("data-size"), mobile ? "phone" : "desk");
  await press("#motion");
  assert.equal(await tiles.count(), 4);
  await press('.tile[data-id="account-faq"]');
  await press("#play");
  await page.waitForFunction(() => document.querySelector("#player video").currentTime > 0.15);
  await check("motion");
  await press("#player .dismiss");
  await page.goBack();
  await q("#viewer").waitFor({ state: "hidden" });
  assert.equal(await tiles.count(), 4);
  await press("#all");
  await press('.overview [data-size="desk"]');
  const current = await q('.tile[data-id="study-almost"]').getAttribute("href");
  await press("#studies");
  assert.equal(await tiles.count(), 21);
  await press('.tile[data-id="study-almost"]');
  await press('#viewer [data-size="desk"]');
  await press('#versions [data-print="false"]');
  await screen("study-almost", "href");
  await check("current");
  await press('#versions [data-print="true"]');
  await screen("study-almost", "data-print-desk");
  await check("print");
  await press("#next");
  await screen("study-compact", "data-print-desk");
  await page.keyboard.press("ArrowLeft");
  await screen("study-almost", "data-print-desk");
  await page.keyboard.press("ArrowRight");
  await screen("study-compact", "data-print-desk");
  await press("#prev");
  await press('#viewer [data-size="phone"]');
  await screen("study-almost", "data-print-phone");
  await check("phone-print");

  const note = "Keep the contrast between <cue> and recall.";
  await press("#image");
  await q("#unpin").waitFor();
  await q("#kind").selectOption({ label: "Keep" });
  await q("#message").fill(note);
  await press("#save");
  await q("#comments li").waitFor();
  assert.ok((await q("#comments li").innerText()).includes(note));
  assert.equal(await q("#pins button").count(), 1);
  await press("#copy");
  const link = new URL(await page.evaluate(() => window.copied));
  assert.equal(link.origin, base.origin);
  assert.equal(link.pathname, "/storyboard");
  assert.equal(link.hash, "#study-almost");
  assert.equal(link.searchParams.get("view"), "phone");
  assert.equal(link.searchParams.get("edition"), "print");
  assert.ok(!decodeURIComponent(link.href).includes(note));
  await page.reload();
  await screen("study-almost", "data-print-phone");
  assert.equal(await q("#pins button").count(), 1);
  assert.ok((await q("#comments li").innerText()).includes(note));
  await check("pin");
  assert.match(await q("#position").innerText(), /\/ 21$/);
  await press('#versions [data-print="false"]');
  await screen("study-almost", "data-phone");
  assert.equal(await q("#pins button").count(), 0);
  await press("#close");
  await press("#notes");
  await q("#review[open]").waitFor();
  assert.ok((await q("#entries li").innerText()).includes(note));
  await check("notes");
  const [download] = await Promise.all([page.waitForEvent("download"), press("#export")]);
  assert.match(download.suggestedFilename(), /\.md$/);
  const markdown = await readFile(await download.path(), "utf8");
  assert.ok(markdown.includes(note) && markdown.includes(link.href), markdown);
  const marked = markdown.match(/\]\((https?:[^)]+)\)/)[1];
  const inspection = await context.newPage();
  await inspection.goto(marked);
  await inspection.locator("#pins .pending").waitFor({timeout:5000});
  assert.equal(await inspection.locator("#message").inputValue(), "");
  await inspection.close();
  await press("#entries a");
  await screen("study-almost", "data-print-phone");
  page.once("dialog", dialog => dialog.accept());
  await press('#comments button:has-text("Delete")');
  await q("#comments li").waitFor({ state: "detached" });
  assert.equal(await q("#pins button").count(), 0);

  await press("#components button:first-child");
  await q("#viewer").waitFor({ state: "hidden" });
  assert.ok(await tiles.count() > 1);
  assert.ok(await tiles.evaluateAll(items => items.every(item =>
    [...item.querySelectorAll(".parts span")].some(part => part.textContent === "Verdict"))));
  await press("#all");
  assert.equal(await tiles.count(), 103);
  await q("#search").fill("Almost");
  assert.equal(await tiles.count(), 1);
  assert.equal(await tiles.getAttribute("data-id"), "study-almost");
  await q("#search").fill("no-screen-like-this");
  await q("#empty").waitFor();
  await press("#reset");
  assert.equal(await tiles.count(), 103);
  await page.reload();
  await q("#notes").waitFor();
  assert.equal((await q("#notes span").innerText()).trim(), "0");
  await check("reset");
}

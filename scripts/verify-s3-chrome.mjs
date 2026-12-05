#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";

const base = process.argv[2] ?? "http://127.0.0.1:8080";
const out = process.env.EVOKE_OUT;
assert(out, "Set EVOKE_OUT to the proof directory");
assert.equal(process.env.DISPLAY, ":0", "Run on the headed Chrome display");
await mkdir(out, { recursive: true });
const scratch = await mkdtemp(join(tmpdir(), "scry-chrome-"));
const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };
const errors = { console: [], page: [], csp: [], http: [], network: [] };
let mostOverflow = 0;

const browser = await chromium.launch({
  headless: false, executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
  args: ["--window-size=1510,1030"],
});

async function instrument(ctx) {
  await ctx.exposeBinding("reportViolation", (_, violation) => errors.csp.push(violation));
  await ctx.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      window.reportViolation(event.effectiveDirective + " " + event.blockedURI);
    });
    window.viewTransitionCalls = 0;
    const start = document.startViewTransition;
    if (start) document.startViewTransition = function (...args) {
      window.viewTransitionCalls++;
      return start.apply(this, args);
    };
  });
  const page = await ctx.newPage();
  page.on("console", (message) => { if (message.type() === "error") errors.console.push(message.text()); });
  page.on("pageerror", (error) => errors.page.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) errors.http.push(response.status() + " " + response.url());
  });
  page.on("requestfailed", (request) => {
    if (request.failure()?.errorText !== "net::ERR_ABORTED") errors.network.push(request.url());
  });
  return page;
}

async function go(page, path) {
  const response = await page.goto(base + path);
  const csp = response.headers()["content-security-policy"];
  assert.match(csp, /(?:^|; )script-src 'self'(?:;|$)/);
  assert.match(csp, /(?:^|; )style-src 'self'(?:;|$)/);
}

async function signIn(page) {
  await go(page, "/signin");
  await page.locator("#email").fill("phaedrus@example.com");
  await page.locator("#password").fill("know-thyself");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/study");
}

async function geometry(page, viewport, label) {
  // Measure the destination's layout after its cross-document animation.
  await sleep(650);
  const measured = await page.evaluate(() => {
    const root = document.documentElement;
    const { width, height } = document.querySelector(".theme-toggle").getBoundingClientRect();
    return {
      viewport: { width: innerWidth, height: innerHeight },
      toggle: { width, height },
      overflow: Math.max(root.scrollWidth, document.body.scrollWidth) - root.clientWidth,
    };
  });
  assert.deepEqual(measured.viewport, viewport, label);
  assert.deepEqual(measured.toggle, { width: 36, height: 36 }, label);
  assert.equal(await page.locator(".theme-toggle").count(), 1);
  mostOverflow = Math.max(mostOverflow, measured.overflow);
  assert.equal(measured.overflow, 0, label + " horizontal overflow");
}

async function cycle(page, mode, action = () => page.locator(".theme-toggle").click()) {
  await Promise.all([
    page.waitForResponse((response) =>
      response.request().method() === "POST" && response.url().endsWith("/settings/theme") && response.status() === 204),
    action(),
  ]);
  assert.equal(await page.locator("html").getAttribute("data-theme"), mode === "system" ? null : mode);
  assert.equal(await page.evaluate(() => window.viewTransitionCalls), 0);
  const themeColor = await page.evaluate(() =>
    [...document.querySelectorAll('meta[name="theme-color"]')]
      .filter((meta) => !meta.media || matchMedia(meta.media).matches).map((meta) => meta.content));
  assert.deepEqual(themeColor, [mode === "dark" ? "#12101A" : "#FFFFFF"]);
}

async function follow(page, selector, path) {
  await page.locator(selector).click();
  await page.waitForURL("**" + path);
}

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(out, name + ".png"), scale: "css" });
}

try {
  const context = await browser.newContext({ viewport: desktop, colorScheme: "light" });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const page = await instrument(context);
  await signIn(page);
  await sleep(250);
  await page.locator(".nav-study").waitFor();
  assert.equal(await page.locator(".nav-study").getAttribute("aria-current"), "page");
  assert.match(await page.locator(".nav-study").innerText(), /Study\s+Today’s queue/);

  // The keyboard must work before the pointer walkthrough.
  const more = page.locator("[data-nav-more]");
  const summary = more.locator("summary");
  await summary.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(":focus").getAttribute("href"), "/library");
  await page.keyboard.press("Escape");
  assert.equal(await more.getAttribute("open"), null);
  assert(await summary.evaluate((element) => element === document.activeElement));
  for (const [key, route] of [["l", "/library"], ["n", "/learn"], ["b", "/billing"], ["s", "/study"]]) {
    await page.locator(".nav-study").focus();
    await page.keyboard.press("g");
    await page.keyboard.press(key);
    await page.waitForURL("**" + route);
    await sleep(250);
  }
  assert(await page.locator("footer.foot-app").evaluate((element) => element.getBoundingClientRect().top >= innerHeight));
  if (await page.locator("html").getAttribute("data-theme") === "dark") await cycle(page, "system");
  if (await page.locator("html").getAttribute("data-theme") !== "light") await cycle(page, "light");
  await geometry(page, desktop, "desktop Study light");
  await shot(page, "nav-study-light");

  const video = join(scratch, "walkthrough.webm");
  await page.screencast.start({ path: video, size: desktop, fps: 25 });
  const started = performance.now();
  const at = (ms) => sleep(Math.max(0, ms - (performance.now() - started)));
  await at(1250);
  await summary.click();
  const library = more.locator('a[href="/library"]');
  assert(await library.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  }), "the open More panel should sit above Study");
  await at(2400);
  await follow(page, '[data-nav-more] a[href="/library"]', "/library");
  await geometry(page, desktop, "desktop Library");
  await at(3650);
  await summary.click();
  await at(4450);
  await follow(page, '[data-nav-more] a[href="/learn"]', "/learn");
  await geometry(page, desktop, "desktop Create");
  await at(5700);
  await follow(page, 'header a[href="/settings"]', "/settings");
  await geometry(page, desktop, "desktop Settings light");
  await at(6350);
  await shot(page, "settings-desktop");
  await at(8000);
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" }));
  await at(8900);
  await shot(page, "footer-desktop");
  await at(10400);
  await follow(page, ".studio-study", "/study");
  await at(11650);
  await cycle(page, "dark");
  await at(14300);
  await page.screencast.stop();
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", video, "-c:v", "libx264",
    "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(out, "walkthrough.mp4")]);

  await geometry(page, desktop, "desktop Study dark");
  await shot(page, "nav-study-dark");
  await go(page, "/settings");
  assert(await page.getByRole("radio", { name: "Dark" }).isChecked());
  await geometry(page, desktop, "desktop Settings dark");
  await page.locator("#name").fill("Muse headed proof");
  await page.getByRole("button", { name: "Create token" }).click();
  await page.locator("[data-token-value]").waitFor();
  const secret = await page.locator("[data-token-value]").textContent();
  await page.getByRole("button", { name: "Copy token" }).click();
  await page.getByText("Token copied to clipboard.").waitFor();
  assert(await page.evaluate(() => navigator.clipboard.readText()) === secret, "copy must use the exact token");
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await page.locator("footer [data-feedback-open]").click();
  await page.getByRole("dialog", { name: "Feedback" }).waitFor();
  await page.keyboard.press("Escape");
  assert(await page.locator("footer [data-feedback-open]").evaluate((element) => element === document.activeElement));
  await go(page, "/settings");
  assert.equal(await page.locator("[data-token-value]").count(), 0, "a token is revealed only once");
  await page.getByRole("button", { name: "Revoke the token for Muse headed proof" }).click();
  await page.getByRole("button", { name: "Revoke the token for Muse headed proof" }).waitFor({ state: "detached" });
  await cycle(page, "light", () => page.getByRole("radio", { name: "Light" }).check());
  assert.equal(await page.locator(".theme-toggle").getAttribute("data-theme-choice"), "light");

  const mobile = await browser.newContext({ viewport: phone, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: "light" });
  await mobile.addCookies(await context.cookies());
  const handset = await instrument(mobile);
  await go(handset, "/study");
  assert.equal(await handset.evaluate(() => devicePixelRatio), 3);
  assert.equal(await handset.locator("html").getAttribute("data-theme"), "light");
  await geometry(handset, phone, "mobile Study light");
  await shot(handset, "mobile-390");
  for (const mode of ["light", "dark"]) {
    if (mode === "dark") await cycle(handset, "dark", () => handset.locator(".theme-toggle").tap());
    for (const route of ["/study", "/library", "/learn", "/settings", "/billing"]) {
      await go(handset, route);
      await geometry(handset, phone, "mobile " + route + " " + mode);
      await handset.locator("[data-nav-more] summary").tap();
      assert(await handset.locator('[data-nav-more] a[href="/library"]').isVisible());
      await geometry(handset, phone, "mobile " + route + " open More");
      await handset.locator("[data-nav-more] summary").tap();
    }
  }
  await cycle(handset, "system", () => handset.locator(".theme-toggle").tap());
  const problemCounts = Object.fromEntries(Object.entries(errors).map(([type, list]) => [type, list.length]));
  for (const [type, list] of Object.entries(errors)) assert.deepEqual(list, [], type + " errors");
  console.log(JSON.stringify({ headed: true, display: process.env.DISPLAY, desktop, phone, errors: problemCounts, horizontalOverflowPx: mostOverflow }));
} finally {
  await browser.close();
  await rm(scratch, { recursive: true, force: true });
}

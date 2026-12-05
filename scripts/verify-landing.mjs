import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

// Boot the compiled service in test mode, then run with its loopback URL.
const origin = new URL(process.argv[2] || "http://127.0.0.1:8080").origin;
const out = process.env.EVOKE_OUT;
assert(out, "Set EVOKE_OUT to the proof directory");
await mkdir(out, { recursive: true });

const recordings = await mkdtemp(join(tmpdir(), "scry-landing-"));
const desktop = { width: 1440, height: 900 };
const mobile = { width: 390, height: 844 };
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
  headless: false,
  env: { ...process.env, DISPLAY: process.env.DISPLAY || ":0" },
  args: ["--no-sandbox", "--hide-scrollbars"],
});
const errors = [];

async function open(viewport, options = {}) {
  const context = await browser.newContext({
    viewport, deviceScaleFactor: 1, colorScheme: "light", isMobile: viewport === mobile,
    hasTouch: viewport === mobile, serviceWorkers: "block", ...options,
  });
  await context.addInitScript(() => {
    window.landingViolations = [];
    window.landingViewTransitions = 0;
    document.addEventListener("securitypolicyviolation", event => {
      window.landingViolations.push(event.violatedDirective + " " + event.blockedURI);
    });
    if (document.startViewTransition) {
      const start = document.startViewTransition.bind(document);
      document.startViewTransition = (...args) => {
        window.landingViewTransitions++;
        return start(...args);
      };
    }
  });
  const page = await context.newPage();
  page.on("console", message => {
    if (message.type() === "error") errors.push("console: " + message.text());
  });
  page.on("pageerror", error => errors.push("page: " + error.message));
  page.on("response", response => {
    if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`);
  });
  page.on("requestfailed", request => errors.push(`request: ${request.url()} ${request.failure().errorText}`));
  page.on("request", request => {
    if (new URL(request.url()).origin !== origin) errors.push("external: " + request.url());
  });
  const response = await page.goto(origin, { waitUntil: "load" });
  assert.equal(response.status(), 200);
  assert.match(response.headers()["content-security-policy"], /style-src 'self';/);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function checkPage(page, label) {
  const result = await page.evaluate(() => ({
    overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    transitions: window.landingViewTransitions ?? 0,
    violations: window.landingViolations ?? [],
  }));
  assert.deepEqual(result, { overflow: 0, transitions: 0, violations: [] }, label);
  assert.deepEqual(errors, [], label);
  console.log(`${label}: 0px overflow, 0 console/page/CSP/HTTP errors, 0 external requests, 0 view transition calls`);
}

async function theme(page, mode, color) {
  const state = await page.evaluate(() => ({
    choice: document.querySelector("[data-landing-theme]").dataset.mode,
    scheme: getComputedStyle(document.documentElement).colorScheme,
    colors: Array.from(document.querySelectorAll("meta[data-theme-color]"), meta => meta.content),
  }));
  assert.deepEqual(state, {
    choice: mode, scheme: color,
    colors: mode === "system" ? ["#FFFFFF", "#12101A"] : [color === "light" ? "#FFFFFF" : "#12101A"],
  });
}

async function scroll(page, target, duration = 0) {
  await page.evaluate(({ target, duration }) => new Promise(resolve => {
    const startY = scrollY;
    const endY = target === "bottom" ? document.documentElement.scrollHeight - innerHeight : target;
    const start = performance.now();
    function frame(time) {
      const part = duration ? Math.min((time - start) / duration, 1) : 1;
      const ease = part * part * (3 - 2 * part);
      scrollTo(0, startY + (endY - startY) * ease);
      if (part < 1) requestAnimationFrame(frame);
      else resolve();
    }
    requestAnimationFrame(frame);
  }), { target, duration });
}

try {
  const wide = await open(desktop);
  const toggle = wide.locator("[data-landing-theme]");
  const hero = wide.locator(".hero");
  assert.equal((await hero.boundingBox()).height, desktop.height);
  const { width, height } = await toggle.boundingBox();
  assert.deepEqual([width, height], [36, 36]);
  assert.match(await wide.locator("h1").textContent(), /^Remember everything\.$/);
  assert.equal(await hero.getByRole("link", { name: "Start studying" }).getAttribute("href"), "/signup");
  await theme(wide, "system", "light");
  const card = wide.locator(".memory-card-book");
  const pose = await card.evaluate(node => getComputedStyle(node).transform);
  await wide.waitForFunction(pose => getComputedStyle(document.querySelector(".memory-card-book")).transform !== pose, pose);
  await wide.screenshot({ path: join(out, "hero-desktop.png") });
  await checkPage(wide, "1440×900 light");

  await toggle.press("Enter");
  await theme(wide, "light", "light");
  await toggle.press("Space");
  await theme(wide, "dark", "dark");
  await wide.reload({ waitUntil: "load" });
  await wide.evaluate(() => document.fonts.ready);
  await theme(wide, "dark", "dark");
  await wide.screenshot({ path: join(out, "hero-dark.png") });
  await checkPage(wide, "1440×900 dark");

  await toggle.click();
  await theme(wide, "system", "light");
  await scroll(wide, "bottom");
  await wide.waitForFunction(() => document.querySelector("[data-landing-header]").classList.contains("is-docked"));
  await wide.waitForTimeout(300);
  const footer = await wide.locator(".landing-footer").boundingBox();
  assert(footer.y >= 0 && footer.y + footer.height <= desktop.height + 1, "Entire desktop footer fits the proof");
  await wide.screenshot({ path: join(out, "footer-desktop.png") });
  await checkPage(wide, "1440×900 footer");
  await wide.context().close();

  const phone = await open(mobile);
  assert.equal((await phone.locator(".hero").boundingBox()).height, mobile.height);
  assert.equal(await phone.locator(".trial-terms-line").evaluate(terms => {
    const range = document.createRange();
    range.selectNodeContents(terms);
    return new Set(Array.from(range.getClientRects(), rect => rect.top)).size;
  }), 1, "trial terms share one line at 390px");
  await phone.screenshot({ path: join(out, "hero-mobile.png") });
  await checkPage(phone, "390×844 light");
  const phoneToggle = phone.locator("[data-landing-theme]");
  await phoneToggle.tap();
  await phoneToggle.tap();
  await theme(phone, "dark", "dark");
  await scroll(phone, "bottom");
  await checkPage(phone, "390×844 dark footer");
  await phone.getByRole("link", { name: "Start studying" }).last().tap();
  await phone.waitForURL(origin + "/signup", { waitUntil: "load" });
  assert.equal(await phone.locator("h1").textContent(), "Sign up");
  await checkPage(phone, "390×844 signup from footer");
  await phone.context().close();

  const reduced = await open(mobile, { reducedMotion: "reduce", colorScheme: "dark" });
  await theme(reduced, "system", "dark");
  for (const selector of [".memory-card-book", ".memory-chart"]) {
    assert.equal(await reduced.locator(selector).evaluate(node => getComputedStyle(node).animationName), "none");
  }
  assert.equal(await reduced.locator("[data-specimen-step=judged]").getAttribute("aria-pressed"), "true");
  await reduced.locator("[data-specimen-step=answer]").press("Enter");
  assert.equal(await reduced.locator("[data-specimen-step=answer]").getAttribute("aria-pressed"), "true");
  await checkPage(reduced, "390×844 reduced motion");
  await reduced.context().close();

  const plain = await open(desktop, { javaScriptEnabled: false });
  assert.equal(await plain.locator("[data-landing-theme]").isVisible(), false);
  assert.equal(await plain.locator("[data-specimen-stage=judged]").isVisible(), true);
  await checkPage(plain, "1440×900 without JavaScript");
  await plain.getByRole("link", { name: "Sign in", exact: true }).click();
  await plain.waitForURL(origin + "/signin", { waitUntil: "load" });
  assert.equal(await plain.locator("h1").textContent(), "Sign in");
  await checkPage(plain, "1440×900 sign in without JavaScript");
  await plain.context().close();

  const recorded = await open(desktop, {
    recordVideo: { dir: recordings, size: desktop },
    colorScheme: "light",
  });
  const started = Date.now();
  const recording = recorded.video();
  const recordedToggle = recorded.locator("[data-landing-theme]");
  await recordedToggle.click(); // Select Light so the next press switches to Dark.
  await recorded.mouse.move(8, 8);
  await recorded.waitForTimeout(2350);
  await scroll(recorded, 510, 1550);
  await recorded.waitForFunction(() => document.querySelector("[data-landing-header]").classList.contains("is-docked"));
  await recorded.waitForTimeout(450);
  await recordedToggle.click();
  await recorded.mouse.move(8, 8);
  await theme(recorded, "dark", "dark");
  await recorded.waitForTimeout(850);
  await scroll(recorded, "bottom", 2100);
  await checkPage(recorded, "1440×900 walkthrough");
  await recorded.waitForTimeout(Math.max(0, 13000 - (Date.now() - started)));
  await recorded.context().close();
  execFileSync("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y", "-i", await recording.path(),
    "-an", "-vf", "fps=25,tpad=stop_mode=clone:stop_duration=1", "-t", "13",
    "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", join(out, "walkthrough.mp4"),
  ], { stdio: "inherit" });
} finally {
  await browser.close();
  await rm(recordings, { recursive: true, force: true });
}

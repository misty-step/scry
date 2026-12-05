// Run with the compiled Scry binary, system Chrome, ffmpeg and ffprobe.
// DISPLAY=:0 node scripts/verify-landing-s2.mjs ./bin/scry "$EVOKE_OUT"
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";

const bin = path.resolve(process.argv[2] || "bin/scry");
const output = process.argv[3] || process.env.EVOKE_OUT;
assert.ok(output, "Set EVOKE_OUT or pass an output directory");
const out = path.resolve(output);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-landing-s2-"));
const port = process.env.SCRY_PROOF_PORT || "18482";
const base = `http://127.0.0.1:${port}`;
const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };
const navSelector = "[data-landing-nav]";
const toggleSelector = "[data-landing-theme]";
const server = spawn(bin, [], {
  env: { PATH: process.env.PATH, PORT: port, SCRY_MODE: "test", SCRY_SEED_DEMO: "1", SCRY_DB: path.join(temp, "demo.sqlite") },
  stdio: ["ignore", "ignore", "inherit"],
});
const exited = once(server, "exit");
let browser;

async function waitForServer() {
  for (let i = 0; i < 120 && server.exitCode === null; i++) {
    const health = await fetch(base + "/healthz").then((response) => response.json()).catch(() => null);
    if (health?.status === "ok" && health.mode === "test") return;
    await sleep(100);
  }
  throw new Error("The compiled Scry server did not become healthy in test mode");
}

async function newLanding(viewport, options = {}) {
  const page = await browser.newPage({ viewport, colorScheme: "light", deviceScaleFactor: 1, ...options });
  const errors = { console: [], page: [], HTTP: [], failed: [], external: [] };
  page.on("console", (message) => { if (message.type() === "error") errors.console.push(message.text()); });
  page.on("pageerror", (error) => errors.page.push(error.message));
  page.on("response", (response) => { if (response.status() >= 400) errors.HTTP.push(`${response.status()} ${response.url()}`); });
  page.on("requestfailed", (request) => errors.failed.push(`${request.url()} ${request.failure().errorText}`));
  page.on("request", (request) => { if (new URL(request.url()).origin !== base) errors.external.push(request.url()); });
  await page.addInitScript(() => {
    window.landingViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.landingViolations.push(`${event.effectiveDirective} ${event.blockedURI}`);
    });
    window.landingViewTransitions = 0;
    const transition = document.startViewTransition;
    if (transition) document.startViewTransition = function (...args) {
      window.landingViewTransitions++;
      return transition.apply(this, args);
    };
  });

  const response = await page.goto(base);
  assert.equal(response.status(), 200);
  const csp = response.headers()["content-security-policy"];
  assert.match(csp, /(?:^|; )script-src 'self'; style-src 'self';/);
  assert.doesNotMatch(csp, /unsafe-inline|https?:/);
  await page.evaluate(() => document.fonts.ready);
  await page.locator(toggleSelector).waitFor();
  assert.equal(await page.locator("h1").textContent(), "Remember everything.");
  assert.equal(await page.getByRole("link", { name: "Sign in", exact: true }).count(), 1);
  assert.doesNotMatch(await page.locator("body").innerText(), /\b(?:FSRS|Factory|Quintessence)\b/i);

  return { page, errors };
}

async function assertHealthy({ page, errors }, label) {
  const result = await page.evaluate(() => {
    const { clientWidth, scrollWidth } = document.documentElement;
    const wordmark = document.querySelector(".landing-footer-wordmark");
    const word = document.createRange();
    word.selectNodeContents(wordmark);
    const { left, right } = word.getBoundingClientRect();
    const stage = document.querySelector("[data-landing-stage]");
    return {
      overflow: Math.max(scrollWidth - clientWidth, document.body.scrollWidth - clientWidth, 0),
      wordmarkFits: left >= 0 && right <= clientWidth,
      stageHeight: stage.getBoundingClientRect().height,
      viewportHeight: window.innerHeight,
      views: window.landingViewTransitions,
      csp: window.landingViolations,
    };
  });
  assert.equal(result.overflow, 0, label);
  assert.ok(result.wordmarkFits, `${label}: the actual wordmark text stays in view`);
  assert.equal(result.stageHeight, result.viewportHeight, `${label}: the hero fills one viewport`);
  assert.equal(result.views, 0, label);
  for (const [type, failures] of Object.entries({ ...errors, CSP: result.csp })) {
    assert.deepEqual(failures, [], `${label}: ${type} errors`);
  }
  console.log(`${label} — 0px overflow, 0 console/page/CSP/HTTP errors, 0 failed or external requests, 0 view transitions`);
}

const setMode = async (page, mode) => {
  const toggle = page.locator(toggleSelector);
  await toggle.click();
  assert.equal(await toggle.getAttribute("data-mode"), mode);
  assert.equal(await page.locator("html").getAttribute("data-theme"), mode === "auto" ? null : mode);
  const applying = await page.evaluate(() => [...document.querySelectorAll("meta[data-theme-color]")]
    .filter((meta) => matchMedia(meta.media).matches).map((meta) => meta.content));
  assert.deepEqual(applying, [mode === "dark" ? "#12101A" : "#FFFFFF"]);
};

const shot = (page, name) => page.screenshot({ path: path.join(out, `${name}.png`) });
const scroll = (page, top, behavior = "instant") => page.evaluate(([y, motion]) => {
  scrollTo({ top: y, behavior: motion });
}, [top, behavior]);
const waitForNav = (page, color) => page.waitForFunction(([selector, expected]) => {
  const nav = document.querySelector(selector);
  return nav.classList.contains("is-scrolled") && getComputedStyle(nav).backgroundColor === expected;
}, [navSelector, color]);

async function captureWalkthrough(page) {
  const session = await page.context().newCDPSession(page);
  const frames = [];
  session.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    if (metadata.timestamp !== undefined) frames.push({ data, time: metadata.timestamp });
    session.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await session.send("Page.startScreencast", { format: "jpeg", quality: 94, everyNthFrame: 2 });
  const started = performance.now();
  const at = async (ms) => sleep(Math.max(0, ms - (performance.now() - started)));

  await page.mouse.move(390, 240);
  await at(650);
  await page.mouse.move(990, 315, { steps: 30 });
  await at(3100);
  await scroll(page, 925, "smooth");
  await waitForNav(page, "rgb(255, 255, 255)");
  await at(5600);
  await setMode(page, "dark");
  await waitForNav(page, "rgb(26, 21, 34)");
  await at(6550);
  await page.locator('[data-specimen-step="judged"]').click();
  await at(7350);
  await scroll(page, 1570, "smooth");
  await at(8500);
  await scroll(page, 99999, "smooth");
  await at(13250);
  await session.send("Page.stopScreencast");
  await session.detach();

  assert.ok(frames.length > 35, `Expected a live recording, received ${frames.length} frames`);
  const manifest = [];
  for (let i = 0; i < frames.length; i++) {
    const name = `frame-${i}.jpg`;
    fs.writeFileSync(path.join(temp, name), Buffer.from(frames[i].data, "base64"));
    const next = frames[i + 1];
    manifest.push(`file '${name}'`);
    if (next) manifest.push(`duration ${Math.max(.001, next.time - frames[i].time).toFixed(6)}`);
  }
  const input = path.join(temp, "frames.ffconcat");
  fs.writeFileSync(input, manifest.join("\n") + "\n");
  const dest = path.join(out, "walkthrough.mp4");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", input,
    "-vf", "fps=30,tpad=stop_mode=clone:stop_duration=13", "-t", "13.2",
    "-an", "-c:v", "libx264", "-preset", "fast", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart", dest]);
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,width,height:format=duration",
    "-of", "json", dest], { encoding: "utf8" }));
  assert.deepEqual(probe.streams[0], { codec_name: "h264", ...desktop });
  assert.ok(Number(probe.format.duration) >= 12 && Number(probe.format.duration) <= 14, "12–14 second recording");
  const video = fs.readFileSync(dest);
  assert.ok(video.indexOf("moov") > 0 && video.indexOf("moov") < video.indexOf("mdat"), "Faststart metadata before video");
  console.log(`walkthrough.mp4 — ${probe.format.duration}s H.264 faststart`);
}

try {
  await waitForServer();
  fs.mkdirSync(out, { recursive: true });
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
    headless: false,
    env: { ...process.env, DISPLAY: process.env.DISPLAY || ":0" },
    args: ["--window-size=1440,1040", "--window-position=0,0", "--hide-scrollbars"],
  });

  const wide = await newLanding(desktop);
  const { page } = wide;
  assert.equal(await page.locator(toggleSelector).getAttribute("data-mode"), "auto");
  const toggleSize = await page.locator(toggleSelector).boundingBox();
  assert.equal(toggleSize.width, 36);
  assert.equal(toggleSize.height, 36);
  await setMode(page, "light");
  await shot(page, "hero-desktop");
  await setMode(page, "dark");
  await page.mouse.move(540, 230);
  await shot(page, "hero-dark");
  await assertHealthy(wide, "1440×900 Dark");
  await setMode(page, "auto");
  await scroll(page, 99999);
  await waitForNav(page, "rgb(255, 255, 255)");
  await shot(page, "footer-desktop");
  await assertHealthy(wide, "1440×900 Light");
  await page.close();

  const mobile = await newLanding(phone, { isMobile: true, hasTouch: true });
  await shot(mobile.page, "hero-mobile");
  await assertHealthy(mobile, "390×844 Light");
  await mobile.page.locator(toggleSelector).tap();
  await mobile.page.locator(toggleSelector).tap();
  assert.equal(await mobile.page.locator("html").getAttribute("data-theme"), "dark");
  await mobile.page.locator(".landing-cue").tap();
  assert.equal(new URL(mobile.page.url()).hash, "#practice");
  for (const step of ["prompt", "answer", "judged"]) {
    await mobile.page.locator(`[data-specimen-step="${step}"]`).tap();
    assert.equal(await mobile.page.locator(`[data-specimen-step="${step}"]`).getAttribute("aria-pressed"), "true");
  }
  await assertHealthy(mobile, "390×844 Dark");
  await mobile.page.close();

  const still = await newLanding(phone, { isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  const field = still.page.locator("[data-constellation]");
  const staticField = await field.evaluate((canvas) => canvas.toDataURL());
  await still.page.waitForTimeout(300);
  assert.equal(await field.evaluate((canvas) => canvas.toDataURL()), staticField);
  await assertHealthy(still, "390×844 Reduced motion");
  await still.page.close();

  const account = await newLanding(phone, { isMobile: true, hasTouch: true });
  const accountPage = account.page;
  await Promise.all([accountPage.waitForURL(base + "/signup"), accountPage.locator(".hero .btn-accent").tap()]);
  await accountPage.waitForLoadState("networkidle");
  await accountPage.goBack();
  await accountPage.waitForLoadState("networkidle");
  await Promise.all([accountPage.waitForURL(base + "/signin"), accountPage.getByRole("link", { name: "Sign in", exact: true }).tap()]);
  await accountPage.waitForLoadState("networkidle");
  await accountPage.goBack();
  await accountPage.waitForLoadState("networkidle");
  await assertHealthy(account, "390×844 Trial and sign-in return");
  await accountPage.close();

  const walkthrough = await newLanding(desktop);
  await setMode(walkthrough.page, "light");
  await captureWalkthrough(walkthrough.page);
  await assertHealthy(walkthrough, "1440×900 Walkthrough");
} finally {
  await browser?.close();
  if (server.exitCode === null) server.kill("SIGTERM");
  await exited;
  fs.rmSync(temp, { recursive: true, force: true });
}

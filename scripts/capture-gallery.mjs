// capture-gallery.mjs: captures Scry's living gallery (gallery/screens, gallery/stories)
// from the real binary (SCRY_MODE=test, seeded demo data, 127.0.0.1) in headed Chrome.
//
//   make build && DISPLAY=:0 node scripts/capture-gallery.mjs [bin/scry] [gallery-dir] [--screens-only]
//
// Screens are 1x PNGs at exactly 1440x900 (desktop) and 390x844 (phone), light theme.
// Walkthroughs are recorded at 1440x900 and transcoded with ffmpeg to small H.264 MP4s and WebP posters.
// Prints a JSON summary (paths, sha256, size, duration) for gallery/manifest.json.
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const screensOnly = args.includes("--screens-only");
const [binary, directory] = args.filter(arg => arg !== "--screens-only");
const bin = path.resolve(binary || process.env.SCRY_BIN || "bin/scry");
const out = path.resolve(directory || "gallery");
const screensDir = path.join(out, "screens"), storiesDir = path.join(out, "stories");
for (const d of screensOnly ? [screensDir] : [screensDir, storiesDir]) fs.mkdirSync(d, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-gallery-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
// Read from the seed constants (never printed by the app) only to sign in.
const seed = fs.readFileSync(new URL("../internal/app/seed.go", import.meta.url), "utf8");
const demoEmail = seed.match(/DemoEmail\s*=\s*"([^"]+)"/)[1], demoPass = seed.match(/DemoPassword\s*=\s*"([^"]+)"/)[1];

const DESKTOP = { width: 1440, height: 900 }, PHONE = { width: 390, height: 844 };
let portSeq = 18400;

async function withServer(name, fn) {
  const port = portSeq++, base = `http://127.0.0.1:${port}`;
  const child = spawn(bin, [], { env: { PATH: process.env.PATH, PORT: String(port), SCRY_MODE: "test", SCRY_SEED_DEMO: "1",
    SCRY_DB: path.join(tmp, name + ".db"), SCRY_TEST_JUDGMENTS: "close" }, stdio: ["ignore", "ignore", "ignore"] });
  try {
    for (let i = 0; ; i++) {
      try { if ((await fetch(base + "/healthz")).ok) break; } catch {}
      if (i > 600) throw new Error("server never became healthy");
      await new Promise(r => setTimeout(r, 50));
    }
    return await fn(base);
  } finally {
    child.kill("SIGTERM");
    await once(child, "exit").catch(() => {});
  }
}

async function session(base, viewport, phone, video) {
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: false,
    args: ["--no-sandbox", `--window-size=${viewport.width},${viewport.height + 140}`] });
  const ctx = await browser.newContext({ viewport, colorScheme: "light", isMobile: phone, hasTouch: phone, deviceScaleFactor: 1,
    ...(video ? { recordVideo: { dir: video, size: viewport } } : {}) });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", r => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
  const settle = async (ms = 250) => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(ms); };
  const tap = loc => phone ? loc.tap() : loc.click();
  const signIn = async () => {
    await page.goto(base + "/signin");
    await page.locator("#email").fill(demoEmail);
    await page.locator("#password").fill(demoPass);
    await Promise.all([page.waitForURL("**/study**"), page.locator("main button[type=submit], main button.btn-accent").first().click()]);
    await page.waitForSelector("[data-asking]");
    await settle();
  };
  const answer = async (text, delay = 0) => {
    const input = page.locator("[data-answer-input]");
    await input.click();
    await input.pressSequentially(text, { delay });
    await Promise.all([page.waitForSelector("[data-review]"), phone ? page.locator("[data-check]").tap() : input.press("Enter")]);
    await page.waitForFunction(() => document.querySelector("[data-verdict-label]")?.textContent.trim());
    await settle();
  };
  const scrollToDiff = async () => {
    await page.evaluate(() => {
      const r = document.querySelector("#word-comparison").getBoundingClientRect();
      scrollBy({ top: r.top - 96, behavior: "instant" });
    });
    await settle(300);
  };
  const close = async () => {
    const v = page.video();
    await ctx.close();
    await browser.close();
    if (errors.length) throw new Error("page errors: " + errors.join("; "));
    return v ? v.path() : null;
  };
  return { page, settle, tap, signIn, answer, scrollToDiff, close };
}

const summary = { screens: {}, stories: {} };
const sha = f => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");

// ---- Screens ---------------------------------------------------------------
for (const [label, viewport, phone] of [["desktop", DESKTOP, false], ["mobile", PHONE, true]]) {
  await withServer("screens-" + label, async base => {
    const s = await session(base, viewport, phone);
    const shot = async name => {
      await s.settle();
      const file = path.join(screensDir, `${name}-${label}.png`);
      await s.page.screenshot({ path: file });
      summary.screens[`${name}-${label}`] = { path: path.relative(process.cwd(), file), sha256: sha(file) };
    };
    await s.page.goto(base + "/");
    await shot("home");
    await s.signIn();
    await shot("study");
    await s.page.goto(base + "/study/idea/17");
    await s.page.waitForSelector("[data-asking]");
    await s.answer("I believe in God the Father, Maker of heaven and earth");
    await s.scrollToDiff();
    await shot("review-diff");
    await s.page.goto(base + "/library?view=map");
    await s.page.waitForSelector("[data-map-board]:not([hidden])");
    await shot("knowledge-map");
    await s.page.goto(base + "/library");
    await shot("library");
    await s.close();
  });
}

// ---- Walkthroughs ------------------------------------------------------------
async function walkthrough(id, viewport, phone, steps) {
  const raw = fs.mkdtempSync(path.join(tmp, id + "-"));
  await withServer("story-" + id, async base => {
    const s = await session(base, viewport, phone, raw);
    await steps(s, base);
    const webm = await s.close();
    const mp4 = path.join(storiesDir, id + ".mp4");
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", webm, "-an", "-c:v", "libx264", "-preset", "slow", "-crf", "30",
      "-r", "12", "-pix_fmt", "yuv420p", "-vf", `scale=${phone ? PHONE.width : 1280}:-2`, "-movflags", "+faststart", mp4]);
    const poster = path.join(storiesDir, id + ".webp");
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-sseof", "-1", "-i", mp4, "-frames:v", "1",
      "-c:v", "libwebp", "-quality", "85", poster]);
    const duration = +execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4]).toString().trim();
    summary.stories[id] = { path: path.relative(process.cwd(), mp4), sha256: sha(mp4), bytes: fs.statSync(mp4).size, duration_sec: Math.round(duration * 10) / 10, poster: path.relative(process.cwd(), poster) };
  });
}

if (screensOnly) {
  console.log(JSON.stringify(summary, null, 2));
  process.exit(0);
}

async function studyAndReview(s, base) {
  const { page } = s;
  await s.signIn();
  await page.waitForTimeout(1500);
  const keys = page.locator(".shortcuts-trigger");
  await s.tap(keys);
  await page.waitForTimeout(1400);
  await page.keyboard.press("Escape");
  await s.answer("Alpha", 90);            // model-judged card: Almost, canonical answer inline
  await page.waitForTimeout(2500);
  await page.goto(base + "/study/idea/17"); // exact text: missing-word pills
  await page.waitForSelector("[data-asking]");
  await page.waitForTimeout(1200);
  await s.answer("I believe in God the Father, Maker of heaven and earth", 35);
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const r = document.querySelector("#word-comparison").getBoundingClientRect();
    scrollBy({ top: r.top - 96, behavior: "smooth" });
  });
  await page.waitForTimeout(3000);
}

async function mapAndLibrary(s, base) {
  const { page } = s;
  await s.signIn();
  await page.goto(base + "/study/idea/17");
  for (let n = 0; n < 30 && !/\/study\/done/.test(page.url()); n++) {
    if (await page.locator("[data-review]").count()) {
      await Promise.all([page.waitForLoadState("load"), s.tap(page.locator("[data-next]"))]);
      await page.waitForFunction(() => document.querySelector("[data-asking], [data-session-done]") || location.pathname.includes("done"), null, { timeout: 10000 }).catch(() => {});
    } else if (await page.locator("[data-asking]").count()) {
      await page.locator("[data-answer-input]").fill("I believe");
      await Promise.all([page.waitForSelector("[data-review]"), s.tap(page.locator("[data-check]"))]);
    } else break;
  }
  await page.waitForSelector("[data-session-done]");
  await s.settle();
  await page.waitForTimeout(2000);        // Done: "Next review"
  await page.goto(base + "/library?view=map");
  await page.waitForSelector("[data-map-board]:not([hidden])");
  await page.waitForTimeout(2200);        // parent folders roll up descendant counts
  await page.evaluate(() => scrollBy({ top: 500, behavior: "smooth" }));
  await page.waitForTimeout(1500);
  await page.goto(base + "/library");
  await s.settle();
  await page.waitForTimeout(2000);        // Library rows with quiet Copy ID
  const fb = page.locator("[data-feedback-open]");
  await s.tap(fb);                        // footer Feedback opens the feedback sheet
  await page.waitForTimeout(2500);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
}

for (const [id, steps] of [["study-and-review-flow", studyAndReview], ["knowledge-map-and-library", mapAndLibrary]]) {
  await walkthrough(id, DESKTOP, false, steps);
  await walkthrough(`${id}-mobile`, PHONE, true, steps);
}

for (const [k, v] of Object.entries(summary.stories)) {
  if (v.bytes > 1.2 * 1024 * 1024) throw new Error(`${k} is ${v.bytes} bytes, over 1.2 MB`);
}
console.log(JSON.stringify(summary, null, 2));

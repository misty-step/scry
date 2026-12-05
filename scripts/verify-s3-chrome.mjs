// verify-s3-chrome.mjs: headed-Chrome proof of the S3 signed-in chrome
// (Study-centred navigation, the More menu, the 36 px theme toggle, the
// Settings console and the studio footer) against the real binary in test
// mode with seeded demo data.
//
//   make build && DISPLAY=:0 node scripts/verify-s3-chrome.mjs [bin/scry] [out-dir] [--no-video]
//
// Writes nav-study-light.png, nav-study-dark.png, settings-desktop.png,
// footer-desktop.png, mobile-390.png and walkthrough.mp4 (H.264, faststart)
// into out-dir, and fails on any console error, page error, CSP violation,
// HTTP error or sideways overflow at 1440x900 and 390x844.
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const noVideo = args.includes("--no-video");
const [binary, directory] = args.filter(a => !a.startsWith("--"));
const bin = path.resolve(binary || "bin/scry");
const out = path.resolve(directory || process.env.EVOKE_OUT || "s3-proof");
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-s3-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
const seed = fs.readFileSync(new URL("../internal/app/seed.go", import.meta.url), "utf8");
const demoEmail = seed.match(/DemoEmail\s*=\s*"([^"]+)"/)[1], demoPass = seed.match(/DemoPassword\s*=\s*"([^"]+)"/)[1];
const DESKTOP = { width: 1440, height: 900 }, PHONE = { width: 390, height: 844 };
const port = 18700 + Math.floor(Math.random() * 200), base = `http://127.0.0.1:${port}`;
const report = { errors: [], overflow: {}, checks: [] };

const child = spawn(bin, [], { env: { PATH: process.env.PATH, PORT: String(port), SCRY_MODE: "test", SCRY_SEED_DEMO: "1",
  SCRY_DB: path.join(tmp, "s3.db") }, stdio: ["ignore", "ignore", "ignore"] });
for (let i = 0; ; i++) {
  try { if ((await fetch(base + "/healthz")).ok) break; } catch {}
  if (i > 600) throw new Error("server never became healthy");
  await new Promise(r => setTimeout(r, 50));
}

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: false,
  args: ["--no-sandbox", `--window-size=${DESKTOP.width},${DESKTOP.height + 140}`] });

function check(ok, what) {
  report.checks.push({ ok, what });
  if (!ok) report.errors.push("check failed: " + what);
}

async function open(viewport, phone, video) {
  const ctx = await browser.newContext({ viewport, colorScheme: "light", isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const tag = phone ? "390" : "1440";
  page.on("pageerror", e => report.errors.push(`[${tag}] pageerror ${e.message}`));
  page.on("console", m => { if (m.type() === "error") report.errors.push(`[${tag}] console ${m.text()}`); });
  page.on("response", r => { if (r.status() >= 400) report.errors.push(`[${tag}] HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", e => console.error("CSP " + e.violatedDirective + " " + e.blockedURI));
  });
  const settle = async (ms = 250) => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(ms); };
  const overflow = async label => {
    const o = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
    report.overflow[`${tag} ${label}`] = o;
    if (o > 0) report.errors.push(`[${tag}] ${label} overflows sideways by ${o}px`);
  };
  await page.goto(base + "/signin");
  await page.locator("#email").fill(demoEmail);
  await page.locator("#password").fill(demoPass);
  await Promise.all([page.waitForURL("**/study**"), page.locator("main button[type=submit], main button.btn-accent").first().click()]);
  await settle();
  return { ctx, page, settle, overflow };
}

// ---- Stills -----------------------------------------------------------------
{
  const { ctx, page, settle, overflow } = await open(DESKTOP, false);
  await page.goto(base + "/study"); await settle(400);
  check(await page.locator(".nav > a[href='/study'][aria-current]").count() === 1, "Study is current and first in the bar");
  check(await page.locator(".nav > a[href='/library'], .nav > a[href='/learn']").count() === 0, "Library and Create are not in the bar");
  const box = await page.locator("[data-theme-toggle]").boundingBox();
  check(box && Math.round(box.width) === 36 && Math.round(box.height) === 36, `theme toggle is 36x36 (got ${box && box.width}x${box && box.height})`);
  check(await page.locator("[data-theme-toggle]").count() === 1, "one theme toggle");
  await overflow("study");
  await page.locator(".nav-more-toggle").click(); await settle(200);
  check(await page.locator(".nav-menu a[href='/library']").isVisible(), "More opens on Library and Create");
  await page.screenshot({ path: path.join(out, "nav-study-light.png") });
  await page.keyboard.press("Escape"); await settle(100);
  check(!(await page.locator("[data-nav-more]").evaluate(d => d.open)), "Escape closes More");
  // Dark: Light -> Dark via the toggle (Auto -> Light -> Dark).
  const mode = () => page.locator("[data-theme-toggle]").getAttribute("data-mode");
  while (await mode() !== "dark") { await page.locator("[data-theme-toggle]").click(); await settle(150); }
  check(await page.evaluate(() => document.documentElement.dataset.theme) === "dark", "toggle applies Dark at once");
  await page.locator(".nav-more-toggle").click(); await settle(200);
  await page.screenshot({ path: path.join(out, "nav-study-dark.png") });
  await page.keyboard.press("Escape");
  // Back to Light for the remaining stills; the save persists across loads.
  while (await mode() !== "light") { await page.locator("[data-theme-toggle]").click(); await settle(150); }
  await page.waitForTimeout(400);
  await page.goto(base + "/settings"); await settle(400);
  check(await page.evaluate(() => document.documentElement.dataset.theme) === "light", "the toggle's choice is saved");
  await overflow("settings");
  await page.screenshot({ path: path.join(out, "settings-desktop.png"), fullPage: true });
  for (const p of ["/library", "/learn", "/billing", "/shelf"]) { await page.goto(base + p); await settle(200); await overflow(p); }
  await page.goto(base + "/library"); await settle(300);
  await page.locator("footer.foot-app").scrollIntoViewIfNeeded(); await settle(300);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await settle(300);
  await page.screenshot({ path: path.join(out, "footer-desktop.png") });
  const ext = await page.$$eval("footer.foot-app a[href^='http']", as => as.map(a => [a.target, a.rel]));
  check(ext.length >= 3 && ext.every(([t, r]) => t === "_blank" && r === "noopener noreferrer"), "footer external links open safely");
  // Reset to Auto for the next contexts.
  while (await mode() !== "system") { await page.locator("[data-theme-toggle]").click(); await settle(150); }
  await page.waitForTimeout(400);
  await ctx.close();
}
{
  const { ctx, page, settle, overflow } = await open(PHONE, true);
  for (const p of ["/study", "/library", "/learn", "/settings", "/billing", "/shelf"]) { await page.goto(base + p); await settle(200); await overflow(p); }
  await page.goto(base + "/study"); await settle(300);
  await page.locator(".nav-more-toggle").tap(); await settle(200);
  check(await page.locator(".nav-menu a[href='/learn']").isVisible(), "More opens on a phone");
  await overflow("study with More open");
  await page.screenshot({ path: path.join(out, "mobile-390.png") });
  const box = await page.locator("[data-theme-toggle]").boundingBox();
  check(box && Math.round(box.width) === 36, "phone toggle is 36 px");
  await ctx.close();
}

// ---- Walkthrough --------------------------------------------------------------
if (!noVideo) {
  // Frames come from the headed tab's own compositor (CDP screencast) and
  // are encoded by the system ffmpeg with their real timings.
  const vdir = path.join(tmp, "video");
  fs.mkdirSync(vdir, { recursive: true });
  const { ctx, page, settle } = await open(DESKTOP, false);
  await page.goto(base + "/study"); await settle(400);
  const cdp = await ctx.newCDPSession(page);
  const frames = [];
  cdp.on("Page.screencastFrame", async f => {
    const file = path.join(vdir, `f${String(frames.length).padStart(5, "0")}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, "base64"));
    frames.push({ file, t: f.metadata.timestamp });
    try { await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }); } catch {}
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: DESKTOP.width, maxHeight: DESKTOP.height, everyNthFrame: 1 });
  const t0 = Date.now();
  await page.goto(base + "/study"); await settle(900);                  // Study-centred nav
  await page.locator(".nav-more-toggle").hover(); await page.waitForTimeout(300);
  await page.locator(".nav-more-toggle").click(); await page.waitForTimeout(1100);   // Library / Create in More
  await page.locator(".nav-menu a[href='/library']").hover(); await page.waitForTimeout(400);
  await page.locator(".nav-menu a[href='/library']").click(); await settle(1100);
  await page.locator(".nav-settings").click(); await settle(900);       // Settings
  for (const id of ["#voice-tokens", "#appearance-notifications", "#account-billing"]) {
    await page.locator(`.setting-index a[href='${id}']`).click(); await page.waitForTimeout(500);
  }
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" }));
  await page.waitForTimeout(1200);                                       // the studio footer
  await page.locator(".foot-mark").hover(); await page.waitForTimeout(700);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
  await page.waitForTimeout(700);
  await page.locator("[data-theme-toggle]").click(); await page.waitForTimeout(700);  // Light
  await page.locator("[data-theme-toggle]").click(); await page.waitForTimeout(900);  // Dark
  await page.goto(base + "/study"); await settle(700);
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" }));
  await page.waitForTimeout(1300);
  const seconds = (Date.now() - t0) / 1000;
  await cdp.send("Page.stopScreencast");
  await page.waitForTimeout(200);
  await ctx.close();
  const end = frames[0].t + seconds;
  let list = "";
  frames.forEach((f, i) => {
    const next = i + 1 < frames.length ? frames[i + 1].t : end;
    list += `file '${f.file}'\nduration ${Math.max(0.001, next - f.t).toFixed(4)}\n`;
  });
  list += `file '${frames[frames.length - 1].file}'\n`;
  fs.writeFileSync(path.join(vdir, "frames.txt"), list);
  const mp4 = path.join(out, "walkthrough.mp4");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", path.join(vdir, "frames.txt"),
    "-vf", "fps=30,scale=1440:900:flags=lanczos,format=yuv420p", "-t", "15", "-c:v", "libx264", "-preset", "slow", "-crf", "20",
    "-movflags", "+faststart", "-an", mp4]);
  report.walkthroughSeconds = seconds;
  const dur = parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4]).toString());
  report.videoSeconds = dur;
  check(dur >= 12 && dur <= 15.2, `walkthrough is 12-15 s (got ${dur})`);
}

await browser.close();
child.kill("SIGTERM");
await once(child, "exit").catch(() => {});
fs.writeFileSync(path.join(out, "s3-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(report.errors.length ? 1 : 0);

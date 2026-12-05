#!/usr/bin/env node
// verify-slice141.mjs: check Slice 141 ([S141-1] stage, [S141-2] header
// reveal and theme toggle, [S141-3] grand footer) on the real running path,
// in a real headed Chrome.
//
//   make build
//   DISPLAY=:0 node scripts/verify-slice141.mjs --bin ./bin/scry --out "$EVOKE_OUT" [--port 18141] [--video]
//
// It starts its own Scry (SCRY_MODE=test, SCRY_SEED_DEMO=1) on a fresh
// SQLite file in a new temporary directory with no provider keys, then:
//
//   - hero-desktop.png  1440x900 light, the stage at the top
//   - hero-dark.png     1440x900 dark (chosen with the header toggle)
//   - footer-desktop.png 1440x900, scrolled to the grand footer
//   - hero-mobile.png   390x844 (DPR 3, touch), light
//   - walkthrough.mp4   (with --video) 1440x900: the live stage and the
//                       pointer lantern -> scroll (header veils, then turns
//                       solid with its rule) -> toggle to Dark -> the footer
//
// and asserts, for every page: 0 console errors, 0 page errors, 0 CSP
// violations, 0 failed requests, 0 responses >= 400, 0 px of sideways
// overflow; the stage is at least the viewport tall and its canvas is
// drawn (not blank); the header is transparent at the top and solid with a
// 1 px rule past the stage; the toggle is 36x36, steps Auto -> Light ->
// Dark -> Auto and never calls document.startViewTransition; external
// footer links open in a new tab with rel="noopener noreferrer"; the page
// has no inline <script> or <style>. Exit 0 only when every check passes.

import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => {
  if (v.startsWith("--")) a.push([v.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "1"]);
  return a;
}, []));
const BIN = path.resolve(args.bin || "bin/scry");
const OUT = path.resolve(args.out || process.env.EVOKE_OUT || "out");
const PORT = Number(args.port || 18141);
const VIDEO = !!args.video;
const CHROME = process.env.CHROME_BIN || "/usr/bin/google-chrome";
const BASE = `http://127.0.0.1:${PORT}`;

fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-s141-"));
const failures = [];
const fail = (m) => { failures.push(m); console.error("FAIL " + m); };
const ok = (m) => console.log("ok   " + m);

async function boot() {
  const env = { PATH: process.env.PATH, HOME: tmp, SCRY_MODE: "test", SCRY_SEED_DEMO: "1", PORT: String(PORT), SCRY_DB: path.join(tmp, "scry.db") };
  const proc = spawn(BIN, [], { env, stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout.on("data", () => {});
  proc.stderr.on("data", () => {});
  for (let i = 0; i < 600; i++) {
    try { const r = await fetch(BASE + "/healthz"); if (r.ok) return proc; } catch { /* booting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error("scry did not boot");
}

function watch(page, name) {
  const errs = [];
  page.on("console", (m) => { if (m.type() === "error") errs.push(`${name} console: ${m.text()}`); });
  page.on("pageerror", (e) => errs.push(`${name} pageerror: ${e.message}`));
  page.on("requestfailed", (r) => errs.push(`${name} requestfailed: ${r.url()} ${r.failure() && r.failure().errorText}`));
  page.on("response", (r) => { if (r.status() >= 400) errs.push(`${name} http ${r.status()}: ${r.url()}`); });
  return errs;
}

const INSTRUMENT = () => {
  window.__csp = [];
  document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));
  window.__vt = 0;
  const vt = Document.prototype.startViewTransition;
  if (vt) Document.prototype.startViewTransition = function () { window.__vt++; return vt.apply(this, arguments); };
};

async function pageChecks(page, name) {
  const r = await page.evaluate(() => {
    const de = document.documentElement;
    const stage = document.querySelector("[data-stage]");
    const canvas = document.querySelector("[data-constellation]");
    let drawn = 0;
    if (canvas) {
      const c = canvas.getContext("2d");
      const d = c.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < d.length; i += 4 * 97) if (d[i] > 0) drawn++;
    }
    return {
      overflow: Math.max(de.scrollWidth, document.body.scrollWidth) - de.clientWidth,
      csp: window.__csp.slice(),
      vt: window.__vt,
      stageH: stage ? stage.getBoundingClientRect().height : 0,
      vh: window.innerHeight,
      drawn,
      inlineScripts: 0, inlineStyles: 0,
      h1: document.querySelector("h1") && document.querySelector("h1").textContent,
      ext: [...document.querySelectorAll("a[href^='http']")].map((a) => ({ href: a.href, target: a.target, rel: a.rel })),
    };
  });
  const raw = await (await fetch(BASE + "/")).text();
  r.inlineScripts = (raw.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || []).length;
  r.inlineStyles = (raw.match(/<style\b|\sstyle="/g) || []).length;
  r.overflow <= 0 ? ok(`${name}: no sideways overflow`) : fail(`${name}: ${r.overflow}px sideways overflow`);
  r.csp.length === 0 ? ok(`${name}: no CSP violations`) : fail(`${name}: CSP ${r.csp.join("; ")}`);
  r.vt === 0 ? ok(`${name}: no startViewTransition`) : fail(`${name}: ${r.vt} startViewTransition calls`);
  r.stageH >= r.vh - 1 ? ok(`${name}: stage ${r.stageH}px >= viewport ${r.vh}px`) : fail(`${name}: stage ${r.stageH}px < viewport ${r.vh}px`);
  r.drawn > 50 ? ok(`${name}: constellation drawn (${r.drawn} lit samples)`) : fail(`${name}: canvas looks blank (${r.drawn})`);
  r.inlineScripts === 0 && r.inlineStyles === 0 ? ok(`${name}: no inline script or style`) : fail(`${name}: inline scripts ${r.inlineScripts}, styles ${r.inlineStyles}`);
  r.h1 === "Remember everything." ? ok(`${name}: headline`) : fail(`${name}: h1 = ${r.h1}`);
  for (const a of r.ext) {
    if (a.target !== "_blank" || !/noopener/.test(a.rel) || !/noreferrer/.test(a.rel)) fail(`${name}: external link ${a.href} target=${a.target} rel=${a.rel}`);
  }
  return r;
}

async function headerState(page) {
  return page.evaluate(() => {
    const t = document.querySelector("header.top");
    const cs = getComputedStyle(t);
    return { bg: cs.backgroundColor, border: cs.borderBottomColor, pos: cs.position, cls: t.className };
  });
}
const transparent = (c) => c === "rgba(0, 0, 0, 0)" || /, 0\)$/.test(c);

async function desktop(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: "light",
  });
  await ctx.addInitScript(INSTRUMENT);
  const page = await ctx.newPage();
  const errs = watch(page, "desktop");
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  // The walkthrough is Chrome's own screencast (CDP), every frame kept
  // with its timestamp and encoded by the system ffmpeg.
  const frames = [];
  let cdp = null;
  if (VIDEO) {
    cdp = await ctx.newCDPSession(page);
    cdp.on("Page.screencastFrame", async (f) => {
      frames.push({ data: f.data, t: f.metadata.timestamp });
      try { await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }); } catch { /* closing */ }
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });
  }
  await page.waitForTimeout(VIDEO ? 1600 : 900);

  // The pointer lantern drifts across the stage.
  await page.mouse.move(900, 300);
  for (let i = 0; i <= 24; i++) { await page.mouse.move(820 + i * 18, 320 + Math.sin(i / 4) * 120); await page.waitForTimeout(VIDEO ? 60 : 10); }
  await page.mouse.move(1430, 60);
  await page.waitForTimeout(VIDEO ? 500 : 200);
  await page.screenshot({ path: path.join(OUT, "hero-desktop.png") });
  ok("hero-desktop.png");
  await pageChecks(page, "desktop light");

  let h = await headerState(page);
  transparent(h.bg) && transparent(h.border) && h.pos === "fixed" ? ok("header: clear and fixed over the stage") : fail(`header at top: ${JSON.stringify(h)}`);
  const toggle = page.locator("[data-theme-toggle]");
  const box = await toggle.boundingBox();
  box && Math.round(box.width) === 36 && Math.round(box.height) === 36 ? ok("toggle is 36x36") : fail(`toggle box ${JSON.stringify(box)}`);
  (await toggle.getAttribute("aria-label")) === "Theme: Auto. Switch to Light." ? ok("toggle starts on Auto") : fail("toggle label " + (await toggle.getAttribute("aria-label")));

  // Scroll: veiled within the stage, solid with its rule once past it.
  for (let y = 0; y <= 420; y += 30) { await page.mouse.wheel(0, 30); await page.waitForTimeout(VIDEO ? 35 : 5); }
  await page.waitForTimeout(350);
  h = await headerState(page);
  /is-veiled/.test(h.cls) && !transparent(h.bg) ? ok("header veils inside the stage") : fail(`header in stage: ${JSON.stringify(h)}`);
  for (let y = 0; y <= 700; y += 35) { await page.mouse.wheel(0, 35); await page.waitForTimeout(VIDEO ? 30 : 5); }
  await page.waitForTimeout(400);
  h = await headerState(page);
  /is-solid/.test(h.cls) && h.bg === "rgb(255, 255, 255)" && !transparent(h.border) ? ok("header solid with its rule past the stage") : fail(`header past stage: ${JSON.stringify(h)}`);
  await page.waitForTimeout(VIDEO ? 900 : 100);

  // Dark: Auto -> Light -> Dark with the toggle.
  await toggle.click();
  await page.waitForTimeout(VIDEO ? 500 : 100);
  (await page.getAttribute("html", "data-theme")) === "light" ? ok("toggle -> Light") : fail("toggle did not go to Light");
  await toggle.click();
  await page.waitForTimeout(VIDEO ? 700 : 200);
  (await page.getAttribute("html", "data-theme")) === "dark" ? ok("toggle -> Dark") : fail("toggle did not go to Dark");
  const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  bodyBg === "rgb(18, 16, 26)" ? ok("dark page ground") : fail("dark ground " + bodyBg);
  for (let i = 0; i < 18; i++) { await page.mouse.wheel(0, -60); await page.waitForTimeout(VIDEO ? 25 : 5); }
  await page.waitForTimeout(500);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.mouse.move(980, 420);
  for (let i = 0; i <= 16; i++) { await page.mouse.move(960 + i * 14, 380 + Math.cos(i / 3) * 90); await page.waitForTimeout(VIDEO ? 50 : 10); }
  await page.mouse.move(1430, 60);
  await page.waitForTimeout(VIDEO ? 700 : 300);
  await page.screenshot({ path: path.join(OUT, "hero-dark.png") });
  ok("hero-dark.png");
  await pageChecks(page, "desktop dark");

  // Back to light for the footer proof, then the footer.
  await toggle.click();
  await page.waitForTimeout(200);
  (await page.getAttribute("html", "data-theme")) === null && (await toggle.getAttribute("aria-label")) === "Theme: Auto. Switch to Light." ? ok("toggle -> Auto again") : fail("toggle did not return to Auto");
  const total = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  const steps = 40;
  for (let i = 1; i <= steps; i++) {
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), Math.round((total * i) / steps));
    await page.waitForTimeout(VIDEO ? 55 : 5);
  }
  await page.waitForTimeout(400);
  // Playful polish: the giant letters answer the pointer, the eye follows.
  const letters = page.locator("[data-grand-word] span");
  for (let i = 0; i < 4; i++) { const b = await letters.nth(i).boundingBox(); if (b) { await page.mouse.move(b.x + b.width / 2, b.y + 40, { steps: 6 }); await page.waitForTimeout(VIDEO ? 260 : 30); } }
  await page.mouse.move(700, 300, { steps: 8 });
  await page.waitForTimeout(VIDEO ? 600 : 300);
  await page.screenshot({ path: path.join(OUT, "footer-desktop.png") });
  ok("footer-desktop.png");
  const ext = await page.$$eval("footer a[target=_blank]", (as) => as.map((a) => a.rel));
  ext.length >= 2 && ext.every((r) => r === "noopener noreferrer") ? ok(`${ext.length} external footer links open safely`) : fail("external footer links " + JSON.stringify(ext));
  await page.waitForTimeout(VIDEO ? 900 : 0);

  const final = await page.evaluate(() => ({ overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth, csp: window.__csp, vt: window.__vt }));
  final.overflow <= 0 && final.csp.length === 0 && final.vt === 0 ? ok("desktop walkthrough clean") : fail("desktop walkthrough " + JSON.stringify(final));
  errs.length ? errs.forEach(fail) : ok("desktop: 0 console/page/request/HTTP errors");
  if (cdp) {
    await cdp.send("Page.stopScreencast");
    const dir = fs.mkdtempSync(path.join(tmp, "frames-"));
    let list = "";
    // Stalls while a still is taken or a check runs are cut to one frame
    // time, then the whole is fitted to 13 s at its own pace.
    const gaps = frames.map((f, i) => (i + 1 < frames.length ? Math.min(1 / 15, Math.max(0.001, frames[i + 1].t - f.t)) : 0.5));
    const fit = 13 / gaps.reduce((a, b) => a + b, 0);
    frames.forEach((f, i) => {
      const name = path.join(dir, `f${String(i).padStart(5, "0")}.jpg`);
      fs.writeFileSync(name, Buffer.from(f.data, "base64"));
      const dur = gaps[i] * fit;
      list += `file '${name}'\nduration ${dur.toFixed(4)}\n`;
    });
    list += `file '${path.join(dir, `f${String(frames.length - 1).padStart(5, "0")}.jpg`)}'\n`;
    fs.writeFileSync(path.join(dir, "list.txt"), list);
    const mp4 = path.join(OUT, "walkthrough.mp4");
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"),
      "-vf", "scale=1440:900:flags=lanczos,fps=30", "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", mp4]);
    const dur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4]).toString().trim());
    ok(`walkthrough.mp4 ${dur.toFixed(1)}s`);
    if (dur < 12 || dur > 14.5) fail(`walkthrough is ${dur.toFixed(1)}s, want 12-14s`);
  }
  await ctx.close();
}

async function phone(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: "light" });
  await ctx.addInitScript(INSTRUMENT);
  const page = await ctx.newPage();
  const errs = watch(page, "phone");
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(OUT, "hero-mobile.png") });
  ok("hero-mobile.png");
  await pageChecks(page, "phone light");
  const fit = await page.evaluate(() => {
    const b = document.querySelector(".hero-act .btn").getBoundingClientRect();
    const terms = document.querySelector("[data-trial-terms]").getBoundingClientRect();
    return { btnBottom: b.bottom, termsBottom: terms.bottom, vh: innerHeight, btnLeft: b.left, btnRight: innerWidth - b.right };
  });
  fit.termsBottom <= fit.vh ? ok("phone: action and terms in the first screen") : fail("phone: terms below the fold " + JSON.stringify(fit));
  Math.round(fit.btnLeft) === 16 && Math.round(fit.btnRight) === 16 ? ok("phone: action 16px from both edges") : fail("phone: action edges " + JSON.stringify(fit));
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  await page.waitForTimeout(400);
  const end = await page.evaluate(() => ({ overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth }));
  end.overflow <= 0 ? ok("phone: no sideways overflow at the footer") : fail("phone footer overflow " + end.overflow);
  errs.length ? errs.forEach(fail) : ok("phone: 0 console/page/request/HTTP errors");
  await ctx.close();
}

const proc = await boot();
let browser;
try {
  browser = await chromium.launch({ executablePath: CHROME, headless: false, args: ["--hide-scrollbars=false"] });
  await desktop(browser);
  await phone(browser);
} finally {
  if (browser) await browser.close();
  proc.kill();
}
console.log(failures.length ? `\n${failures.length} check(s) failed` : "\nall S141 checks passed");
process.exit(failures.length ? 1 : 0);

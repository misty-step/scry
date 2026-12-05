#!/usr/bin/env node
// verify-s2-landing.mjs: the S2 landing (stage, island, colour mode,
// architectural footer) on the real running path, in headed system Chrome.
//
//   DISPLAY=:0 node scripts/verify-s2-landing.mjs --url http://127.0.0.1:8080 --out "$EVOKE_OUT"
//
// Writes hero-desktop.png (1440x900 light), hero-dark.png (1440x900 dark),
// footer-desktop.png (1440x900), hero-mobile.png (390x844) and
// walkthrough.mp4 (stage -> island reveal -> dark toggle -> footer; H.264,
// faststart, needs ffmpeg). Fails on any console error, page error, CSP
// violation, failed request, HTTP >= 400, external request, sideways
// overflow, a missing 36 x 36 toggle, a startViewTransition call, internal
// jargon in the page text, or an external link without
// target="_blank" rel="noopener noreferrer".

import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => {
  if (v.startsWith("--")) a.push([v.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "1"]);
  return a;
}, []));
const base = (args.url || "http://127.0.0.1:8080").replace(/\/$/, "");
const out = args.out || process.env.EVOKE_OUT || "evidence/s2";
fs.mkdirSync(out, { recursive: true });
const origin = new URL(base).origin;

const failures = [];
const fail = (m) => { failures.push(m); console.error("FAIL", m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function watch(page, label) {
  page.on("console", (m) => { if (m.type() === "error") fail(`${label}: console error: ${m.text()}`); });
  page.on("pageerror", (e) => fail(`${label}: page error: ${e.message}`));
  page.on("requestfailed", (r) => fail(`${label}: request failed: ${r.url()} ${r.failure()?.errorText}`));
  page.on("response", (r) => { if (r.status() >= 400) fail(`${label}: HTTP ${r.status()} ${r.url()}`); });
  page.on("request", (r) => {
    const u = r.url();
    if (!u.startsWith(origin) && !u.startsWith("data:") && !u.startsWith("blob:")) fail(`${label}: external request ${u}`);
  });
}

async function instrument(context) {
  await context.addInitScript(() => {
    window.__csp = [];
    window.__vt = 0;
    document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));
    if (document.startViewTransition) {
      const orig = document.startViewTransition.bind(document);
      document.startViewTransition = (...a) => { window.__vt++; return orig(...a); };
    }
  });
}

async function audit(page, label) {
  const r = await page.evaluate(() => {
    const de = document.documentElement;
    const text = document.body.innerText;
    const jargon = ["FSRS", "Factory", "Quintessence"].filter((w) => text.includes(w));
    const ext = [...document.querySelectorAll("a[href^='http']")]
      .filter((a) => new URL(a.href).origin !== location.origin)
      .filter((a) => a.target !== "_blank" || a.rel !== "noopener noreferrer")
      .map((a) => a.href);
    const t = document.querySelector("[data-theme-toggle]").getBoundingClientRect();
    return {
      overflow: de.scrollWidth - de.clientWidth,
      csp: window.__csp, vt: window.__vt, jargon, ext,
      toggle: [Math.round(t.width), Math.round(t.height)],
      inlineScripts: [...document.scripts].filter((s) => !s.src).length,
      inlineStyles: document.querySelectorAll("style").length,
      h1: document.querySelector("h1").textContent,
    };
  });
  if (r.overflow > 0) fail(`${label}: horizontal overflow ${r.overflow}px`);
  if (r.csp.length) fail(`${label}: CSP violations ${r.csp.join(", ")}`);
  if (r.vt) fail(`${label}: startViewTransition called ${r.vt} times`);
  if (r.jargon.length) fail(`${label}: jargon ${r.jargon.join(", ")}`);
  if (r.ext.length) fail(`${label}: external links without target/rel: ${r.ext.join(", ")}`);
  if (r.toggle[0] !== 36 || r.toggle[1] !== 36) fail(`${label}: toggle is ${r.toggle.join("x")}`);
  if (r.inlineScripts) fail(`${label}: ${r.inlineScripts} inline scripts`);
  if (r.inlineStyles) fail(`${label}: ${r.inlineStyles} inline style elements/attributes`);
  if (r.h1 !== "Remember everything.") fail(`${label}: h1 = ${r.h1}`);
  console.log(label, JSON.stringify(r));
}

// One eased scroll, animated inside the page on requestAnimationFrame.
async function scrollTo(page, y, _steps, ms = 900) {
  await page.evaluate(([to, dur]) => new Promise((done) => {
    const from = window.scrollY, t0 = performance.now();
    function step(now) {
      const p = Math.min(1, (now - t0) / dur), e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      window.scrollTo({ top: from + (to - from) * e, behavior: "instant" });
      if (p < 1) requestAnimationFrame(step); else done();
    }
    requestAnimationFrame(step);
  }), [y, ms]);
}

// The served HTML itself: no inline script, style element or style attribute.
{
  const html = await (await fetch(base + "/")).text();
  if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) fail("served HTML has an inline <script>");
  if (/<style[\s>]/i.test(html) || /\sstyle=/i.test(html)) fail("served HTML has inline style");
  if (new RegExp("https?://(?!mistystep\\.io|" + new URL(base).host.replace(/\./g, "\\.") + ")[^\"\'\\s]*\\.(png|jpe?g|webp|svg|woff2?|css|js)", "i").test(html)) fail("served HTML references an external asset");
}

const browser = await chromium.launch({ channel: "chrome", headless: false, args: ["--hide-scrollbars"] });
try {
  // Desktop light, dark (by the toggle) and the footer.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    await instrument(context);
    const page = await context.newPage();
    watch(page, "desktop");
    await page.goto(base + "/", { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await wait(1200);
    await audit(page, "desktop-light");
    await page.screenshot({ path: path.join(out, "hero-desktop.png") });

    const toggle = page.locator("[data-theme-toggle]");
    const modes = [];
    for (let i = 0; i < 3; i++) {
      await toggle.click();
      modes.push(await toggle.getAttribute("data-mode") + ":" + (await page.evaluate(() => document.documentElement.getAttribute("data-theme"))));
    }
    if (modes.join(",") !== "light:light,dark:dark,auto:null") fail(`toggle cycle: ${modes.join(",")}`);
    await toggle.click(); await toggle.click(); // light -> dark
    await wait(600);
    await audit(page, "desktop-dark");
    await page.screenshot({ path: path.join(out, "hero-dark.png") });
    await page.reload({ waitUntil: "networkidle" });
    if (await page.evaluate(() => document.documentElement.getAttribute("data-theme")) !== "dark") fail("dark mode not remembered across reload");
    await toggle.click(); // back to auto (light here)

    // The island reveals once the headline has scrolled under it.
    if (await page.locator(".top-landing.is-revealed").count()) fail("island revealed at the top");
    await page.evaluate(() => window.scrollTo(0, 700)); await wait(400);
    if (!(await page.locator(".top-landing.is-revealed").count())) fail("island not revealed after scrolling");
    await audit(page, "desktop-scrolled");

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await wait(900);
    await audit(page, "desktop-footer");
    await page.screenshot({ path: path.join(out, "footer-desktop.png") });
    await context.close();
  }

  // Phone.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: "light" });
    await instrument(context);
    const page = await context.newPage();
    watch(page, "phone");
    await page.goto(base + "/", { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await wait(1200);
    await audit(page, "phone-light");
    await page.screenshot({ path: path.join(out, "hero-mobile.png") });
    for (const y of [900, 2000, 3500, 99999]) {
      await page.evaluate((v) => window.scrollTo(0, v), y); await wait(300);
      await audit(page, "phone-scroll-" + y);
    }
    await context.close();
  }

  // Walkthrough video: stage -> island reveal -> dark toggle -> footer.
  {
    const vdir = fs.mkdtempSync(path.join(os.tmpdir(), "s2-video-"));
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    await instrument(context);
    const page = await context.newPage();
    watch(page, "video");
    await page.goto(base + "/", { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    // Frames from Chrome's own compositor (CDP screencast), each held for
    // its real duration, encoded by the system ffmpeg.
    const cdp = await context.newCDPSession(page);
    const frames = [];
    cdp.on("Page.screencastFrame", async (f) => {
      frames.push({ data: f.data, ts: f.metadata.timestamp });
      try { await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }); } catch (e) { /* closing */ }
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });
    const t0 = Date.now();
    await wait(800);
    await page.mouse.move(500, 300);
    for (let i = 0; i < 20; i++) { await page.mouse.move(500 + i * 22, 300 + Math.sin(i / 3) * 60); await wait(80); }
    await wait(500);
    await scrollTo(page, 760, 40, 1600);
    await wait(900);
    await page.locator("[data-theme-toggle]").click(); await wait(500);
    await page.locator("[data-theme-toggle]").click(); await wait(1100);
    await scrollTo(page, 2400, 40, 1500);
    await wait(500);
    const end = await page.evaluate(() => document.documentElement.scrollHeight);
    await scrollTo(page, end, 60, 2600);
    await wait(1400);
    await audit(page, "video-end");
    const elapsed = (Date.now() - t0) / 1000;
    const stopTs = Date.now() / 1000;
    await cdp.send("Page.stopScreencast");
    await context.close();
    const list = [];
    frames.forEach((f, i) => {
      const file = path.join(vdir, `f${String(i).padStart(5, "0")}.jpg`);
      fs.writeFileSync(file, Buffer.from(f.data, "base64"));
      const next = i + 1 < frames.length ? frames[i + 1].ts : Math.max(stopTs, f.ts + 0.1);
      list.push(`file '${file}'`, `duration ${Math.max(0.001, next - f.ts).toFixed(4)}`);
    });
    list.push(`file '${path.join(vdir, `f${String(frames.length - 1).padStart(5, "0")}.jpg`)}'`);
    fs.writeFileSync(path.join(vdir, "list.txt"), list.join("\n"));
    const total = frames.length ? Math.max(stopTs, frames[frames.length - 1].ts + 0.1) - frames[0].ts : 0;
    const target = path.join(out, "walkthrough.mp4");
    // The first 13 s from the loaded stage: hero, island, dark, footer.
    const skip = Math.max(0, Math.min(0.4, total - 13)).toFixed(2);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", path.join(vdir, "list.txt"), "-ss", skip, "-t", "13",
      "-vf", "fps=30,scale=1440:900:flags=lanczos,format=yuv420p", "-c:v", "libx264", "-profile:v", "high", "-preset", "medium", "-crf", "20", "-movflags", "+faststart", "-an", target]);
    console.log("frames", frames.length, "span", total.toFixed(1), "s");
    const dur = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", target]).toString().trim();
    console.log("walkthrough.mp4", dur, "s (recorded", elapsed.toFixed(1), "s)");
    if (+dur < 12 || +dur > 14) fail(`walkthrough is ${dur}s`);
  }
} finally {
  await browser.close();
}
console.log(failures.length ? `${failures.length} failures` : "all checks passed");
process.exit(failures.length ? 1 : 0);

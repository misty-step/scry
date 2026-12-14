#!/usr/bin/env node
// verify-surfaces.mjs: headed regression for the shared surfaces a Study
// change can disturb through app.css and app.js: Create's starter examples,
// the phone Library idea picker, input hairline and focus, hover-only fills,
// the active navigation underline, and Sign in's restraint on /signin.
//
//   make build BUILD_SHA=$(git rev-parse HEAD)
//   DISPLAY=:0 node scripts/verify-surfaces.mjs <media-dir> [desktop-light,desktop-dark,phone-light,phone-dark]
//
// Each config starts its own test-mode Scry on a fresh SQLite file (no
// provider keys) and records a video. Exit 0 only when every check passes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const media = path.resolve(process.argv[2] || "evidence/surfaces-local");
const cases = process.argv[3]?.split(",") || ["desktop-light", "desktop-dark", "phone-light", "phone-dark"];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-surfaces-"));
const bin = path.resolve(process.env.SCRY_BIN || "bin/scry");
const port0 = Number(process.env.SCRY_PROOF_PORT || 18211);
fs.mkdirSync(media, { recursive: true });

const report = {};
let failures = 0;
for (const [i, config] of cases.entries()) {
  const phone = config.startsWith("phone");
  const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const colorScheme = config.endsWith("dark") ? "dark" : "light";
  const options = { viewport, colorScheme, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 };
  const port = port0 + i, base = `http://127.0.0.1:${port}`;
  const child = spawn(bin, [], { env: { PATH: process.env.PATH, HOME: tmp, PORT: String(port), SCRY_MODE: "test", SCRY_DB: path.join(tmp, config + ".db") }, stdio: "ignore" });
  const exited = once(child, "exit");
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok, detail });
    console.log(`${ok ? "PASS" : "FAIL"} [${config}] ${name}${detail !== undefined ? " — " + JSON.stringify(detail) : ""}`);
    if (!ok) failures++;
  };
  let browser;
  try {
    for (let k = 0; k < 150; k++) { try { if ((await fetch(base + "/healthz")).ok) break; } catch {} await new Promise(r => setTimeout(r, 60)); }
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", headless: false, args: ["--no-sandbox", `--window-size=${viewport.width},${viewport.height + 120}`] });
    // Setup (credentials) is not recorded.
    const setup = await browser.newContext(options);
    const sp = await setup.newPage();
    await sp.goto(base + "/signup");
    await sp.locator("#email").fill("surfaces@example.test");
    await sp.locator("#password").fill(randomBytes(24).toString("hex"));
    await Promise.all([sp.waitForURL("**/shelf"), sp.locator("main button.btn-accent").click()]);
    await Promise.all([sp.waitForLoadState("load"), sp.locator(".tile-add").first().click()]);
    await sp.waitForTimeout(500);
    const state = await setup.storageState();
    await setup.close();

    const ctx = await browser.newContext({ ...options, storageState: state, recordVideo: { dir: tmp, size: viewport } });
    await ctx.addInitScript(() => { window.proofCSP = []; document.addEventListener("securitypolicyviolation", e => window.proofCSP.push(e.violatedDirective)); });
    const page = await ctx.newPage(), problems = [];
    const video = page.video();
    page.on("console", m => { if (m.type() === "error") problems.push("console: " + m.text()); });
    page.on("pageerror", e => problems.push("pageerror: " + e.message));
    page.on("response", r => { if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
    const settle = async () => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(300); };
    const generic = async at => {
      await settle();
      const d = await page.evaluate(() => ({
        overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
        styles: [...document.styleSheets].some(s => (s.href && new URL(s.href).pathname === "/static/app.css") && s.cssRules.length > 10),
        images: [...document.images].filter(el => el.getBoundingClientRect().width && !(el.complete && el.naturalWidth > 0)).length,
        csp: window.proofCSP,
      }));
      check(`${at}: 0 px sideways overflow, styles loaded, images decoded, 0 CSP violations`, d.overflow === 0 && d.styles && d.images === 0 && d.csp.length === 0, d);
    };
    const shot = async name => { await settle(); await page.screenshot({ path: path.join(media, `surfaces-${config}-${name}.png`) }); };

    // Create: a starter example lands in the field.
    await page.goto(base + "/learn");
    const examples = page.locator(".composer-examples summary");
    if (phone) await examples.tap(); else await examples.click();
    const example = page.locator("[data-example]").first();
    const exampleText = (await example.getAttribute("data-example")).trim();
    if (phone) await example.tap(); else await example.click();
    await page.waitForFunction(t => document.querySelector("#q")?.value.includes(t), exampleText);
    check("Create: tapping a starter example puts it in the field", (await page.locator("#q").inputValue()).includes(exampleText), exampleText);
    await generic("create");
    await shot("create");
    // Inputs (.input): 1 px line hairline at rest, ink on focus.
    await page.goto(base + "/settings");
    const input = page.locator("main input.input").first();
    await input.scrollIntoViewIfNeeded();
    const rest = await input.evaluate(el => { el.blur(); const cs = getComputedStyle(el); return { color: cs.borderTopColor, width: cs.borderTopWidth }; });
    if (phone) await input.tap(); else await input.click();
    await page.waitForTimeout(250);
    const focus = await input.evaluate(el => getComputedStyle(el).borderTopColor);
    const ink = await page.evaluate(() => { const d = document.createElement("div"); d.style.color = "var(--ink)"; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; });
    check("Settings: an input has a 1 px hairline at rest that turns ink on focus", rest.width === "1px" && rest.color !== focus && focus === ink, { rest, focus, ink });
    await generic("settings");
    await page.goto(base + "/learn");

    // Navigation: the active destination's label is underlined; hover fills only with a hover-capable pointer.
    const nav = await page.evaluate(() => {
      const cur = document.querySelector('.nav a[aria-current="page"] .nav-label');
      return { label: cur?.textContent.trim(), underline: cur && getComputedStyle(cur, "::after").height, hoverMedia: matchMedia("(hover: hover)").matches };
    });
    check("navigation: the current destination (Create) has its label underlined", nav.label === "Create" && nav.underline === "1px", nav);
    check(`pointer: hover rules ${phone ? "do not apply on touch" : "apply with a mouse"}`, nav.hoverMedia === !phone, nav.hoverMedia);
    if (!phone) {
      const btn = page.locator("main .btn:not(.btn-accent)").first();
      if (await btn.count()) {
        const before = await btn.evaluate(el => getComputedStyle(el).backgroundColor);
        await btn.hover(); await page.waitForTimeout(250);
        const after = await btn.evaluate(el => getComputedStyle(el).backgroundColor);
        check("desktop: a bordered button takes its sunken fill on hover", before !== after, { before, after });
      }
    }

    // Library on phones: the idea first, picker collapsed, opens and closes.
    await page.goto(base + "/library");
    const firstIdea = page.locator('main a[href^="/library/ideas/"]').first();
    if (await firstIdea.count()) await page.goto(base + await firstIdea.getAttribute("href"));
    await generic("library");
    if (phone) {
      const picker = page.locator("[data-idea-picker]");
      const hasPicker = await picker.count();
      if (hasPicker) {
        check("Library (phone): the idea picker starts collapsed", await picker.evaluate(el => !el.open));
        await picker.locator("summary").tap();
        check("Library (phone): opening the picker shows search", await page.locator("[data-picker-search]").isVisible());
        await picker.locator("summary").tap();
        check("Library (phone): closing the picker returns to the idea", await picker.evaluate(el => !el.open));
      } else {
        check("Library (phone): an idea page has the picker", false, "no [data-idea-picker]");
      }
    }
    await shot("library");

    // Sign in restraint: signed out, /signin shows "Sign in" once, in its heading.
    const anon = await browser.newContext(options);
    const ap = await anon.newPage();
    await ap.goto(base + "/signin");
    await ap.waitForTimeout(300);
    const signin = await ap.evaluate(() => ({ headerLink: !!document.querySelector('header a[href="/signin"]'), h1: document.querySelector("h1")?.textContent.trim() }));
    check("/signin: no header Sign in link; the page says Sign in in its heading", !signin.headerLink && /Sign in/.test(signin.h1 || ""), signin);
    await ap.goto(base + "/");
    check("landing: the header shows Sign in", await ap.locator('header a[href="/signin"]').isVisible());
    await anon.close();

    check("0 console errors, page errors or HTTP >= 400", problems.length === 0, problems);
    await ctx.close();
    await video.saveAs(path.join(media, `surfaces-${config}-walkthrough.webm`));
    report[config] = { chromium: browser.version(), checks };
  } catch (err) {
    failures++;
    console.log(`FAIL [${config}] ${err.stack || err}`);
    report[config] = { error: String(err), checks };
  } finally {
    if (browser) await browser.close();
    child.kill();
    await exited;
  }
}
fs.writeFileSync(path.join(media, "surfaces-checks.json"), JSON.stringify(report, null, 2) + "\n");
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `surfaces: ${failures} failure(s)` : "surfaces: all checks pass");
process.exit(failures ? 1 : 0);

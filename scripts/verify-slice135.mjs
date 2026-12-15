#!/usr/bin/env node
// [S135-1] Exercise the signed-out landing page on desktop and phone in
// both themes. Verify the original artwork, reduced motion, no-script
// fallback and route from the trial link through sign-in to Study.
//
//   make build BUILD_SHA=$(git rev-parse HEAD)
//   node scripts/verify-slice135.mjs --bin ./bin/scry --sha <sha> \
//        --media ~/chief-evidence/media [--port 18135] [--only phone-light,...]
//
// Each run uses a fresh temporary test-mode database and no provider keys.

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
const MEDIA = path.resolve(args.media || path.join(os.homedir(), "chief-evidence", "media"));
const PORT0 = Number(args.port || 18135);
const SHA = args.sha || "";
const ONLY = args.only ? args.only.split(",") : null;
const CHROME = process.env.CHROME_BIN || "/usr/bin/google-chrome";
const TERMS = "7 days free · no card needed · $5/month after";

fs.mkdirSync(MEDIA, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-s135-"));
const results = [];
let failed = 0;
function check(config, name, ok, detail = "") {
  const d = typeof detail === "string" ? detail : JSON.stringify(detail);
  results.push({ config, name, ok: !!ok, detail: d });
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} [${config}] ${name}${d !== "" ? " — " + d : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol = 0.6) => Math.abs(a - b) <= tol;

// ---- the server ---------------------------------------------------------

function startServer(config, port) {
  const dir = fs.mkdtempSync(path.join(tmp, config + "-"));
  const log = fs.createWriteStream(path.join(dir, "server.log"));
  const proc = spawn(BIN, [], {
    env: { PATH: process.env.PATH, HOME: dir, SCRY_MODE: "test", SCRY_SEED_DEMO: "1", SCRY_DB: path.join(dir, "s135.db"), PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.pipe(log);
  proc.stderr.pipe(log);
  return { proc, base: `http://127.0.0.1:${port}` };
}
async function waitHealthy(base) {
  for (let i = 0; i < 300; i++) {
    try {
      const r = await fetch(base + "/healthz");
      if (r.ok) return r.json();
    } catch {}
    await sleep(100);
  }
  throw new Error("Scry did not become healthy");
}

// ---- page instrumentation -----------------------------------------------

function instrument(page, problems) {
  page.on("console", (m) => { if (m.type() === "error") problems.push("console: " + m.text()); });
  page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
  page.on("requestfailed", (r) => {
    const f = r.failure()?.errorText || "";
    if (f.includes("ERR_ABORTED") && /\/static\/favicon|\/favicon\.ico/.test(r.url())) return;
    problems.push(`requestfailed: ${r.url()} ${f}`);
  });
  page.on("response", (r) => { if (r.status() >= 400) problems.push(`http ${r.status()}: ${r.request().resourceType()} ${r.url()}`); });
}
const initScript = () => {
  window.__csp = [];
  document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));
};
async function pageHealth(page, config, label) {
  const h = await page.evaluate(() => {
    const imgs = [...document.images].filter((i) => i.getBoundingClientRect().width > 0);
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      sheets: document.styleSheets.length,
      font: getComputedStyle(document.body).fontFamily,
      undecoded: imgs.filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => i.src),
      csp: window.__csp || [],
    };
  });
  check(config, `${label}: 0 px sideways scroll`, h.overflow <= 0, `${h.overflow}px`);
  check(config, `${label}: styles loaded`, h.sheets > 0 && /IBM Plex Sans/.test(h.font), h.font.slice(0, 30));
  check(config, `${label}: visible images decoded`, h.undecoded.length === 0, h.undecoded.join(" "));
  check(config, `${label}: 0 CSP violations`, h.csp.length === 0, h.csp.join(" "));
}

// ---- measurements -------------------------------------------------------

const TRIAL = ".hero-act a[href='/signup']";
const GLOBE = '.hero canvas[data-plate="globe"].printed';

const heroMetrics = () => {
  const q = s => document.querySelector(s);
  const rect = s => q(s).getBoundingClientRect().toJSON();
  const text = s => q(s).textContent.trim().replace(/\s+/g, " ");
  const terms = q("[data-trial-terms]");
  // Measure rendered phrases independently of how the template wraps them.
  const lines = new Map();
  const nodes = document.createTreeWalker(terms, NodeFilter.SHOW_TEXT);
  while (nodes.nextNode()) {
    const node = nodes.currentNode;
    for (const match of node.data.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const top = Math.round(range.getBoundingClientRect().top);
      if (!lines.has(top)) lines.set(top, []);
      lines.get(top).push(match[0]);
    }
  }
  return {
    viewport: [document.documentElement.clientWidth, innerHeight],
    hero: rect("section.hero"), title: text(".hero h1.display"), pitch: text(".hero .lede"),
    actions: [...document.querySelectorAll(".hero a, .hero button")].map(el => el.textContent.trim()),
    trial: rect(".hero-act a[href='/signup']"), copy: rect(".hero-act"),
    terms: rect("[data-trial-terms]"), termsText: text("[data-trial-terms]"),
    lines: [...lines.values()].map(words => words.join(" ")),
    signins: document.querySelectorAll("header.top a[href='/signin']").length,
    signin: rect("header.top a[href='/signin']"), wordmark: rect("header .wordmark"),
    footer: rect(".foot-public"), links: document.querySelectorAll(".foot-public a[href]").length,
    demo: !!q("[data-specimen], [data-specimen-step], .plain-row, [data-memory-field]"),
  };
};

// Compare actual ink, so a blank canvas or an animation under reduced
// motion can't pass just because the containing element stayed in place.
async function checkInk(page, config, reduced) {
  const ink = await page.locator(GLOBE).evaluate(async canvas => {
    const ctx = canvas.getContext("2d");
    const pixels = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const before = pixels();
    await new Promise(resolve => setTimeout(resolve, 850));
    const after = pixels();
    let painted = 0, changed = 0, moved = 0;
    for (let i = 3; i < before.length; i += 4) {
      if (before[i]) painted++;
      if (before[i] !== after[i]) changed++;
      if (!!before[i] !== !!after[i]) moved++;
    }
    return { painted, changed, moved };
  });
  check(config, "globe is printed with a stationary silhouette", ink.painted > 0 && ink.moved === 0, ink);
  check(config, reduced ? "reduced motion keeps the ink still" : "the ink varies in place",
    reduced ? ink.changed === 0 : ink.changed > 0 && ink.changed < ink.painted, ink);
}

// The outer disclosure remains native. Inspect actual transitions, including
// the two pseudo-elements, without timing an arbitrary screenshot delay.
async function checkDisclosure(page, config, reduced) {
  const first = page.locator(".questions details").first();
  const summary = first.locator("summary");
  await summary.scrollIntoViewIfNeeded();
  await summary.focus();
  // Chrome can omit ::details-content from getAnimations({subtree:true}).
  // Observe transition events and the actual intermediate ink on the page.
  await first.evaluate(details => {
    details.runs = [];
    details.addEventListener("transitionrun", e => details.runs.push(e.propertyName));
  });
  const read = () => first.evaluate(async details => {
    const marker = () => getComputedStyle(details.querySelector("summary"), "::after").rotate;
    const content = () => getComputedStyle(details, "::details-content");
    const radius = () => parseFloat(content().getPropertyValue("--mb-reveal-dot"));
    let printing = false, growing = false;
    const extent = () => details.getBoundingClientRect().height;
    const firstHeight = extent();
    const start = performance.now();
    do {
      await new Promise(requestAnimationFrame);
      const r = radius();
      if (r > 0 && r < 3.1) printing = true;
      if (extent() > firstHeight + 1) growing = true;
      if (content().maskImage === "none" || (details.open ? r >= 3.1 : r === 0)) break;
    } while (performance.now() - start < 1500);
    const properties = details.runs.splice(0);
    return {
      open: details.open, rotate: marker(), properties, printing, growing,
      dots: parseFloat(content().getPropertyValue("--mb-reveal-dot")),
      masked: content().maskImage.includes("radial-gradient"),
    };
  });
  const closed = await read();
  await page.keyboard.press("Enter");
  const open = await read();
  await page.keyboard.press("Space");
  const again = await read();
  check(config, "keyboard opening turns plus to minus and closing restores plus",
    !closed.open && open.open && !again.open && closed.rotate === "90deg" &&
    open.rotate === "0deg" && again.rotate === closed.rotate, { closed, open, again });
  if (reduced) {
    check(config, "reduced motion skips both the mask and disclosure motion",
      !open.masked && !open.properties.length && !again.properties.length, open);
  } else {
    check(config, "opening the answer animates the marker, layout and dither screen",
      open.masked && open.printing && open.dots >= 3 && open.growing &&
      open.properties.includes("rotate"), open);
  }
}

// ---- one config ---------------------------------------------------------

async function journey(c, port) {
  const config = c.name, mode = c.colorScheme;
  const srv = startServer(config, port);
  const base = srv.base;
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    const health = await waitHealthy(base);
    check(config, "/healthz 200 with the build sha", health.status === "ok" && (!SHA || SHA.startsWith(health.build_sha)), `status=${health.status} build_sha=${health.build_sha} mode=${health.mode}`);
    const opts = { viewport: c.viewport, colorScheme: mode, timezoneId: "America/Chicago", locale: "en-US",
      ...(c.phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) };
    const ctx = await browser.newContext({ ...opts, recordVideo: { dir: tmp, size: c.viewport } });
    await ctx.addInitScript(initScript);
    const page = await ctx.newPage();
    const problems = [];
    instrument(page, problems);
    const press = (sel) => (c.phone ? page.tap(sel) : page.click(sel));

    // ---- landing, signed out --------------------------------------------
    await page.goto(base + "/");
    await page.evaluate(() => document.fonts.ready);
    await page.locator(GLOBE).waitFor();
    const m = await page.evaluate(heroMetrics);
    const [width, height] = m.viewport;
    await page.screenshot({ path: path.join(MEDIA, `s135-${config}-landing.png`) });
    await pageHealth(page, config, "landing");
    check(config, "the default print uses the fine halftone", await page.locator("html").getAttribute("data-print") === "fine");
    const mast = await page.locator("header.top").boundingBox();
    check(config, "the masthead rule spans the viewport", near(mast.x, 0) && near(mast.width, width), mast);
    check(config, "a full viewport of art and copy before the footer",
      near(m.hero.left, 0) && near(m.hero.right, width) && m.hero.bottom >= height - 1 && m.footer.top >= height - 1, m.hero);
    check(config, "headline and pitch, no staged lesson or feature rows",
      m.title === "Remember everything." && m.pitch.length > 0 && !m.demo, m.title);
    check(config, "one trial action in the hero", m.actions.length === 1 && m.actions[0] === "Start the 7-day trial", m.actions);
    check(config, "one sign-in link beside the wordmark",
      m.signins === 1 && m.signin.left >= m.wordmark.right && m.signin.top < m.wordmark.bottom && m.signin.bottom > m.wordmark.top,
      { signin: m.signin, wordmark: m.wordmark });
    check(config, "trial terms visible next to the action in the first viewport",
      m.termsText === TERMS && m.terms.height > 0 && m.terms.bottom <= height + 1 && m.trial.bottom <= height + 1, m.lines);
    if (c.phone) {
      check(config, "phone trial action fills the column and is at least 48 px tall",
        near(m.trial.width, m.copy.width) && m.trial.width >= width - 64 && m.trial.height >= 48, m.trial);
    } else {
      check(config, "desktop action keeps a compact touch target", m.trial.height >= 44 && m.trial.width < 300, m.trial);
      await page.hover(".wordmark");
      check(config, "the wordmark stays plain on hover", await page.locator(".wordmark").evaluate(link =>
        [link, link.querySelector(".wordmark-text")].every(el => getComputedStyle(el).textDecorationLine === "none")));
      await page.hover(TRIAL);
      const shift = await page.locator(".hero-act svg").evaluate(async arrow => {
        await Promise.allSettled(arrow.getAnimations().map(a => a.finished));
        return getComputedStyle(arrow).translate;
      });
      check(config, "the trial arrow nudges horizontally", shift === "4px", shift);
    }

    await page.locator(GLOBE).scrollIntoViewIfNeeded();
    await checkInk(page, config, false);
    const footer = page.locator(".foot-public");
    await footer.scrollIntoViewIfNeeded();
    const valley = footer.locator('canvas[data-plate="delphi"].printed');
    await valley.waitFor();
    const art = await footer.locator(".ending").boundingBox();
    check(config, "footer links sit above an edge-to-edge print",
      m.links > 1 && art && near(art.x, 0) && near(art.width, width), art);
    await footer.screenshot({ path: path.join(MEDIA, `s135-${config}-footer.png`) });
    check(config, "the imprint has no arrows and one continuous credit underline",
      await footer.locator(".imprint").evaluate(imprint => {
        const credit = imprint.querySelector(".mb-credit a");
        const style = getComputedStyle(credit);
        return !imprint.querySelector("svg") && getComputedStyle(credit, "::after").content === "none" &&
          style.textDecorationLine === "underline" && style.textDecorationSkipInk === "none";
      }));
    await checkDisclosure(page, config, false);
    const questions = footer.locator("details");
    for (const question of await questions.all()) {
      await question.locator("summary").click();
      await question.evaluate(async el => {
        await Promise.allSettled(el.getAnimations({ subtree: true }).map(a => a.finished));
      });
      check(config, "opening a footer answer keeps only that answer in view",
        await question.locator("p").isVisible() && await footer.locator("details[open]").count() === 1);
    }
    check(config, "the footer explains the price after the trial",
      await questions.count() > 0 && (await questions.allTextContents()).some(text => text.includes("$5")));
    await pageHealth(page, config, "footer");
    await press(".foot-public a[href='#top']");
    await page.waitForFunction(() => scrollY === 0);

    // ---- the newcomer's path on ------------------------------------------
    await Promise.all([page.waitForURL(/\/signup/), press(TRIAL)]);
    await sleep(400);
    check(config, "\"Start the 7-day trial\" opens sign-up", /\/signup/.test(page.url()) && (await page.locator("h1").first().innerText()).length > 0, page.url());
    await pageHealth(page, config, "sign-up");
    await page.goBack();
    await page.waitForURL((u) => new URL(u).pathname === "/");
    await Promise.all([page.waitForURL(/\/signin/), press("header a[href='/signin']")]);
    check(config, "header \"Sign in\" opens sign-in", /\/signin/.test(page.url()), page.url());
    await page.fill("#email", "phaedrus@example.com");
    await page.fill("#password", "know-thyself");
    await Promise.all([page.waitForNavigation(), press("main form button.btn-accent")]);
    await sleep(500);
    const study = await page.evaluate(() => ({ path: location.pathname, prompt: !!document.querySelector("[data-asking], [data-judged], .empty-state, .shelf") }));
    check(config, "typed demo sign-in lands in Study", study.path.startsWith("/study") && study.prompt, study);
    await page.screenshot({ path: path.join(MEDIA, `s135-${config}-study-after-sign-in.png`) });
    await pageHealth(page, config, "Study after sign-in");

    check(config, "0 console errors, page errors, failed requests or responses >= 400", problems.length === 0, problems.slice(0, 8).join(" | "));
    const video = page.video();
    await ctx.close();
    if (video) {
      const webm = path.join(MEDIA, `s135-${config}-walkthrough.webm`);
      await video.saveAs(webm);
      try {
        execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", webm, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", webm.replace(/\.webm$/, ".mp4")]);
        fs.rmSync(webm);
      } catch {}
    }
  } catch (e) {
    check(config, "journey ran to the end", false, e.stack || String(e));
  } finally {
    await browser.close().catch(() => {});
    srv.proc.kill("SIGTERM");
  }
}

// On shorter screens the page may grow. Keep the price and actions readable.
async function edges(port) {
  const config = "edge-cases";
  const srv = startServer(config, port);
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    await waitHealthy(srv.base);
    for (const mode of ["light", "dark"]) {
      const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, colorScheme: mode, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
      await ctx.addInitScript(initScript);
      const page = await ctx.newPage();
      const problems = [];
      instrument(page, problems);
      await page.goto(srv.base + "/");
      await page.evaluate(() => document.fonts.ready);
      const m = await page.evaluate(heroMetrics);
      check(`narrow-320-${mode}`, "terms keep their phrases together",
        m.termsText === TERMS && TERMS.split(" · ").every(phrase => m.lines.some(line => line.includes(phrase))), m.lines);
      check(`narrow-320-${mode}`, "the trial and its price fit at 320×568",
        m.trial.height >= 48 && m.terms.bottom <= 568 && m.trial.bottom <= m.terms.top, m.terms);
      await page.locator(".hero-act").screenshot({ path: path.join(MEDIA, `s135-narrow-320-${mode}-terms.png`) });
      await pageHealth(page, `narrow-320-${mode}`, "landing");
      check(`narrow-320-${mode}`, "0 console errors, page errors, failed requests or responses >= 400", problems.length === 0, problems.join(" | "));
      await ctx.close();
    }
    for (const vp of [{ width: 390, height: 844, phone: true }, { width: 1440, height: 900 }]) {
      const name = `reduced-motion-${vp.phone ? "phone" : "desktop"}`;
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, reducedMotion: "reduce", ...(vp.phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
      const page = await ctx.newPage();
      await page.goto(srv.base + "/");
      await checkInk(page, name, true);
      await checkDisclosure(page, name, true);
      await ctx.close();
    }
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, javaScriptEnabled: false, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.goto(srv.base + "/");
    await page.screenshot({ path: path.join(MEDIA, "s135-no-script.png") });
    const fallback = await page.locator(".hero img").evaluate(img =>
      img.complete && img.naturalWidth > 0 && img.getBoundingClientRect().width > 0 &&
      getComputedStyle(img).visibility === "visible" && Number(getComputedStyle(img).opacity) > 0);
    check("no-script-phone", "the original illustration remains visible without script", fallback);
    await page.locator(".questions summary").first().tap();
    await page.locator(".questions details[open] p").waitFor();
    check("no-script-phone", "the native FAQ still opens", await page.locator(".questions details[open]").count() === 1);
    await Promise.all([page.waitForURL("**/signup"), page.tap(TRIAL)]);
    check("no-script-phone", "trial opens sign-up", new URL(page.url()).pathname === "/signup");
    await page.goBack();
    await Promise.all([page.waitForURL("**/signin"), page.tap("header a[href='/signin']")]);
    check("no-script-phone", "header opens sign-in", new URL(page.url()).pathname === "/signin");
    await ctx.close();
  } finally {
    await browser.close().catch(() => {});
    srv.proc.kill("SIGTERM");
  }
}

const CONFIGS = [
  { name: "desktop-light", viewport: { width: 1440, height: 900 }, colorScheme: "light" },
  { name: "desktop-dark", viewport: { width: 1440, height: 900 }, colorScheme: "dark" },
  { name: "phone-light", viewport: { width: 390, height: 844 }, colorScheme: "light", phone: true },
  { name: "phone-dark", viewport: { width: 390, height: 844 }, colorScheme: "dark", phone: true },
].filter((c) => !ONLY || ONLY.includes(c.name));

let port = PORT0;
for (const c of CONFIGS) await journey(c, port++);
if (!ONLY) await edges(port++).catch((e) => check("edge-cases", "edge cases ran to the end", false, e.stack || String(e)));
fs.writeFileSync(path.join(MEDIA, "s135-results.json"), JSON.stringify({ sha: SHA, checks: results.length, failed, results }, null, 2));
console.log(`\n${results.length - failed}/${results.length} checks PASS`);
process.exit(failed ? 1 : 0);

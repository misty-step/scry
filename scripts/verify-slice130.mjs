#!/usr/bin/env node
// verify-slice130.mjs: check [S130-1] (the middle verdict reads "Almost")
// on the real running path, in a real headed Chrome. (The brand mark,
// [S125-1], is verify-slice125.mjs's.)
//
//   make build BUILD_SHA=$(git rev-parse --short HEAD)
//   DISPLAY=:0 node scripts/verify-slice130.mjs --bin ./bin/scry --sha <sha> \
//        --media ~/chief-evidence/media [--port 18130] [--slowmo 120] [--hold 1200]
//
// For each of desktop 1440x900 and phone 390x844, light and dark, it starts
// its own Scry (--bin) in SCRY_MODE=test with the demo learner seeded on a
// fresh SQLite file in a new temporary directory (no provider keys: the
// grader is the fixed fixture, scripted close, right, missed; auth and
// billing are local fakes; nothing leaves the machine), records a video and
// checks:
//
//   S130-1 an answer graded close stops on its review with the badge
//          "Almost" (never "Almost Correct"), the trail says "Almost";
//          Correct and Incorrect keep their words; once the next card waits
//          the scrollback tag reads "almost"; the card's page lists it as
//          "almost".
//
// Every page is checked for sideways scroll, loaded styles, decoded images
// and CSP violations; console errors, page errors, failed requests and
// responses >= 400 must be 0. Exit 0 only when every check passes.

import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => {
  if (v.startsWith("--")) a.push([v.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "1"]);
  return a;
}, []));
const BIN = path.resolve(args.bin || "bin/scry");
const MEDIA = path.resolve(args.media || path.join(os.homedir(), "chief-evidence", "media"));
const PORT0 = Number(args.port || 18130);
const SHA = args.sha || "";
const CHROME = process.env.CHROME_BIN || "/usr/bin/google-chrome";
// Slowed so the recorded walkthrough can be followed by eye.
const SLOWMO = Number(args.slowmo || 120);
const HOLD = Number(args.hold || 1200);
const CONFIGS = [
  { name: "desktop-light", viewport: { width: 1440, height: 900 }, colorScheme: "light" },
  { name: "desktop-dark", viewport: { width: 1440, height: 900 }, colorScheme: "dark" },
  { name: "phone-light", viewport: { width: 390, height: 844 }, colorScheme: "light", phone: true },
  { name: "phone-dark", viewport: { width: 390, height: 844 }, colorScheme: "dark", phone: true },
];

fs.mkdirSync(MEDIA, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-s130-"));
const results = [];
let failed = 0;
function check(config, name, ok, detail = "") {
  results.push({ config, name, ok: !!ok, detail: String(detail) });
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} [${config}] ${name}${detail !== "" ? " — " + detail : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(config, port) {
  const dir = fs.mkdtempSync(path.join(tmp, config + "-"));
  const log = fs.createWriteStream(path.join(dir, "server.log"));
  const proc = spawn(BIN, [], {
    env: {
      PATH: process.env.PATH, HOME: dir, SCRY_MODE: "test", SCRY_SEED_DEMO: "1", SCRY_DB: path.join(dir, "s130.db"), PORT: String(port),
      SCRY_TEST_JUDGMENTS: "close,right,missed",
    },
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

function instrument(page, problems) {
  page.on("console", (m) => { if (m.type() === "error") problems.push("console: " + m.text()); });
  page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
  page.on("requestfailed", (r) => {
    const f = r.failure()?.errorText || "";
    // Chrome cancels a favicon fetch still in flight when the page navigates.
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
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      sheets: document.styleSheets.length,
      font: getComputedStyle(document.body).fontFamily,
      undecoded: imgs.filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => i.src),
      csp: window.__csp || [],
    };
  });
  check(config, `${label}: 0 px sideways scroll`, h.overflow <= 0, `${h.overflow}px`);
  check(config, `${label}: styles loaded`, h.sheets > 0 && /Geist/.test(h.font), h.font.slice(0, 30));
  check(config, `${label}: visible images decoded`, h.undecoded.length === 0, h.undecoded.join(" "));
  check(config, `${label}: 0 CSP violations`, h.csp.length === 0, h.csp.join("; "));
}
async function settle(page) {
  await page.evaluate(async () => {
    const until = performance.now() + 1500;
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    while (performance.now() < until) {
      const moving = document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getTiming().iterations !== Infinity);
      if (!moving.length && !document.documentElement.hasAttribute("data-vt")) break;
      await frame();
    }
    await frame();
    await frame();
  }).catch(() => {});
}
async function shot(page, name, opts = {}) {
  await settle(page);
  await sleep(HOLD);
  await page.screenshot({ path: path.join(MEDIA, name + ".png"), ...opts });
}

async function journey(browser, c, port) {
  const config = c.name;
  const mode = c.colorScheme;
  const srv = startServer(config, port);
  const base = srv.base;
  let ctx;
  try {
    const health = await waitHealthy(base);
    check(config, "/healthz 200 with the build sha", health.status === "ok" && (!SHA || SHA.startsWith(health.build_sha) || health.build_sha.startsWith(SHA)), health.build_sha);
    const opts = { viewport: c.viewport, colorScheme: c.colorScheme, timezoneId: "America/Chicago", locale: "en-US",
      ...(c.phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) };
    ctx = await browser.newContext({ ...opts, recordVideo: { dir: tmp, size: opts.viewport } });
    await ctx.addInitScript(initScript);
    const page = await ctx.newPage();
    const problems = [];
    instrument(page, problems);

    // The landing page, signed out: healthy (the mark itself is
    // verify-slice125.mjs's, which reads DESIGN.md's canonical SVG).
    await page.goto(base + "/");
    await page.mouse.move(1, 1);
    await shot(page, `${config}-landing`);
    await pageHealth(page, config, "landing");

    // ---- S130-1: the middle verdict reads "Almost" ------------------------
    await page.goto(base + "/signin");
    await page.fill("#email", "phaedrus@example.com");
    await page.fill("#password", "know-thyself");
    await Promise.all([page.waitForNavigation(), page.click("button.btn-accent")]);
    await page.goto(base + "/study");
    await page.waitForSelector("[data-asking]", { timeout: 10000 });
    const want = [["close", "Almost"], ["right", "Correct"], ["missed", "Incorrect"]];
    let closeItem = "";
    for (let i = 0; i < want.length; i++) {
      const [verdict, word] = want[i];
      await page.click("#answer");
      await page.keyboard.type(i === 0 ? "roughly what the card says" : "an answer", { delay: 5 });
      await page.keyboard.press("Enter");
      await page.waitForSelector("[data-judged] [data-verdict-label]", { timeout: 15000 });
      await settle(page);
      const rv = await page.evaluate(() => ({
        verdict: document.querySelector("[data-judged] [data-verdict]")?.getAttribute("data-verdict") || document.querySelector("[data-verdict]")?.getAttribute("data-verdict"),
        label: document.querySelector("[data-verdict-label]")?.textContent.trim(),
        trail: document.querySelector("[data-trail]")?.getAttribute("aria-label") || "",
        item: document.querySelector("[data-edit-form] input[name=item_id]")?.value || "",
        text: document.body.innerText,
        html: document.documentElement.outerHTML,
      }));
      check(config, `S130-1: a ${verdict} answer stops on its review with the badge "${word}"`, rv.verdict === verdict && rv.label === word, JSON.stringify({ verdict: rv.verdict, label: rv.label }));
      check(config, `S130-1: ${verdict} review never says "Almost Correct"`, !/almost correct/i.test(rv.html));
      if (verdict === "close") {
        closeItem = rv.item;
        check(config, "S130-1: the review trail names the verdict \"Almost\"", /oldest first: .*\bAlmost$/.test(rv.trail) && !/Almost Correct/.test(rv.trail), rv.trail);
        await sleep(HOLD);
        await page.screenshot({ path: path.join(MEDIA, `${config}-review-almost.png`) });
        await pageHealth(page, config, "review (Almost)");
      }
      await Promise.all([page.waitForSelector("[data-asking], [data-session-end], .session-end", { timeout: 10000 }), page.click("[data-next]")]);
      await settle(page);
      if (verdict === "close") {
        const tags = await page.evaluate(() => [...document.querySelectorAll(".scrollback .tag")].map((t) => [t.className, t.textContent.trim()]));
        check(config, "S130-1: once the next card waits the scrollback tag reads \"almost\"", tags.length >= 1 && tags[tags.length - 1][0].includes("tag-close") && tags[tags.length - 1][1] === "almost", JSON.stringify(tags));
        await sleep(HOLD);
        await pageHealth(page, config, "waiting card with scrollback");
      }
    }
    const end = await page.evaluate(() => [...document.querySelectorAll(".scrollback .tag")].map((t) => t.textContent.trim()));
    check(config, "S130-1: the scrollback reads almost, correct, incorrect", end.join(",") === "almost,correct,incorrect", end.join(","));
    await shot(page, `${config}-scrollback-all-three`);

    // The card's own page lists the answer under "almost".
    await page.goto(base + "/library/items/" + closeItem);
    const hist = await page.evaluate(() => ({ tags: [...document.querySelectorAll(".history-row .tag")].map((t) => [t.className, t.textContent.trim()]), html: document.documentElement.outerHTML }));
    check(config, "S130-1: the card's page lists the answer as \"almost\"", closeItem && hist.tags.some(([cls, t]) => cls.includes("tag-close") && t === "almost") && !/almost correct/i.test(hist.html), JSON.stringify(hist.tags));
    await shot(page, `${config}-card-history-almost`, { fullPage: !c.phone });
    await pageHealth(page, config, "card page");

    check(config, "0 console errors, page errors, failed requests and responses >= 400", problems.length === 0, problems.slice(0, 5).join(" | "));
    const video = page.video();
    await ctx.close();
    ctx = null;
    if (video) fs.copyFileSync(await video.path(), path.join(MEDIA, `${config}-walkthrough.webm`));
  } catch (e) {
    check(config, "journey ran to the end", false, e.stack || e.message);
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    srv.proc.kill();
  }
}

const browser = await chromium.launch({ executablePath: CHROME, headless: false, slowMo: SLOWMO, args: ["--no-first-run", "--disable-extensions"] });
console.log("browser", browser.version(), "headless: false, DISPLAY", process.env.DISPLAY);
for (let i = 0; i < CONFIGS.length; i++) await journey(browser, CONFIGS[i], PORT0 + i);
await browser.close();
fs.writeFileSync(path.join(MEDIA, "verify-slice130.json"), JSON.stringify({ sha: SHA, browser: "Google Chrome (headed)", passed: results.filter((r) => r.ok).length, failed, results }, null, 2));
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);

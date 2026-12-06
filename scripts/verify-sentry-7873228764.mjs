#!/usr/bin/env node
// verify-sentry-7873228764.mjs: Sentry scry #7873228764 ("client
// unhandled_rejection route=/signin code=DOMException") on the real running
// path, in a real headed Chrome (playwright-core + system Chrome).
//
//   make build BUILD_SHA=$(git rev-parse HEAD)
//   curl -sLo /tmp/clerk-js/clerk.browser.js \
//     https://clerk.scry.mistystep.io/npm/@clerk/clerk-js@5/dist/clerk.browser.js
//   DISPLAY=:0 node scripts/verify-sentry-7873228764.mjs --bin ./bin/scry \
//     --real-clerk /tmp/clerk-js/clerk.browser.js --media ~/chief-evidence/media \
//     [--tag before --expect-fail]   # negative control on the pre-fix binary
//
// The server is --bin in SCRY_MODE=test on a fresh SQLite file with Clerk
// test keys for a made-up instance and SCRY_TEST_CLERK_STANDIN=1, so /signin
// loads clerk.browser.js and /static/clerk.js and mounts the Sign in panel
// exactly as production does. Browser request routing serves the
// instance's script URL; nothing leaves the machine.
//
//   storage-blocked: production's own clerk-js 5 bundle in a Chrome profile
//     that blocks site data, on /signin: Clerk.load() rejects (SecurityError).
//   domexception: a stand-in whose load() rejects with an InvalidStateError
//     DOMException on /signin: the exact Sentry title before the fix.
//   stray: a stand-in that loads and mounts, then calls a browser API that
//     rejects with a DataError DOMException nobody handles: the report must
//     name Clerk's origin as its source (before: only code=DOMException).
//   healthy: landing -> Sign in -> type an email in the panel -> home, at
//     1440x900 and 390x844: 0 CSP violations, console/page errors,
//     rejections, >=400 responses and reports; the panel mounts (height > 0).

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
const TAG = args.tag || "after";
const PORT = Number(args.port || 18776);
const EXPECT_FAIL = args["expect-fail"] === "1";
const CHROME = args.chrome || "/usr/bin/google-chrome";
if (!args["real-clerk"] || !fs.existsSync(args["real-clerk"])) {
  console.error("--real-clerk <path to production's clerk.browser.js> is required");
  process.exit(2);
}
const REAL_CLERK = fs.readFileSync(args["real-clerk"]);
const CLERK_HOST = "clerk.scry-standin.test";
const CLERK_PK = "pk_test_" + Buffer.from(CLERK_HOST + "$").toString("base64").replace(/=+$/, "");
fs.mkdirSync(MEDIA, { recursive: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " :: " + detail : ""}`);
}

// ---- the server ---------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scry-7873228764-"));
const serverLog = [];
const server = spawn(BIN, [], {
  env: { PATH: process.env.PATH, HOME: dir, SCRY_MODE: "test", SCRY_DB: path.join(dir, "scry.db"), PORT: String(PORT),
    CLERK_PUBLISHABLE_KEY: CLERK_PK, CLERK_SECRET_KEY: "sk_test_standin", SCRY_TEST_CLERK_STANDIN: "1" },
  stdio: ["ignore", "pipe", "pipe"]
});
for (const s of [server.stdout, server.stderr]) s.on("data", (d) => serverLog.push(...String(d).split("\n").filter(Boolean)));
process.on("exit", () => server.kill());
const BASE = `http://127.0.0.1:${PORT}`;
for (let i = 0; ; i++) {
  try { if ((await fetch(BASE + "/healthz")).ok) break; } catch { /* starting */ }
  if (i > 100) { console.error("server did not start\n" + serverLog.join("\n")); process.exit(2); }
  await new Promise((r) => setTimeout(r, 100));
}
const build = (await (await fetch(BASE + "/healthz")).json()).build_sha;
console.log(`server ${BIN} build_sha=${build} on ${BASE}`);
const clientLines = () => serverLog.filter((l) => l.includes('"msg":"client ')).map((l) => {
  const j = JSON.parse(l);
  return `${j.level} ${j.msg}`;
});

// ---- stand-in Clerk scripts ---------------------------------------------
const standin = (load, after = "") => `window.Clerk = {
  user: null, session: null,
  load: ${load},
  mountSignIn: function (el) {
    var d = document.createElement("div"); d.className = "cl-standin"; d.style.cssText = "padding:24px;border:1px solid currentColor;display:grid;gap:8px";
    var l = document.createElement("label"); l.textContent = "Email address (Clerk stand-in)"; l.htmlFor = "standin-email";
    var i = document.createElement("input"); i.id = "standin-email"; i.type = "email"; i.style.cssText = "font-size:16px;padding:8px";
    d.appendChild(l); d.appendChild(i); el.appendChild(d); ${after}
  },
  mountSignUp: function (el) { this.mountSignIn(el); }
};`;
const HEALTHY = standin("function () { return new Promise(function (r) { setTimeout(r, 30); }); }");
const DOMEXC = standin(`function () { return Promise.reject(new DOMException("Transition was aborted because of invalid state", "InvalidStateError")); }`);
// Loads and mounts, then a browser API called inside Clerk's own bundle
// rejects (a DataError DOMException, a name the pre-fix app.js folded into
// "DOMException") and nobody handles it. Chrome gives a DOMException the
// browser raises a stack through the calling script; one a script builds
// with new DOMException() has none, so it could not be attributed.
const STRAY = standin("function () { return Promise.resolve(); }",
  `setTimeout(function strayInClerk() { crypto.subtle.importKey("raw", new Uint8Array(1), "AES-GCM", false, ["encrypt"]); }, 50);`);

// ---- the browser --------------------------------------------------------
async function instrument(ctx, clerkBody) {
  await ctx.route(`https://${CLERK_HOST}/**`, (route) => {
    if (route.request().url().endsWith("/clerk.browser.js")) {
      return route.fulfill({ status: 200, contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" }, body: clerkBody });
    }
    return route.fulfill({ status: 204, headers: { "Access-Control-Allow-Origin": "*" } }); // nothing leaves the machine
  });
  await ctx.addInitScript(() => {
    window.__seen = { rejections: [], csp: 0 };
    addEventListener("unhandledrejection", (e) => {
      const r = e.reason;
      window.__seen.rejections.push(`${Object.prototype.toString.call(r)} ${r && r.name}: ${r && r.message}`);
    });
    document.addEventListener("securitypolicyviolation", () => { window.__seen.csp++; });
  });
}
function watch(page) {
  const w = { consoleErrors: [], pageErrors: [], bad: [], reports: [] };
  page.on("console", (m) => { if (m.type() === "error") w.consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => w.pageErrors.push(e.message));
  page.on("response", (r) => { if (r.status() >= 400) w.bad.push(`${r.status()} ${r.url()}`); });
  page.on("request", (r) => { if (r.url().endsWith("/api/client-error")) w.reports.push(r.postData()); });
  return w;
}
async function settle(page, ms = 1500) {
  await page.waitForLoadState("load");
  await page.waitForTimeout(ms); // app.js waits 100 ms on load errors; Clerk loads after load
}
async function seen(page) { return page.evaluate(() => window.__seen); }
async function caption(page, text) {
  await page.evaluate((t) => {
    let c = document.getElementById("__caption");
    if (!c) {
      c = document.createElement("div"); c.id = "__caption";
      c.style.cssText = "position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;padding:8px 12px;font:13px/1.4 ui-monospace,monospace;background:rgba(0,0,0,.82);color:#fff;border-radius:4px;pointer-events:none;white-space:pre-wrap";
      document.documentElement.appendChild(c);
    }
    c.textContent = t;
  }, text);
}
async function saveVideo(page, ctx, name) {
  const v = page.video();
  const src = v ? await v.path() : "";
  await ctx.close(); // the video file is complete once its context closes
  if (src && fs.existsSync(src)) fs.copyFileSync(src, path.join(MEDIA, `${name}.webm`));
}

const browser = await chromium.launch({ executablePath: CHROME, headless: false });
const videoDir = fs.mkdtempSync(path.join(os.tmpdir(), "scry-7873228764-video-"));
const TITLE = `client unhandled_rejection route=/signin code=DOMException build=${build}`;

async function failing(name, label, clerkBody, ctxFor) {
  const ctx = await ctxFor();
  await instrument(ctx, clerkBody);
  const page = ctx.pages()[0] || await ctx.newPage();
  const w = watch(page);
  const before = clientLines().length;
  await page.goto(BASE + "/signin");
  await settle(page, 2500);
  const s = await seen(page);
  const lines = clientLines().slice(before);
  await caption(page, `${TAG} · ${build.slice(0, 7)} · ${label} · route /signin\n` +
    `unhandled rejections: ${s.rejections.length ? s.rejections.join(" | ") : "0"}\nserver: ${lines.join(" | ") || "(nothing)"}`);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(MEDIA, `${TAG}-${name}-1440x900.png`) });
  await saveVideo(page, ctx, `${TAG}-${name}`);
  return { s, w, lines };
}
const plain = () => browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: videoDir, size: { width: 1440, height: 900 } } });
const sawTitle = (lines) => lines.some((l) => /^(ERROR|WARN) /.test(l) && l.endsWith(" " + TITLE));
const sawLoadFailed = (lines) => lines.some((l) => /^(ERROR|WARN) /.test(l) && l.endsWith(` client integration_error route=/signin code=clerk_load_failed build=${build}`));

// 1. storage-blocked: production's own clerk-js on /signin.
{
  const { s, w, lines } = await failing("storage-blocked", "real clerk-js 5, site data blocked", REAL_CLERK, async () => {
    const prof = fs.mkdtempSync(path.join(os.tmpdir(), "scry-7873228764-profile-"));
    fs.mkdirSync(path.join(prof, "Default"));
    fs.writeFileSync(path.join(prof, "Default", "Preferences"), JSON.stringify({ profile: { default_content_setting_values: { cookies: 2 } } }));
    return chromium.launchPersistentContext(prof, { executablePath: CHROME, headless: false,
      viewport: { width: 1440, height: 900 }, recordVideo: { dir: videoDir, size: { width: 1440, height: 900 } } });
  });
  check("storage-blocked: no unhandled rejection escapes on /signin", s.rejections.length === 0 && w.pageErrors.length === 0,
    JSON.stringify({ rejections: s.rejections, pageErrors: w.pageErrors }));
  check("storage-blocked: the Clerk failure reaches the server as clerk_load_failed", sawLoadFailed(lines), JSON.stringify(lines));
}

// 2. domexception: the exact Sentry title before the fix.
{
  const { s, w, lines } = await failing("domexception", "Clerk.load() rejects: DOMException InvalidStateError", DOMEXC, plain);
  check("domexception: no unhandled rejection escapes on /signin", s.rejections.length === 0 && w.pageErrors.length === 0,
    JSON.stringify({ rejections: s.rejections, pageErrors: w.pageErrors }));
  check("domexception: the server does not log the Sentry title", !sawTitle(lines), JSON.stringify(lines));
  check("domexception: reported as integration_error clerk_load_failed", sawLoadFailed(lines), JSON.stringify(lines));
}

// 3. stray: a rejection inside Clerk's bundle still escapes; it names its script.
{
  const { s, lines } = await failing("stray-rejection", "Clerk mounts, then a browser API inside it rejects (DataError)", STRAY, plain);
  check("stray: the rejection escapes (the scenario is real)", s.rejections.some((r) => r.includes("DataError")), JSON.stringify(s.rejections));
  const re = new RegExp(`^(ERROR|WARN) client unhandled_rejection route=/signin code=DataError source=https://${CLERK_HOST.replace(/\./g, "\\.")}:\\d+:\\d+ build=${build}$`);
  check("stray: the report names Clerk's origin as its source", lines.some((l) => re.test(l)), JSON.stringify(lines));
}

// 4. healthy: the newcomer's walk to Sign in at desktop and phone size.
for (const vp of [{ name: "1440x900", width: 1440, height: 900, mobile: false }, { name: "390x844", width: 390, height: 844, mobile: true }]) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile,
    deviceScaleFactor: vp.mobile ? 3 : 1, recordVideo: { dir: videoDir, size: { width: vp.width, height: vp.height } } });
  await instrument(ctx, HEALTHY);
  const page = await ctx.newPage();
  const w = watch(page);
  const before = clientLines().length;
  await page.goto(BASE + "/");
  await settle(page, 800);
  await page.screenshot({ path: path.join(MEDIA, `${TAG}-landing-${vp.name}.png`) });
  const link = page.getByRole("link", { name: "Sign in" }).first();
  await (vp.mobile ? link.tap() : link.click());
  await page.waitForURL(/\/signin/);
  await settle(page);
  const panel = await page.locator("#clerk-auth .cl-standin").boundingBox();
  check(`healthy ${vp.name}: the Clerk panel mounts on /signin`, panel && panel.height > 0, JSON.stringify(panel));
  await page.locator("#standin-email").click();
  await page.keyboard.type("learner@example.com", { delay: 40 });
  check(`healthy ${vp.name}: the panel takes typed input`, (await page.locator("#standin-email").inputValue()) === "learner@example.com");
  await page.screenshot({ path: path.join(MEDIA, `${TAG}-signin-${vp.name}.png`) });
  await page.locator(".wordmark").click();
  await page.waitForURL(BASE + "/");
  await settle(page, 800);
  const s = await seen(page);
  const lines = clientLines().slice(before);
  check(`healthy ${vp.name}: 0 CSP violations, console errors, page errors, rejections and >=400 responses`,
    s.csp === 0 && w.consoleErrors.length === 0 && w.pageErrors.length === 0 && s.rejections.length === 0 && w.bad.length === 0,
    JSON.stringify({ csp: s.csp, console: w.consoleErrors, page: w.pageErrors, rejections: s.rejections, bad: w.bad }));
  check(`healthy ${vp.name}: no client-error report is sent`, w.reports.length === 0 && lines.length === 0, JSON.stringify({ reports: w.reports, lines }));
  await saveVideo(page, ctx, `${TAG}-healthy-${vp.name}`);
}

await browser.close();
server.kill();
fs.writeFileSync(path.join(MEDIA, `${TAG}-server-client-lines.txt`), clientLines().join("\n") + "\n");
fs.writeFileSync(path.join(MEDIA, `${TAG}-results.json`), JSON.stringify({ build, bin: BIN, results }, null, 2) + "\n");
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} checks passed (build ${build})`);
if (EXPECT_FAIL) process.exit(failed > 0 ? 0 : 1);
process.exit(failed === 0 ? 0 : 1);

#!/usr/bin/env node
// verify-slice140.mjs: check Slice 140 ([S140-1], [S140-2]) on the real
// running path, in a real headed Chrome (playwright-core + system Chrome).
//
//   make build BUILD_SHA=$(git rev-parse HEAD)
//   DISPLAY=:0 node scripts/verify-slice140.mjs --bin ./bin/scry --sha <sha> \
//        --media ~/chief-evidence/media [--base-bin /tmp/scry-base] \
//        [--only phone-light,...] [--part s140-1|s140-2] [--expect-fail]
//
// Every server is the --bin binary in SCRY_MODE=test on a fresh SQLite file
// in a new temporary directory, with a minimal environment: no provider
// keys, nothing leaves the machine.
//
// [S140-1] (a local test-mode server): desktop Chrome at 390x844,
// deviceScaleFactor 3, mobile and touch emulation, light and dark. Signed
// out: the landing page and Sign in. Signed in (a fresh sign-up on its
// no-card trial, so the trial line shows, with 40 cards added through the
// API): Study, Library and Settings. Each at the top, and the scrollable
// ones again after scrolling 600 px: the header's computed ground, no soft
// layers, still on press (CDP CSS.forcePseudoState :active and
// Input.dispatchTouchEvent), whole pixels, the safe area under a 47 px
// inset (Emulation.setSafeAreaInsetsOverride) with the 0-47 px band read
// back from a screenshot, the theme-color signal (system light and dark,
// Settings Light on a dark system, Dark on a light system, right after a
// switch), the status-bar style, the manifest colour, ink-body contrast
// and sideways scroll. At 1440x900 the desktop header is compared pixel
// for pixel (and box for box) with the --base-bin build's. /signin is the
// one designed exception: there the header's Sign in link is gone, so that
// page asserts the link is absent (and was present in the base build) and
// compares everything else, masking only the base link's box.
//
// [S140-2] (a Clerk-mode server: Clerk test keys for a made-up instance
// and SCRY_TEST_CLERK_STANDIN=1, which verifies "standin-ok.<email>"
// session tokens offline): a stand-in clerk.browser.js, served by the
// browser's request routing at the instance's script URL, answers with a
// set outcome after a set delay (signed in, signed out, a session the
// server then rejects, never, or blocked). At 390x844 and 1440x900, light
// and dark, every animation frame and DOM mutation is sampled from
// navigation start to arrival: the final-URL table with a valid session
// and with a marker, an expired session and Clerk confirming at 700 ms;
// delayed success at 6 s; signed out (no cookie, __client_uat=0, and a
// stale marker Clerk reports signed out); Clerk blocked; and a refreshed
// session the server rejects.
//
// Every page is checked for loaded styles, decoded images, CSP violations
// and console/page errors; responses >= 400 must be 0. Exit 0 only when
// every check passes (with --expect-fail, a negative control: exit 0 only
// when at least one [S140-*] check fails).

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
const BASE_BIN = args["base-bin"] ? path.resolve(args["base-bin"]) : "";
const MEDIA = path.resolve(args.media || path.join(os.homedir(), "chief-evidence", "media"));
const PORT0 = Number(args.port || 18140);
const SHA = args.sha || "";
const ONLY = args.only ? args.only.split(",") : null;
const PART = args.part || "all";
const EXPECT_FAIL = !!args["expect-fail"];
const PREFIX = args.prefix || "s140";
const SHOTS = args.shots !== "0";
const VIDEO = args.video !== "0";
const CHROME = process.env.CHROME_BIN || "/usr/bin/google-chrome";

// A made-up Clerk test instance: the publishable key names its Frontend
// API host, which never resolves; its script is served by request routing.
const CLERK_HOST = "clerk.scry-standin.test";
const CLERK_PK = "pk_test_" + Buffer.from(CLERK_HOST + "$").toString("base64").replace(/=+$/, "");
const CLERK_SCRIPT = `https://${CLERK_HOST}/npm/@clerk/clerk-js@5/dist/clerk.browser.js`;
const UAT = String(Math.floor(Date.now() / 1000) - 3600);

fs.mkdirSync(MEDIA, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-s140-"));
const results = [];
let failed = 0;
function check(config, name, ok, detail = "") {
  const d = typeof detail === "string" ? detail : JSON.stringify(detail);
  results.push({ config, name, ok: !!ok, detail: d });
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} [${config}] ${name}${d !== "" ? " — " + d : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- servers -------------------------------------------------------------

const servers = [];
function startServer(bin, label, port, extra = {}) {
  const dir = fs.mkdtempSync(path.join(tmp, label + "-"));
  const log = fs.createWriteStream(path.join(dir, "server.log"));
  const proc = spawn(bin, [], {
    env: { PATH: process.env.PATH, HOME: dir, SCRY_MODE: "test", SCRY_DB: path.join(dir, "s140.db"), PORT: String(port), ...extra },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.pipe(log);
  proc.stderr.pipe(log);
  servers.push(proc);
  return { proc, base: `http://127.0.0.1:${port}`, dir };
}
async function waitHealthy(base) {
  for (let i = 0; i < 300; i++) {
    try {
      const r = await fetch(base + "/healthz");
      if (r.ok) return r.json();
    } catch {}
    await sleep(100);
  }
  throw new Error("Scry did not become healthy at " + base);
}
const clerkEnv = { CLERK_PUBLISHABLE_KEY: CLERK_PK, CLERK_SECRET_KEY: "sk_test_standin", SCRY_TEST_CLERK_STANDIN: "1" };

// ---- browser helpers -----------------------------------------------------

function instrument(page, problems, allow = () => false) {
  page.on("console", (m) => { if (m.type() === "error" && !allow(m.text())) problems.push("console: " + m.text()); });
  page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
  page.on("requestfailed", (r) => {
    const f = r.failure()?.errorText || "";
    if (allow(r.url())) return;
    if (f.includes("ERR_ABORTED") && /favicon/.test(r.url())) return;
    // A document load replaced by location.replace aborts its leftovers.
    if (f.includes("ERR_ABORTED")) return;
    problems.push(`requestfailed: ${r.url()} ${f}`);
  });
  page.on("response", (r) => { if (r.status() >= 400 && !allow(r.url())) problems.push(`http ${r.status()}: ${r.request().resourceType()} ${r.url()}`); });
}
const cspInit = () => {
  window.__csp = [];
  document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(e.violatedDirective + " " + e.blockedURI));
  // The recording never shows the API token (even a throwaway test one):
  // Settings' token line and curl example are blurred on camera (CSSOM, so
  // the page's style-src policy is not touched).
  if (location.pathname.startsWith("/settings")) {
    const blur = () => document.querySelectorAll(".token-value, .token-new pre").forEach((el) => { el.style.filter = "blur(7px)"; });
    new MutationObserver(blur).observe(document, { childList: true, subtree: true });
  }
};

async function pageHealth(page, config, label, vw) {
  const h = await page.evaluate((vw) => {
    const imgs = [...document.images].filter((i) => i.getBoundingClientRect().width > 0);
    return {
      overflow: Math.max(document.documentElement.scrollWidth - window.innerWidth, document.documentElement.scrollWidth - vw),
      sheets: document.styleSheets.length,
      font: getComputedStyle(document.body).fontFamily,
      undecoded: imgs.filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => i.src),
      csp: window.__csp || [],
    };
  }, vw);
  check(config, `${label}: 0 px sideways scroll`, h.overflow <= 0, `${h.overflow}px`);
  check(config, `${label}: styles loaded`, h.sheets > 0 && /Geist/.test(h.font), h.font.slice(0, 30));
  check(config, `${label}: visible images decoded`, h.undecoded.length === 0, h.undecoded.join(" "));
  check(config, `${label}: 0 CSP violations`, h.csp.length === 0, h.csp.join(" "));
}

async function shot(page, name, opts = {}) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(MEDIA, `${PREFIX}-${name}.png`), ...opts });
}

// Decode a PNG in a blank page (no CSP there) and report the distinct
// colours in it, or compare two PNGs pixel for pixel.
let decoder = null;
async function pngColors(png) {
  return decoder.evaluate(async (b64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const seen = new Map();
    for (let i = 0; i < d.length; i += 4) {
      const k = `${d[i]},${d[i + 1]},${d[i + 2]},${d[i + 3]}`;
      seen.set(k, (seen.get(k) || 0) + 1);
    }
    const top = [...seen.entries()].sort((a, b) => b[1] - a[1]);
    let bb = null;
    if (top.length > 1) {
      const k0 = top[0][0];
      bb = [1e9, 1e9, -1, -1];
      for (let i = 0; i < d.length; i += 4) {
        if (`${d[i]},${d[i + 1]},${d[i + 2]},${d[i + 3]}` === k0) continue;
        const x = (i / 4) % c.width, y = Math.floor(i / 4 / c.width);
        bb = [Math.min(bb[0], x), Math.min(bb[1], y), Math.max(bb[2], x), Math.max(bb[3], y)];
      }
    }
    return { w: c.width, h: c.height, colors: top.slice(0, 5), bb };
  }, png.toString("base64"));
}
async function pngDiff(a, b, skip = null) {
  return decoder.evaluate(async ([a64, b64, skip]) => {
    async function load(s) {
      const img = new Image(); img.src = "data:image/png;base64," + s; await img.decode();
      const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
      const g = c.getContext("2d"); g.drawImage(img, 0, 0);
      return { w: c.width, h: c.height, d: g.getImageData(0, 0, c.width, c.height).data };
    }
    const A = await load(a64), B = await load(b64);
    if (A.w !== B.w || A.h !== B.h) return { size: `${A.w}x${A.h} vs ${B.w}x${B.h}`, diff: -1 };
    let diff = 0, max = 0, over2 = 0;
    for (let i = 0; i < A.d.length; i += 4) {
      const x = (i / 4) % A.w, y = Math.floor(i / 4 / A.w);
      if (skip && x >= skip.x && x < skip.x + skip.w && y >= skip.y && y < skip.y + skip.h) continue;
      const m = Math.max(Math.abs(A.d[i] - B.d[i]), Math.abs(A.d[i + 1] - B.d[i + 1]), Math.abs(A.d[i + 2] - B.d[i + 2]));
      if (m) diff++;
      if (m > 2) over2++;
      max = Math.max(max, m);
    }
    return { size: `${A.w}x${A.h}`, diff, max, over2 };
  }, [a.toString("base64"), b.toString("base64"), skip]);
}

function hexToRgb(hex) { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function lum([r, g, b]) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a, b) { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }
function parseColor(s) {
  // rgb(a, b, c) / rgba(a, b, c, x) / color(srgb r g b / a)
  let m = s.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
  if (m) return { rgb: [+m[1], +m[2], +m[3]], a: m[4] === undefined ? 1 : +m[4] };
  m = s.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/);
  if (m) return { rgb: [+m[1] * 255, +m[2] * 255, +m[3] * 255], a: m[4] === undefined ? 1 : +m[4] };
  return null;
}
function over(fg, bg) { return fg.rgb.map((v, i) => v * fg.a + bg[i] * (1 - fg.a)); }

// ---- [S140-1] in-page readers --------------------------------------------

// Everything the header proof reads from the live DOM.
async function headerFacts(page) {
  return page.evaluate(() => {
    const top = document.querySelector("header.top");
    const probe = (v) => { const s = document.createElement("span"); s.style.color = `var(${v})`; document.body.appendChild(s); const c = getComputedStyle(s).color; s.remove(); return c; };
    const soft = [];
    const els = [top, ...top.querySelectorAll("*")].filter((el) => el instanceof HTMLElement || (el instanceof SVGSVGElement && !el.parentElement.closest("svg")));
    for (const el of els) {
      const cs = getComputedStyle(el);
      const bad = [];
      if (cs.backdropFilter !== "none") bad.push("backdrop-filter " + cs.backdropFilter);
      if (cs.filter !== "none") bad.push("filter " + cs.filter);
      if (cs.opacity !== "1") bad.push("opacity " + cs.opacity);
      if (cs.transform !== "none") bad.push("transform " + cs.transform);
      if (cs.mixBlendMode !== "normal") bad.push("mix-blend-mode " + cs.mixBlendMode);
      if (cs.textShadow !== "none") bad.push("text-shadow " + cs.textShadow);
      if (cs.willChange !== "auto") bad.push("will-change " + cs.willChange);
      if (bad.length) soft.push(`${el.tagName.toLowerCase()}.${String(el.className.baseVal ?? el.className).split(" ")[0]}: ${bad.join(", ")}`);
    }
    const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
    const pix = [];
    const add = (label, el) => { if (el) pix.push({ label, ...r(el) }); };
    add("mark", top.querySelector(".mark"));
    add("wordmark", top.querySelector(".wordmark"));
    add("wordmark text", top.querySelector(".wordmark-text"));
    add("trial line", top.querySelector(".trial-chip"));
    top.querySelectorAll(".nav a").forEach((a) => {
      const name = a.textContent.trim();
      add(`${name} icon`, a.querySelector(".icon"));
      add(`${name} label`, a.querySelector(".nav-label") || a);
    });
    const brand = top.querySelector(".brand"), nav = top.querySelector(".top-app .nav");
    const inactive = [...top.querySelectorAll(".top-app .nav a:not([aria-current])")].map((a) => ({ name: a.textContent.trim(), color: getComputedStyle(a).color, icon: getComputedStyle(a.querySelector(".icon")).color, label: getComputedStyle(a.querySelector(".nav-label")).color }));
    const current = top.querySelector(".nav a[aria-current]");
    const metas = [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => ({ content: m.content, media: m.media || "", applies: !m.media || matchMedia(m.media).matches }));
    const sbs = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    return {
      bg: getComputedStyle(top).backgroundColor, page: probe("--page"), inkBody: probe("--ink-body"), ink: probe("--ink"),
      paddingTop: getComputedStyle(top).paddingTop,
      soft, pix, inactive,
      current: current && { color: getComputedStyle(current).color, underline: getComputedStyle(current.querySelector(".nav-label"), "::after").height },
      brandH: brand && brand.getBoundingClientRect().height, navH: nav && nav.getBoundingClientRect().height,
      topH: top.getBoundingClientRect().height, topY: top.getBoundingClientRect().y,
      signedOut: !top.classList.contains("top-app"),
      metas, statusBarStyle: sbs ? sbs.content : null,
      scrollable: document.documentElement.scrollHeight - window.innerHeight,
      dark: getComputedStyle(document.body).backgroundColor !== "rgb(255, 255, 255)",
    };
  });
}

async function nodeId(cdp, selector) {
  const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  return nodeId;
}

// The header's pressable things: wordmark, trial link, destinations, Sign in.
const PRESSABLE = ["header.top .wordmark", "header.top .trial-chip", ...[1, 2, 3, 4, 5].map((i) => `header.top .nav a:nth-of-type(${i})`)];

async function pressChecks(page, cdp, config, label) {
  const rect = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, t: getComputedStyle(e).transform }; }, sel);
  const moved = [];
  let n = 0, activeByTouch = 0;
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  for (const sel of PRESSABLE) {
    const before = await rect(sel);
    if (!before) continue;
    n++;
    // Forced :active.
    const id = await nodeId(cdp, sel);
    await cdp.send("CSS.forcePseudoState", { nodeId: id, forcedPseudoClasses: ["active"] });
    await sleep(160);
    const forced = await rect(sel);
    await cdp.send("CSS.forcePseudoState", { nodeId: id, forcedPseudoClasses: [] });
    // A real touch press, held, then cancelled (so it never navigates).
    const cx = before.x + before.w / 2, cy = before.y + before.h / 2;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: cx, y: cy }] });
    await sleep(200);
    const touched = await rect(sel);
    const activeNow = await page.evaluate((s) => document.querySelector(s).matches(":active"), sel);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    for (const [kind, r] of [["forced :active", forced], ["touch press", touched]]) {
      if (r.t !== "none" || Math.abs(r.x - before.x) > 0.001 || Math.abs(r.y - before.y) > 0.001 || Math.abs(r.w - before.w) > 0.001) moved.push(`${sel} ${kind}: ${JSON.stringify(r)} vs ${JSON.stringify(before)}`);
    }
    if (activeNow) activeByTouch++;
  }
  check(config, `[S140-1] ${label}: still on press: ${n} header controls keep transform none and the same box (forced :active and a held touch)`, n > 0 && moved.length === 0, moved.join(" | ") || `${n} controls (the held touch delivered pointerdown/touchstart; Chrome's emulation set :active on ${activeByTouch} of them)`);
}

async function bandSolid(page, cdp, pageColor) {
  // Chrome's overlay scrollbar thumb (browser chrome, 4 px at the right
  // edge, fading in after the inset changes) is hidden for this read.
  await cdp.send("Emulation.setScrollbarsHidden", { hidden: true });
  await sleep(50);
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 390, height: 47 } });
  await cdp.send("Emulation.setScrollbarsHidden", { hidden: false });
  const c = await pngColors(png);
  const want = hexToRgb(pageColor).join(",") + ",255";
  return { ok: c.colors.length === 1 && c.colors[0][0] === want, detail: `${c.w}x${c.h} px: ${c.colors.map(([k, v]) => `${k}×${v}`).join(" ")}${c.bb ? ` other pixels in device box ${c.bb.join(",")}` : ""}`, png };
}

// One page of the phone proof.
async function phonePage(page, cdp, config, label, url, { scroll = false } = {}) {
  await page.goto(url, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await sleep(250);
  const states = [["top", 0]];
  for (const [state, y] of states.concat(scroll ? [["scrolled 600 px", 600]] : [])) {
    await page.evaluate((y) => window.scrollTo(0, y), y);
    await sleep(200);
    const L = `${label} (${state})`;
    const f = await headerFacts(page);
    if (y) check(config, `${L}: the page really scrolls 600 px`, await page.evaluate(() => window.scrollY) >= 599, String(await page.evaluate(() => window.scrollY)));
    const bg = parseColor(f.bg), pg = parseColor(f.page);
    check(config, `[S140-1] ${L}: header.top's background-color is the opaque page token`, bg && pg && bg.a === 1 && bg.rgb.join() === pg.rgb.join(), `${f.bg} vs page ${f.page}`);
    check(config, `[S140-1] ${L}: no soft layers in the header (backdrop-filter, filter, opacity, transform, mix-blend-mode, text-shadow, will-change)`, f.soft.length === 0, f.soft.join(" | ") || "all none/1/normal/auto");
    const off = f.pix.filter((p) => Math.abs(p.x - Math.round(p.x)) > 0.001 || Math.abs(p.y - Math.round(p.y)) > 0.001);
    check(config, `[S140-1] ${L}: whole pixels: ${f.pix.map((p) => p.label).join(", ")}`, f.pix.length >= 3 && off.length === 0, off.map((p) => `${p.label} ${p.x},${p.y}`).join(" | ") || f.pix.map((p) => `${p.label}@${p.x},${p.y}`).join(" "));
    const mark = f.pix.find((p) => p.label === "mark");
    check(config, `[S140-1] ${L}: the mark is the inline SVG at 24×24`, mark && mark.w === 24 && mark.h === 24, mark && `${mark.w}x${mark.h}`);
    if (f.signedOut) check(config, `[S140-1] ${L}: the signed-out row is 56 px`, Math.abs(f.topH - 56) < 0.01, `${f.topH}`);
    else check(config, `[S140-1] ${L}: the 48 px brand row over the 52 px navigation row`, Math.abs(f.brandH - 48) < 0.01 && Math.abs(f.navH - 52) < 0.01, `${f.brandH} / ${f.navH}`);
    if (!f.signedOut) {
      const pageRgb = pg.rgb;
      const inkBody = parseColor(f.inkBody);
      const bad = f.inactive.filter((d) => d.color !== f.inkBody || d.icon !== f.inkBody || d.label !== f.inkBody);
      const ratios = f.inactive.map((d) => contrast(over(parseColor(d.color), pageRgb), pageRgb));
      check(config, `[S140-1] ${L}: inactive destinations (icon and label) compute to ink-body (ink at 75%)`, f.inactive.length === 4 && bad.length === 0 && Math.abs(inkBody.a - 0.75) < 0.01, bad.map((d) => `${d.name} ${d.color}`).join(" | ") || f.inkBody);
      check(config, `[S140-1] ${L}: inactive destinations are at least 7:1 against page`, ratios.length === 4 && ratios.every((x) => x >= 7), ratios.map((x) => x.toFixed(2)).join(" "));
      check(config, `[S140-1] ${L}: the current destination is ink with its underlined label`, f.current && f.current.color === f.ink && f.current.underline === "1px", JSON.stringify(f.current));
    }
    const applying = f.metas.filter((m) => m.applies);
    const want = f.dark ? "#12101A" : "#FFFFFF";
    check(config, `[S140-1] ${L}: exactly one applying theme-color, the rendered mode's page (${want})`, applying.length === 1 && applying[0].content.toUpperCase() === want, JSON.stringify(f.metas));
    check(config, `[S140-1] ${L}: apple-mobile-web-app-status-bar-style absent or default`, f.statusBarStyle === null || f.statusBarStyle === "default", String(f.statusBarStyle));
    // Safe area: 47 px top inset.
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, topMax: 47 } });
    await sleep(250);
    const g = await headerFacts(page);
    const gm = g.pix.find((p) => p.label === "mark"), gw = g.pix.find((p) => p.label === "wordmark");
    const shift = y ? 0 : 47; // scrolled, the header has gone up with the page
    const moved = g.pix.filter((p) => { const q = f.pix.find((o) => o.label === p.label); return !q || Math.abs(p.y - (q.y + shift)) > 0.001 || Math.abs(p.x - q.x) > 0.001; });
    if (!y) {
      check(config, `[S140-1] ${L}: under a 47 px inset the brand row's content starts at 47 px or lower`, gm.y >= 47 && gw.y >= 47 && g.paddingTop === "47px", `mark y ${gm.y}, wordmark y ${gw.y}, padding-top ${g.paddingTop}`);
      check(config, `[S140-1] ${L}: under the inset the rows are added to, not taken from (every box exactly 47 px lower, rows unchanged)`, moved.length === 0 && Math.abs(g.topH - f.topH - 47) < 0.01 && g.brandH === f.brandH && g.navH === f.navH, moved.map((p) => p.label).join(", ") || `header ${f.topH} -> ${g.topH}`);
    }
    const band = await bandSolid(page, cdp, want);
    if (!band.ok) fs.writeFileSync(path.join(MEDIA, `${PREFIX}-${config}-${label.split(" ")[0]}-${y ? "scrolled" : "top"}-band-FAILED.png`), await page.screenshot());
    check(config, `[S140-1] ${L}: the 0–47 px band screenshots as solid page (overlay scrollbar hidden)`, band.ok, band.detail);
    if (SHOTS && (y || label.startsWith("study") || label.startsWith("landing"))) fs.writeFileSync(path.join(MEDIA, `${PREFIX}-${config}-${label.split(" ")[0]}-${y ? "scrolled" : "top"}-inset47.png`), await page.screenshot());
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: {} });
    await sleep(250);
    const h = await headerFacts(page);
    const back = h.pix.filter((p) => { const q = f.pix.find((o) => o.label === p.label); return !q || Math.abs(p.y - q.y) > 0.001 || Math.abs(p.x - q.x) > 0.001; });
    check(config, `[S140-1] ${L}: with no inset, positions are unchanged`, back.length === 0 && h.paddingTop === "0px", back.map((p) => p.label).join(", ") || "same boxes, padding-top 0px");
    if (!y) {
      await pressChecks(page, cdp, config, L);
      await pageHealth(page, config, L, 390);
      await shot(page, `${config}-${label.split(" ")[0]}`);
    }
  }
}

// The applying theme-color right now.
async function themeColor(page) {
  return page.evaluate(() => [...document.querySelectorAll('meta[name="theme-color"]')].filter((m) => !m.media || matchMedia(m.media).matches).map((m) => m.content.toUpperCase()));
}

async function settingsSignals(page, config, base, dark) {
  const other = dark ? "light" : "dark";
  const wantOther = dark ? "#FFFFFF" : "#12101A", wantSystem = dark ? "#12101A" : "#FFFFFF";
  await page.goto(base + "/settings", { waitUntil: "load" });
  check(config, `[S140-1] signals: system ${dark ? "dark" : "light"}: theme-color ${wantSystem}`, JSON.stringify(await themeColor(page)) === JSON.stringify([wantSystem]), JSON.stringify(await themeColor(page)));
  const saved = page.waitForResponse((r) => r.url().endsWith("/settings/theme") && r.request().method() === "POST");
  await page.locator(`input[name=theme][value=${other}]`).tap();
  const at = await themeColor(page);
  check(config, `[S140-1] signals: right after Settings → ${other} on a ${dark ? "dark" : "light"} system, the one applying theme-color is ${wantOther}`, JSON.stringify(at) === JSON.stringify([wantOther]), JSON.stringify(at));
  await saved;
  await sleep(300);
  for (const p of ["/settings", "/study", "/library"]) {
    await page.goto(base + p, { waitUntil: "load" });
    const t = await themeColor(page);
    const all = await page.evaluate(() => document.querySelectorAll('meta[name="theme-color"]').length);
    check(config, `[S140-1] signals: Settings ${other} on a ${dark ? "dark" : "light"} system, ${p} served with one theme-color ${wantOther}`, JSON.stringify(t) === JSON.stringify([wantOther]) && all === 1, `${JSON.stringify(t)} (${all} tags)`);
  }
  await shot(page, `${config}-settings-${other}-on-${dark ? "dark" : "light"}-system`);
  await page.goto(base + "/settings", { waitUntil: "load" });
  const back = page.waitForResponse((r) => r.url().endsWith("/settings/theme") && r.request().method() === "POST");
  await page.locator("input[name=theme][value=system]").tap();
  const sys = await themeColor(page);
  check(config, `[S140-1] signals: right after Settings → Follow my system, theme-color is ${wantSystem} again`, JSON.stringify(sys) === JSON.stringify([wantSystem]), JSON.stringify(sys));
  await back;
}

async function s1401Phone(c, port) {
  const config = c.name;
  const srv = startServer(BIN, config, port);
  const health = await waitHealthy(srv.base);
  check(config, "/healthz 200 with the build sha", health.status === "ok" && (!SHA || SHA.startsWith(health.build_sha)), `status=${health.status} build_sha=${health.build_sha} mode=${health.mode}`);
  const browser = await chromium.launch({ headless: false, executablePath: CHROME, args: [`--window-size=${390 + 20},${844 + 160}`, "--window-position=0,0"] });
  try {
    decoder = await (await browser.newContext()).newPage();
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, colorScheme: c.colorScheme,
      timezoneId: "America/Chicago", locale: "en-US", ...(VIDEO ? { recordVideo: { dir: tmp, size: { width: 390, height: 844 } } } : {}) });
    await ctx.addInitScript(cspInit);
    const page = await ctx.newPage();
    const problems = [];
    instrument(page, problems);
    const cdp = await ctx.newCDPSession(page);
    const base = srv.base;

    // The S2 landing island has its own scroll proof in verify-landing-s2.
    await page.goto(base + "/", { waitUntil: "load" });
    if (await page.locator("[data-landing-nav]").count() === 0) {
      await phonePage(page, cdp, config, "landing (signed out)", base + "/", { scroll: true });
    }
    await phonePage(page, cdp, config, "signin (signed out)", base + "/signin");

    // The manifest colour is a static install default.
    const man = await (await ctx.request.get(base + "/static/manifest.webmanifest")).json();
    check(config, "[S140-1] signals: the manifest theme_color stays #12101A", man.theme_color === "#12101A", man.theme_color);

    // Sign up (a no-card trial: the trial line shows), add 40 cards.
    await page.goto(base + "/signup", { waitUntil: "load" });
    if (!(await page.locator("#email").count())) throw new Error("no sign-up form at " + page.url() + ": " + (await page.locator("main").innerText()).slice(0, 200));
    await page.fill("#email", `${config}-${Date.now()}@example.com`);
    await page.fill("#password", "correct horse battery");
    await Promise.all([page.waitForURL(/\/shelf/), page.locator("main button.btn-accent").tap()]);
    await page.goto(base + "/settings");
    await page.fill("input[name=name]", "s140 cards");
    await Promise.all([page.waitForLoadState("domcontentloaded"), page.locator("text=Create token").tap()]);
    const token = (await page.textContent(".token-value")).trim();
    const items = Array.from({ length: 40 }, (_, i) => ({ question: `Phone header card ${i + 1}: what is ${i + 2} squared?`, answer: String((i + 2) ** 2), idea: `Squares ${1 + (i % 4)}` }));
    const res = await ctx.request.post(base + "/api/v1/items", { headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, data: JSON.stringify({ items }) });
    check(config, "40 cards added through the API", res.status() === 201, String(res.status()));

    await phonePage(page, cdp, config, "study (signed in)", base + "/study", { scroll: false });
    const trial = await page.locator("header.top .trial-chip").count();
    check(config, "[S140-1] study: the trial line is in the header (checked above with the rest)", trial === 1, String(trial));
    await phonePage(page, cdp, config, "library (signed in)", base + "/library", { scroll: true });
    await phonePage(page, cdp, config, "settings (signed in)", base + "/settings", { scroll: true });
    await settingsSignals(page, config, base, c.colorScheme === "dark");

    check(config, "0 console errors, page errors, failed requests or responses >= 400", problems.length === 0, problems.slice(0, 5).join(" | "));
    await ctx.close();
    if (VIDEO) {
      const v = await page.video().path();
      fs.copyFileSync(v, path.join(MEDIA, `${PREFIX}-${config}-header-walkthrough.webm`));
    }
  } finally {
    await browser.close();
    srv.proc.kill();
  }
}

// [S140-1] Desktop 1440x900: the header is unchanged from the base build.
async function desktopHeader(c, port) {
  const config = c.name;
  const builds = [["head", BIN], ["base", BASE_BIN]].filter(([, b]) => b);
  const got = {};
  const browser = await chromium.launch({ headless: false, executablePath: CHROME, args: ["--window-size=1460,1060", "--window-position=0,0"] });
  try {
    decoder = await (await browser.newContext()).newPage();
    for (const [which, bin] of builds) {
      const srv = startServer(bin, `${config}-${which}`, port + (which === "base" ? 1 : 0));
      await waitHealthy(srv.base);
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: c.colorScheme, timezoneId: "America/Chicago", locale: "en-US" });
      await ctx.addInitScript(cspInit);
      const page = await ctx.newPage();
      const problems = [];
      instrument(page, problems);
      got[which] = {};
      const grab = async (name) => {
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(1439, 899);
        await sleep(300);
        const box = await page.evaluate(() => { const b = document.querySelector("header.top").getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; });
        // rest: the boxes outside the signed-out Sign in nav; link: that nav's box.
        const { rects, rest, link } = await page.evaluate(() => {
          const r = (e) => { const b = e.getBoundingClientRect(); return `${e.tagName}:${b.x},${b.y},${b.width},${b.height}`; };
          const all = [...document.querySelectorAll("header.top, header.top *")];
          const nav = document.querySelector('header.top nav[aria-label="Account"]');
          const a = nav && nav.querySelector('a[href="/signin"]');
          const b = nav && nav.getBoundingClientRect();
          return { rects: all.map(r).join(";"), rest: all.filter((e) => !nav || !nav.contains(e)).map(r).join(";"), link: a ? { text: a.textContent.trim(), x: Math.floor(b.x), y: Math.floor(b.y), w: Math.ceil(b.right) - Math.floor(b.x), h: Math.ceil(b.bottom) - Math.floor(b.y) } : null };
        });
        const png = await page.screenshot({ clip: { x: 0, y: 0, width: 1440, height: Math.ceil(box.height) } });
        got[which][name] = { png, rects, rest, link, h: box.height };
        if (which === "head") {
          await pageHealth(page, config, `desktop ${name}`, 1440);
          await shot(page, `${config}-${name}`);
        }
      };
      await page.goto(srv.base + "/", { waitUntil: "load" });
      if (await page.locator("[data-landing-nav]").count() === 0) await grab("landing");
      await page.goto(srv.base + "/signin", { waitUntil: "load" }); await grab("signin");
      await page.goto(srv.base + "/signup");
      await page.fill("#email", `${config}-${which}@example.com`);
      await page.fill("#password", "correct horse battery");
      await Promise.all([page.waitForURL(/\/shelf/), page.locator("main button.btn-accent").click()]);
      for (const p of ["study", "library", "settings"]) { await page.goto(srv.base + "/" + p, { waitUntil: "load" }); await grab(p); }
      if (which === "head") check(config, "desktop: 0 console errors, page errors, failed requests or responses >= 400", problems.length === 0, problems.slice(0, 5).join(" | "));
      await ctx.close();
      srv.proc.kill();
    }
    if (got.base) {
      for (const name of Object.keys(got.head)) {
        const a = got.head[name], b = got.base[name];
        // /signin omits the redundant Sign in link (DESIGN.md, Phones;
        // PRODUCT.md [S140-1]); every other route keeps the full comparison.
        const signin = name === "signin";
        if (signin) check(config, "[S140-1] desktop 1440×900 signin: the header has no Sign in link (the base build had one) and keeps its height", !a.link && b.link?.text === "Sign in" && a.h === b.h, `head link ${JSON.stringify(a.link)}, base link ${JSON.stringify(b.link)}, height ${a.h} vs ${b.h}`);
        const d = await pngDiff(a.png, b.png, signin ? b.link : null);
        if (d.diff !== 0 && process.env.S140_DUMP) { fs.writeFileSync(path.join(process.env.S140_DUMP, `${config}-${name}-head.png`), a.png); fs.writeFileSync(path.join(process.env.S140_DUMP, `${config}-${name}-base.png`), b.png); }
        // Glyph antialiasing over the now-opaque ground may round by 1/255.
        check(config, `[S140-1] desktop 1440×900 ${name}: the header looks the same as the base build's${signin ? " outside the base Sign in link's box" : ""} (no pixel differs by more than 2/255 per channel)`, d.diff >= 0 && d.over2 === 0, `${d.size}: ${d.diff} px differ at all, max channel delta ${d.max}/255, ${d.over2} by more than 2`);
        const want = signin ? b.rest : b.rects;
        check(config, `[S140-1] desktop 1440×900 ${name}: every header box${signin ? " but the Sign in link's" : ""} is where it was in the base build`, a.rects === want, a.rects === want ? `${a.rects.split(";").length} boxes` : "boxes differ");
      }
    } else {
      check(config, "[S140-1] desktop header comparison needs --base-bin", false);
    }
  } finally {
    await browser.close();
  }
}

// ---- [S140-2] ------------------------------------------------------------

// The stand-in clerk.browser.js: answers after `delay` ms with `answer`:
// "in" (a verified, active session: __session becomes a token the server
// accepts), "reject" (Clerk says signed in, but the token is one the server
// refuses), "out" (no user), "never" (load() never settles) or "error".
function standinClerk(plan) {
  return `(function () {
  var plan = ${JSON.stringify(plan)};
  function set(n, v) { document.cookie = n + "=" + v + "; path=/; samesite=lax"; }
  var clerk = {
    user: null, session: null,
    load: function () {
      return new Promise(function (resolve, reject) {
        if (plan.answer === "never") return;
        var since = performance.now();
        setTimeout(function () {
          if (plan.answer === "error") { reject(new Error("stand-in Clerk failed")); return; }
          if (plan.answer === "in" || plan.answer === "reject") {
            set("__session", plan.answer === "in" ? "standin-ok." + plan.email : "standin-rejected");
            set("__client_uat", String(Math.floor(Date.now() / 1000)));
            clerk.user = { primaryEmailAddress: { verification: { status: "verified" } } };
            clerk.session = { status: "active" };
          }
          resolve();
        }, Math.max(0, plan.delay - since));
      });
    },
    mountSignIn: function (el, opts) { window.__clerkMount = { forceRedirectUrl: opts && opts.forceRedirectUrl }; var d = document.createElement("div"); d.className = "cl-standin"; d.textContent = "Clerk sign-in (stand-in)"; el.appendChild(d); },
    mountSignUp: function (el) { this.mountSignIn(el); },
    mountUserProfile: function () {},
    signOut: function (o) { set("__client_uat", "0"); location.href = (o && o.redirectUrl) || "/"; }
  };
  window.Clerk = clerk;
})();`;
}

// Runs in every document: samples every animation frame and DOM mutation
// from navigation start, and keeps the record in sessionStorage so it
// survives location.replace.
const sampler = () => {
  let store;
  try { store = window.sessionStorage; store.getItem("x"); } catch { return; }
  if (location.protocol !== "http:" || document.contentType !== "text/html") return;
  const KEY = "__s140";
  const read = () => { try { return JSON.parse(store.getItem(KEY) || "null") || { loads: [], bad: [] }; } catch { return { loads: [], bad: [] }; } };
  const st = read();
  const load = { url: location.href, at: Date.now(), hist0: null, resolving: false, opening: null, recovery: null, mark: null, frames: 0, mutations: 0 };
  st.loads.push(load);
  const idx = st.loads.length - 1;
  const save = () => { const s = read(); s.loads[idx] = load; for (const b of st.bad) if (!s.bad.includes(b)) s.bad.push(b); st.bad = s.bad; store.setItem(KEY, JSON.stringify(s)); };
  const t = () => Math.round(performance.now());
  function sample(kind) {
    if (kind === "frame") load.frames++; else load.mutations++;
    const d = document;
    if (!d.body) return;
    if (load.hist0 === null && kind === "frame") load.hist0 = history.length;
    const flags = [];
    if (d.getElementById("auth-heading")) flags.push("#auth-heading");
    if (d.getElementById("clerk-auth")) flags.push("#clerk-auth");
    if (d.querySelector('form[action="/signin"]')) flags.push("sign-in form");
    if (d.querySelector(".cl-standin")) flags.push("Clerk panel");
    if (d.body.innerText.includes("Sign in")) flags.push("Sign in text");
    const res = d.querySelector("[data-resolving]");
    if (res) {
      load.resolving = true;
      if (load.opening === null && d.querySelector(".resolving-opening")) load.opening = t();
      if (load.recovery === null && d.querySelector(".resolving-recovery")) load.recovery = t();
      const nav = d.querySelector("header.top nav, header.top .nav");
      const extra = d.querySelector("main h1, main form, main .spinner, main .busy, main [class*=skeleton], #clerk-auth");
      if (nav) flags.push("resolver: navigation");
      if (extra) flags.push("resolver: " + extra.tagName);
      if (d.querySelector("footer")) flags.push("resolver: footer");
    }
    const m = d.querySelector("header.top .mark");
    if (m && !load.mark && kind === "frame") { const b = m.getBoundingClientRect(); load.mark = [b.x, b.y]; }
    for (const f of flags) {
      const k = `${f}@${location.pathname}${location.search}${res ? " (resolving)" : ""}`;
      if (!st.bad.includes(k)) st.bad.push(k);
    }
    if (flags.length || kind === "frame") save();
  }
  new MutationObserver(() => sample("mutation")).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  (function frame() { sample("frame"); requestAnimationFrame(frame); })();
  addEventListener("pagehide", save);
};

async function s1402(c, port) {
  const config = c.name;
  const srv = startServer(BIN, `${config}-clerk`, port, clerkEnv);
  const health = await waitHealthy(srv.base);
  check(config, "/healthz 200 with the build sha (Clerk stand-in mode)", health.status === "ok" && (!SHA || SHA.startsWith(health.build_sha)) && health.auth_mode === "clerk-test", `status=${health.status} build_sha=${health.build_sha} auth_mode=${health.auth_mode}`);
  const base = srv.base;
  const browser = await chromium.launch({ headless: false, executablePath: CHROME, args: [`--window-size=${c.viewport.width + 20},${c.viewport.height + 160}`, "--window-position=0,0"] });
  const email = `${config}@example.com`;
  let plan = { answer: "in", delay: 700, email };
  try {
    const ctx = await browser.newContext({ viewport: c.viewport, colorScheme: c.colorScheme, timezoneId: "America/Chicago", locale: "en-US",
      ...(c.phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 3 } : {}),
      ...(VIDEO ? { recordVideo: { dir: tmp, size: c.viewport } } : {}) });
    await ctx.addInitScript(cspInit);
    await ctx.addInitScript(sampler);
    await ctx.route(`https://${CLERK_HOST}/**`, (route) => {
      if (plan.answer === "blocked") return route.abort("blockedbyclient");
      return route.fulfill({ status: 200, contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" }, body: standinClerk(plan) });
    });
    const page = await ctx.newPage();
    let problems = [];
    let allowBlocked = false;
    instrument(page, problems, (s) => allowBlocked && (s.includes(CLERK_HOST) || s.includes("ERR_BLOCKED_BY_CLIENT")));
    const host = new URL(base).hostname;
    const cookieList = (o) => Object.entries(o).map(([name, value]) => ({ name, value, domain: host, path: "/" }));
    const docs = [];
    page.on("response", (r) => { if (r.request().resourceType() === "document" && r.url().startsWith(base)) docs.push({ url: r.url(), status: r.status() }); });

    async function scenario(label, { cookies, url, answer, delay = 700 }) {
      plan = { answer, delay, email };
      await ctx.clearCookies();
      await page.goto(base + "/robots.txt");
      await page.evaluate(() => sessionStorage.clear());
      await page.goto("data:text/html,<title>before</title><p>the page before Scry</p>");
      if (cookies) await ctx.addCookies(cookieList(cookies));
      docs.length = 0;
      const t0 = Date.now();
      const resp = await page.goto(base + url, { waitUntil: "commit" });
      return { resp, t0 };
    }
    const record = async () => {
      // A navigation can replace the page mid-read: wait for it and read again.
      for (let i = 0; ; i++) {
        try {
          return await page.evaluate(() => { const r = JSON.parse(sessionStorage.getItem("__s140") || "null"); if (r) r.loads = r.loads.filter(Boolean); return r; });
        } catch (e) {
          if (i >= 20) throw e;
          await page.waitForLoadState("load").catch(() => {});
          await sleep(200);
        }
      }
    };
    async function settle(pred, ms) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        try { if (await pred()) return true; } catch {}
        await sleep(100);
      }
      return false;
    }
    const pathOf = () => { const u = new URL(page.url()); return u.pathname + u.search; };
    const cookieVal = async (name) => (await ctx.cookies(base)).filter((k) => k.name === name).map((k) => k.value);

    // The learner's library holds a starter set (an empty Library opens
    // the starter shelf instead), added through the shelf with a valid session.
    await ctx.addCookies(cookieList({ __session: "standin-ok." + email, __client_uat: UAT }));
    await page.goto(base + "/shelf", { waitUntil: "load" });
    // (A build without the stand-in cannot sign this learner in: the
    // setup check fails and the scenarios still run, as a negative control.)
    if (await page.locator("button.tile-add").count()) {
      await Promise.all([page.waitForResponse((r) => r.url().endsWith("/shelf/add")), page.locator("button.tile-add").first().click()]);
    }
    await page.goto(base + "/library", { waitUntil: "load" });
    check(config, "the stand-in learner's library holds a starter set", new URL(page.url()).pathname === "/library", page.url());
    await ctx.clearCookies();

    const finals = [
      ["/", "/study"], ["/study", "/study"], ["/library", "/library"], ["/settings?tab=data", "/settings?tab=data"],
      ["/learn?from=s140", "/learn?from=s140"], ["/billing?ok=1", "/billing?ok=1"],
      ["/signin", "/study"], ["/signin?next=%2Flibrary", "/library"], ["/signin?next=https%3A%2F%2Fevil.example%2F", "/study"], ["/signin?next=%2F%5Cevil.example", "/study"],
      ["/signin?next=%2F%09%2Fevil.example", "/study"], ["/signup/card", "/signup/card"],
    ];

    // Valid session: straight to the final URL, one document, no resolver.
    for (const [from, to] of finals) {
      const { resp } = await scenario("valid", { cookies: { __session: "standin-ok." + email, __client_uat: UAT }, url: from, answer: "in", delay: 0 });
      await page.waitForLoadState("load");
      await sleep(300);
      const rec = await record();
      const hops = []; for (let q = resp.request(); q; q = q.redirectedFrom()) hops.push(q.url());
      check(config, `[S140-2] valid session: ${from} → ${to}`, pathOf() === to, `${pathOf()} via ${hops.length - 1} server redirect(s)`);
      check(config, `[S140-2] valid session ${from}: no resolving screen and no frame with the sign-in heading, Clerk panel, form or "Sign in" text`, rec && rec.loads.length === 1 && !rec.loads[0].resolving && rec.bad.length === 0, JSON.stringify(rec && { loads: rec.loads.map((l) => l.url), bad: rec.bad }));
    }

    // A marker, an expired session, and Clerk confirming at 700 ms.
    for (const [from, to] of finals) {
      const { t0 } = await scenario("refresh", { cookies: { __session: "expired-session-token", __client_uat: UAT }, url: from, answer: "in", delay: 700 });
      const ok = await settle(async () => pathOf() === to && (await record())?.loads.length >= 2, 8000);
      await page.waitForLoadState("load");
      await sleep(400);
      const rec = await record();
      const [r0, r1] = rec ? rec.loads : [];
      const hist = await page.evaluate(() => history.length);
      check(config, `[S140-2] marker + expired session, Clerk signed in at 700 ms: ${from} → ${to}`, ok && pathOf() === to, `${pathOf()} after ${Date.now() - t0} ms`);
      check(config, `[S140-2] ${from}: the requested URL served the resolving screen (no redirect), then exactly one arrival load`, rec && rec.loads.length === 2 && r0.resolving && !r1.resolving && new URL(r0.url).pathname + new URL(r0.url).search === from && docs[0]?.status === 200, JSON.stringify(rec && rec.loads.map((l) => [l.url, l.resolving])) + " " + JSON.stringify(docs.map((d) => d.status)));
      check(config, `[S140-2] ${from}: no frame or mutation held #auth-heading, #clerk-auth, a sign-in form or "Sign in" text`, rec && rec.bad.length === 0, JSON.stringify(rec?.bad));
      check(config, `[S140-2] ${from}: history.length at arrival equals its value at first paint`, r0 && hist === r0.hist0, `${r0?.hist0} -> ${hist}`);
      check(config, `[S140-2] ${from}: the header's mark does not move from resolving to arrival`, r0?.mark && r1?.mark && r0.mark[0] === r1.mark[0] && r0.mark[1] === r1.mark[1], JSON.stringify([r0?.mark, r1?.mark]));
      if (from === "/library") {
        check(config, `[S140-2] resolving: "opening" appears after 400 ms, not before`, r0.opening !== null && r0.opening >= 400 && r0.opening < 700, `at ${r0.opening} ms`);
        await shot(page, `${config}-arrival-library`);
      }
      await page.goBack();
      await sleep(300);
      check(config, `[S140-2] ${from}: Back goes to the page visited before opening Scry`, page.url().startsWith("data:text/html"), page.url().slice(0, 40));
    }

    // Delayed success: Clerk settles signed in at 6 s on /library.
    {
      await scenario("delayed", { cookies: { __client_uat: UAT }, url: "/library", answer: "in", delay: 6000 });
      await sleep(300);
      check(config, `[S140-2] delayed: nothing but the header at 300 ms`, await page.evaluate(() => !document.querySelector(".resolving-opening") && !document.querySelector(".resolving-recovery") && document.querySelector("main").innerText.trim() === ""), await page.evaluate(() => document.querySelector("main")?.innerText.trim()));
      await sleep(400);
      const word = await page.evaluate(() => { const e = document.querySelector(".resolving-opening"); if (!e) return null; const cs = getComputedStyle(e); return { text: e.innerText.trim(), font: cs.fontFamily, size: cs.fontSize, live: e.closest("[aria-live]")?.getAttribute("aria-live"), color: cs.color }; });
      check(config, `[S140-2] resolving: one Meta mono word "opening" in a polite live region`, word && word.text === "opening" && /Geist Mono/.test(word.font) && word.size === "13px" && word.live === "polite", JSON.stringify(word));
      await shot(page, `${config}-resolving-opening`);
      await page.waitForSelector(".resolving-recovery", { timeout: 6000 });
      const rec0 = await record();
      const shown = rec0.loads[0].recovery;
      const recov = await page.evaluate(() => {
        const box = document.querySelector(".resolving-recovery");
        const btn = box.querySelector("button"), link = box.querySelector("a");
        const bcs = getComputedStyle(btn);
        return { line: box.querySelector(".resolving-line").innerText, btn: btn.innerText, h: btn.getBoundingClientRect().height, border: bcs.borderTopStyle + " " + bcs.borderTopWidth, bg: bcs.backgroundColor,
          link: link.innerText, href: link.getAttribute("href"), opening: !!document.querySelector(".resolving-opening:not(.is-leaving)") };
      });
      check(config, `[S140-2] delayed: "Still opening." shows from 4 s`, shown >= 4000 && shown < 4600, `at ${shown} ms`);
      check(config, `[S140-2] recovery: "Still opening.", a bordered 44 px secondary "Try again" (never the accent) and a quiet "Sign in" to /signin?next=%2Flibrary`, recov.line === "Still opening." && recov.btn === "Try again" && recov.h >= 44 && /solid 1px/.test(recov.border) && recov.link === "Sign in" && recov.href === "/signin?next=%2Flibrary" && !recov.opening, JSON.stringify(recov));
      await shot(page, `${config}-resolving-recovery`);
      const ok = await settle(async () => pathOf() === "/library" && (await page.evaluate(() => !!document.querySelector("main .page-title, main h1"))), 5000);
      await page.waitForLoadState("load");
      await sleep(400);
      const rec = await record();
      const hist = await page.evaluate(() => history.length);
      const bad = rec.bad.filter((b) => !b.startsWith("Sign in text"));
      check(config, `[S140-2] delayed success at 6 s: one outcome, /library with Library painted`, ok && await page.evaluate(() => /Library/.test(document.querySelector("main").innerText)), pathOf());
      check(config, `[S140-2] delayed success: two document loads (resolving, arrival), history.length unchanged`, rec.loads.length === 2 && rec.loads[0].resolving && !rec.loads[1].resolving && hist === rec.loads[0].hist0, JSON.stringify(rec.loads.map((l) => [l.url, l.resolving, l.hist0])) + ` now ${hist}`);
      check(config, `[S140-2] delayed success: no frame held #auth-heading, #clerk-auth or a sign-in form`, bad.length === 0, JSON.stringify(rec.bad));
    }

    // Signed out: no cookie, and __client_uat=0.
    for (const cookies of [null, { __client_uat: "0" }]) {
      const what = cookies ? "__client_uat=0" : "no cookie";
      let { resp } = await scenario("out", { cookies, url: "/study", answer: "out", delay: 0 });
      await page.waitForLoadState("load");
      let rec = await record();
      const first = resp.request().redirectedFrom();
      const firstResp = first && await first.response();
      check(config, `[S140-2] signed out (${what}): /study is one 303 to /signin?next=%2Fstudy with no resolving screen`, firstResp?.status() === 303 && firstResp.headers().location === "/signin?next=%2Fstudy" && !first.redirectedFrom() && pathOf() === "/signin?next=%2Fstudy" && rec.loads.length === 1 && !rec.loads[0].resolving, `${firstResp?.status()} ${firstResp?.headers().location} -> ${pathOf()}`);
      ({ resp } = await scenario("out", { cookies, url: "/", answer: "out", delay: 0 }));
      await page.waitForLoadState("load");
      rec = await record();
      check(config, `[S140-2] signed out (${what}): / is the landing page with no resolving screen`, resp.status() === 200 && pathOf() === "/" && rec.loads.length === 1 && !rec.loads[0].resolving && await page.locator("h1").first().innerText() === "Remember everything.", `${resp.status()} ${pathOf()}`);
    }

    // A stale marker that Clerk reports signed out.
    for (const [from, to] of [["/study", "/signin?next=%2Fstudy"], ["/", "/"]]) {
      await scenario("stale", { cookies: { __client_uat: UAT }, url: from, answer: "out", delay: 300 });
      const ok = await settle(async () => pathOf() === to && (await record())?.loads.length >= 2, 6000);
      await page.waitForLoadState("load");
      await sleep(500);
      const rec = await record();
      const uat = await cookieVal("__client_uat");
      check(config, `[S140-2] stale marker, Clerk signed out: ${from} ends at ${to} after exactly one resolving load`, ok && rec.loads.length === 2 && rec.loads[0].resolving && !rec.loads[1].resolving, JSON.stringify(rec.loads.map((l) => [l.url, l.resolving])));
      check(config, `[S140-2] stale marker, Clerk signed out (${from}): __client_uat is then 0`, uat.length >= 1 && uat.every((v) => v === "0"), JSON.stringify(uat));
    }

    // The sign-in screen returns only to the next target the server
    // validated (safeNext, written into data-next). Browsers strip tab, CR
    // and LF from URLs, so "/\t/evil.example" would open //evil.example.
    for (const [next, to] of [["%2F%09%2Fevil.example", "/study"], ["%2F%0A%2Fevil.example", "/study"], ["%2F%0D%5Cevil.example", "/study"], ["%2Flibrary", "/library"]]) {
      const from = "/signin?next=" + next;
      await scenario("next-out", { cookies: null, url: from, answer: "out", delay: 0 });
      await page.waitForLoadState("load");
      await settle(async () => await page.evaluate(() => !!window.__clerkMount), 3000);
      const mount = await page.evaluate(() => ({ force: window.__clerkMount && window.__clerkMount.forceRedirectUrl, next: document.getElementById("clerk-auth")?.dataset.next }));
      check(config, `[S140-2] sign-in screen ${from}: data-next and Clerk's forceRedirectUrl are the server's ${to}`, mount.force === to && mount.next === to, JSON.stringify(mount));
      await scenario("next-in", { cookies: null, url: from, answer: "in", delay: 300 });
      const ok = await settle(async () => new URL(page.url()).origin === base && pathOf() === to && (await record())?.loads.length >= 2, 6000);
      await sleep(500);
      check(config, `[S140-2] sign-in screen ${from}, Clerk signed in: location.replace stays on Scry at ${to}`, ok && new URL(page.url()).origin === base && pathOf() === to, page.url().slice(0, 80));
      if (next === "%2F%09%2Fevil.example") await shot(page, `${config}-signin-next-control-whitespace-arrival`);
    }

    // Clerk blocked.
    allowBlocked = true;
    for (const from of ["/library", "/signin?next=%2Flibrary"]) {
      await scenario("blocked", { cookies: { __client_uat: UAT }, url: from, answer: "blocked" });
      await sleep(3700);
      const early = await page.evaluate(() => !!document.querySelector(".resolving-recovery"));
      await page.waitForSelector(".resolving-recovery", { timeout: 2000 });
      const r0 = await record();
      check(config, `[S140-2] Clerk blocked (${from}): the recovery state shows at 4 s`, !early && r0.loads[0].recovery >= 4000 && r0.loads[0].recovery < 4600, `at ${r0.loads[0].recovery} ms`);
      if (from === "/library") await shot(page, `${config}-clerk-blocked-recovery`);
      await sleep(10000);
      const r1 = await record();
      check(config, `[S140-2] Clerk blocked (${from}): nothing reloads during the next 10 s`, r1.loads.length === 1 && docs.length === 1 && pathOf() === from, `${r1.loads.length} loads, ${docs.length} documents, at ${pathOf()}`);
      await page.locator(".resolving-recovery a").click();
      await page.waitForURL(/\/signin/);
      await page.waitForLoadState("load");
      await sleep(400);
      const r2 = await record();
      const hd = await page.evaluate(() => document.getElementById("auth-heading")?.innerText);
      check(config, `[S140-2] Clerk blocked (${from}): "Sign in" opens the sign-in screen without another resolving screen, Library kept as the return target`, pathOf() === "/signin?next=%2Flibrary" && hd === "Sign in" && r2.loads.length === 2 && !r2.loads[1].resolving, `${pathOf()} heading=${hd} loads=${JSON.stringify(r2.loads.map((l) => [l.url, l.resolving]))}`);
      const direct = await cookieVal("scry_signin_direct");
      check(config, `[S140-2] Clerk blocked (${from}): the one-visit sign-in cookie is gone after that visit`, direct.length === 0, JSON.stringify(direct));
      if (from === "/library") await shot(page, `${config}-clerk-blocked-signin`);
    }
    allowBlocked = false;

    // The server rejects the refreshed session on arrival.
    {
      await scenario("reject", { cookies: { __client_uat: UAT }, url: "/library", answer: "reject", delay: 300 });
      const ok = await settle(async () => (await record())?.loads.length >= 2, 5000);
      await page.waitForSelector(".resolving-recovery", { timeout: 2000 }).catch(() => {});
      const rec = await record();
      const r1 = rec.loads[1];
      check(config, `[S140-2] server rejects the refreshed session: the arrival load shows recovery at once`, ok && r1 && r1.resolving && r1.recovery !== null && r1.recovery < 1000 && r1.opening === null, JSON.stringify(rec.loads.map((l) => [l.url, l.resolving, l.recovery])));
      await sleep(6000);
      const later = await record();
      check(config, `[S140-2] server rejects the refreshed session: no further automatic load`, later.loads.length === 2 && pathOf() === "/library", `${later.loads.length} loads`);
      await shot(page, `${config}-rejected-recovery`);
      // Try again reloads in place (location.replace).
      const h0 = await page.evaluate(() => history.length);
      plan = { answer: "in", delay: 300, email };
      await page.locator(".resolving-recovery button").click();
      const ok2 = await settle(async () => (await record())?.loads.length >= 4 && !(await page.evaluate(() => !!document.querySelector("[data-resolving]"))), 6000);
      const fin = await record();
      check(config, `[S140-2] "Try again" reloads in place and, with Clerk now confirming, arrives on /library`, ok2 && pathOf() === "/library" && await page.evaluate(() => history.length) === h0, `${fin.loads.length} loads at ${pathOf()}`);
    }

    check(config, "[S140-2] 0 console errors, page errors, failed requests or responses >= 400", problems.length === 0, problems.slice(0, 5).join(" | "));
    await ctx.close();
    if (VIDEO) fs.copyFileSync(await page.video().path(), path.join(MEDIA, `${PREFIX}-${config}-signed-in-walkthrough.webm`));
  } finally {
    await browser.close();
    srv.proc.kill();
  }
}

// ---- run -----------------------------------------------------------------

const CONFIGS = [
  { name: "phone-light", phone: true, colorScheme: "light", viewport: { width: 390, height: 844 } },
  { name: "phone-dark", phone: true, colorScheme: "dark", viewport: { width: 390, height: 844 } },
  { name: "desktop-light", phone: false, colorScheme: "light", viewport: { width: 1440, height: 900 } },
  { name: "desktop-dark", phone: false, colorScheme: "dark", viewport: { width: 1440, height: 900 } },
].filter((c) => !ONLY || ONLY.includes(c.name));

let port = PORT0;
try {
  for (const c of CONFIGS) {
    if (PART !== "s140-2") {
      if (c.phone) await s1401Phone(c, port++);
      else { await desktopHeader(c, port); port += 2; }
    }
    if (PART !== "s140-1") await s1402(c, port++);
  }
} catch (e) {
  check("run", "the walkthrough ran to the end", false, e.stack || String(e));
} finally {
  for (const p of servers) { try { p.kill(); } catch {} }
}
fs.writeFileSync(path.join(MEDIA, `${PREFIX}-results${ONLY ? "-" + ONLY.join("+") : ""}${PART !== "all" ? "-" + PART : ""}${EXPECT_FAIL ? "-negative" : ""}.json`), JSON.stringify({ sha: SHA, bin: path.basename(BIN), base: BASE_BIN ? path.basename(BASE_BIN) : null, at: new Date().toISOString(), passed: results.filter((r) => r.ok).length, failed, results }, null, 1));
const s140Failed = results.filter((r) => !r.ok && /\[S140-/.test(r.name)).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
if (EXPECT_FAIL) {
  console.log(s140Failed > 0 ? `negative control: ${s140Failed} [S140-*] checks fail on this build, as expected` : "negative control: no [S140-*] check failed");
  process.exit(s140Failed > 0 ? 0 : 1);
}
process.exit(failed === 0 ? 0 : 1);

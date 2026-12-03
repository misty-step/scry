#!/usr/bin/env node
// verify-reconcile-6a41001b.mjs: headed real-path check of the Study and
// Review refinements in intent 6a41001b (#559) plus the [S111-2] key hint.
//
//   make build && DISPLAY=:0 node scripts/verify-reconcile-6a41001b.mjs [bin/scry] [media-dir]
//
// For each config (desktop 1440x900 and phone 390x844, light and dark) it
// starts its own bin/scry in SCRY_MODE=test with seeded demo data on a fresh
// SQLite file, a scripted verdict (missed) and a 3.5 s judge delay, then in
// headed system Chrome:
//   - Study waiting card: four primary destinations; Feedback, Billing and
//     Sign out in a footer that starts below the initial viewport; the
//     waiting card fits the first viewport; the answer field names its
//     visually hidden key hint (desktop hint above 760 px, "Return to check"
//     at phone width); Keyboard shortcuts opens (aria-expanded), closes on
//     Escape (focus restored) and on an outside press, opens instantly from
//     the keyboard; the trigger is at least 44x44.
//   - Checking: "checking" and the indicator after 400 ms, "still checking"
//     after 3 s, Check disabled while pending.
//   - Review of a short miss ("idk") beside a multiline canonical answer on a
//     struggling card: compact comparison, verdict, schedule facts in plain
//     words ("Next in ...", "... interval"), Schedule details with chevron,
//     dock actions and (desktop) Build bridge cards all in the first
//     viewport; 44 px dock controls; Copy ID not in mono; press scales 0.98.
//   - Settings: General/Billing section links; Billing at /billing in the
//     Settings shell (Settings current in Main); ledger side by side from
//     1000 px, stacked on the phone; footer Billing and Feedback work.
// Every page: zero HTTP >= 400, zero console errors, page errors or CSP
// violations, every stylesheet loaded, every visible <img> decoded, zero
// horizontal overflow. Light configs record a walkthrough video.
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright-core";

const bin = path.resolve(process.argv[2] || "bin/scry");
const media = path.resolve(process.argv[3] || path.join(os.homedir(), "chief-evidence", "media"));
fs.mkdirSync(media, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-reconcile-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
const seed = fs.readFileSync(new URL("../internal/app/seed.go", import.meta.url), "utf8");
const demoEmail = seed.match(/DemoEmail\s*=\s*"([^"]+)"/)[1], demoPass = seed.match(/DemoPassword\s*=\s*"([^"]+)"/)[1];
const demoToken = seed.match(/DemoAgentToken\s*=\s*"([^"]+)"/)[1];

const CONFIGS = [
  { name: "desktop-light", viewport: { width: 1440, height: 900 }, phone: false, scheme: "light", video: true },
  { name: "desktop-dark", viewport: { width: 1440, height: 900 }, phone: false, scheme: "dark" },
  { name: "phone-light", viewport: { width: 390, height: 844 }, phone: true, scheme: "light", video: true },
  { name: "phone-dark", viewport: { width: 390, height: 844 }, phone: true, scheme: "dark" },
];
const CANONICAL = "Recall gets harder after some forgetting.\nThat effort strengthens memory.\nSpacing lets the trace fade a little first.";
const results = [];
let failed = 0, port = 18900;
const check = (cfg, name, ok, detail = "") => {
  results.push({ config: cfg, check: name, ok: !!ok, detail: ok ? "" : String(detail).slice(0, 300) });
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${cfg}: ${name}${ok ? "" : " — " + String(detail).slice(0, 300)}`);
};

async function server(cfg) {
  const p = port++, base = `http://127.0.0.1:${p}`, db = path.join(tmp, cfg + ".db");
  const child = spawn(bin, [], { env: { PATH: process.env.PATH, PORT: String(p), SCRY_MODE: "test", SCRY_SEED_DEMO: "1", SCRY_DB: db,
    SCRY_TEST_JUDGMENTS: "missed", SCRY_TEST_JUDGE_DELAY: "3500ms" }, stdio: ["ignore", "ignore", "pipe"] });
  let log = ""; child.stderr.on("data", d => { log += d; });
  let exited = false; child.on("exit", () => { exited = true; });
  for (let i = 0; ; i++) {
    if (exited) throw new Error("server exited before it was healthy (port in use?)");
    try { if ((await fetch(base + "/healthz")).ok) break; } catch {}
    if (i > 600) throw new Error("server never became healthy");
    await new Promise(r => setTimeout(r, 50));
  }
  return { base, db, child, log: () => log };
}

// A struggling card (3 lapses, due now) with a multiline canonical answer, in
// its own idea, added through the real API and aged in the same database.
async function seedStruggler(srv) {
  const res = await fetch(srv.base + "/api/v1/items", { method: "POST", headers: { Authorization: "Bearer " + demoToken, "Content-Type": "application/json" },
    body: JSON.stringify({ items: [{ question: "Why space recall?", answer: CANONICAL, idea: "Spacing craft" }] }) });
  if (res.status !== 201) throw new Error("create card = " + res.status + " " + (await res.text()).slice(0, 200));
  const db = new DatabaseSync(srv.db);
  const row = db.prepare("SELECT id, idea_id FROM items WHERE prompt = ? AND deleted_at = 0").get("Why space recall?");
  const now = Math.floor(Date.now() / 1000), DAY = 86400;
  db.prepare("UPDATE items SET reps = 5, lapses = 3, stability = 1.2, difficulty = 7.5, last_review = ?, due_at = ? WHERE id = ?").run(now - 2 * DAY, now - 3600, row.id);
  db.close();
  return row;
}

async function pageChecks(cfg, page, where) {
  // Let a cross-document view transition finish: its snapshot spans the
  // full window, scrollbar included, for ~200 ms.
  await page.waitForTimeout(400);
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const x0 = scrollX; scrollBy({ left: 200, behavior: "instant" }); const moved = scrollX !== x0; scrollTo({ left: x0, behavior: "instant" });
    const overflow = moved ? 999 : Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw;
    const sheets = [...document.querySelectorAll('link[rel=stylesheet]')].filter(l => !l.sheet).map(l => l.href);
    const imgs = [...document.images].filter(i => i.getClientRects().length && getComputedStyle(i).visibility !== "hidden")
      .filter(i => !(i.complete && i.naturalWidth > 0)).map(i => i.src);
    return { overflow, sheets, imgs, nSheets: document.styleSheets.length };
  });
  check(cfg, `${where}: 0 px horizontal overflow`, r.overflow <= 0, r.overflow + "px");
  check(cfg, `${where}: stylesheets loaded`, r.nSheets > 0 && !r.sheets.length, r.sheets.join(","));
  check(cfg, `${where}: visible images decoded`, !r.imgs.length, r.imgs.join(","));
}

async function run(c) {
  const srv = await server(c.name);
  try { await journey(c, srv); } finally { srv.child.kill("SIGTERM"); await once(srv.child, "exit").catch(() => {}); }
}

async function journey(c, srv) {
  const item = await seedStruggler(srv);
  const vdir = path.join(tmp, "video-" + c.name);
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: false,
    args: ["--no-sandbox", `--window-size=${c.viewport.width},${c.viewport.height + 140}`] });
  const ctx = await browser.newContext({ viewport: c.viewport, colorScheme: c.scheme, isMobile: c.phone, hasTouch: c.phone, deviceScaleFactor: 1,
    ...(c.video ? { recordVideo: { dir: vdir, size: c.viewport } } : {}) });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: srv.base });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", e => errs.push("pageerror " + e.message));
  page.on("console", m => { if (m.type() === "error") errs.push("console " + m.text()); });
  page.on("response", r => { if (r.status() >= 400) errs.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
  // A request the browser itself abandons on navigation (net::ERR_ABORTED) is not a failure.
  page.on("requestfailed", r => { if (!/ERR_ABORTED/.test(r.failure()?.errorText || "")) errs.push("requestfailed " + new URL(r.url()).pathname + " " + r.failure()?.errorText); });
  await page.addInitScript(() => document.addEventListener("securitypolicyviolation", e => console.error("CSP " + e.violatedDirective)));
  const tap = loc => c.phone ? loc.tap() : loc.click();
  const shot = async n => { await page.waitForTimeout(250); await page.screenshot({ path: path.join(media, `${n}-${c.name}.png`) }); };
  const W = c.viewport.height;

  // Sign in.
  await page.goto(srv.base + "/signin");
  await page.locator("#email").fill(demoEmail);
  await page.locator("#password").fill(demoPass);
  await Promise.all([page.waitForURL("**/study**"), tap(page.locator("main button[type=submit], main button.btn-accent").first())]);
  await page.goto(srv.base + "/study/idea/" + item.idea_id);
  await page.waitForSelector("[data-asking]");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);

  // Shell: four primary destinations; footer below the first viewport.
  const nav = await page.locator('nav[aria-label="Main"] a').allInnerTexts();
  check(c.name, "Main navigation is exactly Study, Library, Create, Settings", JSON.stringify(nav.map(s => s.trim())) === '["Study","Library","Create","Settings"]', JSON.stringify(nav));
  const foot = await page.evaluate(() => {
    const f = document.querySelector("footer.foot-app"); const r = f.getBoundingClientRect();
    return { top: r.top + scrollY, fb: !!f.querySelector("[data-feedback-open]:not([hidden])"), billing: !!f.querySelector('a[href="/billing"]'), signout: !!f.querySelector('form[action="/signout"]') };
  });
  check(c.name, "footer holds Feedback, Billing and Sign out", foot.fb && foot.billing && foot.signout, JSON.stringify(foot));
  check(c.name, "footer starts below the initial viewport", foot.top >= W, `footer top ${foot.top} < ${W}`);

  // Waiting card fits; key hint for assistive technology.
  const wait = await page.evaluate(() => {
    const input = document.querySelector("[data-answer-input]");
    const ids = (input.getAttribute("aria-describedby") || "").split(/\s+/);
    const hint = document.getElementById(ids[0]);
    const hs = hint && hint.getBoundingClientRect();
    const t = document.querySelector(".shortcuts-trigger").getBoundingClientRect();
    const util = document.querySelector("[data-asking] .card-utilities")?.getBoundingClientRect();
    return { ids, hintText: hint?.textContent, hintSize: hs ? [hs.width, hs.height] : null, trig: [t.width, t.height, t.bottom], utilBottom: util?.bottom,
      checkBottom: document.querySelector("[data-check]").getBoundingClientRect().bottom, visibleHints: [...document.querySelectorAll(".hints, .answer-hint-phone")].filter(e => e.getClientRects().length).length };
  });
  const wantHint = c.phone ? "Return to check" : "Enter to check · Shift+Enter for new line · Space to start/stop speaking (empty answer)";
  check(c.name, `[S111-2] answer field describes itself with "${wantHint}" then status`, wait.hintText === wantHint && wait.ids[1] === "status", JSON.stringify(wait.ids) + " " + wait.hintText);
  check(c.name, "[S111-2] key hint is visually hidden (no visible hint line)", wait.hintSize && wait.hintSize[0] <= 1 && wait.hintSize[1] <= 1 && wait.visibleHints === 0, JSON.stringify(wait));
  check(c.name, "Keyboard shortcuts trigger is touch-sized (>= 44x44)", wait.trig[0] >= 44 && wait.trig[1] >= 44, JSON.stringify(wait.trig));
  if (!c.phone) check(c.name, "waiting card (utilities and shortcuts) fits the initial 1440x900 viewport", wait.trig[2] <= W && wait.utilBottom <= W && wait.checkBottom <= W, JSON.stringify(wait));
  await pageChecks(c.name, page, "study waiting");
  await shot("study-waiting");

  // Copy ID: body type, ink-body at rest, ink on keyboard focus and on hover, never a fill.
  if (!c.phone) {
    const copyState = () => page.evaluate(() => { const e = document.querySelector("[data-copy-id]"), cs = getComputedStyle(e), root = getComputedStyle(document.documentElement);
      const probe = document.createElement("span"); document.body.append(probe);
      probe.style.color = "var(--ink)"; const ink = getComputedStyle(probe).color; probe.style.color = "var(--ink-body)"; const body = getComputedStyle(probe).color; probe.remove();
      return { color: cs.color, bg: cs.backgroundColor, border: cs.borderTopWidth, ink, body, fv: e.matches(":focus-visible") }; });
    await page.mouse.move(1, 1); await page.waitForTimeout(200);
    const rest = await copyState();
    check(c.name, "Copy ID rests in ink-body with no fill or border", rest.color === rest.body && /rgba\(0, 0, 0, 0\)|transparent/.test(rest.bg) && rest.border === "0px", JSON.stringify(rest));
    await page.locator("[data-check]").focus();
    for (let k = 0; k < 3; k++) await page.keyboard.press("Tab");
    await page.waitForTimeout(200);
    const foc = await copyState();
    check(c.name, "Copy ID turns ink on keyboard focus, no fill", foc.fv && foc.color === foc.ink && /rgba\(0, 0, 0, 0\)|transparent/.test(foc.bg), JSON.stringify(foc));
    await page.evaluate(() => document.activeElement.blur());
    await page.locator("[data-copy-id]").hover(); await page.waitForTimeout(250);
    const hov = await copyState();
    check(c.name, "Copy ID turns ink on hover, no fill", hov.color === hov.ink && /rgba\(0, 0, 0, 0\)|transparent/.test(hov.bg), JSON.stringify(hov));
    await page.locator(".utility", { hasText: "Snooze" }).hover(); await page.waitForTimeout(250);
    const sz = await page.locator(".utility", { hasText: "Snooze" }).evaluate(e => getComputedStyle(e).backgroundColor);
    check(c.name, "Snooze keeps its sunken hover fill", !/rgba\(0, 0, 0, 0\)|transparent/.test(sz), sz);
    await page.mouse.move(1, 1);
  }

  // Keyboard shortcuts disclosure.
  const trig = page.locator(".shortcuts-trigger");
  await tap(trig);
  await page.waitForTimeout(220);
  let st = await page.evaluate(() => { const d = document.querySelector("[data-shortcuts]"); const p = d.querySelector(".shortcuts-popover").getBoundingClientRect();
    return { open: d.open, exp: d.querySelector("summary").getAttribute("aria-expanded"), instant: d.hasAttribute("data-instant"), inView: p.left >= 0 && p.right <= innerWidth && p.top >= 0, text: d.querySelector(".shortcuts-popover").innerText }; });
  check(c.name, "pointer opens Keyboard shortcuts (aria-expanded=true, animated, in view)", st.open && st.exp === "true" && !st.instant && st.inView, JSON.stringify(st));
  check(c.name, "shortcuts list waiting-card keys and navigation keys", /Check answer/.test(st.text) && /New line/.test(st.text) && /Library/.test(st.text) && !/Next card/.test(st.text), st.text);
  await shot("shortcuts-open");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(60); // the toggle event that syncs aria-expanded is queued as a task
  st = await page.evaluate(() => ({ open: document.querySelector("[data-shortcuts]").open, exp: document.querySelector(".shortcuts-trigger").getAttribute("aria-expanded"), focus: document.activeElement?.classList.contains("shortcuts-trigger") }));
  check(c.name, "Escape closes shortcuts and restores focus to the trigger", !st.open && st.exp === "false" && st.focus, JSON.stringify(st));
  await page.keyboard.press("Enter");
  st = await page.evaluate(() => ({ open: document.querySelector("[data-shortcuts]").open, instant: document.querySelector("[data-shortcuts]").hasAttribute("data-instant") }));
  check(c.name, "keyboard activation opens shortcuts instantly", st.open && st.instant, JSON.stringify(st));
  await page.mouse.click(5, Math.round(W / 2));
  st = await page.evaluate(() => document.querySelector("[data-shortcuts]").open);
  check(c.name, "an outside press closes shortcuts", !st, "still open");

  // Answer a short miss; watch the checking wait.
  const input = page.locator("[data-answer-input]");
  await tap(input);
  await input.pressSequentially("idk", { delay: 60 });
  const t0 = Date.now();
  if (c.phone) await page.locator("[data-check]").tap(); else await input.press("Enter");
  await page.waitForTimeout(150);
  const early = await page.evaluate(() => document.querySelector("[data-status]")?.textContent.trim());
  check(c.name, "no 'checking' flash before 400 ms", !/checking/.test(early || ""), early);
  await page.waitForFunction(() => /checking/.test(document.querySelector("[data-status]")?.textContent || ""), null, { timeout: 2000 });
  await page.waitForTimeout(260); // past the indicator's 200 ms entrance
  const mid = await page.evaluate(() => { const ind = document.querySelector("[data-checking-indicator]"); const cs = getComputedStyle(ind);
    return { t: document.querySelector("[data-status]").textContent.trim(), ind: ind.getClientRects().length > 0 && cs.display !== "none" && cs.visibility !== "hidden" && +cs.opacity > 0, dis: document.querySelector("[data-check]").disabled || document.querySelector("[data-check]").getAttribute("aria-disabled") === "true" }; });
  check(c.name, "'checking' with the indicator and Check disabled while grading", /checking/.test(mid.t) && mid.ind && mid.dis, JSON.stringify(mid));
  await shot("checking");
  await page.waitForFunction(() => /still checking/.test(document.querySelector("[data-status]")?.textContent || ""), null, { timeout: 4000 }).then(
    () => check(c.name, "'still checking' after 3 s", Date.now() - t0 >= 2900, Date.now() - t0), e => check(c.name, "'still checking' after 3 s", false, e.message));
  await page.waitForSelector("[data-review]", { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector("[data-verdict-label]")?.textContent.trim());
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);

  // Review: first viewport.
  const rv = await page.evaluate(() => {
    const vis = sel => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height, w: r.width, text: e.innerText.trim() }; };
    const dock = [...document.querySelectorAll(".review-dock button, .review-dock .btn")].filter(b => b.getClientRects().length && !b.hidden).map(b => { const r = b.getBoundingClientRect(); return { t: b.innerText.trim(), h: r.height, bottom: r.bottom, top: r.top }; });
    const copy = document.querySelector("[data-review] .copy-id");
    return { comp: document.querySelector(".review-compare")?.dataset.comparison, h1: vis("[data-review] h1"), verdict: vis("[data-verdict-label]"),
      compare: vis(".review-compare"), next: vis("[data-next-rel]"), interval: vis("[data-interval]"), sched: vis(".schedule-label"),
      chevron: !!document.querySelector(".schedule-label svg, .schedule-label .icon"), bridge: vis(".review-bridge .btn, [data-review] .review-bridge button"),
      bridgeLine: document.querySelector(".review-bridge")?.innerText, dock, copyFont: copy && getComputedStyle(copy).fontFamily, copyH: copy?.getBoundingClientRect().height,
      canonical: document.querySelector(".review-compare")?.innerText };
  });
  check(c.name, "short miss beside multiline canonical uses the compact comparison", rv.comp === "compact", rv.comp);
  check(c.name, "comparison keeps the multiline canonical answer", rv.canonical && rv.canonical.includes("That effort strengthens memory."), rv.canonical);
  const inFirst = b => b && b.top >= 0 && b.bottom <= W;
  check(c.name, "question, verdict and comparison in the first viewport", inFirst(rv.h1) && inFirst(rv.verdict) && inFirst(rv.compare), JSON.stringify([rv.h1, rv.verdict, rv.compare]));
  check(c.name, "verdict reads Incorrect", /Incorrect/.test(rv.verdict?.text || ""), rv.verdict?.text);
  check(c.name, "[SCHED-1] schedule facts in plain words in the first viewport", inFirst(rv.next) && /^(Next in \d+ (minute|hour|day)s?|Due now)$/.test(rv.next.text) && (!rv.interval || /^\d+[mhd] interval$/.test(rv.interval.text)), JSON.stringify([rv.next, rv.interval]));
  check(c.name, "Schedule details label with chevron", rv.sched && /Schedule details/.test(rv.sched.text) && rv.chevron, JSON.stringify(rv.sched));
  check(c.name, "dock actions (Why, Next card) present, 44 px tall and in the first viewport", rv.dock.length >= 2 && rv.dock.every(d => Math.round(d.h) >= 44 && d.bottom <= W && d.top >= 0) && rv.dock.some(d => /Next card|Finish session/.test(d.t)), JSON.stringify(rv.dock));
  check(c.name, "Build bridge cards offered with the muted repeated-miss line", rv.bridge && /Build bridge cards/.test(rv.bridge.text) && /Repeated miss/.test(rv.bridgeLine || ""), JSON.stringify(rv.bridge) + rv.bridgeLine);
  if (!c.phone) check(c.name, "at 1440x900 the bridge action fits the initial viewport", inFirst(rv.bridge), JSON.stringify(rv.bridge));
  check(c.name, "Copy ID uses body type, not mono, >= 44 px", rv.copyFont && !/mono/i.test(rv.copyFont) && rv.copyH >= 44, rv.copyFont + " " + rv.copyH);
  await pageChecks(c.name, page, "review");
  await shot("review-first-viewport");
  // Review shortcuts list the review keys.
  await tap(page.locator(".shortcuts-trigger"));
  await page.waitForTimeout(220);
  const rtext = await page.locator(".shortcuts-popover").innerText();
  check(c.name, "review shortcuts list Next card and Edit card, not Check answer", /Next card|Finish session/.test(rtext) && /Edit card/.test(rtext) && !/Check answer/.test(rtext), rtext);
  await page.keyboard.press("Escape");
  // Press scales review controls to 0.98.
  const why = page.locator(".review-dock .dock-secondary").first();
  const bx = await why.boundingBox();
  await page.mouse.move(bx.x + bx.width / 2, bx.y + bx.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(200);
  const tf = await why.evaluate(e => getComputedStyle(e).transform);
  await page.mouse.move(2, 2); await page.mouse.up();
  check(c.name, "pressing a review control scales it to 0.98", /matrix\(0\.98, 0, 0, 0\.98/.test(tf), tf);

  // Settings and Billing.
  await page.goto(srv.base + "/settings");
  const secs = await page.locator('nav[aria-label="Settings sections"] a').allInnerTexts();
  check(c.name, "Settings has General and Billing sections", secs.map(s => s.trim()).join(",") === "General,Billing", secs.join(","));
  await Promise.all([page.waitForURL("**/billing"), tap(page.locator('nav[aria-label="Settings sections"] a', { hasText: "Billing" }))]);
  const bill = await page.evaluate(() => {
    const cur = document.querySelector('nav[aria-label="Settings sections"] [aria-current="page"]')?.textContent.trim();
    const main = document.querySelector('nav[aria-label="Main"] [aria-current="page"]')?.textContent.trim();
    const cols = document.querySelector(".billing-columns"); const kids = cols ? [...cols.children].filter(k => k.getClientRects().length).map(k => k.getBoundingClientRect()) : [];
    return { cur, main, path: location.pathname, side: kids.length >= 2 && Math.abs(kids[0].top - kids[1].top) < 2, n: kids.length };
  });
  check(c.name, "Billing opens in the Settings shell at /billing", bill.path === "/billing" && bill.cur === "Billing" && bill.main === "Settings", JSON.stringify(bill));
  check(c.name, c.phone ? "ledger stacks on a narrow screen" : "ledger places allowance and history side by side from 1000 px", c.phone ? !bill.side : bill.side, JSON.stringify(bill));
  await pageChecks(c.name, page, "billing");
  await shot("settings-billing");
  await page.goto(srv.base + "/library");
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(300);
  await Promise.all([page.waitForURL("**/billing"), tap(page.locator('footer.foot-app a[href="/billing"]'))]);
  check(c.name, "footer Billing link opens /billing", new URL(page.url()).pathname === "/billing", page.url());
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(300);
  await tap(page.locator("footer.foot-app [data-feedback-open]"));
  const dlg = await page.waitForSelector("#feedback-sheet[open], dialog[open]", { timeout: 5000 }).then(() => true, () => false);
  check(c.name, "footer Feedback opens the feedback form", dlg, "no open dialog");
  await shot("footer-feedback");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  check(c.name, "zero HTTP >= 400, console, page or CSP errors", errs.length === 0, errs.join(" | "));
  const v = page.video();
  await ctx.close(); await browser.close();
  if (v) {
    const webm = await v.path(), out = path.join(media, `walkthrough-${c.name}.mp4`);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", webm, "-an", "-c:v", "libx264", "-crf", "30", "-r", "15", "-pix_fmt", "yuv420p", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-movflags", "+faststart", out]);
  }
}

for (const c of CONFIGS) {
  try { await run(c); } catch (e) { check(c.name, "journey completed", false, e.stack || e.message); }
}
fs.writeFileSync(path.join(media, "verify-reconcile-results.json"), JSON.stringify({ failed, total: results.length, results }, null, 2));
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);

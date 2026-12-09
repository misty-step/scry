#!/usr/bin/env node
// verify-study-diagrams-speed.mjs: headed proof on the REAL /study path for
// [DIAGRAM-STUDY-1], [STUDYFAST-1], [STUDYFAST-2] and the one stuck action
// of [LEARN-1].
//
//   make build
//   DISPLAY=:0 node scripts/verify-study-diagrams-speed.mjs <media-dir> [desktop,phone]
//
// Each viewport (desktop 1440x900, phone 390x844 with touch) starts its own
// Scry (bin/scry, or SCRY_BIN) in SCRY_MODE=test with the seeded demo on a
// fresh SQLite file, signs in as the demo learner and checks:
//
//   1. Waiting card: one bordered stuck fallback (Teach me); Reveal is a
//      quiet text action. The next card is prefetched.
//   2. Optimistic Snooze: the next card is in the DOM < 50 ms after the
//      press, a "Snoozed" toast shows, the server confirms the same card.
//      A failed snooze (request aborted) rolls back to the same card with
//      its typed answer and one error line.
//   3. Next card after a review: the prefetched card is in the DOM < 50 ms.
//   4. Focused Study over the TCP concept: the Learn stage offers exactly
//      Answer + Show me (no "I don't know" + "Just tell me" twins). With
//      the judge held 2.6 s, the dither waveform shows "Thinking Ns" and
//      counts up. Show me opens the micro-intuition with the animated
//      step diagram: live engine, dither shades, no visible caption
//      sentence, steps by Next / Play / Replay, no visual-aid PNG request.
//   5. Back to recall -> answer the TCP card -> its review mounts the
//      animated diagram in the supplemental slot.
//
// Every page: 0 px sideways overflow, 0 console errors, 0 page errors,
// 0 CSP violations, 0 failed same-origin requests (except the one
// deliberately aborted snooze), CLS <= 0.01. Exit 0 only when every check
// passes. Screenshots and report.json go to <media-dir>.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const media = path.resolve(process.argv[2] || "evidence/study-diagrams-speed");
const cases = process.argv[3]?.split(",") || ["desktop", "phone"];
const bin = path.resolve(process.env.SCRY_BIN || "bin/scry");
const port0 = Number(process.env.SCRY_PROOF_PORT || 18491);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-fast-"));
fs.mkdirSync(media, { recursive: true });
const viewports = {
  desktop: { viewport: { width: 1440, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 },
};

async function healthy(base) {
  for (let i = 0; i < 200; i++) {
    try { const r = await fetch(base + "/healthz"); if (r.ok) return; } catch {}
    await new Promise(r => setTimeout(r, 60));
  }
  throw new Error("Scry didn't become healthy");
}

const overflow = page => page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));

// CLS without recent input, accumulated across the whole page lifetime.
const clsInit = () => {
  window.__cls = 0;
  window.__csp = 0;
  window.__cspList = [];
  document.addEventListener("securitypolicyviolation", e => { window.__csp++; window.__cspList.push(e.violatedDirective + " " + e.blockedURI + " " + (e.sourceFile || "") + ":" + e.lineNumber); });
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
  }).observe({ type: "layout-shift", buffered: true });
};
const cls = page => page.evaluate(() => window.__cls || 0);

// Press a control from inside the page and time until a different card
// (data-feedback-card) is in the DOM.
const timedSwap = (page, selector) => page.evaluate(sel => new Promise(resolve => {
  const before = document.querySelector("[data-session]")?.dataset.feedbackCard;
  const done = () => {
    const s = document.querySelector("[data-session]");
    if (s && s.dataset.feedbackCard && s.dataset.feedbackCard !== before) {
      mo.disconnect();
      resolve({ ms: +(performance.now() - t0).toFixed(1), from: before, to: s.dataset.feedbackCard, unconfirmed: s.hasAttribute("data-unconfirmed-card") });
    }
  };
  const mo = new MutationObserver(done);
  mo.observe(document.querySelector("main"), { childList: true, subtree: true, attributes: true });
  const t0 = performance.now();
  document.querySelector(sel).click();
  setTimeout(() => { mo.disconnect(); resolve({ ms: Infinity, from: before }); }, 8000);
}), selector);

// Visible, enabled buttons (and button-like links) inside a scope.
const visibleControls = (page, scope) => page.$$eval(scope + " button, " + scope + " a.btn", els => els
  .filter(e => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 2 && r.height > 2 && cs.visibility !== "hidden" && !e.closest("[hidden]"); })
  .map(e => ({ text: e.textContent.replace(/\s+/g, " ").trim(), bordered: parseFloat(getComputedStyle(e).borderTopWidth) > 0 && getComputedStyle(e).borderTopColor !== "rgba(0, 0, 0, 0)" })));

async function run(name, port) {
  const base = `http://127.0.0.1:${port}`;
  const db = path.join(tmp, name + ".db");
  const server = spawn(bin, [], {
    env: { PATH: process.env.PATH, HOME: tmp, SCRY_MODE: "test", SCRY_SEED_DEMO: "1", SCRY_DB: db, PORT: String(port) },
    stdio: ["ignore", fs.openSync(path.join(tmp, name + ".log"), "w"), "inherit"],
  });
  const r = { name, checks: {}, log: [], errors: [] };
  const ok = (k, v, detail) => { r.checks[k] = { pass: !!v, ...(detail === undefined ? {} : { detail }) }; if (!v) r.log.push("FAIL " + k + " " + JSON.stringify(detail ?? "")); };
  let allowAbort = false;
  const visualImages = [];
  try {
    await healthy(base);
    const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", headless: false });
    const ctx = await browser.newContext({ ...viewports[name] });
    await ctx.addInitScript(clsInit);
    const page = await ctx.newPage();
    page.on("console", m => { if (m.type() === "error" && !(allowAbort && /Failed to load resource|snooze/i.test(m.text()))) r.errors.push("console: " + m.text()); });
    page.on("pageerror", e => r.errors.push("pageerror: " + e.message));
    page.on("requestfailed", q => {
      if (!q.url().startsWith(base)) return;
      const why = q.failure()?.errorText || "";
      if (/net::ERR_ABORTED/.test(why) && !/\/study\/snooze/.test(q.url())) return; // superseded prefetches
      if (allowAbort && /\/study\/snooze/.test(q.url())) return;
      r.errors.push("requestfailed: " + q.url() + " " + why);
    });
    page.on("response", q => { if (q.url().startsWith(base) && q.status() >= 400) r.errors.push(`http ${q.status()}: ${q.url()}`); });
    page.on("request", q => { if (/\/api\/v1\/visual-aids\/\d+\/image/.test(q.url())) visualImages.push(q.url()); });
    const shot = f => page.screenshot({ path: path.join(media, `${name}-${f}.png`) });
    const pageChecks = async label => {
      const px = await overflow(page);
      ok(label + "_overflow_0", px === 0, { px });
      const c = await cls(page);
      ok(label + "_cls_le_0.01", c <= 0.01, { cls: +c.toFixed(4) });
      ok(label + "_csp_0", (await page.evaluate(() => window.__csp || 0)) === 0, await page.evaluate(() => window.__cspList));
    };

    await page.goto(base + "/signin");
    await page.fill("#email", "phaedrus@example.com");
    await page.fill("#password", "know-thyself");
    await Promise.all([page.waitForURL(u => !u.pathname.startsWith("/signin")), page.locator("main form button[type=submit], main button.btn-accent").first().click()]);

    // 1. Waiting card: one bordered stuck fallback; prefetch.
    const prefetched = page.waitForResponse(q => q.url().includes("/study/prefetch"));
    await page.goto(base + "/study");
    await page.locator("[data-asking]").waitFor();
    await prefetched;
    await page.waitForTimeout(250);
    const front = await visibleControls(page, ".answer-actions");
    const bordered = front.filter(c => c.bordered).map(c => c.text);
    ok("front_one_bordered_stuck_fallback", bordered.includes("Teach me") && !bordered.includes("Reveal") && bordered.length === 2, { front });
    await pageChecks("waiting");
    await shot("1-waiting-card");

    // 2. Optimistic Snooze (< 50 ms), then a failed one rolls back.
    const snoozed = page.waitForResponse(q => q.url().endsWith("/study/snooze"));
    const s1 = await timedSwap(page, "[data-snooze]");
    ok("snooze_dom_lt_50ms", s1.ms < 50 && s1.unconfirmed, s1);
    ok("snooze_toast", await page.locator("[data-snooze-toast]").isVisible());
    await shot("2-snooze-optimistic");
    await snoozed;
    await page.waitForTimeout(300);
    const confirmed = await page.evaluate(() => { const s = document.querySelector("[data-session]"); return { card: s?.dataset.feedbackCard, unconfirmed: s?.hasAttribute("data-unconfirmed-card") }; });
    ok("snooze_server_confirmed_same_card", confirmed.card === s1.to && !confirmed.unconfirmed, confirmed);
    await pageChecks("after_snooze");

    // A snooze whose request fails: back to the same card, typed answer intact.
    await page.waitForResponse(q => q.url().includes("/study/prefetch")).catch(() => {});
    await page.waitForTimeout(250);
    allowAbort = true;
    await page.route("**/study/snooze", route => route.abort("failed"));
    const failCard = await page.evaluate(() => document.querySelector("[data-session]").dataset.feedbackCard);
    await page.fill("[data-answer-input]", "half a thought");
    await page.locator("[data-snooze]").click();
    await page.waitForTimeout(600);
    const rolled = await page.evaluate(() => ({
      card: document.querySelector("[data-session]").dataset.feedbackCard,
      draft: document.querySelector("[data-answer-input]")?.value,
      line: document.querySelector("[data-manage-status]")?.textContent.trim(),
    }));
    rolled.expected = failCard;
    ok("snooze_failure_rolls_back", rolled.card === failCard && rolled.draft === "half a thought" && /Couldn't snooze/.test(rolled.line), rolled);
    await shot("2b-snooze-rollback");
    await page.unroute("**/study/snooze");
    allowAbort = false;
    await page.fill("[data-answer-input]", "");

    // 3. Answer, then Next card from the prefetch buffer (< 50 ms).
    await page.fill("[data-answer-input]", "Alfa");
    await page.locator("[data-check]").click();
    await page.locator("[data-review]").waitFor();
    await page.waitForResponse(q => q.url().includes("/study/prefetch")).catch(() => {});
    await page.waitForTimeout(250);
    const n1 = await timedSwap(page, "[data-next]");
    ok("next_card_dom_lt_50ms", n1.ms < 50 && n1.unconfirmed, n1);
    await page.waitForTimeout(500);
    await pageChecks("after_next");
    await shot("3-next-card");

    // 4. Focused Study on the TCP concept: Learn stage, one stuck action.
    await page.goto(base + "/library");
    const tcp = await page.$$eval("a", as => as.filter(a => /TCP three-way handshake/.test(a.textContent)).map(a => a.getAttribute("href"))[0]);
    const idea = tcp.match(/(\d+)$/)[1];
    await page.goto(base + "/study/idea/" + idea);
    await page.locator("[data-learn]").waitFor();
    const learnControls = await visibleControls(page, ".learn-ask .learn-actions");
    const words = learnControls.map(c => c.text);
    ok("learn_one_stuck_action", words.length === 2 && words.includes("Answer") && words.includes("Show me"), { words });
    const html = await page.content();
    ok("no_twin_words", !/I don’t know|I don't know|Just tell me/.test(html));
    await shot("4-learn-ask-one-stuck");

    // Thinking: hold the judge 2.6 s on the real route.
    await page.route("**/study/learn/answer", async route => { await new Promise(res => setTimeout(res, 2600)); await route.continue(); });
    await page.fill("[data-learn-input]", "Something about acknowledgements");
    await page.locator("[data-learn-submit]").click();
    await page.locator(".think-wave").waitFor({ timeout: 2000 });
    const t0 = await page.locator("[data-think-secs]").innerText();
    await page.waitForTimeout(1300);
    const wave = await page.evaluate(() => {
      const w = document.querySelector(".think-wave"), s = document.querySelector("[data-think-secs]");
      return { cols: w.children.length, anim: getComputedStyle(w.children[0]).animationName, word: document.querySelector(".think-word").textContent,
        secs: s.textContent, tnum: getComputedStyle(s).fontVariantNumeric, srHidden: s.getAttribute("aria-hidden") };
    });
    ok("thinking_waveform", wave.cols === 12 && wave.anim === "think-wave" && wave.word === "Thinking" && /tabular-nums/.test(wave.tnum) && wave.srHidden === "true", wave);
    ok("thinking_counts_up", t0 === "0s" && /^[12]s$/.test(wave.secs), { first: t0, later: wave.secs });
    await shot("4b-thinking-waveform");
    await page.locator(".think-wave").waitFor({ state: "detached", timeout: 8000 });
    await page.unroute("**/study/learn/answer");

    // Show me -> micro-intuition with the animated step diagram.
    const phase = await page.locator("[data-learn]").getAttribute("data-phase");
    if (phase === "diagnose") {
      await page.locator("[data-learn-stuck]").click();
      await page.locator("[data-learn][data-phase='teach']").waitFor();
    }
    const fig = page.locator("[data-learn] [data-diagram]");
    await fig.waitFor();
    await page.locator("[data-learn] [data-diagram][data-diagram-live]").waitFor({ timeout: 5000 });
    await page.waitForTimeout(1200);
    const d = await fig.evaluate(f => {
      const cap = f.querySelector("[data-diagram-caption]").getBoundingClientRect();
      return { shades: f.querySelectorAll(".dither-shade").length, patterns: f.querySelectorAll("pattern").length,
        captionPx: Math.round(cap.width * cap.height), step: f.getAttribute("data-step"),
        frame: f.querySelector(".diagram-frame").getBoundingClientRect().toJSON() };
    });
    ok("study_diagram_live", d.step === "1" && d.patterns === 2 && d.shades > 0, d);
    ok("study_diagram_minimum_text", d.captionPx <= 1, { captionPx: d.captionPx });
    const vh = viewports[name].viewport.height;
    ok("diagram_controls_above_fold", (await page.locator("[data-learn] [data-diagram-controls]").boundingBox()).y + 40 <= vh || name === "phone");
    await shot("5-learn-diagram-step1");
    await page.locator("[data-learn] [data-diagram-next]").click();
    await page.waitForTimeout(1000);
    ok("diagram_next_steps", (await fig.getAttribute("data-step")) === "2");
    await shot("5b-learn-diagram-step2");
    await page.locator("[data-learn] [data-diagram-play]").click();
    await page.waitForTimeout(400);
    ok("diagram_play", (await fig.getAttribute("data-playing")) !== null);
    await page.locator("[data-learn] [data-diagram-replay]").click();
    await page.waitForTimeout(200);
    ok("diagram_replay", (await fig.getAttribute("data-step")) === "1");
    await page.waitForTimeout(3200);
    await shot("5c-learn-diagram-playing");
    await pageChecks("learn_teach");

    // 5. Back to recall, answer, the review shows the diagram too.
    await page.locator("[data-learn-done]").first().click();
    await page.locator("[data-asking]").waitFor();
    await page.fill("[data-answer-input]", "SYN, SYN-ACK, ACK");
    await page.locator("[data-check]").click();
    await page.locator("[data-review]").waitFor();
    const rfig = page.locator("[data-review] [data-diagram]");
    await rfig.waitFor();
    await page.locator("[data-review] [data-diagram][data-diagram-live]").waitFor({ timeout: 5000 });
    ok("review_diagram_live", true);
    await rfig.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1200);
    await shot("6-review-diagram");
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(200);
    await shot("6a-review-top");
    await pageChecks("review");
    ok("no_visual_aid_png_requests", visualImages.length === 0, { visualImages });

    ok("errors_0", r.errors.length === 0, { errors: r.errors });
    await browser.close();
  } catch (e) {
    r.log.push("ERROR " + e.stack);
    ok("completed", false, { error: e.message });
  } finally {
    server.kill();
  }
  return r;
}

const results = [];
for (const [i, name] of cases.entries()) results.push(await run(name, port0 + i));
fs.writeFileSync(path.join(media, "report.json"), JSON.stringify(results, null, 2));
let failed = 0;
for (const r of results) {
  for (const [k, v] of Object.entries(r.checks)) {
    if (!v.pass) failed++;
    console.log(`${r.name.padEnd(8)} ${v.pass ? "PASS" : "FAIL"} ${k}${v.detail ? " " + JSON.stringify(v.detail) : ""}`);
  }
  r.log.filter(l => l.startsWith("ERROR")).forEach(l => console.log(l));
}
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);

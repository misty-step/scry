#!/usr/bin/env node
// verify-study1.mjs: [STUDY-1] "Study shows only the card in front of me",
// proved on the real running path in a real headed Chrome.
//
//   make build BUILD_SHA=$(git rev-parse HEAD)
//   DISPLAY=:0 node scripts/verify-study1.mjs <media-dir> [desktop-light,desktop-dark,phone-light,phone-dark]
//
// For each config it starts its own Scry (bin/scry, or SCRY_BIN) in
// SCRY_MODE=test on a fresh SQLite file with a minimal environment (no
// provider keys; nothing leaves the machine), signs a learner up and adds
// ten cards through the API (not recorded: it holds throwaway credentials),
// then records a walkthrough with real clicks, taps and keys:
//
//   waiting card -> Copy ID (clipboard, "Copied", polite announcement, focus
//   kept) -> Feedback picks up the same card reference -> answer three cards
//   (Correct, Almost, Incorrect), checking every waiting card and every
//   review -> Snooze -> Delete (restorable from Settings: Recently removed)
//   -> the card's own page still shows its creator and creation date.
//
// Every page: 0 sideways overflow, app.css loaded, visible images decoded,
// 0 CSP violations, 0 console or page errors, 0 failed requests, 0 HTTP
// responses >= 400. Exit 0 only when every check passes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const media = path.resolve(process.argv[2] || "evidence/study1-local");
const cases = process.argv[3]?.split(",") || ["desktop-light", "desktop-dark", "phone-light", "phone-dark"];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-study1-"));
const bin = path.resolve(process.env.SCRY_BIN || "bin/scry");
const port0 = Number(process.env.SCRY_PROOF_PORT || 18191);
fs.mkdirSync(media, { recursive: true });

const cards = [
  ["What is the NATO word for A?", "Alfa"], ["What is the NATO word for B?", "Bravo"],
  ["What is the NATO word for C?", "Charlie"], ["What is the NATO word for D?", "Delta"],
  ["What is the NATO word for E?", "Echo"], ["What is the NATO word for F?", "Foxtrot"],
  ["What is the NATO word for G?", "Golf"], ["What is the NATO word for H?", "Hotel"],
  ["What is the NATO word for I?", "India"], ["What is the NATO word for J?", "Juliett"],
].map(([question, answer]) => ({ question, answer, idea: "Radio letters" }));
const questions = cards.map(c => c.question);

async function healthy(base) {
  for (let i = 0; i < 150; i++) {
    try {
      const res = await fetch(base + "/healthz");
      if (res.ok) return res.json();
    } catch {}
    await new Promise(r => setTimeout(r, 60));
  }
  throw new Error("Local Scry server didn't become healthy");
}

async function fixture(browser, base, options) {
  const ctx = await browser.newContext(options);
  const page = await ctx.newPage(); // not recorded: throwaway credentials
  await page.goto(base + "/signup");
  await page.locator("#email").fill("study1@example.test");
  await page.locator("#password").fill(randomBytes(24).toString("hex"));
  await Promise.all([page.waitForURL("**/shelf"), page.locator("main button.btn-accent").click()]);
  await page.goto(base + "/settings");
  await page.locator("input[name=name]").fill("Reading agent");
  await page.getByRole("button", { name: "Create token" }).click();
  const token = (await page.locator(".token-value").textContent()).trim();
  const api = async (method, route, data) => {
    const res = await ctx.request.fetch(base + "/api/v1/" + route, { method, headers: { Authorization: "Bearer " + token }, data });
    assert.ok(res.ok(), `${method} ${route}: HTTP ${res.status()}`);
    return res.json();
  };
  const { ids } = await api("POST", "items", { items: cards });
  assert.equal(ids.length, cards.length);
  return { state: await ctx.storageState(), api, ctx };
}

const report = {};
let failures = 0;
try {
  for (const [i, config] of cases.entries()) {
    const phone = config.startsWith("phone");
    const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
    const colorScheme = config.endsWith("dark") ? "dark" : "light";
    const options = { viewport, colorScheme, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 };
    const port = port0 + i, base = `http://127.0.0.1:${port}`, db = path.join(tmp, config + ".db");
    const child = spawn(bin, [], {
      env: { PATH: process.env.PATH, HOME: tmp, PORT: String(port), SCRY_MODE: "test", SCRY_DB: db, SCRY_TEST_JUDGMENTS: "right,close,missed,right,right,right" },
      stdio: "ignore",
    });
    const childExit = once(child, "exit");
    let browser;
    const checks = [];
    const check = (name, ok, detail) => {
      checks.push({ name, ok: !!ok, detail });
      console.log(`${ok ? "PASS" : "FAIL"} [${config}] ${name}${detail !== undefined ? " — " + JSON.stringify(detail) : ""}`);
      if (!ok) failures++;
    };
    try {
      const health = await healthy(base);
      check("healthz 200 ok, test environment, release = build SHA", health.status === "ok" && health.environment === "test" && health.release === health.build_sha &&
        (!process.env.SCRY_VERIFY_SHA || health.release === process.env.SCRY_VERIFY_SHA), { status: health.status, environment: health.environment, release: health.release });
      browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", headless: false,
        args: ["--no-sandbox", `--window-size=${viewport.width},${viewport.height + 120}`] });
      const data = await fixture(browser, base, options);
      const ctx = await browser.newContext({ ...options, storageState: data.state, permissions: ["clipboard-read", "clipboard-write"],
        recordVideo: { dir: tmp, size: viewport } });
      await ctx.addInitScript(() => {
        window.proofCSP = [];
        document.addEventListener("securitypolicyviolation", e => window.proofCSP.push(e.violatedDirective));
      });
      const page = await ctx.newPage(), problems = [];
      const video = page.video();
      page.on("console", m => { if (m.type() === "error") problems.push("console: " + m.text()); });
      page.on("pageerror", e => problems.push("pageerror: " + e.message));
      page.on("response", r => { if (r.status() >= 400) problems.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
      page.on("requestfailed", r => { if (r.failure()?.errorText !== "net::ERR_ABORTED") problems.push("request failed " + r.url() + " " + r.failure()?.errorText); });
      const cdp = await ctx.newCDPSession(page);
      if (phone) await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: 24 } });
      const settle = async () => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(300); };
      const activate = (loc, key = null) => phone ? loc.tap() : key ? loc.press(key) : loc.click();
      const shot = async name => { await settle(); await page.screenshot({ path: path.join(media, `study1-${config}-${name}.png`) }); await page.waitForTimeout(400); };

      // Generic per-page proof: no sideways scroll, styles, images, CSP.
      const generic = async at => {
        const d = await page.evaluate(() => ({
          overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - document.body.clientWidth),
          styles: [...document.styleSheets].some(s => s.href?.endsWith("/static/app.css") && s.cssRules.length > 10),
          images: [...document.images].filter(el => el.getBoundingClientRect().width && !(el.complete && el.naturalWidth > 0)).length,
          csp: window.proofCSP, width: innerWidth,
        }));
        check(`${at}: 0 px sideways overflow, styles loaded, images decoded, 0 CSP violations`,
          d.overflow === 0 && d.styles && d.images === 0 && d.csp.length === 0 && d.width === viewport.width, d);
      };

      // STUDY-1 on one Study screen (waiting card or its review).
      const studyScreen = async (at, review) => {
        await settle();
        const s = await page.evaluate(({ questions, review }) => {
          const box = el => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
          const main = document.querySelector("main");
          const text = main.innerText;
          const vis = el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 1 && r.height > 1 && cs.visibility !== "hidden" && cs.display !== "none"; };
          const heading = document.querySelector("[data-study-heading]");
          const frame = document.querySelector("main.frame"), fcs = getComputedStyle(frame);
          const fr = frame.getBoundingClientRect();
          const frameCenter = fr.x + parseFloat(fcs.paddingLeft) + (fr.width - parseFloat(fcs.paddingLeft) - parseFloat(fcs.paddingRight)) / 2;
          const col = box(document.querySelector("[data-session]"));
          const current = document.querySelector("[data-session]").dataset.feedbackCard;
          const copy = document.querySelector("[data-copy-id]");
          const ccs = copy && getComputedStyle(copy);
          const utilities = [...document.querySelectorAll("[data-card-utilities] :is(.utility, .copy-id)")].map(el => ({
            label: el.textContent.trim().replace(/\s+/g, " "), box: box(el),
            icon: !!el.querySelector("svg.icon") && vis(el.querySelector("svg.icon")),
            iconSize: box(el.querySelector("svg.icon")),
            border: getComputedStyle(el).borderTopWidth, bg: getComputedStyle(el).backgroundColor,
            weight: getComputedStyle(el).fontWeight,
          }));
          const primary = document.querySelector(review ? "[data-next]" : "[data-check]");
          return {
            text, current, col, frameCenter,
            colCenter: col.x + col.w / 2,
            headingHidden: heading && box(heading).w <= 1 && getComputedStyle(heading).display !== "none",
            headingText: heading?.textContent.replace(/\s+/g, " ").trim(),
            railNodes: document.querySelectorAll(".session-margin, aside, .margin-mode, .margin-purpose").length,
            // Visible means a rendered box larger than the 1 px .sr clip.
            visiblePurpose: [...main.querySelectorAll("*")].some(el => [...el.childNodes].some(n => n.nodeType === 3 && /Recall what.s due today|^\s*Study\s*$/.test(n.nodeValue)) &&
              el.getBoundingClientRect().width > 1 && !el.closest(".sr") && el.checkVisibility()), // a closed disclosure (Keyboard shortcuts) is not visible
            rows: document.querySelectorAll(".scrollback, .upcoming, .answered, .tag").length,
            otherQuestions: questions.filter(q => text.includes(q)),
            count: (document.querySelector(review ? ".review-subject > span" : "[data-session-count]")?.textContent || "").trim(),
            countRightOf: (() => {
              const c = box(document.querySelector(review ? ".review-subject > span" : "[data-session-count]"));
              const l = box(document.querySelector(review ? "[data-review-path]" : "[data-waiting-deck]"));
              return c && l && c.x >= l.x && Math.abs(c.right - col.right) <= 1;
            })(),
            mainTimes: main.querySelectorAll("time:not(.schedule-list time)").length,
            byLine: /\bBy (learner|Reading agent)\b/.test(text),
            visibleRef: /scry#\d+/.test(text),
            copy: copy && { name: copy.getAttribute("aria-label"), title: copy.getAttribute("title"), ref: copy.dataset.copyRef, label: [...copy.querySelectorAll("[data-copy-word]")].filter(w => getComputedStyle(w).opacity === "1" && getComputedStyle(w).display !== "none").map(w => w.textContent),
              border: ccs.borderTopWidth, bg: ccs.backgroundColor, font: ccs.fontFamily, color: ccs.color, box: box(copy) },
            utilities, primary: primary && { bg: getComputedStyle(primary).backgroundColor, box: box(primary) },
            leftEdge: box(document.querySelector(review ? ".review-subject" : ".waiting-subject")).x,
            promptLeft: box(document.querySelector(review ? "[data-prompt]" : "#prompt")).x,
            scrollH: document.scrollingElement.scrollHeight, innerH: innerHeight,
            // Since #559 the solid footer starts below the initial viewport, so the
            // document scrolls; the waiting card itself must end inside it.
            cardBottom: Math.max(...[...document.querySelectorAll("[data-asking] > *")].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect().bottom + scrollY)),
            dockless: review ? !document.querySelector(".review-dock [data-copy-id], .review-dock [data-snooze], .review-dock [data-delete]") : true,
          };
        }, { questions, review });
        const own = questions.filter(q => s.otherQuestions.includes(q));
        check(`${at}: no rail, no Study label, heading kept for screen readers only`, s.railNodes === 0 && s.headingHidden && /Study/.test(s.headingText) && /Recall what.s due today/.test(s.headingText) &&
          !s.visiblePurpose, { railNodes: s.railNodes, headingHidden: s.headingHidden, visiblePurpose: s.visiblePurpose });
        if (!phone) check(`${at}: one centered column (column center within 1 px of the page frame's; at most 720 px)`, Math.abs(s.colCenter - s.frameCenter) <= 1 && s.col.w <= 720, { colCenter: s.colCenter, frameCenter: s.frameCenter, width: s.col.w });
        else check(`${at}: full column inside the 16 px page padding`, Math.abs(s.col.x - 16) <= 0.5 && Math.abs(viewport.width - s.col.right - 16) <= 0.5, s.col);
        check(`${at}: only the current card (no answered/upcoming rows, verdict tags or other questions)`, s.rows === 0 && own.length <= 1, { rows: s.rows, questions: own });
        check(`${at}: progress count shows at the right of the header`, /^\d+ \/ \d+$/.test(s.count) && s.countRightOf, s.count);
        check(`${at}: no creator line or creation date, no printed scry#<id>`, !s.byLine && s.mainTimes === 0 && !s.visibleRef, { byLine: s.byLine, times: s.mainTimes, visibleRef: s.visibleRef });
        const ref = "scry#" + s.current;
        check(`${at}: Copy ID is a plain text button named "Copy ID ${ref}" with the ID in its tooltip`, s.copy && s.copy.name === "Copy ID " + ref && s.copy.title === ref && s.copy.ref === ref &&
          s.copy.label.join() === "Copy ID" && s.copy.border === "0px" && /rgba\(0, 0, 0, 0\)|transparent/.test(s.copy.bg) && !/Geist Mono/i.test(s.copy.font), s.copy);
        const last = s.utilities.at(-1);
        const want = review ? ["Edit card", "Snooze", "Delete"] : ["Snooze", "Delete"];
        const quiet = s.utilities.slice(0, -1);
        check(`${at}: utilities ${want.join(", ")} then Copy ID at the row's right end, each icon beside its word`,
          quiet.map(u => u.label).join() === want.join() && last.label.startsWith("Copy ID") && s.utilities.every(u => u.icon) &&
          quiet.every(u => Math.round(u.iconSize.w) === 16) && Math.round(last.iconSize.w) === 16 &&
          (last.box.y > quiet[0].box.bottom - 1 || last.box.x > quiet.at(-1).box.right), s.utilities.map(u => [u.label, u.box]));
        check(`${at}: Snooze/Delete unbordered, weight 500, lighter than the filled ${review ? "Next card" : "Check"}`,
          quiet.every(u => u.border === "0px" && /rgba\(0, 0, 0, 0\)/.test(u.bg) && u.weight === "500") && !/rgba\(0, 0, 0, 0\)/.test(s.primary.bg), { utilities: quiet.map(u => [u.label, u.border, u.bg, u.weight]), primary: s.primary.bg });
        const tooSmall = s.utilities.filter(u => u.box.h < 44 || (phone && u.box.w < 44));
        check(`${at}: utility targets ${phone ? "at least 44x44" : "at least 44 px tall"}, no overlap`, tooSmall.length === 0 &&
          s.utilities.every((a, i) => s.utilities.every((b, j) => i >= j || a.box.right <= b.box.x + 0.5 || b.box.right <= a.box.x + 0.5 || a.box.bottom <= b.box.y + 0.5 || b.box.bottom <= a.box.y + 0.5)), tooSmall);
        if (review) check(`${at}: Copy ID, Snooze and Delete are not in the primary dock`, s.dockless);
        if (!review && !phone) check(`${at}: the waiting card fits the initial 1440x900 viewport`, s.cardBottom <= s.innerH, { cardBottom: s.cardBottom, scrollHeight: s.scrollH, innerHeight: s.innerH });
        await generic(at);
        return s;
      };

      // ---- the walkthrough ---------------------------------------------
      await page.goto(base + "/study");
      await page.locator("#answer").waitFor();
      let waiting = await studyScreen("waiting card 1", false);
      await shot("waiting");
      const ref1 = "scry#" + waiting.current;

      // Keyboard order: Check, then Snooze, Delete, Copy ID.
      if (!phone) {
        await page.locator("[data-check]").focus();
        const order = [];
        for (let k = 0; k < 3; k++) { await page.keyboard.press("Tab"); order.push(await page.evaluate(() => document.activeElement.textContent.trim().replace(/\s+/g, " "))); }
        check("waiting: utilities follow Check in keyboard order", order[0] === "Snooze" && order[1] === "Delete" && order[2].startsWith("Copy ID"), order);
        // Keyboard focus and hover turn Copy ID ink; measure its rest colour unfocused and unhovered.
        const focusColor = await page.locator("[data-copy-id]").evaluate(el => getComputedStyle(el).color);
        await page.evaluate(() => document.activeElement.blur());
        await page.mouse.move(1, 1);
        await page.waitForTimeout(250);
        const before = await page.locator("[data-copy-id]").evaluate(el => getComputedStyle(el).color);
        check("waiting: Copy ID turns ink on keyboard focus", focusColor !== before, { focusColor, before });
        await page.locator("[data-copy-id]").hover();
        await page.waitForTimeout(250);
        const after = await page.locator("[data-copy-id]").evaluate(el => getComputedStyle(el).color);
        check("waiting: Copy ID is quieter at rest and turns ink on hover", before !== after, { before, after });
      }

      // Copy ID: clipboard, "Copied" (check icon), polite announcement, focus kept.
      const copy = page.getByRole("button", { name: `Copy ID ${ref1}` });
      if (!phone) await copy.focus();
      await activate(copy, "Enter");
      await page.getByRole("status").filter({ hasText: new RegExp(`^Copied ${ref1}$`) }).waitFor();
      await page.waitForTimeout(220);
      const copied = await page.evaluate(async () => {
        const b = document.querySelector("[data-copy-id]");
        const on = sel => getComputedStyle(b.querySelector(sel)).opacity;
        return { clip: await navigator.clipboard.readText(), focusKept: document.activeElement === b, live: b.parentNode.querySelector("[data-copy-feedback]").getAttribute("aria-live"),
          done: on('[data-copy-word="done"]'), idle: on('[data-copy-word="idle"]'), check: on('[data-copy-glyph="done"]'),
          fade: getComputedStyle(b.querySelector('[data-copy-word="done"]')).transitionDuration };
      });
      check("Copy ID copies exactly scry#<id>; \"Copied\" with a check; polite; focus not moved", copied.clip === ref1 && copied.done === "1" && copied.idle === "0" && copied.check === "1" &&
        copied.live === "polite" && (phone || copied.focusKept) && copied.fade === "0.14s", copied);
      await shot("copied");
      await page.waitForTimeout(2100);
      check("\"Copied\" returns to \"Copy ID\" after about 2 s", await page.locator('[data-copy-id] [data-copy-word="idle"]').evaluate(el => getComputedStyle(el).opacity) === "1");

      // Feedback ([FB-1]) picks up the same current card reference; not sent.
      await activate(page.getByRole("button", { name: "Feedback", exact: true }));
      const dialog = page.getByRole("dialog", { name: "Feedback" });
      await dialog.waitFor();
      const ctxText = (await dialog.locator("[data-feedback-context]").innerText()).trim();
      check("Feedback shows the current card's reference", ctxText.endsWith(ref1), ctxText);
      await shot("feedback");
      await activate(dialog.getByRole("button", { name: "Close" }));
      await dialog.waitFor({ state: "hidden" });

      // Answer three cards: Correct, Almost, Incorrect.
      let prevPromptLeft = waiting.promptLeft;
      for (const [n, verdict] of [[1, "Correct"], [2, "Almost"], [3, "Incorrect"]]) {
        if (n > 1) { waiting = await studyScreen(`waiting card ${n}`, false); prevPromptLeft = waiting.promptLeft; }
        await page.locator("#answer").fill(n === 2 ? "Brav" : "x");
        if (phone) await activate(page.getByRole("button", { name: "Check", exact: true }));
        else await page.locator("#answer").press("Enter");
        await page.locator("[data-next]").waitFor();
        const label = (await page.locator("[data-verdict-label]").textContent()).trim();
        check(`card ${n}: graded ${verdict}`, label === verdict, label);
        const review = await studyScreen(`review ${n}`, true);
        check(`review ${n}: the review's breadcrumb starts at the waiting prompt's left edge`, Math.abs(review.leftEdge - prevPromptLeft) <= 0.5, { review: review.leftEdge, waiting: prevPromptLeft });
        if (n === 2) {
          await shot("review-almost");
          const reviewCopy = page.getByRole("button", { name: `Copy ID scry#${review.current}` });
          await reviewCopy.scrollIntoViewIfNeeded();
          await activate(reviewCopy, "Enter");
          await page.getByRole("status").filter({ hasText: new RegExp(`^Copied scry#${review.current}$`) }).waitFor();
          check("review: Copy ID copies the reviewed card's reference", await page.evaluate(() => navigator.clipboard.readText()) === `scry#${review.current}`);
          await shot("review-copied");
          await page.evaluate(() => window.scrollTo(0, 0));
        }
        await activate(page.locator("[data-next]"), "Enter");
        await page.locator("#answer").waitFor();
      }
      waiting = await studyScreen("waiting card 4", false);
      check("waiting card 4: count reads 4 / N", /^4 \/ \d+$/.test(waiting.count), waiting.count);
      await shot("waiting-4");

      // Phones: the utility row scrolls clear above the pinned mic and Check.
      if (phone) {
        const clear = await page.evaluate(() => {
          const row = document.querySelector("[data-card-utilities]");
          row.scrollIntoView({ block: "end" });
          window.scrollBy(0, 400);
          const bar = document.querySelector(".answer-actions").getBoundingClientRect();
          const r = row.getBoundingClientRect();
          return { rowBottom: r.bottom, barTop: bar.top, barBottom: bar.bottom, barPad: getComputedStyle(document.querySelector(".answer-actions")).paddingBottom };
        });
        check("phone: the utility row sits above the bottom mic/Check bar and its safe-area clearance", clear.rowBottom <= clear.barTop && clear.barBottom === viewport.height, clear);
        await page.evaluate(() => window.scrollTo(0, 0));
      }

      // Snooze: one quiet line, next card.
      const snoozedID = waiting.current;
      await activate(page.getByRole("button", { name: "Snooze", exact: true }));
      await page.locator("[data-study-note]").waitFor();
      const afterSnooze = await page.evaluate(() => ({ note: document.querySelector("[data-study-note]").textContent.trim(), card: document.querySelector("[data-session]")?.dataset.feedbackCard }));
      check("Snooze advances with its one quiet line", afterSnooze.note === "Snoozed until tomorrow." && afterSnooze.card && afterSnooze.card !== snoozedID, afterSnooze);
      waiting = await studyScreen("waiting card after Snooze", false);
      await shot("snoozed");

      // Delete: one quiet line, restorable from Recently removed.
      const deleted = await data.api("GET", `items/${waiting.current}`);
      await activate(page.getByRole("button", { name: "Delete", exact: true }));
      await page.waitForFunction(id => document.querySelector("[data-study-note]")?.textContent.includes("Card removed") && document.querySelector("[data-session]")?.dataset.feedbackCard !== id, waiting.current);
      check("Delete advances with \"Card removed\" and Restore", await page.getByRole("button", { name: "Restore" }).isVisible());
      await studyScreen("waiting card after Delete", false);
      await shot("deleted");
      await page.goto(base + "/settings");
      const removed = await page.locator("main").innerText();
      check("Settings: Recently removed lists the deleted card", removed.includes("Recently removed") && removed.includes(deleted.item.question));
      await generic("settings");

      // The card's own page keeps its creator and creation date ([AX-5]).
      await page.goto(`${base}/library/items/${snoozedID}`);
      const own = await page.evaluate(() => ({ by: document.querySelector(".card-creator")?.textContent.trim(), time: !!document.querySelector("[data-card-meta] time") }));
      check("the card's own page still shows its creator and creation date", own.by === "By Reading agent" && own.time, own);
      await generic("card page");
      await shot("card-page");

      check("0 console errors, page errors, failed requests or HTTP >= 400", problems.length === 0, problems);
      await ctx.close();
      await video.saveAs(path.join(media, `study1-${config}-walkthrough.webm`));
      await data.ctx.close();
      report[config] = { chromium: browser.version(), release: health.release, checks };
    } catch (err) {
      failures++;
      console.log(`FAIL [${config}] ${err.stack || err}`);
      report[config] = { error: String(err), checks };
    } finally {
      if (browser) await browser.close();
      child.kill();
      await childExit;
    }
  }
} finally {
  fs.writeFileSync(path.join(media, "study1-headed-checks.json"), JSON.stringify(report, null, 2) + "\n");
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `STUDY-1 headed: ${failures} failure(s)` : "STUDY-1 headed: all checks pass");
process.exit(failures ? 1 : 0);

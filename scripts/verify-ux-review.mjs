// verify-ux-review.mjs: live Chrome proof of the 2026-12-03 UX review fixes
// on the real Scry binary (SCRY_MODE=test, seeded demo data, driven over 127.0.0.1).
//
//   make build && DISPLAY=:0 node scripts/verify-ux-review.mjs [bin/scry] [out-dir] [configs]
//
// HEADLESS=1 runs without a display. RECORD=0 skips video.
// Screens go to <out-dir>/screens, videos to <out-dir>/raw.
//
// Each config (desktop-light, desktop-dark, phone-light, phone-dark) runs its
// own fresh server + SQLite file. Exit 0 only when every check passes.
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const bin = path.resolve(process.argv[2] || process.env.SCRY_BIN || "bin/scry");
const out = path.resolve(process.argv[3] || "evidence/ux-review-20261203");
const cases = process.argv[4]?.split(",") || ["desktop-light", "desktop-dark", "phone-light", "phone-dark"];
const record = process.env.RECORD !== "0";
const shots = path.join(out, "screens"), extra = path.join(shots, "extra"), vids = path.join(out, "raw");
for (const d of [shots, extra, vids]) fs.mkdirSync(d, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-ux-"));
// Read from the seed constants (never printed in the app) only to sign in.
const seed = fs.readFileSync(new URL("../internal/app/seed.go", import.meta.url), "utf8");
const demoEmail = seed.match(/DemoEmail\s*=\s*"([^"]+)"/)[1], demoPass = seed.match(/DemoPassword\s*=\s*"([^"]+)"/)[1];

const named = {
  "desktop-light": { "study": "study-desktop.png", "diff": "review-diff-light.png", "library": "library-desktop.png", "done": "done-desktop.png", "signin": "signin-desktop.png" },
  "desktop-dark": { "diff": "review-diff-dark.png" },
  "phone-light": { "study": "study-mobile.png" },
};

async function healthy(base) {
  for (let i = 0; i < 600; i++) {
    try { const r = await fetch(base + "/healthz"); if (r.ok) return r.json(); } catch {}
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error("server never became healthy");
}

const lum = ([r, g, b]) => { const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

let failures = 0;
const summary = {};
for (const [i, config] of cases.entries()) {
  const phone = config.startsWith("phone"), dark = config.endsWith("dark");
  const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const options = { viewport, colorScheme: dark ? "dark" : "light", isMobile: phone, hasTouch: phone, deviceScaleFactor: 2 };
  const port = 18200 + i, base = `http://127.0.0.1:${port}`;
  const child = spawn(bin, [], { env: { PATH: process.env.PATH, HOME: tmp, PORT: String(port), SCRY_MODE: "test", SCRY_SEED_DEMO: "1",
    SCRY_DB: path.join(tmp, config + ".db"), SCRY_TEST_JUDGMENTS: "close" }, stdio: ["ignore", "pipe", "pipe"] });
  let log = ""; child.stdout.on("data", d => log += d); child.stderr.on("data", d => log += d);
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok, detail });
    console.log(`${ok ? "PASS" : "FAIL"} [${config}] ${name}${detail !== undefined ? " — " + JSON.stringify(detail) : ""}`);
    if (!ok) failures++;
  };
  let browser;
  try {
    const health = await healthy(base);
    check("healthz ok in test mode", health.status === "ok" && health.mode === "test", { status: health.status, mode: health.mode, build: health.build_sha });
    check("seed log never prints the demo email or password (F14)", !log.includes(demoEmail) && !log.includes(demoPass));
    browser = await chromium.launch({ channel: "chrome", executablePath: process.env.CHROME_BIN, headless: process.env.HEADLESS === "1",
      args: ["--no-sandbox", `--window-size=${viewport.width},${viewport.height + 140}`] });
    const ctx = await browser.newContext({ ...options, ...(record ? { recordVideo: { dir: vids, size: viewport } } : {}) });
    await ctx.addInitScript(() => {
      window.proofCSP = [];
      document.addEventListener("securitypolicyviolation", e => window.proofCSP.push(e.violatedDirective + " " + e.blockedURI));
    });
    const page = await ctx.newPage();
    const problems = [], expected4xx = [];
    page.on("console", m => {
      if (m.type() !== "error") return;
      // Chrome echoes the deliberately failed sign-in's 422 as a console line.
      if (/status of 422/.test(m.text()) && new URL(m.location().url || base).pathname === "/signin" && expected4xx.length) { expected4xx.push("console echo"); return; }
      problems.push("console: " + m.text());
    });
    page.on("pageerror", e => problems.push("pageerror: " + e.message));
    page.on("response", r => {
      if (r.status() < 400) return;
      const p = new URL(r.url()).pathname;
      if (p === "/signin" && r.request().method() === "POST" && page.proofExpectFailedSignin) expected4xx.push(`${r.status()} ${p}`);
      else problems.push(`HTTP ${r.status()} ${r.request().method()} ${p}`);
    });
    page.on("requestfailed", r => { if (r.failure()?.errorText !== "net::ERR_ABORTED") problems.push("requestfailed " + r.url() + " " + r.failure()?.errorText); });
    const pause = ms => page.waitForTimeout(record ? ms : 50);
    const settle = async () => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(250); };
    const shot = async (key, opts = {}) => {
      await settle();
      const file = named[config]?.[key] ? path.join(shots, named[config][key]) : path.join(extra, `${config}-${key}.png`);
      await page.screenshot({ path: file, ...opts });
    };
    const generic = async at => {
      await settle();
      const d = await page.evaluate(() => ({
        overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - document.body.clientWidth),
        css: [...document.styleSheets].some(s => s.href?.includes("/static/app") && s.cssRules.length > 10),
        csp: window.proofCSP,
      }));
      check(`${at}: 0px horizontal overflow, app.css loaded, 0 CSP violations`, d.overflow === 0 && d.css && d.csp.length === 0, d);
    };
    const go = async (url, at) => { await page.goto(base + url); await generic(at); };
    const tap = loc => phone ? loc.tap() : loc.click();
    // One page title per destination (F9).
    const titles = {};
    const title = async at => {
      titles[at] = await page.evaluate(() => {
        const h = document.querySelector("h1.page-title"); if (!h) return null;
        const cs = getComputedStyle(h), ic = h.querySelector("svg"), r = h.getBoundingClientRect(), main = document.querySelector("main").getBoundingClientRect();
        const ir = ic?.getBoundingClientRect();
        return { font: `${cs.fontWeight} ${cs.fontSize}/${cs.lineHeight} ${cs.fontFamily.split(",")[0]}`, top: Math.round(r.top - main.top),
          icon: ir ? `${ir.width.toFixed(1)}x${ir.height.toFixed(1)}` : null, iconGap: ir ? +(h.lastChild.nodeType === 3 ? (() => { const rg = document.createRange(); rg.selectNodeContents(h.lastChild); return rg.getBoundingClientRect().left - ir.right; })() : 0).toFixed(1) : null,
          text: h.textContent.trim() };
      });
    };

    // ---- /signin: F14 ---------------------------------------------------
    await go("/signin", "signin");
    const signinClean = async () => page.evaluate(([e, p]) => !document.documentElement.outerHTML.includes(e) && !document.documentElement.outerHTML.includes(p) &&
      ![...document.querySelectorAll("input")].some(i => i.value === e || i.value === p || i.placeholder === e), [demoEmail, demoPass]);
    check("/signin prints no demo email or password (F14)", await signinClean());
    await shot("signin");
    await pause(600);
    page.proofExpectFailedSignin = true;
    await page.locator("#email").fill("nobody@example.test");
    await page.locator("#password").fill("wrong-password-123");
    await Promise.all([page.waitForLoadState("load"), page.locator("main button[type=submit], main button.btn-accent").first().click()]);
    await settle();
    check("/signin after a failed attempt still prints no demo credentials (F14)", await signinClean() && expected4xx.length >= 1, { expected4xx });
    page.proofExpectFailedSignin = false;
    await page.locator("#email").fill(demoEmail);
    await page.locator("#password").fill(demoPass);
    await Promise.all([page.waitForURL("**/study**"), page.locator("main button[type=submit], main button.btn-accent").first().click()]);

    // ---- Study waiting card ---------------------------------------------
    await generic("study waiting");
    await pause(500);
    const toolSig = sel => page.evaluate(sel => [...document.querySelectorAll(sel)].filter(e => e.getBoundingClientRect().width > 1).map(e => {
      const cs = getComputedStyle(e), ic = e.querySelector("svg"), ir = ic?.getBoundingClientRect();
      const label = e.textContent.trim().replace(/\s+/g, " ");
      return { label, sig: [cs.borderTopWidth, cs.borderBottomWidth, cs.backgroundColor, cs.fontSize, cs.fontWeight, cs.fontFamily, cs.color, cs.textDecorationLine, ir && `${ir.width}x${ir.height}`].join("|") };
    }), sel);
    const waiting = await page.evaluate(() => {
      const box = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, bottom: r.bottom }; };
      const nav = [...document.querySelectorAll("body > header, header.site, .site-header, nav")].map(e => e.getBoundingClientRect().bottom).filter(b => b > 0 && b < 300);
      const fb = document.querySelector(".feedback-trigger"), fcs = fb && getComputedStyle(fb);
      const fi = fb?.querySelector("svg")?.getBoundingClientRect(), fl = fb?.querySelector("[data-feedback-label]")?.getBoundingClientRect();
      return {
        prompt: box("#prompt"), subject: box(".waiting-subject"), headerBottom: Math.max(...nav), check: box("[data-check]"),
        scrollY, footerTop: document.querySelector(".foot-app").getBoundingClientRect().top,
        navLabels: [...document.querySelectorAll("header.top nav a")].map(link => link.getAttribute("aria-label")),
        visibleRef: /scry#\d+/.test(document.querySelector("main").innerText),
        chips: document.querySelectorAll("main .chip, main .ref-chip, main .item-ref, main [class*=chip]:not(.trial-chip)").length,
        copy: !!document.querySelector("[data-session] [data-copy-id]"),
        feedback: fb && { bottom: fb.getBoundingClientRect().bottom, headerBottom: document.querySelector(".top").getBoundingClientRect().bottom, position: fcs.position, height: fb.getBoundingClientRect().height, deco: fcs.textDecorationLine,
          font: fcs.fontFamily, icon: fi && `${fi.width}x${fi.height}`, gap: fi && fl && +(fl.left - fi.right).toFixed(2) },
      };
    });
    check("Study waiting: prompt and Check visible in the first viewport", waiting.prompt && waiting.check && waiting.check.bottom <= viewport.height && waiting.scrollY === 0, { prompt: waiting.prompt, check: waiting.check });
    if (phone) {
      const empty = waiting.subject.y - waiting.headerBottom;
      check("F2 phone Study: the subject starts inside the review-aligned inset", empty <= 34,
        { emptyBandPx: +empty.toFixed(1), gridRows: +(empty / 16).toFixed(2) });
    }
    check("F5 Study has no Copy ID or printed scry#N", !waiting.copy && !waiting.visibleRef && waiting.chips === 0);
    const fb = waiting.feedback;
    check("Study and Topics occupy the top navigation", waiting.navLabels.join(",") === "Study,Topics", waiting.navLabels);
    check("The footer begins below the first viewport", waiting.footerTop >= viewport.height, waiting.footerTop);
    check("Feedback is touch-sized, in the mobile masthead or fixed with a desktop label",
      fb && fb.height >= 44 && fb.deco === "none" && fb.icon === "16x16" &&
      (viewport.width <= 760 ? fb.position === "absolute" && fb.bottom <= fb.headerBottom :
        fb.position === "fixed" && Math.abs(fb.gap - 6) <= 0.5 && /mono/i.test(fb.font)), fb);
    const more = page.locator("[data-card-tools] > summary");
    await tap(more);
    const waitTools = await toolSig("[data-session] [data-card-utilities] .utility:is([data-snooze], [data-delete])");
    check("F6 waiting: Snooze/Delete are identical unbordered icon+label tools",
      waitTools.length === 2 && new Set(waitTools.map(t => t.sig)).size === 1 && waitTools[0].sig.startsWith("0px|0px|"), waitTools);
    await tap(more);
    await shot("study");
    await pause(700);

    const shortcuts = page.getByRole("button", { name: "Keyboard shortcuts" });
    if (phone) {
      check("Phone Study omits the keyboard trigger", !await shortcuts.isVisible());
    } else {
      const shortcutPanel = page.locator("#study-shortcuts");
      await tap(shortcuts);
      await shortcutPanel.waitFor();
      await page.waitForFunction(() => document.querySelector(".shortcuts-trigger").getAttribute("aria-expanded") === "true");
      check("Shortcut popover lists the answer shortcuts", (await shortcutPanel.innerText()).includes("New line"));
      await page.keyboard.press("Escape");
      await shortcutPanel.waitFor({ state: "hidden" });
      check("Escape returns focus to the shortcuts control", await shortcuts.evaluate(el => document.activeElement === el));
      await tap(shortcuts);
      await tap(page.locator("#prompt"));
      await shortcutPanel.waitFor({ state: "hidden" });
    }

    // ---- Almost on a model-judged card: F8, F6, F13, STUDY-1 ----------------
    const answer = page.locator("[data-answer-input]");
    await answer.click();
    await answer.pressSequentially("Alpha", { delay: record ? 70 : 0 });
    await pause(400);
    await Promise.all([page.waitForSelector("[data-review]"), phone ? page.locator("[data-check]").tap() : answer.press("Enter")]);
    await page.waitForFunction(() => document.querySelector("[data-verdict-label]")?.textContent.trim());
    await generic("review (Almost)");
    await page.evaluate(() => scrollTo(0, 0));
    const review = await page.evaluate(() => {
      const box = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width }; };
      const core = document.querySelector("[data-core-answer]");
      const why = document.querySelector("[data-explain]"), wi = why?.querySelector("svg")?.getBoundingClientRect(), wl = why?.querySelector("[data-explain-label]")?.getBoundingClientRect();
      const edit = document.querySelector("#edit-answer");
      return { verdict: document.querySelector("[data-verdict-grade]").textContent.trim(), prompt: box("[data-prompt]"),
        core: core && { visible: core.getBoundingClientRect().height > 1 && !core.hidden, text: core.textContent.trim() }, canonical: edit?.value.trim(),
        whyGap: wi && wl ? +(wi.left - wl.right).toFixed(2) : null,
        visibleRef: /scry#\d+/.test(document.querySelector("main").innerText) };
    });
    check("Almost verdict shown", review.verdict === "Almost", review.verdict);
    check("F8 Almost: the canonical answer itself is shown inline under Core idea",
      review.core?.visible && review.core.text.length > 0 && review.canonical && (review.core.text === review.canonical || review.canonical.startsWith(review.core.text.replace(/…$/, ""))), { core: review.core, canonical: review.canonical });
    check("[STUDY-1] answering shifts the prompt 0px sideways (same left edge and width)",
      Math.abs(review.prompt.x - waiting.prompt.x) < 0.5 && Math.abs(review.prompt.w - waiting.prompt.w) < 0.5, { waiting: waiting.prompt, review: review.prompt });
    check("F13 Why?: word-to-chevron gap >= 6px", review.whyGap !== null && review.whyGap >= 6, review.whyGap);
    check("Study tools start folded", !(await more.isVisible()));
    await tap(page.locator("[data-review-more] > summary"));
    await tap(more);
    const revTools = await toolSig("[data-review] [data-card-utilities] .utility");
    check("F6 review: Edit card/Snooze/Delete share the waiting tools' exact treatment",
      revTools.length === 3 && revTools.every(t => t.sig === waitTools[0].sig), revTools);
    check("F5 review: no printed scry#N", !review.visibleRef);
    const align = await page.evaluate(() => {
      const col = document.querySelector("[data-review] .review-tools").getBoundingClientRect();
      const tool = document.querySelector("[data-review] [data-learn-concept]").getBoundingClientRect();
      const copy = document.querySelector("[data-review] [data-copy-id]");
      const keys = document.querySelector("[data-review] .shortcuts-trigger").getBoundingClientRect();
      return { colLeft: col.left, colRight: col.right, learnLeft: tool.left, hasCopy: !!copy, keysRight: keys.right };
    });
    check("Review tools align with the column and shortcuts appear only on desktop",
      Math.abs(align.learnLeft - align.colLeft) < 0.5 && !align.hasCopy &&
        (phone ? align.keysRight === 0 : Math.abs(align.keysRight - align.colRight) < 0.5), align);
    await tap(more);
    await shot("review-almost");
    await pause(900);

    // ---- Exact text with a missing word: F3, F7, STUDY-1 ------------------
    await go("/study/idea/17", "Creeds focused study");
    await page.waitForSelector("[data-asking]");
    const exWait = await page.evaluate(() => { const r = document.querySelector("#prompt").getBoundingClientRect(); return { x: r.x, w: r.width }; });
    await page.locator("[data-answer-input]").click();
    await page.locator("[data-answer-input]").pressSequentially("I believe in God the Father, Maker of heaven and earth", { delay: record ? 35 : 0 });
    await pause(400);
    await Promise.all([page.waitForSelector("[data-review]"), phone ? page.locator("[data-check]").tap() : page.locator("[data-answer-input]").press("Enter")]);
    await generic("exact review");
    await page.evaluate(() => scrollTo(0, 0));
    const ex = await page.evaluate(() => {
      const parse = s => (s.match(/[\d.]+/g) || []).map(Number);
      const page_ = getComputedStyle(document.body).backgroundColor;
      const pr = document.querySelector("[data-prompt]").getBoundingClientRect();
      const miss = [...document.querySelectorAll("#word-comparison .x-missing")].map(e => {
        const cs = getComputedStyle(e);
        return { word: e.textContent.replace("missing: ", "").trim(), color: parse(cs.color), bg: parse(cs.backgroundColor), page: parse(page_), edge: parse(cs.borderBottomColor), edgeW: cs.borderBottomWidth };
      });
      const long = [...document.querySelectorAll(".exact-comparison .long-text")].filter(e => !e.closest("[hidden]")).map(e => { const cs = getComputedStyle(e); return `${cs.fontSize}/${cs.fontWeight}`; });
      const cmp = getComputedStyle(document.querySelector(".compare-answer"));
      const body = getComputedStyle(document.body);
      return { verdict: document.querySelector("[data-verdict-grade]").textContent.trim(), prompt: { x: pr.x, w: pr.width }, miss, long,
        compare: `${cmp.fontSize}/${cmp.fontWeight}`, body: body.fontSize };
    });
    const composite = (fg, bg) => fg.length === 4 && fg[3] < 1 ? fg.slice(0, 3).map((c, k) => c * fg[3] + bg[k] * (1 - fg[3])) : fg.slice(0, 3);
    const contrasts = ex.miss.map(m => { const bg = composite(m.bg, m.page); return { word: m.word, text: +ratio(m.color.slice(0, 3), bg).toFixed(2), edgeVsPage: +ratio(composite(m.edge, m.page), m.page.slice(0, 3)).toFixed(2), edgeW: m.edgeW }; });
    check(`F3 missing-word pill text >= 4.5:1 (WCAG AA) in ${dark ? "dark" : "light"}`, contrasts.length > 0 && contrasts.every(c => c.text >= 4.5 && c.edgeVsPage >= 3), contrasts);
    check("F7 Full comparison at Body 16px/400, no louder than the main comparison",
      ex.long.length > 0 && ex.long.every(l => l === "16px/400") && parseFloat(ex.compare) >= 16, { long: ex.long, compare: ex.compare, verdict: ex.verdict });
    check("[STUDY-1] exact card: prompt shifts 0px sideways on answer", Math.abs(ex.prompt.x - exWait.x) < 0.5 && Math.abs(ex.prompt.w - exWait.w) < 0.5, { waiting: exWait, review: ex.prompt });
    await shot("exact-review-top");
    await page.locator("#word-comparison").scrollIntoViewIfNeeded();
    await page.evaluate(() => { const r = document.querySelector("#word-comparison").getBoundingClientRect(); scrollBy(0, r.top - 80); });
    await pause(900);
    await shot("diff");

    // Finish the focused session to reach Done.
    for (let n = 0; n < 30 && !/\/study\/done/.test(page.url()); n++) {
      if (await page.locator("[data-review]").count()) {
        await Promise.all([page.waitForLoadState("load"), page.waitForURL(u => true), tap(page.locator("[data-next]"))]);
        await page.waitForFunction(() => document.querySelector("[data-asking], [data-session-done]") || location.pathname.includes("done"), null, { timeout: 10000 }).catch(() => {});
      } else if (await page.locator("[data-asking]").count()) {
        await page.locator("[data-answer-input]").fill("I believe");
        await Promise.all([page.waitForSelector("[data-review]"), tap(page.locator("[data-check]"))]);
      } else break;
      await pause(150);
    }
    await page.waitForSelector("[data-session-done]");
    await generic("Done");
    const done = await page.evaluate(() => ({ text: document.querySelector("main").innerText }));
    check("F12 Done says 'Next review' with no FSRS jargon", /Next review/.test(done.text) && !/FSRS/i.test(done.text), done.text.split("\n").filter(l => /review/i.test(l)));
    await title("Done");
    await shot("done");
    await pause(800);

    // ---- Topics, card page, Create, Settings, Billing --------------------
    await go("/library?view=map", "Topics");
    await title("Topics");
    check("F10 old map bookmarks open Topics", page.url() === base + "/library" && titles.Topics?.text === "Topics");
    await tap(page.locator("[data-browse-topics]"));
    await page.waitForURL(base + "/library?view=topics");
    const parents = await page.locator(".pane-outline li:has(+ li .is-sub) > .outline-row:not(.is-sub)").evaluateAll(rows => rows.map(row => row.pathname));
    check("F10 seeded Topics includes parent folders", parents.length >= 3, parents);
    for (const href of parents) {
      if (phone) await tap(page.locator("[data-idea-picker] summary"));
      await tap(page.locator(`.outline-row[href="${href}"]:visible`));
      await page.waitForURL(base + href);
      const count = await page.locator("[data-topic-count]").textContent();
      const rows = await page.locator(".pane-idea .item-row").count();
      const fresh = await page.locator(".pane-idea .item-row .due").filter({ hasText: /^new$/ }).count();
      const due = await page.locator(".pane-idea .item-row .is-due").count();
      const reviews = due === 1 ? "review" : "reviews";
      check("F10 parent counts match descendant cards, new cards and scheduled reviews",
        rows > 0 && count === `${rows} cards · ${fresh} new · ${due} ${reviews} due today, ${rows} in sub-concepts`, { href, count, rows, fresh, due });
      await page.getByRole("heading", { name: "Study materials" }).scrollIntoViewIfNeeded();
    }
    const lib = await page.evaluate(() => {
      const copies = [...document.querySelectorAll("main [data-copy-id]")].map(c => { const cs = getComputedStyle(c); return `${cs.borderTopWidth}|${cs.backgroundColor}|${cs.textDecorationLine}`; });
      return { copies: [...new Set(copies)], n: copies.length, chips: document.querySelectorAll("main .chip, main .ref-chip, main [class*=chip]").length,
        boxedRef: [...document.querySelectorAll("main *")].some(e => /^scry#\d+$/.test(e.textContent.trim()) && getComputedStyle(e).borderTopWidth !== "0px" && e.getBoundingClientRect().width > 1),
        item: document.querySelector("main a[href^='/library/items/']")?.getAttribute("href") };
    });
    check("F5 Library rows: same quiet Copy ID, no boxed scry#N chip", lib.n > 0 && lib.copies.length === 1 && /^0px\|(rgba\(0, 0, 0, 0\)|transparent)\|none$/.test(lib.copies[0]) && lib.chips === 0 && !lib.boxedRef, lib);
    await shot("library");
    await pause(600);
    if (lib.item) {
      await go(lib.item, "card page");
      const cp = await page.evaluate(() => { const c = document.querySelector("main [data-copy-id]"); const cs = c && getComputedStyle(c);
        return { copy: c && `${cs.borderTopWidth}|${cs.backgroundColor}|${cs.textDecorationLine}`, chips: document.querySelectorAll("main .chip, main [class*=chip]").length }; });
      check("F5 card page: quiet Copy ID, no chip", cp.copy && /^0px\|(rgba\(0, 0, 0, 0\)|transparent)\|none$/.test(cp.copy) && cp.chips === 0, cp);
      await shot("card-page");
    }
    for (const [url, at] of [["/learn", "Create"], ["/settings", "Settings"], ["/billing", "Billing"]]) {
      await go(url, at);
      await title(at);
      await shot(at.toLowerCase());
      await pause(400);
    }
    const tvals = Object.values(titles).filter(Boolean);
    const fonts = new Set(tvals.map(t => t.font)), icons = new Set(tvals.map(t => t.icon)), tops = new Set(tvals.map(t => t.top));
    check("Billing renders inside Settings at /billing",
      titles.Billing.text === "Settings" && await page.locator(".settings-nav [aria-current]").innerText() === "Billing" &&
      await page.getByRole("heading", { name: "Billing", exact: true }).count() === 1);
    check("F9 Topics/Create/Settings/Billing/Done share one Display title (font, icon, top)",
      tvals.length === 5 && fonts.size === 1 && icons.size === 1 && tops.size === 1, titles);

    // ---- Feedback from Topics ------------------------------------------
    await go("/library", "Topics (again)");
    await tap(page.locator("[data-feedback-open]"));
    await page.getByRole("dialog", { name: "Feedback" }).getByRole("img", { name: /Preview/ }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "Feedback" }).waitFor({ state: "hidden" });

    await page.waitForTimeout(300);
    check("0 console/page errors, 0 CSP violations, 0 unexpected HTTP errors or failed requests", problems.length === 0, problems);
    const video = page.video();
    await ctx.close();
    if (video) summary[config + "-video"] = await video.path();
  } catch (e) {
    check("walkthrough completed without exception", false, String(e.stack || e).split("\n").slice(0, 4).join(" | "));
  } finally {
    await browser?.close();
    child.kill("SIGTERM");
    await once(child, "exit").catch(() => {});
  }
  summary[config] = { pass: checks.filter(c => c.ok).length, fail: checks.filter(c => !c.ok).length, checks };
}
fs.writeFileSync(path.join(out, "verify-report.json"), JSON.stringify(summary, null, 2));
console.log(`\n${failures === 0 ? "ALL PASS" : failures + " FAILURE(S)"} — report at ${path.join(out, "verify-report.json")}`);
process.exit(failures ? 1 : 0);

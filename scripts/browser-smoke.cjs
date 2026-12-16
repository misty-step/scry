// Repeatable Chromium smoke of the learner's main path, in Playwright with
// the system Chrome (npm ci in scripts/; nothing is downloaded). It drives
// the Go test server TestReviewBrowserSmoke starts, whose model is scripted
// to judge the first answer right and the second missed. Only that server is
// allowed: any other request fails the run.
//
//   SCRY_BROWSER_SMOKE=1 go test ./internal/web -run TestReviewBrowserSmoke -v
//
// It checks, in a real browser: the empty-library Study screen, the card
// step's processing state, the starter shelf (headline, order, in-place
// add with no scroll jump), the spoiler-free Study context, keyboard answers, the
// post-answer review for a correct and an incorrect answer (no auto-skip,
// both answers, verdict, Why?, schedule facts, inline edit, Next card
// by button, Enter and Space), exact texts, the navigation keys and
// Settings; with no console errors, page errors, failed or external
// requests, CSP violations or sideways scroll at desktop and phone widths
// in light and dark.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const base = process.argv[2];
const out = process.env.SCRY_SMOKE_DIR || "/tmp/scry-remediation-smoke";
const pause = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", headless: true,
    args: ["--no-sandbox"],
  });
  const errors = [];
  let explains = 0, edits = 0, adds = 0;
  // newPage opens a fresh learner's browser that may only talk to the server.
  const newPage = async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, timezoneId: "UTC" });
    await context.addInitScript(() => {
      window.__csp = [];
      document.addEventListener("securitypolicyviolation", e => window.__csp.push(e.violatedDirective + " " + e.blockedURI), true);
    });
    const page = await context.newPage();
    page.on("console", m => { if (m.type() === "error") errors.push("console: " + m.text()); });
    page.on("response", r => { if (r.status() >= 400) errors.push("http " + r.status() + " " + r.url()); });
    page.on("pageerror", e => errors.push("pageerror: " + e.message));
    page.on("requestfailed", r => { if (!/ERR_ABORTED/.test(r.failure()?.errorText || "")) errors.push("failed: " + r.url()); });
    await page.route("**/*", route => {
      const url = route.request().url();
      if (url.startsWith(base + "/")) {
        if (url.endsWith("/study/explain")) explains++;
        if (url.endsWith("/study/edit")) edits++;
        if (url.endsWith("/shelf/add")) adds++;
        return route.continue();
      }
      if (url.startsWith("data:")) return route.continue();
      errors.push("external request: " + url);
      return route.abort();
    });
    return page;
  };
  const noCSP = async (p, label) => assert.deepEqual(await p.evaluate(() => window.__csp || []), [], label + ": CSP violations");
  const noOverflow = async (p, label) => {
    const m = await p.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: innerWidth }));
    assert(m.doc <= m.win, label + ": sideways scroll " + JSON.stringify(m));
  };
  // word reports whether text shows word as a whole word, whatever its case.
  const word = (text, w) => new RegExp("(^|[^\\p{L}\\p{N}])" + w + "($|[^\\p{L}\\p{N}])", "iu").test(text);
  try {
    const page = await newPage();
    const go = async path => { const r = await page.goto(base + path, { waitUntil: "networkidle" }); assert.equal(r.status(), 200, path); };
    const submit = async selector => Promise.all([page.waitForNavigation({ waitUntil: "networkidle" }), page.click(selector)]);
    const text = (sel, p = page) => p.$eval(sel, e => e.textContent.replace(/\s+/g, " ").trim());
    // Sign-up starts the 7-day no-card trial and lands straight on the
    // starter shelf, with the trial chip in the chrome; no card step.
    const onTrialShelf = async (p, label) => {
      assert.equal(new URL(p.url()).pathname, "/study", label + ": sign-up must show the starter sets in Study");
      const chip = await p.$eval("[data-trial]", e => ({ text: e.textContent.trim(), href: e.getAttribute("href"), shown: e.getClientRects().length > 0 }));
      assert(chip.shown && chip.text.startsWith("Trial · 7 days left") && chip.href === "/signup/card", label + ": trial chip " + JSON.stringify(chip));
      assert.equal(await p.$("#number"), null, label + ": no card fields on the shelf");
      await p.waitForSelector("#nato-alphabet");
    };
    await go("/signup"); await page.fill("#email", "browser@example.com"); await page.fill("#password", "browser-password");
    await submit("main form button");
    await onTrialShelf(page, "signup");

    // Slice 41 (3): Study with an empty library is its own screen, reached
    // by pressing Study, never a silent redirect back to the library.
    await submit(".nav a[href='/study']");
    assert.equal(new URL(page.url()).pathname, "/study", "empty library: Study stays on /study");
    assert.equal(await text("[data-study-empty] h1"), "Choose a starter set");
    assert.equal(await page.locator("[data-tile]").count(), 30);
    assert(await page.$('[data-study-empty] [data-create-own][href="/learn"]'));
    assert.equal(await page.$("[data-ask-input]"), null);
    const nav = await page.$$eval(".nav a", as => as.map(a => ({ label: a.querySelector("span").textContent, href: a.getAttribute("href"), icon: (a.querySelector("svg[aria-hidden=true]") || {}).className?.baseVal || "" })));
    assert.deepEqual(nav.map(n => n.label), ["Study", "Topics", "Create"]);
    assert(nav.every(n => n.icon.includes("icon-")), "every destination has an icon: " + JSON.stringify(nav));
    assert.notEqual(nav[0].icon, nav[1].icon);
    assert(await page.$('footer a[href="/shelf"]'));
    await page.screenshot({ path: out + "/study-empty.png" });
    await page.fill("[data-search]", "NATO");
    assert.equal(await page.locator("[data-tile]:visible").count(), 1);
    await page.fill("[data-search]", "Fibonacci numbers");
    assert.equal(await page.locator("[data-tile]:visible").count(), 0);
    await submit(".shelf-empty a");
    assert.equal(await page.inputValue("[data-ask-input]"), "Fibonacci numbers");
    assert.equal(await text(".composer-actions .btn-accent"), "Start a lesson");
    assert(await page.$('details:not([open]) [data-import-form]'));

    // Slice 41 (7): the card step shows it is working the moment it is
    // submitted: the button is disabled and busy, with words and a spinner.
    await go("/signup/card");
    assert((await page.$eval(".trial-terms", e => e.textContent)).includes("Nothing is charged today"));
    assert.equal(await page.$eval('input[name="billing_terms"]', e => e.value), "trial");
    assert(await page.$eval("[data-busy]", e => e.hidden), "no processing state before submitting");
    await page.fill("#number", "4242424242424242"); await page.fill("#expiry", "12/30"); await page.fill("#cvc", "123");
    // The state is read from inside the page 150 ms after the submit, while
    // the request is still in flight (it is held back for 700 ms here), and
    // kept in sessionStorage across the navigation: a page cannot be
    // inspected from outside while its navigation is paused.
    let cardPosts = 0;
    await page.route(base + "/signup/card", async route => {
      if (route.request().method() === "POST") { cardPosts++; await pause(700); }
      await route.continue();
    });
    await page.$eval("[data-card-form]", f => f.addEventListener("submit", () => setTimeout(() => {
      const b = f.querySelector("button"), box = f.querySelector("[data-busy]"), again = new Event("submit", { cancelable: true });
      f.dispatchEvent(again); // a second submit while busy
      sessionStorage.setItem("busy", JSON.stringify({
        disabled: b.disabled, aria: b.getAttribute("aria-busy"), form: f.getAttribute("aria-busy"), shown: !box.hidden && box.getClientRects().length > 0,
        text: box.textContent.trim(), spinner: !!box.querySelector("svg.icon-spinner"), bar: !!box.querySelector(".busy-bar"),
        status: box.querySelector("[role=status]") !== null, secondSubmitRefused: again.defaultPrevented,
        spinning: getComputedStyle(box.querySelector("svg.icon-spinner")).animationName, dimmed: getComputedStyle(f.querySelector(".field")).opacity < 1,
      }));
    }, 150)));
    await submit("[data-card-form] button");
    await page.unroute(base + "/signup/card");
    assert.deepEqual(JSON.parse(await page.evaluate(() => sessionStorage.getItem("busy"))),
      { disabled: true, aria: "true", form: "true", shown: true, text: "Confirming your card…", spinner: true, bar: true, status: true, secondSubmitRefused: true, spinning: "spin", dimmed: true },
      "the card step's processing state");
    assert.equal(cardPosts, 1, "one card submission");
    assert.equal(new URL(page.url()).pathname, "/study", "card added: back to Study");
    assert.equal(await page.$("[data-trial]"), null, "no no-card trial chip once a card is on file");

    // Slice 41 (6, 9): the shelf's headline, its first row and its tiles.
    assert.equal(await text(".shelf-head h1"), "Choose a starter set");
    const tiles = await page.$$eval("[data-tile]", ts => ts.map(t => ({ id: t.id, top: Math.round(t.getBoundingClientRect().top), icons: t.querySelectorAll("svg[aria-hidden=true]").length, count: t.querySelector(".tile-count .num").textContent })));
    assert.equal(tiles.length, 30);
    const row1 = tiles.filter(t => t.top === tiles[0].top).map(t => t.id);
    assert.deepEqual(row1, ["nato-alphabet", "mental-models", "kitchen-numbers", "world-geography"], "row 1");
    assert(!row1.some(id => /creed|passages/.test(id)), "no Creeds in row 1");
    assert(tiles.findIndex(t => t.id === "the-creeds") >= 28, "the Creeds are kept, at the end of the shelf");
    assert(tiles.every(t => t.icons >= 3 && /^\d+$/.test(t.count)), "every tile has its subject icon, a card-stack count and an Add icon");
    // Slice 41 (5): adding a set far down the shelf confirms in place.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.$eval("#great-books", e => e.scrollIntoView({ block: "center" }));
    await page.evaluate(() => { window.__sameDocument = true; });
    const before = await page.evaluate(() => scrollY);
    assert(before > 400, "the tile is below the fold: scrollY " + before);
    await page.click("#great-books [data-add] button");
    await page.waitForSelector("#great-books [data-added]");
    const after = await page.evaluate(() => ({ y: scrollY, same: window.__sameDocument === true, added: document.querySelector("#great-books").classList.contains("is-added"), form: !!document.querySelector("#great-books form"), bar: !document.querySelector("[data-shelf-bar]").hidden, summary: document.querySelector("[data-shelf-summary]").textContent.trim(), check: !!document.querySelector("#great-books [data-added] svg.icon-check") }));
    assert.deepEqual(after, { y: before, same: true, added: true, form: false, bar: true, summary: "1 set added · 24 cards", check: true }, "in-place add");
    assert.equal(adds, 1); assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, "/study");
    const bar = await page.$eval("[data-shelf-bar] a", a => { const r = a.getBoundingClientRect(); return { text: a.textContent.trim(), href: a.getAttribute("href"), visible: r.top >= 0 && r.bottom <= innerHeight }; });
    assert.deepEqual(bar, { text: "Start studying", href: "/study", visible: true }, "the Start studying bar is on screen without scrolling");
    await page.screenshot({ path: out + "/shelf-added-in-place.png" });
    await noCSP(page, "shelf");

    // The learner on this path studies the NATO set alone.
    const study = await newPage();
    const sgo = async path => { const r = await study.goto(base + path, { waitUntil: "networkidle" }); assert.equal(r.status(), 200, path); };
    await sgo("/signup"); await study.fill("#email", "study-browser@example.com"); await study.fill("#password", "browser-password");
    await Promise.all([study.waitForNavigation({ waitUntil: "networkidle" }), study.click("main form button")]);
    await onTrialShelf(study, "second signup");
    await study.click("#nato-alphabet [data-add] button"); await study.waitForSelector("#nato-alphabet [data-added]");
    await Promise.all([study.waitForNavigation({ waitUntil: "networkidle" }), study.click("[data-shelf-bar] a")]);
    assert.equal(new URL(study.url()).pathname, "/study");
    const s = study; // the rest of the study path runs in this browser

    const setTheme = theme => s.evaluate(async theme => {
      document.documentElement.dataset.theme = theme;
      // Measure the final palette after any transition out of the previous one.
      const button = document.querySelector("[data-check], [data-next]");
      await Promise.allSettled(button.getAnimations().map(a => a.finished));
    }, theme);
    const ready = async p => {
      await p.waitForSelector("[data-learn], [data-asking]");
      if (await p.isVisible("[data-learn]")) await p.click("[data-learn-done]");
      await p.waitForSelector("[data-session]:not([data-unconfirmed-card]) #answer");
    };
    await ready(s);
    // Slice 41 (1): nothing on the Study screen names an answer.
    const answers = ["Alfa", "Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliett", "Romeo", "Sierra", "Zulu"];
    const spoilers = async label => {
      const seen = await s.evaluate(() => ({ context: document.querySelector(".study-context").textContent, header: document.querySelector("[data-study-header]").textContent.trim(), main: document.querySelector("main").innerText, title: document.title, html: document.querySelector("main").innerHTML }));
      for (const a of answers) {
        assert(!word(seen.context, a), label + ": the study context shows " + a + ": " + seen.context);
        assert(!word(seen.main, a), label + ": the page shows " + a);
        assert(!word(seen.title, a), label + ": the title shows " + a);
      }
      assert(!/Alfa|India|Letters A/.test(seen.html), label + ": an answer or section title is in the markup");
      return seen.header;
    };
    assert.equal(await spoilers("first card"), "NATO phonetic alphabet · Set 1");
    assert.equal(await text("[data-study-heading] p", s), "Recall what's due today");
    for (const width of [1280, 390]) for (const theme of ["light", "dark"]) {
      await s.setViewportSize({ width, height: 1000 });
      await setTheme(theme);
      const metrics = await s.$eval("[data-check]", b => {
        const st = getComputedStyle(b);
        const lum = color => { const v = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(x => { x /= 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
        const a = lum(st.color), c = lum(st.backgroundColor);
        return { contrast: (Math.max(a, c) + .05) / (Math.min(a, c) + .05), height: b.getBoundingClientRect().height };
      });
      assert(metrics.contrast >= 4.5 && metrics.height >= 44, JSON.stringify(metrics));
      await noOverflow(s, "study " + width + " " + theme);
      await s.screenshot({ path: out + "/study-" + width + "-" + theme + ".png", fullPage: true });
    }
    await s.setViewportSize({ width: 1280, height: 1000 });

    assert(await s.locator("[data-mic]").isVisible());
    await s.fill("#answer", "Alfa");

    // Slice 41 (2): a correct answer stops on its review; nothing skips ahead.
    const review = () => s.evaluate(() => {
      const q = sel => document.querySelector(sel), t = sel => (q(sel)?.textContent || "").replace(/\s+/g, " ").trim();
      return {
        kind: q("[data-review]")?.dataset.kind, verdict: q("[data-verdict]")?.dataset.verdict, label: t("[data-verdict-label]"),
        badgeIcon: !!q("[data-verdict] svg[aria-hidden=true]"), why: t(".verdict .why"), prompt: t("[data-prompt]"),
        submitted: t("[data-submitted]"), canonical: t("[data-canonical]"), askWhy: t("[data-explain-label]"),
        next: t("[data-next]"), nextReview: t("[data-next-review]"), iso: q("[data-next-review] time")?.getAttribute("datetime"),
        relative: q("[data-next-rel]")?.getAttribute("aria-label"), stability: t("[data-stability]"), difficulty: t("[data-difficulty]"), reviews: [...document.querySelectorAll("[data-trail-verdict]")].map(mark => mark.dataset.trailVerdict),
        total: q("[data-review-total]")?.dataset.reviewTotal, edit: t("[data-edit-toggle]"), asking: !!q("[data-answer-form]"),
        header: t("[data-review-path]"), count: t("[data-session-count]"),
      };
    });
    await s.keyboard.press("Enter"); await s.waitForSelector("[data-review]");
    let r = await review();
    assert.equal(r.kind, "right"); assert.equal(r.verdict, "right"); assert.equal(r.label, "Correct"); assert(r.badgeIcon);
    assert.equal(r.why, "Your answer expresses the same idea.");
    assert.equal(r.submitted, "Alfa"); assert.equal(r.canonical, "Alfa"); assert.equal(r.prompt, "NATO alphabet: A");
    assert.equal(r.askWhy, ""); assert(!await s.isVisible("[data-canonical]")); assert.equal(r.next, "Next card"); assert.equal(r.edit, "Edit card"); assert(!r.asking);
    // The reader opens a correct answer deliberately, then its schedule.
    await s.click("[data-review-more] > summary");
    assert(await s.isVisible("[data-canonical]"));
    assert(!await s.isVisible("[data-submitted]"), "identical answer is not repeated");
    await s.click(".schedule-strip");
    assert(await s.isVisible("[data-next-review]"));
    assert(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z|[+-]\d\d:\d\d)$/.test(r.iso), r.iso);
    const shown = new Date(r.iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    assert(r.nextReview === shown || r.nextReview === shown + ", " + new Date(r.iso).getUTCFullYear(), r.nextReview);
    assert.equal(r.relative, "in 4 days");
    assert.equal(await text("[data-next-rel]", s), "Next " + r.relative);
    assert(/^\d+\.\d days$/.test(r.stability), r.stability);
    assert(/^\d+\.\d \/ 10$/.test(r.difficulty), r.difficulty);
    assert.deepEqual(r.reviews, ["right"]); assert.equal(r.total, "1");
    assert.equal(r.header, "NATO phonetic alphabet / Letters A–I", "the real place shows once answered");
    assert.equal(r.count, "Card 1 of 10");
    assert(!/streak|points|confetti|🔥/i.test(await s.$eval("main", m => m.innerText)), "facts only");
    await pause(900);
    assert.equal((await review()).kind, "right", "no auto-advance after a correct answer");
    await s.reload({ waitUntil: "networkidle" });
    assert.equal((await review()).kind, "right", "the review survives a reload");
    if (await s.isVisible("[data-canonical]")) await s.click("[data-review-more] > summary");
    await s.evaluate(() => scrollTo(0, 0));
    assert.equal(explains, 0, "no automatic explanation call");
    for (const width of [1280, 390]) for (const theme of ["light", "dark"]) {
      await s.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await setTheme(theme);
      await noOverflow(s, "correct review " + width + " " + theme);
      const next = await s.$eval("[data-next]", b => { const x = b.getBoundingClientRect(); return { h: x.height, onScreen: x.bottom <= innerHeight + 1 && x.top >= 0 }; });
      assert(next.h >= 44 && (width !== 390 || next.onScreen), "Next card " + width + JSON.stringify(next));
      await s.screenshot({ path: out + "/review-correct-" + width + "-" + theme + ".png" });
    }
    await s.setViewportSize({ width: 1280, height: 900 });
    // Space moves on when focus is not in a field or on a control.
    await s.evaluate(() => document.activeElement.blur());
    await s.keyboard.press("Space");
    await ready(s);
    assert.equal(await text("[data-session-count]", s), "Card 2 of 10");
    assert.equal(await s.$("[data-review]"), null, "past answers stay out of the way");
    assert.equal(await spoilers("second card"), "NATO phonetic alphabet · Set 1");

    // A miss puts the correction first and keeps the original attempt in Details.
    await s.fill("#answer", "This deliberately incorrect answer wraps across several lines on a small phone.");
    await s.click("[data-check]"); await s.waitForSelector("[data-review]");
    r = await review();
    assert.equal(r.kind, "missed"); assert.equal(r.label, "Incorrect"); assert(r.badgeIcon);
    assert.equal(r.why, "The expected answer is different."); assert.equal(r.canonical, "Bravo");
    assert(r.submitted.startsWith("This deliberately incorrect answer")); assert.equal(r.next, "Next card");
    assert.deepEqual(r.reviews, ["missed"]); assert.equal(r.total, "1");
    assert.equal(r.relative, "in 1 day");
    assert(await s.isVisible("[data-canonical]"));
    assert(!await s.isVisible("[data-submitted]"));
    await s.click("[data-review-more] > summary");
    await s.waitForSelector("[data-submitted]");
    for (const width of [1280, 900, 600, 390]) for (const theme of ["light", "dark"]) {
      await s.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await setTheme(theme);
      await s.evaluate(() => document.fonts.ready);
      await pause(300);
      const reference = await s.locator("[data-canonical]").boundingBox();
      const attempt = await s.locator("[data-submitted]").boundingBox();
      assert(reference && attempt && reference.y + reference.height <= attempt.y, "the answer precedes the original attempt");
      await noOverflow(s, "missed " + width + " " + theme);
      await s.screenshot({ path: out + "/missed-" + width + "-" + theme + ".png", fullPage: true });
    }
    await s.setViewportSize({ width: 1280, height: 800 });
    // The explanation is generated on demand.
    assert.equal(explains, 0, "no automatic explanation call");
    const why = await s.$eval("[data-explain]", b => ({ h: b.getBoundingClientRect().height, w: b.getBoundingClientRect().width, text: b.textContent.trim() }));
    assert(why.h >= 44 && why.w >= 44 && why.text.startsWith("Why?"), JSON.stringify(why));
    assert(await s.$eval("[data-explanation-block]", e => e.hidden));
    await s.click("[data-explain]");
    await s.waitForFunction(() => { const e = document.querySelector("[data-explanation]"); return e && !e.hidden && e.textContent.length > 0; });
    const explained = await s.$eval("[data-explanation]", e => e.textContent);
    assert(explained.includes("You wrote") && explained.includes("Bravo"), explained);
    assert.equal(explains, 1);
    r = await review();
    assert.equal(r.label, "Incorrect", "verdict unchanged"); assert.equal(r.why, "The expected answer is different.");
    assert.deepEqual(r.reviews, ["missed"], "asking changed no history");
    assert.equal(await text("[data-explain-note]", s), "", "not a fallback");
    for (const width of [1280, 390]) for (const theme of ["light", "dark"]) {
      await s.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await setTheme(theme);
      const m = await s.$eval("[data-explanation]", e => { const x = e.getBoundingClientRect(); return { right: x.right, vw: innerWidth }; });
      assert(m.right <= m.vw + 1, JSON.stringify(m));
      await noOverflow(s, "explanation " + width + " " + theme);
      await s.screenshot({ path: out + "/explain-" + width + "-" + theme + ".png", fullPage: true });
    }
    await s.setViewportSize({ width: 1280, height: 800 });
    // Why and Details are exclusive. Reopening Why reuses the explanation.
    assert(!await s.isVisible("[data-submitted]"));
    await s.click("[data-review-more] > summary");
    await s.locator("[data-explanation-block]").waitFor({ state: "hidden" });
    assert(await s.isVisible("[data-submitted]"));
    await s.click("[data-explain]");
    await s.waitForSelector("[data-explanation]");
    assert.equal(explains, 1);
    await s.reload({ waitUntil: "networkidle" });
    assert.equal((await review()).kind, "missed", "still on the review");

    // Inline edit: saved in place, kept after a reload, and it moves nothing.
    assert.equal(await s.$eval("[data-edit]", d => d.open), false);
    await s.click("[data-review-more] > summary");
    await s.click("[data-card-tools] > summary");
    await s.click("[data-edit-toggle]");
    assert.equal(await s.$eval("#edit-prompt", e => e.value), "NATO alphabet: B");
    assert.equal(await s.$eval("#edit-answer", e => e.value), "Bravo");
    await s.fill("#edit-answer", "");
    await s.$eval("[data-edit-form]", f => { f.noValidate = true; });
    await s.click("[data-edit-save]");
    await s.waitForSelector("[data-edit-error]:not([hidden])");
    assert.equal(await text("[data-edit-error]:not([hidden])", s), "The correct answer can't be empty.");
    assert.equal(edits, 1);
    // A fresh review (no refusal on screen) for the edit that is saved.
    await s.reload({ waitUntil: "networkidle" });
    await s.click("[data-review-more] > summary");
    await s.click("[data-card-tools] > summary");
    await s.click("[data-edit-toggle]");
    await s.fill("#edit-prompt", "NATO alphabet: the letter B");
    await s.fill("#edit-answer", "Bravo (as in applause)");
    await s.focus("#edit-answer"); await s.keyboard.press("Enter"); await pause(300);
    assert.equal((await review()).kind, "missed", "Enter in the edit field does not move on");
    await s.fill("#edit-answer", "Bravo (as in applause)");
    // The learner keeps their place: the Save button stays where it is in
    // the window, even though the answer above it grew.
    const place = () => s.$eval("[data-edit-save]", b => Math.round(b.getBoundingClientRect().top));
    // Measured with the button well inside the window, so the click itself
    // has no reason to scroll it into view (a button cut by the fold would
    // be moved by the click, not by the save).
    await s.$eval("[data-edit-save]", b => b.scrollIntoView({ block: "center" }));
    const y = await place();
    await s.click("[data-edit-save]");
    await s.waitForSelector("[data-edit-status]:not([hidden])");
    assert.equal(await text("[data-edit-status]", s), "Saved");
    r = await review();
    assert.equal(r.canonical, "Bravo (as in applause)"); assert.equal(r.prompt, "NATO alphabet: the letter B");
    assert.equal(r.kind, "missed"); assert.equal(r.label, "Incorrect", "the grade stands");
    assert.deepEqual(r.reviews, ["missed"]); assert.equal(r.relative, "in 1 day", "the schedule stands");
    assert(Math.abs(await place() - y) <= 2, "saving moved the learner's place: " + y + " -> " + await place());
    assert.equal(edits, 2);
    await s.screenshot({ path: out + "/review-missed-edited.png", fullPage: true });
    await s.reload({ waitUntil: "networkidle" });
    r = await review();
    assert.equal(r.canonical, "Bravo (as in applause)", "the edit is persisted"); assert.equal(r.prompt, "NATO alphabet: the letter B");
    assert.equal(r.kind, "missed", "still the same review after the edit and a reload");
    await noCSP(s, "review");
    // Enter moves on.
    await s.evaluate(() => document.activeElement.blur());
    await s.keyboard.press("Enter");
    await ready(s);
    assert.equal(await text("[data-session-count]", s), "Card 3 of 10");
    assert.equal(await text("#prompt", s), "NATO alphabet: C");

    // Navigation keys, and Settings in plain words (slice 41 (8)).
    for (const path of ["/library", "/billing", "/settings"]) {
      if (path === "/settings") { await sgo(path); } else {
        await s.keyboard.press("Escape");
        const key = { "/library": "l", "/billing": "b" }[path];
        await Promise.all([s.waitForNavigation({ waitUntil: "networkidle" }), (async () => { await s.keyboard.press("g"); await s.keyboard.press(key); })()]);
        assert.equal(new URL(s.url()).pathname, path);
      }
      if (path === "/library") {
        await s.keyboard.press("/");
        assert(await s.$eval("[data-search]", e => e === document.activeElement));
        assert.equal(await text(".page-head .purpose", s), "Every concept you are learning, by topic.");
        assert((await s.$eval(".concept-index", e => e.textContent)).includes("Letters A–I"));
      }
      if (path === "/billing" || path === "/settings") {
        const tooWide = await s.$$eval("main p", es => es.filter(e => e.getBoundingClientRect().width > parseFloat(getComputedStyle(e).maxWidth) + 1).map(e => e.className));
        assert.deepEqual(tooWide, [], "reading paragraphs exceed measure");
      }
      if (path === "/settings") {
        const set = await s.evaluate(() => ({ titles: [...document.querySelectorAll(".setting h2")].map(h => h.textContent), canAdd: !!document.querySelector("[name=can_add]"), boxes: document.querySelectorAll("#api-tokens input[type=checkbox]").length, body: document.querySelector("main").innerText }));
        assert(set.titles.includes("API Tokens") && set.titles.includes("Study profile") && !set.titles.includes("Agents") && !set.titles.includes("About you"), JSON.stringify(set.titles));
        assert(!set.canAdd && set.boxes === 0, "no can_add checkbox");
        assert(set.body.includes("Programmatic access to your account. A token lets your own scripts and agents work in your library through the Scry API: read, add, edit and remove cards, and study what is due.") && set.body.includes("Background and goals used to tailor AI-generated cards."));
        assert(!/May add straight|inbox|suggest/i.test(set.body));
        assert(set.body.includes("curl -X POST") && set.body.includes("/api/v1/items"));
      }
      const short = await s.$$eval("a.link", els => els.filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 44).map(e => e.textContent));
      assert.deepEqual(short, [], "short touch targets on " + path);
      await noOverflow(s, path); await noCSP(s, path);
    }
    await s.click("input[name=theme][value=light]");
    await Promise.all([s.waitForNavigation({ waitUntil: "networkidle" }), s.click('[data-theme-form] button')]);
    assert.equal(await s.evaluate(() => document.documentElement.dataset.theme), "light");
    for (const [key, path] of [["n", "/learn"], ["s", "/study"]]) {
      await s.keyboard.press("Escape");
      await Promise.all([s.waitForNavigation({ waitUntil: "networkidle" }), (async () => { await s.keyboard.press("g"); await s.keyboard.press(key); })()]);
      assert.equal(new URL(s.url()).pathname, path);
      if (path === "/learn") {
        assert.equal(await text("#ask-title", s), "What do you want to know?");
        assert(await s.$("form[action='/learn'] [data-ask-input]"));
      }
    }

    // An exact text: the word-by-word review, Again (a) and Finish session.
    const exact = await newPage();
    const exactSubmit = selector => Promise.all([exact.waitForNavigation({ waitUntil: "networkidle" }), exact.click(selector)]);
    await exact.goto(base + "/signup", { waitUntil: "networkidle" });
    await exact.fill("#email", "exact-browser@example.com"); await exact.fill("#password", "browser-password");
    await exactSubmit("main form button");
    await onTrialShelf(exact, "third signup"); // studies on the no-card trial
    // No hand-written card form (S106-2): the exact card arrives through
    // the API, with a token made in Settings.
    await exact.goto(base + "/settings", { waitUntil: "networkidle" });
    await exact.fill("#name", "smoke script");
    await exactSubmit('form[action="/settings/tokens"] button');
    const apiToken = (await text(".token-value", exact)).trim();
    const added = await exact.request.post(base + "/api/v1/items", { headers: { Authorization: "Bearer " + apiToken },
      data: { source: "smoke", items: [{ question: "Key exercise: recite the line", answer: "Remember this line.", idea: "Key exercise", exact: true }] } });
    assert.equal(added.status(), 201, "POST /api/v1/items");
    await exact.goto(base + "/study", { waitUntil: "networkidle" });
    await ready(exact);
    await exact.fill("#answer", "wrong"); await exact.keyboard.press("Enter"); await exact.waitForSelector("[data-again]");
    assert.equal(await exact.$eval("[data-review]", e => e.dataset.kind), "exact");
    assert.equal(await text("[data-verdict-label]", exact), "Incorrect");
    assert.equal(await text("[data-canonical]", exact), "Remember this line.");
    assert.match(await text("#word-comparison .x-wrong", exact), /wrong/);
    assert.match(await text("#word-comparison .x-missing", exact), /Remember/);
    const gradedDue = await exact.getAttribute("[data-next-review] time", "datetime");
    assert(gradedDue);
    assert.equal(await exact.$("[data-explain]"), null, "an exact text has no Why?");
    assert.equal(await text("[data-next]", exact), "Finish session");
    await exact.evaluate(() => document.activeElement.blur()); await exact.keyboard.press("a");
    await exact.waitForSelector("[data-answer-form]");
    assert((await exact.$eval(".exact-label", e => e.textContent)).includes("again"));
    await exact.fill("#answer", "Remember this line."); await exact.keyboard.press("Enter"); await exact.waitForSelector("[data-next]");
    assert.equal(await text("[data-verdict-label]", exact), "Correct");
    assert((await exact.$eval("main", e => e.innerText)).includes("Practice attempt: the schedule did not move."));
    assert.equal(await exact.getAttribute("[data-next-review] time", "datetime"), gradedDue, "Practice preserves the due time");
    await exact.evaluate(() => document.activeElement.blur()); await exact.keyboard.press("Enter");
    await exact.waitForSelector(".done");
    assert.equal(await text("[data-done-continue]", exact), "Keep practicing");
    await noCSP(exact, "exact");
    assert.deepEqual(errors, []);
    console.log("empty Study, card processing state, in-place starter add, spoiler-free context, typed study, post-answer review (correct, incorrect, exact), Why?, inline edit, Enter/Space, library, billing, settings, create: PASS");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

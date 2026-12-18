#!/usr/bin/env node
// Run from the repository root: npm --prefix scripts ci; make build;
// HEADLESS=1 node scripts/verify-study-experience.mjs <artifact-dir>
// Set SCRY_BIN to use a different local build. The deterministic assertions
// run against a disposable SQLite DB. Only the failure/delay is intercepted.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";
import assertStudyProgress from "./study-progress.cjs";

const out = path.resolve(process.argv[2] || "/tmp/scry-study-evidence");
const tmp = await mkdtemp(path.join(os.tmpdir(), "scry-study-"));
await mkdir(out, { recursive: true });
const port = Number(process.env.SCRY_PROOF_PORT || 18491);
const results = [];
let browser, server;
async function start(label, index) {
  const localPort = port + index;
  const base = "http://127.0.0.1:" + localPort;
  server = spawn(path.resolve(process.env.SCRY_BIN || "bin/scry"), [], {
    env: { ...process.env, SCRY_MODE: "test", SCRY_SEED_DEMO: "1", SCRY_DB: path.join(tmp, label + ".db"),
      SCRY_TEST_JUDGE_DELAY: "1700ms", PORT: String(localPort), TZ: "UTC" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let i = 0; ; i++) {
    if (await fetch(base + "/healthz").then(r => r.ok, () => false)) return base;
    assert.ok(i < 100 && server.exitCode === null, "Scry did not start");
    await sleep(100);
  }
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  await new Promise(resolve => { server.once("exit", resolve); server.kill(); });
}
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome",
    headless: process.env.HEADLESS === "1" });
  for (const [label, viewport] of Object.entries({ desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } })) {
    const base = await start(label, results.length);
    const context = await browser.newContext({ viewport, colorScheme: label === "desktop" ? "light" : "dark",
      isMobile: label === "phone", hasTouch: label === "phone" });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(7500);
      const q = sel => page.locator(sel);
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      await page.exposeFunction("recordCSP", e => errors.push(e));
      await page.addInitScript(() => document.addEventListener("securitypolicyviolation", e => window.recordCSP(e.violatedDirective)));
      const shot = name => page.screenshot({ path: path.join(out, label + "-" + name + ".png"), animations: "disabled" });
      const session = q("[data-session]");
      const card = () => session.getAttribute("data-feedback-card");
      const count = () => q("[data-session-count]").innerText();
      const input = q("[data-answer-input]");
      const snooze = q("[data-snooze]");
      const more = q("[data-card-tools] > summary");
      const waitPrefetch = () => page.waitForResponse(r => r.url().includes("/study/prefetch") && r.ok());
      const login = await context.request.post(base + "/signin", {
        form: { email: "phaedrus@example.com", password: "know-thyself" }
      });
      assert.equal(login.status(), 200);
      const fetched = waitPrefetch();
      await page.goto(base + "/study");
      const previews = await (await fetched).json();
      assert.ok(previews.length, "waiting session did not prefetch");
      const a = await card();
      const before = await count();
      const [, position, total] = before.match(/Card (\d+) of (\d+)/);
      assert.equal(await q(".answer-actions button").count(), 2);
      assert.match(await q("[data-theme-button]").getAttribute("aria-label"), /^Appearance: (System|Light|Dark)/);

      // Playwright visibility alone includes text painted behind the masthead.
      const readable = locator => locator.evaluate(async el => {
        await Promise.all(el.getAnimations().map(animation => animation.finished));
        const box = el.getBoundingClientRect();
        return [0.1, 0.5, 0.9].every(y =>
          el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height * y)));
      });
      const gauge = q("[data-session-gauge] summary");
      const phase = q(".study-phase summary");
      const phaseName = q("[data-card-state]");
      const checkProgress = size => assertStudyProgress(page, Number(position), size);
      await checkProgress(Number(total));
      assert.equal(await q(".shortcuts-trigger").isVisible(), label === "desktop");
      const disc = await phase.boundingBox(), ticks = await gauge.boundingBox();
      assert.ok(Math.min(disc.width, disc.height, ticks.width, ticks.height) >= 44);
      assert.ok(disc.x + disc.width <= ticks.x);
      if (label === "phone") await phase.tap();
      else await phase.hover();
      await phaseName.waitFor();
      assert.equal(await phaseName.innerText(), await phase.getAttribute("aria-label"));
      assert.ok(await readable(phaseName), "Phase name is covered");
      await shot("phase");
      if (label === "phone") await q("#prompt").tap();
      else await page.mouse.move(0, 0);
      await phaseName.waitFor({ state: "hidden" });
      await gauge.focus();
      await page.keyboard.press("Shift+Tab");
      await phaseName.waitFor();
      await page.keyboard.press("Escape");
      await phaseName.waitFor({ state: "hidden" });
      assert.ok(await phase.evaluate(el => document.activeElement === el));

      const mix = q("[data-session-mix]");
      const toggleMix = () => label === "phone" ? gauge.tap() : gauge.press("Enter");
      assert.equal(await mix.isVisible(), false);
      await toggleMix();
      await mix.waitFor();
      assert.match(await mix.innerText(), /^After this card · /);
      assert.ok(await readable(mix), "Remaining mix is covered");
      await shot("mix");
      await toggleMix();
      await mix.waitFor({ state: "hidden" });

      let unblock;
      const gate = new Promise(resolve => { unblock = resolve; });
      await page.route("**/study/snooze", async route => { await gate; await route.abort(); });
      await input.fill(label + " · original draft");
      assert.equal(await snooze.isVisible(), false);
      const checkBefore = await q("[data-check]").boundingBox();
      await more.click();
      assert.ok(await snooze.isVisible());
      assert.deepEqual(await q("[data-check]").boundingBox(), checkBefore);
      assert.equal(await input.inputValue(), label + " · original draft");
      await shot("more");
      await page.keyboard.press("Escape");
      assert.equal(await snooze.isVisible(), false);
      assert.ok(await more.evaluate(el => document.activeElement === el));
      await more.click();
      const elapsed = await snooze.evaluate(el => {
        const start = performance.now();
        el.click();
        return document.querySelector("[data-unconfirmed-card]") ? performance.now() - start : Infinity;
      });
      assert.ok(elapsed < 50, "Snooze did not synchronously paint the prepared card: " + elapsed);
      const b = await card();
      assert.notEqual(a, b);
      assert.equal(b, String(previews[0].item));
      await checkProgress(Number(total) - 1);
      assert.equal(await input.inputValue(), "");
      assert.ok(await q("[data-check]").isDisabled());
      assert.ok(await q("[data-teach], [data-reveal]").isDisabled());
      await input.fill(label + " · next card draft");
      await shot("optimistic-snooze");
      const refetched = waitPrefetch();
      unblock();
      await q("[data-manage-status]").getByText("Couldn't snooze that just now.").waitFor();
      assert.equal(await card(), a);
      await checkProgress(Number(total));
      assert.equal(await input.inputValue(), label + " · original draft");
      assert.ok(await snooze.isEnabled());
      assert.ok(await q("[data-check]").isEnabled());
      await shot("snooze-rollback");
      await page.unroute("**/study/snooze");
      await (await refetched).finished();

      const snoozeLookahead = waitPrefetch();
      if (!await snooze.isVisible()) await more.click();
      await snooze.click();
      await q("[data-snooze-toast], [data-study-note]").getByText("Snoozed until tomorrow.").waitFor();
      await q("[data-unconfirmed-card]").waitFor({ state: "detached" });
      assert.equal(await card(), b);
      await checkProgress(Number(total) - 1);
      assert.equal(await input.inputValue(), label + " · next card draft");
      await (await snoozeLookahead).finished();
      await input.fill("A test answer");
      const reviewed = waitPrefetch();
      const row = q(".answer-actions");
      const box = await row.boundingBox();
      await q("[data-check]").evaluate(el => el.click());
      await q(".think-wave").waitFor();
      assert.equal(await q(".session .thinking").innerText(), "Checking answer");
      assert.deepEqual(await row.boundingBox(), box, "Checking answer moved the actions");
      assert.equal(await q(".think-wave > i").count(), 12);
      await shot("thinking");
      await q("[data-review]").waitFor();
      await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
      await checkProgress(Number(total) - 1);
      assert.ok(await q("[data-verdict-label]").isVisible());
      assert.ok(await q("[data-next]").isVisible());
      assert.equal(await q("[data-next-rel]").isVisible(), false);
      assert.equal(await more.isVisible(), false);
      assert.equal(await q(".shortcuts-trigger").isVisible(), false);
      await shot("review");
      const details = q("[data-review-more] > summary");
      if (label === "phone") await details.tap(); else await details.press("Enter");
      assert.equal(await q(".shortcuts-trigger").isVisible(), label === "desktop");
      const edit = q("[data-edit-toggle]");
      assert.ok(await q("[data-next-rel]").isVisible());
      assert.equal(await edit.isVisible(), false);
      if (label === "desktop") {
        await details.press("Space");
        assert.equal(await more.isVisible(), false);
        await page.keyboard.press("e");
        await q("#edit-prompt:focus").waitFor();
        assert.ok(await q("[data-review-more][open]").isVisible());
        await q("#edit-prompt").fill("An unsaved draft");
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
        assert.equal(await edit.isVisible(), false);
        await more.click();
        assert.equal(await q("#edit-prompt").inputValue(), "An unsaved draft");
        await edit.click();
      } else {
        await more.tap();
      }
      assert.ok(await edit.isVisible());
      await shot("review-more");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await more.click();
      const next = await (await reviewed).json();
      assert.ok(next.length);
      const nextLookahead = waitPrefetch();
      const nextResult = await q("[data-next]").evaluate(el => {
        el.click();
        return document.querySelector("[data-unconfirmed-card]")?.dataset.feedbackCard;
      });
      assert.equal(nextResult, String(next[0].item), "Next must swap synchronously before the server replies");
      await q("[data-unconfirmed-card]").waitFor({ state: "detached" });
      assert.equal(await input.inputValue(), "");
      await assertStudyProgress(page, Number(position) + 1, Number(total) - 1);
      await (await nextLookahead).finished();

      // A stale preview is replaced by the server's actual next card. Hold
      // the first POST while a second tab snoozes the predicted card.
      let finishSnooze;
      const holdSnooze = new Promise(resolve => { finishSnooze = resolve; });
      const readCSRF = () => q("[data-manage-form] input[name=csrf]").first().inputValue();
      const csrf = await readCSRF();
      const prefetched = await context.request.get(base + "/study/prefetch?session=" +
        await session.getAttribute("data-study-id") + "&item=" + await card()).then(r => r.json());
      assert.ok(prefetched.length >= 2);
      await page.route("**/study/snooze", async route => { await holdSnooze; await route.continue(); }, { times: 1 });
      await input.press("Escape");
      await page.keyboard.press("s");
      await q("[data-unconfirmed-card]").waitFor();
      assert.equal(await card(), String(prefetched[0].item));
      await input.fill("Only for the predicted card");
      const otherTab = await context.request.post(base + "/study/snooze", { form: { csrf, item_id: prefetched[0].item } });
      assert.ok(otherTab.ok());
      finishSnooze();
      await q("[data-unconfirmed-card]").waitFor({ state: "detached" });
      assert.equal(await card(), String(prefetched[1].item));
      assert.equal(await input.inputValue(), "", "the displaced card's draft leaked");
      const authoritativeCount = await count();
      await page.reload();
      assert.equal(await count(), authoritativeCount);

      const ideas = await (await context.request.get(base + "/api/v1/ideas?q=TCP", {
        headers: { Authorization: "Bearer scry_demo_reading_agent_token" }
      })).json();
      const tcp = ideas.ideas.find(i => /TCP three-way handshake/.test(i.title));
      await page.goto(base + "/study/idea/" + tcp.id);
      if (await q("[data-learn-stuck]").count()) {
        assert.equal(await q("[data-learn-stuck]").count(), 1);
        assert.ok(await q("[data-learn-done]").isVisible());
        await q("[data-learn-stuck]").press("?");
      } else {
        await q("[data-teach]").click();
      }
      const diagram = q("[data-learn] [data-diagram-live]");
      await diagram.waitFor();
      await q("[data-learn-what]").waitFor();
      await shot("lesson");
      const question = q(".lesson-answer summary");
      await question.click();
      await q("[data-learn-what]").waitFor({ state: "hidden" });
      await question.click();
      await q("[data-learn-what]").waitFor();
      await page.evaluate(() => window.scrollTo(0, 0));
      assert.equal(await diagram.getAttribute("data-step"), "1");
      assert.ok(await q(".dither-shade").count());
      assert.ok((await q("[data-diagram-caption]").boundingBox()).height <= 1);
      const replay = q("[data-diagram-replay]");
      const feedback = q("[data-feedback-open]");
      const controls = await replay.boundingBox();
      assert.ok(controls.y >= 0 && controls.y + controls.height <= viewport.height);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "Diagram overflows the page");
      for (const offset of [0, 100, 250, 400]) {
        await page.evaluate(y => window.scrollTo(0, y), offset);
        const [r, f] = await Promise.all([replay.boundingBox(), feedback.boundingBox()]);
        assert.ok(r.x + r.width <= f.x || f.x + f.width <= r.x ||
          r.y + r.height <= f.y || f.y + f.height <= r.y, "Replay overlaps Feedback");
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await q("[data-diagram-next]").click();
      assert.equal(await diagram.getAttribute("data-step"), "2");
      await replay.click();
      assert.equal(await diagram.getAttribute("data-step"), "1");
      await page.waitForFunction(() => Number(document.querySelector("[data-diagram-live]").dataset.step) > 1);
      await q("[data-diagram-play]").click();
      await shot("diagram-replay");
      await feedback.click();
      await q("#feedback-sheet[open]").waitFor();
      await page.keyboard.press("Escape");

      const oldTheme = await q("html").getAttribute("data-theme");
      const savedTheme = page.waitForResponse(r => r.url().endsWith("/settings/theme") && r.status() === 303);
      await q("[data-theme-button]").click();
      const newTheme = await q("html").getAttribute("data-theme");
      assert.notEqual(oldTheme, newTheme);
      await savedTheme;
      await page.reload();
      assert.equal(await q("html").getAttribute("data-theme"), newTheme);
      // [TOPICS-1, TOPICS-2] Exercise the enhanced forms, including a
      // round trip through the server and keyboard operation after a move.
      await page.goto(base + "/library");
      await page.getByRole("link", { name: "By topic", exact: true }).click();
      const subject = q(".topic-entry:has(.topic-mix)").first();
      const key = await subject.getAttribute("id");
      const topic = q("#" + key);
      const focus = topic.locator("button[value=focus]");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await topic.locator("summary").click();
      assert.deepEqual(await topic.locator("dt").allTextContents(), ["Queued", "Learning", "Mastering"]);
      await page.route("**/priority?*", route => route.abort(), {times: 1});
      await focus.focus();
      await page.keyboard.press("Enter");
      await topic.getByRole("alert").waitFor();
      assert.equal(await focus.evaluate(el => el === document.activeElement && !el.disabled), true);
      await page.keyboard.press("Enter");
      await topic.locator("button[value=unfocus]").waitFor();
      assert.equal(await topic.getByRole("alert").count(), 0);
      await shot("topic-focus");
      await page.reload();
      await topic.locator("button[value=pause]").click();
      await topic.locator("button[value=resume]").waitFor();
      await page.getByRole("link", { name: /^Paused / }).click();
      await topic.locator("button[value=resume]").click();
      await topic.waitFor({state:"detached"});
      await page.getByRole("link", { name: /^In focus / }).click();
      await topic.locator("button[value=unfocus]").click();
      await topic.waitFor({state:"detached"});
      assert.deepEqual(errors, []);
      results.push({ label, viewport, optimisticSnoozeMs: elapsed, nextSynchronous: true,
        progress: [before, `Card ${position} of ${Number(total) - 1}`], recoveredBothDrafts: true, replayClearsFeedback: true });
    } finally { await context.close(); await stop(); }
  }
  await writeFile(path.join(out, "report.json"), JSON.stringify(results, null, 2));
  console.log(results);
} finally {
  await browser?.close();
  await stop();
  await rm(tmp, { recursive: true, force: true });
}

// [FB-2] Use a fresh local test-mode Scry with Learn first enabled.
// node scripts/verify-question-feedback.mjs http://127.0.0.1:9911 /tmp/flags
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";

const [base, out] = process.argv.slice(2);
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
assert.equal((await (await fetch(base + "/healthz")).json()).environment, "test");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME || "/usr/bin/google-chrome" });

async function verify(width, height, colorScheme) {
  const mobile = width < 760;
  const context = await browser.newContext({
    viewport: { width, height }, isMobile: mobile, hasTouch: mobile, colorScheme,
    serviceWorkers: "block", reducedMotion: width === 320 ? "reduce" : "no-preference",
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    const q = s => page.locator(s);
    const press = locator => mobile ? locator.tap() : locator.click();
    const shot = async name => {
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(260);
      assert.ok(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("dialog[open]")]
        .every(el => el.scrollWidth <= el.clientWidth + 1)), "horizontal overflow");
      await page.screenshot({ path: join(out, width + "-" + name + ".png") });
    };

    await page.goto(base + "/signup");
    await q("#email").fill("report-" + randomUUID() + "@example.test");
    await q("#password").fill(randomUUID());
    await Promise.all([page.waitForURL("**/study"), q("main form .btn-accent").click()]);
    await page.goto(base + "/settings");
    await q('input[name="name"]').fill("QA");
    await page.getByRole("button", { name: "Create token" }).click();
    const token = (await q(".token-value").textContent()).trim();
    const api = async (route, data) => {
      const response = await context.request.fetch(base + "/api/v1/" + route, {
        method: data ? "POST" : "GET", data, headers: { Authorization: "Bearer " + token }
      });
      assert.ok(response.ok(), String(response.status()));
      return response.json();
    };
    const { ids } = await api("items", { items: [
      { idea: "Literature", question: "Who wrote Middlemarch, and in which century was it published?", answer: "George Eliot. The nineteenth century." },
      { idea: "Literature", question: "Who wrote Emma, and where does the story take place?", answer: "Jane Austen. Highbury." }
    ] });
    await page.goto(base + "/study");
    const flag = q("[data-card-feedback]"), sheet = q("#question-sheet");
    const reason = sheet.getByLabel("Asks more than one thing"), note = q("#flag-note");
    const send = sheet.getByRole("button", { name: "Send feedback" });
    const card = () => q("[data-session]").getAttribute("data-feedback-card");
    const first = await card();
    assert.ok(ids.includes(Number(first)));
    await q('[data-phase="preview"]').waitFor();
    await shot("preview");
    const box = await flag.boundingBox();
    assert.ok(box.height >= 44 && box.y + box.height < height, "reachable at first look");
    await press(flag);
    assert.equal(await q("[data-flag-prompt]").innerText(), await q("[data-prompt]").innerText());
    assert.ok(await send.isDisabled());
    await press(reason);
    await shot("report");
    // Local rejection, no storage. Retry must keep the original card and reason.
    await page.route("**/settings/feedback", r => r.fulfill({ status: 503 }), { times: 1 });
    await press(send);
    await q("[data-flag-status]").getByText(/Try again/).waitFor();
    assert.ok(await reason.isChecked());
    await send.evaluate(b => { b.click(); b.click(); });
    await sheet.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement.matches("[data-card-feedback]"));
    assert.equal(await flag.innerText(), "Flagged");
    assert.equal(await card(), first);
    const { feedback } = await api("feedback");
    assert.equal(feedback.length, 1);
    assert.equal(feedback[0].note, "Flagged question · Asks more than one thing");
    assert.equal(feedback[0].card_ref, "scry#" + first);
    assert.equal(feedback[0].path, "/study");
    assert.equal(feedback[0].screenshot_png, undefined);
    await shot("sent");
    await press(q("[data-learn-done]"));
    const answer = q("#answer");
    await answer.fill("An answer draft");
    assert.equal(await flag.innerText(), "Flagged");
    await press(flag);
    await note.fill("A second thought");
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    assert.equal(await answer.inputValue(), "An answer draft");
    await press(q("[data-check]"));
    await q("[data-review]").waitFor();
    assert.equal(await flag.innerText(), "Flagged");
    await press(flag);
    assert.ok(await sheet.getByLabel("Grading seems off").isVisible());
    assert.equal(await note.inputValue(), "");
    await note.fill("Separate the two facts.");
    await press(send);
    await sheet.waitFor({ state: "hidden" });
    await press(q("[data-next]"));
    await page.waitForFunction(id => document.querySelector("[data-session]")?.dataset.feedbackCard !== id, first);
    assert.equal(await flag.innerText(), "Flag question");
    const second = await card();
    await press(flag);
    assert.equal(await note.inputValue(), "");
    assert.ok(!(await reason.isChecked()));
    await press(reason);
    await press(send);
    await sheet.waitFor({ state: "hidden" });
    const rows = (await api("feedback")).feedback;
    assert.deepEqual(rows.map(f => f.card_ref), [second, first, first].map(id => "scry#" + id));
    assert.equal(rows[1].note, "Flagged question · Other\nSeparate the two facts.");
    await page.goto(base + "/library/items/" + first);
    await press(q("#question-feedback summary"));
    assert.equal(await q("#question-feedback li").count(), 2);
    await shot("history");
    assert.deepEqual(errors, []);
    console.log("FB-2 passed at", width, colorScheme, "preview, retry, recall, review, next card and report history");
  } finally { await context.close(); }
}
try {
  await verify(390, 844, "light");
  await verify(320, 640, "dark");
  await verify(1440, 900, "dark");
} finally { await browser.close(); }

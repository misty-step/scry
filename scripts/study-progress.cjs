const assert = require("node:assert/strict");

// [STUDY-1] intent/stories/study-current-card-in-focus.md and DESIGN.md.
// Every width gets the same visual signal and one accessible position.
module.exports = async function assertStudyProgress(page, position, total) {
  assert.equal(await page.locator("[data-session-ratio]").count(), 0);
  const summary = page.locator("[data-session-gauge] summary");
  const header = page.locator(".study-subject, .learn-head").filter({ has: summary });
  const headerText = (await header.innerText()).replace(/\s/g, "");
  assert.ok(!headerText.includes(`${position}/${total}`), "No second position in the subject header");
  const ticks = summary.locator(".session-tick");
  assert.equal(await ticks.count(), total);
  assert.equal(await page.locator(".session-tick:visible").count(), total, "Only one visible row of ticks");
  assert.equal(await summary.locator(".session-tick:visible").count(), total, "Show one tick per card at every width");
  assert.equal(await summary.locator(".session-tick.is-complete").count(), position - 1);
  assert.equal(await summary.locator(".session-tick.is-current").count(), 1);
  assert.ok(await ticks.nth(position - 1).evaluate(tick => tick.classList.contains("is-current")));

  const count = `Card ${position} of ${total}`;
  assert.equal(await summary.locator("[data-session-count]").textContent(), count);
  assert.ok((await summary.ariaSnapshot()).includes(count), "Announce the position and total");
  assert.equal((await summary.innerText()).trim(), count, "Do not repeat the count beside the ticks");
  assert.ok(await summary.locator("[data-session-count]").evaluate(el => {
    const sr = el.closest(".sr");
    return sr && getComputedStyle(sr).clipPath === "inset(50%)";
  }), "Keep the count screen-reader only");
};

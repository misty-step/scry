// Run with CHROME_BIN pointing to Chrome or WEBKIT_BIN to a Playwright WebKit runner.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, webkit } from "playwright-core";

const webkitBin = process.env.WEBKIT_BIN;
const browser = await (webkitBin ? webkit : chromium).launch({
  executablePath: webkitBin || process.env.CHROME_BIN,
  headless: process.env.SCRY_CHROME_HEADED !== "1",
});
const dir = await mkdtemp(join(tmpdir(), "scry-design-"));
try {
  execFileSync(process.execPath, [
    fileURLToPath(new URL("./design-studio.mjs", import.meta.url)),
    dir,
  ]);
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, hasTouch: true });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) errors.push(request.url());
  });
  await page.goto(pathToFileURL(join(dir, "index.html")).href);
  const [focus, room, steps] = [0, 1, 2].map((index) => page.frameLocator("iframe").nth(index));
  const select = (value) => page.locator(`[data-value="${value}"]`).click();
  const screen = (frame, name) => frame.locator(`[data-view="${name}"]`).waitFor();
  await page.keyboard.press("s");
  for (const frame of [focus, room, steps]) {
    await screen(frame, "signin");
    assert.equal(await frame.locator("input,textarea:visible").count(), 0);
    await frame.locator("#try").tap();
    assert.ok(await frame.locator("#try").isDisabled());
    assert.match(await frame.locator("#try").innerText(), /Signing in/);
    await screen(frame, "recall");
    const answer = frame.locator("textarea");
    assert.ok(await frame.locator("#show").isDisabled());
    await answer.fill("Remember first, check later.");
    await answer.press("Enter");
    await frame.locator("#example").waitFor();
    await frame.locator("#show").tap();
    assert.ok(await answer.isEditable());
    assert.equal(await answer.inputValue(), "Remember first, check later.");
  }
  assert.equal(await page.locator('[data-value="recall"]').getAttribute("aria-pressed"), "true");
  await focus.locator('[data-view="recall"] [data-go="review"]').click();
  await screen(room, "recall");
  await focus.locator('[data-go="lesson"]').tap();
  await focus.locator("#simpler").tap();
  await focus.locator("#brief").waitFor();
  await focus.locator("#replay").tap();
  assert.ok(
    await focus
      .locator("#timeline")
      .evaluate((node) =>
        node.getAnimations({ subtree: true }).some((animation) => animation.playState === "running"),
      ),
  );
  await page.keyboard.press("Escape");
  await screen(focus, "review");
  await select("signin");
  await focus.locator("#try").press("Enter");
  await select("lesson");
  await page.waitForTimeout(900); // A cancelled sign-in must not redirect to recall.
  await screen(focus, "lesson");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await select("dark");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const key of ["1", "2", "3", "0"]) {
    await page.keyboard.press(key);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    for (const name of ["review", "lesson", "recall", "signin"]) {
      await select(name);
      const count = key === "0" ? 3 : 1;
      assert.equal(await page.locator("iframe").count(), count);
      for (const frame of [focus, room, steps].slice(0, count)) {
        await screen(frame, name);
        assert.ok(
          await frame.locator("html").evaluate((node) => node.scrollWidth <= node.clientWidth),
        );
        assert.equal(
          await frame
            .locator("html")
            .evaluate((node) => node.getAnimations({ subtree: true }).length),
          0,
        );
      }
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    "Design studio passed sign-in, independent navigation, recall, lesson and reduced motion.",
  );
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}

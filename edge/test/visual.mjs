import { chromium } from "../../scripts/node_modules/playwright-core/index.mjs";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
const baseURL = process.argv[2] || "http://localhost:8787",
  dir = process.argv[3] || "/tmp/matrix";
mkdirSync(dir, { recursive: true });
// Local or disposable Boat preview only. Never send test material to production.
assert(
  baseURL === "http://localhost:8787" ||
    /^https:\/\/[a-z0-9-]+\.on\.boat\.dev$/.test(baseURL),
);
const browser = await chromium.launch({
  channel: "chrome",
  headless: false,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
try {
  for (const width of [1280, 390]) {
    const ctx = await browser.newContext({
      baseURL,
      timezoneId: "America/Chicago",
      viewport: { width, height: width === 390 ? 844 : 840 },
      userAgent: "Mozilla/5.0 Chrome/149.0.0.0 MistyStep-QA/1.0",
    });
    await ctx.addInitScript(() => {
      if (location.protocol !== "about:")
        addEventListener("pagereveal", (e) =>
          sessionStorage.setItem("turned", String(!!e.viewTransition)),
        );
    });
    const p = await ctx.newPage(),
      errors = [];
    p.setDefaultTimeout(9000);
    p.on("pageerror", (e) => errors.push(e.name));
    p.on("response", (r) => {
      if (r.status() >= 400)
        errors.push([new URL(r.url()).pathname, r.status()]);
    });
    const snap = async (name) => {
      const themes = [];
      for (const colorScheme of ["light", "dark"]) {
        await p.emulateMedia({ colorScheme });
        await p.evaluate(() => document.fonts.ready);
        await p.waitForTimeout(360);
        themes.push(
          await p.evaluate(
            () => getComputedStyle(document.body).backgroundColor,
          ),
        );
        await p.screenshot({
          path: dir + "/" + width + "-" + name + "-" + colorScheme + ".png",
        });
        assert(
          await p.evaluate(
            () =>
              document.documentElement.scrollWidth <= innerWidth &&
              Array.from(document.images)
                .filter((i) => i.complete)
                .every((i) => i.naturalWidth),
          ),
          name,
        );
      }
      assert.notEqual(...themes);
      assert(await p.locator('a[href="mailto:hello@mistystep.io"]').count());
      assert(
        await p.evaluate(
          () =>
            document.fonts.check('16px "Instrument Serif"') &&
            document.fonts.check('16px "IBM Plex Sans"'),
        ),
      );
      console.log(width, name);
    };
    await p.goto("/");
    assert((await (await ctx.request.get("/api/health")).json()).preview);
    await snap("home");
    await p.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await snap("foot");
    await p.goto("/signin");
    await snap("auth");
    await p.click("#send");
    await p.click("#read");
    let release;
    const slow = new Promise((resolve) => (release = resolve));
    await p.route(
      "**/api/v1/starter-sets",
      async (route) => {
        await slow;
        await route.continue();
      },
      { times: 1 },
    );
    await p.click("#follow");
    await p.waitForSelector(".shelf[aria-hidden]");
    await snap("shelf-loading");
    const shell = await p.locator(".shelf").boundingBox();
    release();
    await p.waitForSelector("#begin");
    await p.waitForSelector(".shelf-art .printed");
    await snap("empty");
    assert.equal((await p.locator(".shelf").boundingBox()).y, shell.y);
    await p.goto("/shelf");
    await p.waitForSelector(".tile-actions");
    assert.equal(new URL(p.url()).pathname, "/starter-sets");
    await snap("sets");
    await p.fill(".shelf-search input", "no such set");
    await p.click("#clear");
    await p.fill(".shelf-search input", "ozymandias");
    await p.click('[data-set="ozymandias"]');
    await p.waitForSelector(".tile-tag");
    let resume;
    const delay = new Promise((r) => (resume = r));
    await p.route(
      "**/api/v1/due*",
      async (route) => {
        await delay;
        await route.continue();
      },
      { times: 1 },
    );
    await p.click(".tile-tag");
    await p.waitForSelector(".waiting");
    await snap("loading");
    const pending = await p.locator("#view").boundingBox();
    resume();
    await p.waitForSelector("#answer");
    await snap("study");
    const ready = await p.locator("#view").boundingBox();
    for (const k of ["x", "y", "width"]) assert.equal(ready[k], pending[k], k);
    await p.reload();
    await p.fill("#answer textarea", "I met a traveller from an antique land");
    await p.click("#answer button[type=submit]");
    await p.getByRole("heading", { name: "Correct", exact: true }).waitFor();
    await snap("review");
    // Study and Topics turn like facing pages; with reduced motion they open.
    for (const [reducedMotion, turned] of [
      ["no-preference", true],
      ["reduce", false],
    ]) {
      await p.emulateMedia({ reducedMotion });
      for (const to of ["/library", "/study"]) {
        await p.evaluate(() => sessionStorage.removeItem("turned"));
        await p.click(`.tabs a[href="${to}"]`);
        await p.waitForURL(baseURL + to);
        await p.waitForSelector(".tabs [aria-current]");
        assert.equal(
          await p.evaluate(() => sessionStorage.getItem("turned")),
          String(turned),
          to + " " + reducedMotion,
        );
      }
    }
    await p.emulateMedia({ reducedMotion: "no-preference" });
    await p.goto("/library");
    await p.waitForSelector("#list .entry");
    await snap("topics");
    // Explaining a due card moves it, so both lists say so before the press.
    await p.goto("/queue");
    await p.getByText("Card returns tomorrow").first().waitFor();
    await snap("queue");
    await p.locator(".queue-row a").first().click();
    await p.getByText("so this card returns tomorrow").waitFor();
    await snap("card");
    await p.goto("/settings");
    await p.waitForSelector("#tz");
    assert.equal(
      await p.inputValue("#tz"),
      await p.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
    );
    await snap("settings");
    await p.click("#readwise summary");
    await p.waitForSelector("#connect");
    await snap("import");
    await p.fill("#connect input", "demo-scry");
    await p.click("#save-token");
    await p.check("#reader");
    await p.click("#sync");
    await p.waitForSelector("#import-result strong");
    await snap("sync");
    await p.click("#sync");
    await p.getByText(/1 added/).waitFor();
    await p.click("#disconnect");
    await p.waitForSelector("#connect");
    await p.click("#x-post summary");
    await p.fill("#bookmark textarea", "A small step becomes a path");
    await p.fill("#bookmark input", "https://example.org/");
    await p.click("#bookmark button");
    await p.getByText(/individual X post/).waitFor();
    await p.fill(
      "#bookmark input",
      "https://x.com/reader/status/123?share=omit",
    );
    await p
      .locator("#x-post")
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await snap("post");
    await p.click("#bookmark button");
    await p.click("#bookmark a:first-child");
    await p.getByText("a path", { exact: true }).waitFor();
    assert.equal(
      await p.getByText(/Open post on X/).getAttribute("href"),
      "https://x.com/reader/status/123",
    );
    await p.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await snap("appfoot");
    await p.click("#leave");
    await p.waitForURL(baseURL + "/");
    assert.equal((await ctx.request.get("/api/settings")).status(), 401);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
} finally {
  await browser.close();
}

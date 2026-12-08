// Run from TestVisualBrowserSmoke against the key-free Go test server.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");

const origin = process.argv[2];
const frontAlt = "Three connected boxes with the middle box highlighted.";
const revealAlt = "The diagram labels the linked stages of the Krebs cycle.";

async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
    headless: false,
    args: ["--no-sandbox"],
  });
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addCookies([{ name: "scry_session", value: process.env.SCRY_VISUAL_TEST_SESSION, url: origin }]);
    await context.addInitScript(() => {
      window.cspViolations = [];
      document.addEventListener("securitypolicyviolation", e => window.cspViolations.push(e.violatedDirective));
    });
    const page = await context.newPage();
    await page.route("**/*", route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      errors.push("external request " + route.request().url());
      return route.abort();
    });
    page.on("pageerror", e => errors.push(e.message));
    const images = [];
    page.on("request", r => {
      if (r.url().includes("/api/v1/visual-aids/")) images.push(new URL(r.url()).pathname);
    });

    const post = async (path, data) => {
      const r = await context.request.post(origin + "/api/v1/agent" + path, {
        data, headers: { Authorization: "Bearer " + process.env.SCRY_VISUAL_TEST_TOKEN },
      });
      assert.equal(r.status(), 201, await r.text());
      return r.json();
    };
    const { id } = await post("/cards", {
      question: "Which process is illustrated?", answer: "Krebs cycle", idea: "Cell biology",
    });
    const attach = data => post(`/cards/${id}/visual-aids`, data);
    const supplemental = await attach({ prompt: "Draw three connected boxes.", alt_text: "Three boxes joined by lines." });
    const source = supplemental.visual_aids[0];
    const go = async path => {
      const response = await page.goto(origin + path);
      assert.equal(response.status(), 200);
    };
    const imageReady = async alt => {
      const image = page.getByRole("img", { name: alt, exact: true });
      await image.waitFor();
      await image.evaluate(el => el.decode());
      assert(await image.evaluate(el => el.naturalWidth > 0));
      assert.equal(await image.evaluate(el => new URL(el.src).origin), origin);
      assert.equal(await image.evaluate(el => getComputedStyle(el).borderTopWidth), "1px");
    };
    const cardPath = `/library/items/${id}`;
    await go(cardPath);
    await imageReady(source.alt_text);
    const edited = await attach({
      prompt: "Change the center highlight.", alt_text: "Three boxes with a highlighted center.", edit_source: source.id,
    });
    await go(cardPath);
    await imageReady(edited.visual_aids[0].alt_text);
    const quiz = await attach({
      role: "quiz_front", prompt: "Draw an unlabeled cycle of three connected boxes.", alt_text: frontAlt,
      reveal_prompt: "Label the process Krebs cycle.", reveal_alt_text: revealAlt,
    });

    const fit = async alt => {
      for (const [width, height] of [[390, 844], [1440, 900]]) {
        await page.setViewportSize({ width, height });
        for (const theme of ["light", "dark"]) {
          await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
          await imageReady(alt);
          const geometry = await page.evaluate(() => ({
            viewport: document.documentElement.clientWidth, document: document.documentElement.scrollWidth,
            visual: document.querySelector(".visual-aid").getBoundingClientRect().right,
          }));
          assert(geometry.document <= geometry.viewport && geometry.visual <= geometry.viewport,
            `${width}×${height} ${theme} overflow ${JSON.stringify(geometry)}`);
          assert.deepEqual(await page.evaluate(() => window.cspViolations), []);
        }
      }
    };
    images.length = 0;
    await go("/study");
    await fit(frontAlt);
    assert.deepEqual([...new Set(images)], [quiz.visual_aids[0].url]);
    assert.doesNotMatch(await page.content(), /Krebs cycle|quiz_reveal/i);
    assert.doesNotMatch(await page.locator("main").ariaSnapshot(), /Krebs cycle/i);
    await page.getByRole("button", { name: "Reveal", exact: true }).click();
    await fit(revealAlt);
    assert.match(await page.locator("[data-canonical]").innerText(), /Krebs cycle/);
    await imageReady(edited.visual_aids[0].alt_text);
    assert.deepEqual(errors, []);
    console.log("Visual generation, edit, prompt and reveal passed in light and dark at 390×844 and 1440×900.");
  } finally {
    await browser.close();
  }
}

main().catch(e => { console.error(e); process.exitCode = 1; });

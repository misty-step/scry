#!/usr/bin/env node
// Chrome test (set HEADLESS=1 without a display): go build -o bin/scry ./cmd/scry && npm ci --prefix scripts
// (cd scripts && npx playwright-core install ffmpeg)
// DISPLAY=:0 node scripts/verify-map1.mjs [binary] [media directory] [port]
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const binary = path.resolve(process.argv[2] || "bin/scry");
const media = path.resolve(process.argv[3] || path.join(os.homedir(), "chief-evidence/media"));
const port = process.argv[4] || "18142";
const base = `http://127.0.0.1:${port}`;
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "scry-map1-"));
await fs.mkdir(media, { recursive: true });
const log = await fs.open(path.join(tmp, "server.log"), "w");
const server = spawn(binary, [], {
  env: { PATH: process.env.PATH, HOME: tmp, PORT: port, SCRY_MODE: "test",
    SCRY_DB: path.join(tmp, "scry.sqlite") },
  stdio: ["ignore", log.fd, log.fd]
});
const stopped = new Promise(resolve => server.once("close", resolve));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function ready() {
  for (let i = 0; i < 120; i++) {
    if (server.exitCode !== null) break;
    try {
      const response = await fetch(base + "/healthz");
      if (response.ok) {
        const health = await response.json();
        assert.equal(health.mode, "test");
        return health;
      }
    } catch (err) {
      if (err.code === "ERR_ASSERTION") throw err;
    }
    await wait(100);
  }
  throw new Error("Test-mode Scry did not start.");
}

// Settings shows tokens once. Use an unrecorded context, hold the session
// and API token only in memory, and never include a response body in errors.
async function setupLearner(browser, name) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(base + "/signup");
  await page.locator("#email").fill(`${name}@example.test`);
  await page.locator("#password").fill(randomBytes(24).toString("hex"));
  await Promise.all([page.waitForURL("**/shelf"), page.locator("main button.btn-accent").click()]);
  await page.goto(base + "/settings");
  await page.locator("input[name=name]").fill("Learning assistant");
  await page.getByRole("button", { name: "Create token" }).click();
  const token = (await page.locator(".token-value").textContent()).trim();
  assert.ok(token.startsWith("scry_"), "token created");
  const session = await ctx.storageState();
  await ctx.close();
  const api = async (method, route, body, status) => {
    const response = await fetch(base + route, {
      method,
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    assert.equal(response.status, status, method + " " + route);
    return response.json();
  };
  return { session, api };
}

async function fixtures(api, otherAPI) {
  const create = (title, summary, material, links = []) => api("POST", "/api/v1/ideas", {
    title, summary, ideaResources: [material], linkIdeas: links
  }, 201);
  const freshness = await create("Cache freshness", "Know when a stored response can be reused without checking the origin.", {
    title: "HTTP Caching · Freshness", kind: "article", url: "https://www.rfc-editor.org/rfc/rfc9111.html#name-freshness",
    body: "A stored response is fresh while its age is less than its freshness lifetime."
  });
  const cacheControl = await create("Cache-Control", "Directives for using and storing responses.", {
    title: "Cache-Control directives", kind: "article", url: "https://www.rfc-editor.org/rfc/rfc9111.html#name-cache-control"
  }, [freshness.idea.id]);
  const requests = await create("Conditional requests", "Ask the origin whether a response has changed.", {
    title: "Validation notes", kind: "explainer", body: "Send a validator to check a stored response."
  }, [freshness.idea.id]);
  const tags = await create("Entity tags", "An ETag identifies a representation.", {
    title: "Entity tags notes", kind: "explainer", body: "An ETag is an opaque validator."
  }, [requests.idea.id]);
  await create("Last-Modified", "A timestamp validator.", {
    title: "Date validators", kind: "explainer", body: "Last-Modified records when the representation changed."
  }, [requests.idea.id]);
  await create("Shared caches", "Reuse responses across requests from different users.", {
    title: "Private and shared caches", kind: "explainer", body: "A private cache is dedicated to a single user."
  }, [cacheControl.idea.id]);
  const linked = await api("PATCH", `/api/v1/ideas/${freshness.idea.id}`, {
    linkIdeas: [tags.idea.id]
  }, 200);
  assert.equal(linked.related_ideas.length, 3);
  const sourceMaterialId = freshness.resources[0].id;
  await otherAPI("PATCH", `/api/v1/ideas/${freshness.idea.id}`, { linkIdeas: [cacheControl.idea.id] }, 404);
  await otherAPI("POST", "/api/v1/items", { items: [{ idea: freshness.idea.title, question: "Q", answer: "A", sourceMaterialId }] }, 404);
  const add = await api("POST", "/api/v1/items", { items: [
    { idea: freshness.idea.title, question: "When is a cached response fresh?", answer: "While its age is less than its freshness lifetime.", sourceMaterialId },
    { idea: cacheControl.idea.title, question: "What does max-age set?", answer: "The freshness lifetime." },
    { idea: tags.idea.title, question: "What does an ETag identify?", answer: "A representation." }
  ] }, 201);
  await api("POST", `/api/v1/items/${add.ids[2]}/snooze`, undefined, 200);
  return { idea: freshness.idea.id, empty: requests.idea.id, snoozed: tags.idea.id, card: add.ids[0], source: sourceMaterialId };
}

async function walkthrough(browser, layout, colorScheme) {
  const name = layout.name + "-" + colorScheme;
  const { api, session } = await setupLearner(browser, name);
  const { api: otherAPI } = await setupLearner(browser, name + "-isolated");
  const { idea, empty, snoozed, card, source } = await fixtures(api, otherAPI);
  const ctx = await browser.newContext({
    viewport: layout.viewport, isMobile: layout.name === "mobile", hasTouch: layout.name === "mobile",
    deviceScaleFactor: layout.name === "mobile" ? 3 : 1, colorScheme, storageState: session,
    recordVideo: { dir: tmp, size: layout.viewport }
  });
  const page = await ctx.newPage();
  const video = page.video();
  const issues = [];
  page.on("console", msg => { if (msg.type() === "error") issues.push("console error"); });
  page.on("pageerror", () => issues.push("page error"));
  page.on("request", req => { if (!req.url().startsWith(base + "/")) issues.push("external request"); });
  await page.exposeFunction("mapVerificationCSPViolation", () => { issues.push("CSP violation"); });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", () => window.mapVerificationCSPViolation());
  });
  const healthy = async () => {
    await page.evaluate(() => document.fonts.ready);
    const metrics = await page.evaluate(() => ({
      width: innerWidth, height: innerHeight,
      overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      clipped: Array.from(document.querySelectorAll(".outline-row, [data-topic-count], .connected-row, .material-form, .item-row")).filter(el => {
        const box = el.getBoundingClientRect();
        return box.width && (box.left < -0.5 || box.right > innerWidth + 0.5);
      }).length,
      ground: getComputedStyle(document.documentElement).getPropertyValue("--page").trim()
    }));
    assert.deepEqual(metrics, { ...layout.viewport, overflow: 0, clipped: 0, ground: colorScheme === "dark" ? "#0E1115" : "#ECE7DB" });
    assert.equal(issues.length, 0, issues.join(", "));
  };
  const screenshot = async label => {
    await healthy();
    await page.screenshot({ path: path.join(media, `map1-${name}-${label}.png`), scale: "css", animations: "disabled" });
    await wait(1000);
  };
  const click = locator => layout.name === "mobile" ? locator.tap() : locator.click();
  try {
    await page.goto(base + "/library?view=map");
    assert.equal(page.url(), base + "/library");
    assert.ok(await page.getByRole("heading", { name: "Topics", exact: true }).isVisible());
    await screenshot("topics");
    await click(page.locator("[data-browse-topics]"));
    await page.waitForURL(base + "/library?view=topics");
    for (const [id, count, labels] of [
      [empty, "0 cards · 0 new · 0 reviews due today", []],
      [snoozed, "1 card · 0 new · 0 reviews due today", ["due tomorrow"]],
      [idea, "1 card · 1 new · 0 reviews due today", ["new"]],
    ]) {
      if (layout.name === "mobile") await click(page.locator("[data-idea-picker] summary"));
      const row = page.locator(`.outline-row[href="/library/ideas/${id}"]:visible`);
      if (layout.name === "mobile") await click(row);
      else await row.press("Enter");
      await page.waitForURL(base + "/library/ideas/" + id);
      assert.equal(await page.locator("[data-topic-count]").innerText(), count);
      assert.deepEqual(await page.locator(".item-row .due").allTextContents(), labels);
      await healthy();
    }
    assert.equal(await page.locator('[aria-label="How this idea connects"] a').count(), 3);
    const materials = page.getByRole("heading", { name: "Study materials" });
    await page.locator("#study-materials").evaluate(el => el.scrollIntoView({ block: "start", behavior: "instant" }));
    assert.equal(await materials.isVisible(), true);
    assert.equal(await page.locator("#study-materials").evaluate(node => Boolean(node.compareDocumentPosition(
      Array.from(document.querySelectorAll("h3")).find(h => h.textContent === "Items")
    ) & Node.DOCUMENT_POSITION_FOLLOWING)), true);
    await screenshot("concept");

    await click(page.getByText("Add study material", { exact: true }));
    const title = page.getByRole("textbox", { name: "Title" });
    await title.fill("Worked example: age vs. lifetime");
    await page.getByLabel("Type", { exact: true }).selectOption("explainer");
    await page.getByRole("textbox", { name: "Source URL" }).fill("https://www.rfc-editor.org/rfc/rfc9111.html#section-4.2.1");
    await page.getByRole("textbox", { name: "Note or excerpt" }).fill("If a response is 20 seconds old and its freshness lifetime is 60 seconds, it is still fresh.");
    await healthy();
    if (name === "desktop-light") await screenshot("quick-add");
    else await wait(1000);
    await click(page.getByRole("button", { name: "Attach material" }));
    await page.waitForURL(`**/library/ideas/${idea}?ok=material#study-materials`);
    assert.equal(await page.getByText("Study material added.", { exact: true }).isVisible(), true);
    const ideaAfter = await api("GET", `/api/v1/ideas/${idea}`, undefined, 200);
    assert.equal(ideaAfter.resources[1].title, "Worked example: age vs. lifetime");
    assert.equal(ideaAfter.resources[1].url, "https://www.rfc-editor.org/rfc/rfc9111.html#section-4.2.1");
    await healthy();
    await wait(900);

    await click(page.getByRole("link", { name: "When is a cached response fresh?", exact: true }));
    await page.waitForURL(`**/library/items/${card}`);
    await healthy();
    if (name === "mobile-dark") await screenshot("cited-card");
    else await wait(1000);
    await click(page.locator(".material-ref").getByRole("link"));
    await page.waitForURL(`**/library/ideas/${idea}#material-${source}`);
    assert.equal(await page.locator(`#material-${source}:target`).count(), 1);
    await healthy();
    await wait(1200);
    console.log(`${name}: ${layout.viewport.width}x${layout.viewport.height}, Topics → material form → card → source; 0 console/page/CSP errors and 0px horizontal overflow`);
  } finally {
    await ctx.close();
  }
  await video.saveAs(path.join(media, `map1-${name}-walkthrough.webm`));
}

let browser;
try {
  const health = await ready();
  console.log(`Scry /healthz: ${health.status}, build ${health.build_sha}, mode ${health.mode}`);
  browser = await chromium.launch({
    channel: "chrome", executablePath: process.env.CHROME_BIN,
    headless: process.env.HEADLESS === "1", args: ["--window-size=1460,960", "--window-position=0,0"]
  });
  for (const layout of [
    { name: "desktop", viewport: { width: 1440, height: 900 } },
    { name: "mobile", viewport: { width: 390, height: 844 } }
  ]) {
    for (const mode of ["light", "dark"]) await walkthrough(browser, layout, mode);
  }
} finally {
  await browser?.close();
  server.kill("SIGTERM");
  await stopped;
  await log.close();
  await fs.rm(tmp, { recursive: true, force: true });
}

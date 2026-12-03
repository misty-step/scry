#!/usr/bin/env node
// npm ci --prefix scripts && (cd scripts && npx playwright-core install ffmpeg)
// DISPLAY=:0 node scripts/verify-connected-map.mjs bin/scry /path/to/evidence <build-sha>
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const bin = path.resolve(process.argv[2] || "bin/scry");
const output = path.resolve(process.argv[3] || "evidence/connected-map-local");
const sha = process.argv[4];
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "scry-connected-map-"));
const port = process.env.SCRY_PROOF_PORT || "18194";
const base = "http://127.0.0.1:" + port;
const env = { PATH: process.env.PATH, HOME: tmp, PORT: port, SCRY_MODE: "test",
  SCRY_SEED_DEMO: "1", SCRY_DB: path.join(tmp, "map.db") };
const server = spawn(bin, [], { env, stdio: "ignore" });
const stopped = once(server, "exit");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const go = async (page, route) => assert.equal((await page.goto(base + route)).status(), 200);
await fs.mkdir(output, { recursive: true });

function collectProblems(page) {
  const problems = [];
  page.on("console", message => { if (message.type() === "error") problems.push("console error"); });
  page.on("pageerror", () => problems.push("page error"));
  page.on("response", response => {
    if (response.status() >= 400) problems.push(`HTTP ${response.status()} ${new URL(response.url()).pathname}`);
  });
  page.on("requestfailed", request => {
    if (request.failure()?.errorText !== "net::ERR_ABORTED") problems.push("failed resource");
  });
  page.on("request", request => {
    if (!request.url().startsWith(base + "/")) problems.push("non-local request");
  });
  return problems;
}

async function walkthrough(browser, graph, state, mobile) {
  const mode = mobile ? "mobile" : "desktop";
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile,
    storageState: state, colorScheme: mobile ? "dark" : "light", recordVideo: { dir: tmp, size: viewport } });
  await ctx.addInitScript(() => {
    window.mapCSP = [];
    document.addEventListener("securitypolicyviolation", e => window.mapCSP.push(e.violatedDirective));
  });
  const page = await ctx.newPage();
  const problems = collectProblems(page);
  const video = page.video();
  const checks = [];
  const tap = el => mobile ? el.tap() : el.click();
  const node = id => page.locator(`[data-map-node="${id}"]`);
  const inspector = page.locator("[data-map-inspector]");
  const filter = page.getByLabel("Filter by mastery");
  const board = page.locator("[data-map-board]");
  const fit = page.getByRole("button", { name: "Fit to view" });
  const camera = page.locator("[data-map-camera]");
  const outline = page.getByRole("button", { name: "Outline", exact: true });
  const find = page.getByRole("searchbox", { name: "Find a concept" });
  const byTitle = name => graph.nodes.find(n => n.title === name);
  const razors = byTitle("The razors"), territory = byTitle("Map and territory");
  const folder = byTitle("Mental models");
  async function checkPage(label) {
    await page.evaluate(async () => { await document.fonts.ready; });
    const dimensions = await page.evaluate(async () => {
      const images = [...document.images].filter(el => el.getBoundingClientRect().width && el.getBoundingClientRect().height);
      const decoded = await Promise.all(images.map(img => img.decode().then(() => img.naturalWidth > 0, () => false)));
      return { overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth), width: innerWidth, height: innerHeight,
        css: [...document.styleSheets].some(s => s.href?.endsWith("/static/app.css") && s.cssRules.length > 10),
        allImagesDecoded: decoded.every(Boolean), csp: window.mapCSP };
    });
    assert.deepEqual(dimensions, { ...viewport, overflow: 0, css: true, allImagesDecoded: true, csp: [] });
    assert.deepEqual(problems, []);
    checks.push(label);
  }
  async function shot(label) {
    await page.waitForTimeout(300);
    await checkPage(label);
    await page.screenshot({ path: path.join(output, `${mode}-${label}.png`) });
    await page.waitForTimeout(850);
  }
  async function fitted() {
    assert.equal(await filter.inputValue(), "all", "whole-map fit resets a mastery filter");
    await page.waitForFunction(() => {
      const b = document.querySelector("[data-map-board]").getBoundingClientRect();
      return [...document.querySelectorAll(".map-tile")].every(tile => {
        const r = tile.getBoundingClientRect();
        return !tile.hidden && r.width > 0 && r.left >= b.left && r.right <= b.right && r.top >= b.top && r.bottom <= b.bottom;
      });
    });
  }
  try {
    await go(page, "/library");
    await tap(page.getByRole("link", { name: "Knowledge Map", exact: true }));
    await page.waitForURL("**/library?view=map");
    await board.waitFor();
    assert.equal(await page.locator("[data-map-node]").count(), graph.nodes.length);
    assert.deepEqual(await page.locator("[data-edge]").evaluateAll(edges => edges.map(e =>
      [e.dataset.edge, Number(e.dataset.mapFrom), Number(e.dataset.mapTo), e.hasAttribute("marker-end")])),
    graph.edges.map(e => [e.kind, e.from, e.to, e.kind !== "related"]));
    assert.equal(await node(folder.id).getAttribute("data-cards"), String(folder.cards));
    assert.match(await node(folder.id).getAttribute("data-due"), new RegExp(`^${folder.due}$`));
    await shot("graph");
    await filter.selectOption("unseen");
    assert.equal(await page.locator(".map-tile:not([hidden])").count(), graph.nodes.filter(n => n.mastery === "unseen").length);
    await tap(fit);
    await fitted();
    await shot("fit");

    if (!mobile) {
      await filter.selectOption("unseen");
      const start = page.locator('.map-tile:not([hidden]) .map-node[tabindex="0"]');
      await start.press("0");
      await fitted();
      await node(razors.id).focus();
      await page.keyboard.press("ArrowRight");
      assert.notEqual(await page.evaluate(() => document.activeElement?.dataset.mapNode), String(razors.id));
      assert.ok(await page.evaluate(() => document.activeElement?.matches("[data-map-node]")));
    }
    await board.scrollIntoViewIfNeeded();
    const before = await camera.evaluate(g => getComputedStyle(g).transform);
    const b = await board.boundingBox();
    if (mobile) {
      const cdp = await ctx.newCDPSession(page);
      const x = Math.round(b.x + b.width / 2), y = Math.round(b.y + b.height / 2);
      const touch = (type, spread) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: spread ?
        [{ x: x - spread, y, id: 1 }, { x: x + spread, y, id: 2 }] : [] });
      await touch("touchStart", 40);
      await touch("touchMove", 85);
      await touch("touchEnd", 0);
    } else {
      await page.mouse.move(b.x + 30, b.y + 35);
      await page.mouse.down();
      await page.mouse.move(b.x + 100, b.y + 70, { steps: 8 });
      await page.mouse.up();
    }
    assert.notEqual(await camera.evaluate(g => getComputedStyle(g).transform), before);
    const scale = () => camera.evaluate(g => new DOMMatrixReadOnly(getComputedStyle(g).transform).a);
    const beforeZoom = await scale();
    await tap(page.getByRole("button", { name: "Zoom in" }));
    await page.waitForTimeout(300);
    assert.ok(await scale() > beforeZoom);
    checks.push(mobile ? "pinch and zoom" : "arrow navigation, keyboard whole-map fit, drag and zoom");

    await filter.selectOption("unseen");
    await find.fill("map territory");
    if (mobile) await tap(page.getByRole("button", { name: territory.title, exact: true }));
    else await find.press("Enter");
    assert.equal(await filter.inputValue(), "all");
    assert.equal(await inspector.locator("h3").textContent(), territory.title);
    assert.ok(await page.locator(".map-edge.is-linked[data-edge=source]").count() >= 2);
    const preview = await inspector.locator(".map-card-preview a").allTextContents();
    assert.deepEqual(preview, territory.preview.map(p => p.prompt));
    await shot("inspector");
    await tap(inspector.getByRole("button", { name: /The razors/ }));
    assert.equal(await inspector.locator("h3").textContent(), razors.title);
    if (mobile) {
      await tap(inspector.getByRole("button", { name: "Close concept details" }));
    } else {
      await page.keyboard.press("Escape");
    }
    await inspector.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement.dataset.mapNode), String(razors.id));
    await tap(outline);
    const folderRow = page.locator(`[data-map-outline-node="${folder.id}"]`);
    assert.match(await folderRow.evaluate(el => document.getElementById(el.getAttribute("aria-describedby")).textContent), /in sub-concepts/);
    await tap(folderRow);
    assert.equal(await inspector.locator("h3").textContent(), folder.title);
    assert.equal(await inspector.locator(".map-card-preview a").count(), 3);
    await tap(inspector.getByRole("link", { name: "Study materials" }));
    await page.waitForURL(`**/library/ideas/${folder.id}#study-materials`);
    await checkPage("outline rollup, inspector parity and Study materials");
    await go(page, "/library?view=map");
    await board.waitFor();
    await find.fill("map territory");
    await tap(page.getByRole("button", { name: territory.title, exact: true }));
    const study = inspector.getByRole("link", { name: "Study this concept" });
    assert.equal(await study.getAttribute("href"), `/study/idea/${territory.id}`);
    await tap(study);
    await page.waitForURL("**/study**");
    await checkPage("focused Study opens");
  } finally {
    await ctx.close();
  }
  await video.saveAs(path.join(output, `${mode}-walkthrough.webm`));

  const fallback = await browser.newContext({ viewport, javaScriptEnabled: false, storageState: state });
  try {
    const page = await fallback.newPage();
    const problems = collectProblems(page);
    await go(page, "/library?view=map");
    assert.equal(await page.locator("[data-map-toolbar]").isVisible(), false);
    await page.locator(`[data-map-outline-node="${razors.id}"]`).click();
    await page.waitForURL(`**/library/ideas/${razors.id}#study-materials`);
    assert.ok(await page.getByRole("heading", { name: "Study materials" }).isVisible());
    assert.deepEqual(problems, []);
    checks.push("no-JavaScript outline and materials");
  } finally {
    await fallback.close();
  }
  return { viewport, theme: mobile ? "dark" : "light", checks, problems };
}

let browser;
try {
  let health;
  for (let i = 0; i < 200 && !health; i++) {
    try { const r = await fetch(base + "/healthz"); if (r.ok) health = await r.json(); } catch {}
    if (!health) await delay(80);
  }
  assert.equal(health?.status, "ok");
  assert.equal(health.environment, "test");
  assert.equal(health.release, health.build_sha);
  if (sha) assert.equal(health.release, sha);
  // Read only the built-in synthetic demo sign-in, never record it.
  const source = await fs.readFile(new URL("../internal/app/seed.go", import.meta.url), "utf8");
  const demo = name => source.match(new RegExp(name + '\\s*=\\s*"([^"]+)"'))[1];
  const response = await fetch(base + "/api/v1/ideas/map", { headers: { Authorization: "Bearer " + demo("DemoAgentToken") } });
  assert.equal(response.status, 200);
  const graph = await response.json();
  assert.deepEqual(new Set(graph.edges.map(e => e.kind)), new Set(["source", "related", "bridge", "outline"]));
  assert.deepEqual(new Set(graph.nodes.map(n => n.mastery)), new Set(["unseen", "needs-review", "mastered", "learning"]));
  const folder = graph.nodes.find(n => n.title === "Mental models");
  assert.ok(folder.descendant_cards > 0 && folder.cards >= folder.descendant_cards && folder.due > 0);
  assert.ok(graph.nodes.every(n => (n.preview || []).length <= 3 && (n.preview || []).every(p => Object.keys(p).sort().join() === "id,prompt")));

  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", headless: false });
  const login = await browser.newContext();
  const page = await login.newPage();
  await go(page, "/signin");
  await page.locator("#email").fill(demo("DemoEmail"));
  await page.locator("#password").fill(demo("DemoPassword"));
  await Promise.all([page.waitForURL("**/study"), page.locator("main button.btn-accent").click()]);
  const state = await login.storageState();
  await login.close();

  const results = { release: health.release, environment: health.environment, status: health.status,
    concepts: graph.nodes.length, edges: graph.edges.length, desktop: await walkthrough(browser, graph, state, false),
    mobile: await walkthrough(browser, graph, state, true) };
  await fs.writeFile(path.join(output, "connected-map-checks.json"), JSON.stringify(results, null, 2) + "\n");
  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser?.close();
  server.kill("SIGTERM");
  await stopped;
  await fs.rm(tmp, { recursive: true, force: true });
}

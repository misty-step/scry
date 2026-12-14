#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { gunzipSync, brotliDecompressSync } from "node:zlib";
import { chromium } from "playwright-core";

const output = path.resolve(process.argv[2] ?? "perf.json");
const root = path.resolve(process.argv[3] ?? fileURLToPath(new URL("..", import.meta.url)));
const fixture = { cards: 600, decks: 12, historicReviews: 1920, sqlite: "WAL, synchronous=FULL" };
const config = {
  warmup: 15, reads: 240, writeWarmup: 5, writes: 50, reviewBatchSize: 5,
  browserRuns: Number(process.env.SCRY_PERF_BROWSER_RUNS ?? 12),
  viewport: { width: 1440, height: 900 }, cpuThrottle: 4, networkLatencyMS: 20,
  downloadBytesPerSecond: 500_000, uploadBytesPerSecond: 500_000, frameWindowMS: 650,
};
assert.ok(Number.isInteger(config.browserRuns) && config.browserRuns > 0);
const routes = {
  "/": { ssr: /<title>Remember everything · scry<\/title>/ },
  "/study": { ssr: /data-judged data-review/ },
  "/settings": { ssr: /<title>Settings · scry<\/title>/ },
};
const batchPath = "/api/v1/study/batch?limit=10";
const writePath = "/api/v1/study/reviews/batch";
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "scry-perf-"));
const env = { ...process.env, SCRY_PERF_DIR: tmp };
const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
let server, exited, browser;

const measure = values => {
  const sorted = [...values].sort((a, b) => a - b);
  assert.ok(sorted.length && sorted.every(Number.isFinite));
  const p = q => Number(sorted[Math.ceil(sorted.length * q) - 1].toFixed(3));
  return { n: sorted.length, p50: p(0.5), p95: p(0.95), p99: p(0.99), samples: values };
};

function request(base, route, { headers = {}, body } = {}) {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const req = http.request(base + route, {
      method: body ? "POST" : "GET", headers: {
        ...headers,
        ...(body ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } : {}),
      }, agent,
    }, res => {
      const ttfb = performance.now() - start;
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => resolve({
        ttfb, duration: performance.now() - start,
        status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks),
      }));
    });
    req.on("error", reject);
    req.setTimeout(8000, () => req.destroy(new Error(`Timed out: ${route}`)));
    req.end(body);
  });
}

function decoded(res) {
  switch (res.headers["content-encoding"]) {
    case "gzip": return gunzipSync(res.body);
    case "br": return brotliDecompressSync(res.body);
    default: return res.body;
  }
}

async function timed(base, route, n, warmup, sample) {
  const samples = [];
  for (let i = 0; i < warmup + n; i++) {
    const { headers, body, check, field } = await sample(i);
    const res = await request(base, route, { headers, body });
    assert.equal(res.status, 200, `${route}: ${decoded(res).toString().slice(0, 400)}`);
    check(decoded(res));
    if (i >= warmup) samples.push(res[field]);
  }
  return measure(samples);
}

function installBrowserObservers({ frameWindowMS }) {
  const perf = window.benchPerf = { lcp: [], events: [], firstInput: [] };
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) perf.lcp.push({ ms: e.startTime, element: e.element?.tagName });
  }).observe({ type: "largest-contentful-paint", buffered: true });
  const input = list => list.getEntries().map(e => ({
    name: e.name, interaction: e.interactionId, ms: e.duration,
    start: e.startTime,
  }));
  new PerformanceObserver(list => perf.events.push(...input(list)))
    .observe({ type: "event", buffered: true, durationThreshold: 16 });
  new PerformanceObserver(list => perf.firstInput.push(...input(list)))
    .observe({ type: "first-input", buffered: true });
  document.addEventListener("pointerdown", e => {
    if (!e.target.closest("[data-check]")) return;
    perf.submitStart = e.timeStamp;
    const gaps = perf.frameGaps = [];
    const start = performance.now();
    let last;
    function frame(ts) {
      if (last !== undefined) gaps.push(ts - last);
      last = ts;
      if (ts - start < frameWindowMS) requestAnimationFrame(frame);
      else perf.framesDone = true;
    }
    requestAnimationFrame(frame);
  }, { capture: true });
}

async function browserPage(state, route) {
  const context = await browser.newContext({
    viewport: config.viewport, colorScheme: "light", deviceScaleFactor: 1, serviceWorkers: "block",
  });
  const page = await context.newPage();
  try {
    if (route !== "/") await context.addCookies([{ name: "scry_session", value: state.Cookie, url: state.URL }]);
    await context.addInitScript(installBrowserObservers, { frameWindowMS: config.frameWindowMS });
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: config.cpuThrottle });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: config.networkLatencyMS, downloadThroughput: config.downloadBytesPerSecond,
      uploadThroughput: config.uploadBytesPerSecond, connectionType: "wifi",
    });
    await page.bringToFront();
    const response = await page.goto(state.URL + route, { waitUntil: "load" });
    assert.equal(response.status(), 200);
    assert.equal(new URL(page.url()).pathname, route);
    await page.evaluate(() => document.fonts.ready);
    return { page, context };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function browserAssets(page, base) {
  return page.evaluate(base => [
    ...performance.getEntriesByType("navigation"),
    ...performance.getEntriesByType("resource"),
  ].filter(e => new URL(e.name).origin === base).map(e => {
    const url = new URL(e.name);
    const type = e.entryType === "navigation" ? "html" :
      url.pathname.endsWith(".css") ? "css" : url.pathname.endsWith(".js") ? "js" :
        url.pathname.endsWith(".woff2") ? "font" : "other";
    return { url: url.pathname + url.search, type, transferred: e.transferSize, body: e.encodedBodySize };
  }), base);
}

async function inspectTransfer(base, resources, cookie) {
  const result = {};
  for (const asset of resources) {
    if (result[asset.url]) continue;
    const variants = {};
    let original;
    for (const encoding of ["identity", "gzip", "br"]) {
      const headers = { ...(asset.url === "/" ? {} : cookie), "Accept-Encoding": encoding, "Sec-Fetch-Site": "same-origin" };
      const res = await request(base, asset.url, { headers });
      assert.equal(res.status, 200, asset.url);
      const body = decoded(res);
      if (original && asset.type !== "html") assert.deepEqual(body, original, asset.url);
      original ??= body;
      const conditional = res.headers.etag
        ? (await request(base, asset.url, { headers: { ...headers, "If-None-Match": res.headers.etag } })).status
        : null;
      variants[encoding] = {
        encoding: res.headers["content-encoding"] ?? "identity", bytes: res.body.length,
        cacheControl: res.headers["cache-control"] ?? null, etag: res.headers.etag ?? null,
        vary: res.headers.vary ?? null, conditional,
      };
    }
    result[asset.url] = { type: asset.type, variants };
  }
  return result;
}

async function browserStudy(state) {
  const samples = [];
  let assets;
  for (let i = 0; i < config.browserRuns; i++) {
    const { page, context } = await browserPage(state, "/study");
    try {
      await page.locator("[data-judged][data-review]").waitFor();
      await page.waitForFunction(() => window.benchPerf.lcp.length > 0 && document.visibilityState === "visible");
      await page.waitForTimeout(100);
      assets ??= await browserAssets(page, state.URL);
      const lcp = await page.evaluate(() => window.benchPerf.lcp.at(-1));
      await page.locator("[data-next]").click();
      const answer = page.locator("[data-answer-input]");
      await answer.fill("The magnitude depends on the change in the input and the sensitivity of the response.");
      // Let the previous card's transition and answer-field resize settle.
      await page.waitForTimeout(300);
      await page.locator("[data-check]").click();
      await page.locator("[data-judged][data-review]").waitFor();
      await page.waitForFunction(() => window.benchPerf.framesDone);
      const sample = await page.evaluate(() => {
        const { frameGaps, events, submitStart } = window.benchPerf;
        if (!Number.isFinite(submitStart)) throw new Error("Missing answer submit pointerdown");
        const submit = events.filter(e => e.start >= submitStart - 1 && e.interaction);
        return { frameGaps, submit, firstInput: window.benchPerf.firstInput };
      });
      // Below Chrome's 16 ms reporting threshold, duration is interval-censored.
      samples.push({ lcp, ...sample, inpMS: sample.submit.length ? Math.max(...sample.submit.map(e => e.ms)) : null });
      console.log(`Chrome ${i + 1}/${config.browserRuns}  Review LCP ${lcp.ms.toFixed(0)} ms  submit INP ${samples.at(-1).inpMS ?? "<16"} ms`);
      if (i === config.browserRuns - 1) {
        // This Review came from an in-place swap. Its keyboard disclosure
        // must regain the same ARIA behavior as the initial server page.
        const shortcut = page.locator("[data-shortcuts] > summary");
        assert.equal(await shortcut.isVisible(), false);
        await page.locator("[data-review-more] > summary").press("Enter");
        await shortcut.press("Enter");
        await page.locator('[data-shortcuts][open] > summary[aria-expanded="true"]').waitFor();
        await shortcut.press("Escape");
        await page.locator('[data-shortcuts]:not([open]) > summary[aria-expanded="false"]').waitFor();
        console.log("Review keyboard disclosure passed after an in-place swap");
      }
    } finally {
      await context.close();
    }
  }
  const frames = samples.flatMap(s => s.frameGaps);
  assert.ok(frames.length > 0);
  assert.ok(samples.some(s => s.inpMS !== null), "Chrome captured no answer-submit interactions");
  return { assets, metrics: {
    lcpMS: measure(samples.map(s => s.lcp.ms)),
    submitINPUpperBoundMS: measure(samples.map(s => s.inpMS ?? 16)),
    submitINPCensored: samples.filter(s => s.inpMS === null).length,
    frameIntervalMS: measure(frames), framesOver25MS: frames.filter(ms => ms > 25).length,
    framesOver25Percent: 100 * frames.filter(ms => ms > 25).length / frames.length, samples,
  } };
}

async function waitForFixture() {
  let state;
  for (let i = 0; i < 300; i++) {
    try {
      state = JSON.parse(await fs.readFile(path.join(tmp, "server.json"), "utf8"));
      break;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      assert.equal(server.exitCode, null, "benchmark server exited during setup");
      await sleep(50);
    }
  }
  assert.ok(state, "benchmark fixture timed out");
  return state;
}

try {
  const go = (...args) => execFileSync("go", args, { cwd: root, env, stdio: "inherit" });
  go("test", "-c", "-o", path.join(tmp, "web.test"), "./internal/web");
  go("test", "-c", "-o", path.join(tmp, "store.test"), "./internal/store");
  server = spawn(path.join(tmp, "web.test"), ["-test.run=^TestPerfBenchmarkServer$", "-test.timeout=15m"], {
    cwd: path.join(root, "internal/web"), env, stdio: ["pipe", "inherit", "inherit"],
  });
  exited = once(server, "exit");
  const state = await waitForFixture();
  execFileSync(path.join(tmp, "store.test"), ["-test.run=^TestPerfExplainFixture$"], { cwd: root, env, stdio: "inherit" });
  const plans = JSON.parse(await fs.readFile(path.join(tmp, "plans.json"), "utf8"));
  const cookie = { Cookie: `scry_session=${state.Cookie}` };
  const auth = { Authorization: `Bearer ${state.Token}` };
  const ssr = {};
  for (const [route, { ssr: expected }] of Object.entries(routes)) {
    ssr[route] = await timed(state.URL, route, config.reads, config.warmup, async () => ({
      headers: { ...(route === "/" ? {} : cookie), "Accept-Encoding": "gzip", "Sec-Fetch-Site": "same-origin" },
      field: "ttfb", check: raw => assert.match(raw.toString(), expected),
    }));
    console.log(`${route} TTFB  p50 ${ssr[route].p50} ms  p95 ${ssr[route].p95} ms`);
  }
  const batchGET = await timed(state.URL, batchPath, config.reads, config.warmup, async () => ({
    headers: auth, field: "duration", check: raw => {
      const data = JSON.parse(raw);
      assert.equal(data.batch_size, 10);
      assert.ok(data.total_due > 200);
    },
  }));
  // Commit distinct cards per request. Fetch IDs outside the timed interval;
  // the timed request includes idempotency receipts and durable writes.
  const batchPOST = await timed(state.URL, writePath, config.writes, config.writeWarmup, async i => {
    const res = await request(state.URL, "/api/v1/study/batch?limit=5", { headers: auth });
    assert.equal(res.status, 200);
    const cards = JSON.parse(res.body).cards;
    assert.equal(cards.length, config.reviewBatchSize);
    return {
      headers: auth, field: "duration",
      body: JSON.stringify(cards.map((card, j) => ({
        card_id: card.id, rating: "correct", idempotency_key: `perf-${i}-${j}`,
      }))),
      check: raw => assert.equal(JSON.parse(raw).reviews.length, config.reviewBatchSize),
    };
  });
  console.log(`Batch GET p50/p95/p99  ${batchGET.p50} / ${batchGET.p95} / ${batchGET.p99} ms  ·  POST p95 ${batchPOST.p95} ms`);
  // Recreate the fixture after the write workload so Chrome gets the same
  // intact queue each run. Its navigation and interactions can mutate it.
  server.stdin.end();
  assert.equal((await exited)[0], 0);
  await fs.unlink(path.join(tmp, "server.json"));
  server = spawn(path.join(tmp, "web.test"), ["-test.run=^TestPerfBenchmarkServer$", "-test.timeout=15m"], {
    cwd: path.join(root, "internal/web"), env, stdio: ["pipe", "inherit", "inherit"],
  });
  exited = once(server, "exit");
  assert.ok(process.env.DISPLAY, "set DISPLAY=:0 for headed Chrome");
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", headless: false,
    args: ["--no-sandbox", "--window-size=1480,1000"],
  });
  const chromeState = await waitForFixture();
  assert.notEqual(chromeState.DB, state.DB, "Chrome requires a fresh fixture");
  const browserResult = await browserStudy(chromeState);
  const transfers = { "/study": browserResult.assets };
  for (const route of ["/", "/settings"]) {
    const { page, context } = await browserPage(chromeState, route);
    try {
      transfers[route] = await browserAssets(page, chromeState.URL);
    } finally {
      await context.close();
    }
  }
  const assetHeaders = await inspectTransfer(chromeState.URL, Object.values(transfers).flat(), {
    Cookie: `scry_session=${chromeState.Cookie}`,
  });
  const report = {
    revision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    dirty: Boolean(execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim()),
    machine: { os: os.release(), cpu: os.cpus()[0].model, chrome: browser.version(), node: process.version,
      go: execFileSync("go", ["version"], { cwd: root, encoding: "utf8" }).trim(), display: process.env.DISPLAY },
    fixture, config, ssr, batchGET, batchPOST, plans, transfers, assetHeaders, browser: browserResult.metrics,
  };
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, JSON.stringify(report, null, 2) + "\n");
  console.log(`Saved ${output}`);
} finally {
  await browser?.close();
  agent.destroy();
  server?.stdin.end();
  if (exited) await exited;
  await fs.rm(tmp, { recursive: true, force: true });
}

#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const [beforeFiles, afterFiles, output = process.env.EVOKE_OUT ?? "."] = process.argv.slice(2);
assert.ok(beforeFiles && afterFiles,
  "Usage: node scripts/compare-perf.mjs before.json[,before2.json] after.json[,after2.json] [output-directory]");

const read = files => Promise.all(files.split(",").map(async file => JSON.parse(await fs.readFile(file, "utf8"))));
const [before, after] = await Promise.all([read(beforeFiles), read(afterFiles)]);
const base = before[0], candidate = after[0];
assert.equal(before.length, after.length, "use the same number of runs for each revision");
for (const [runs, revision] of [[before, base.revision], [after, candidate.revision]]) {
  for (const run of runs) {
    assert.equal(run.revision, revision, "compare runs from the same commit");
    assert.deepEqual(run.config, base.config);
    assert.deepEqual(run.fixture, base.fixture);
    assert.deepEqual(run.machine, base.machine);
  }
}

function percentile(samples, q) {
  const values = [...samples].sort((a, b) => a - b);
  return values[Math.ceil(q * values.length) - 1];
}

const fmt = (n, digits) => n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const comparison = [];
function row(metric, unit, getValues, q = 0.5, digits = 3) {
  const value = runs => percentile(runs.flatMap(getValues), q);
  comparison.push({ metric, unit, before: value(before), after: value(after), digits });
}

const routes = Object.keys(base.ssr);
for (const route of routes) {
  for (const q of [0.50, 0.95]) {
    const label = route === "/study" ? "/study Review" : route;
    row(`\`${label}\` TTFB p${q * 100}`, "ms", r => r.ssr[route].samples, q);
  }
}
for (const q of [0.5, 0.95, 0.99]) {
  row(`Batch GET p${q * 100}`, "ms", r => r.batchGET.samples, q);
}
row("Review batch POST p95", "ms", r => r.batchPOST.samples, 0.95);

for (const route of routes) {
  row(`\`${route}\` cold Chrome transfer`, "B",
    r => [r.transfers[route].reduce((sum, entry) => sum + entry.transferred, 0)], 0.5, 0);
}
for (const q of [0.50, 0.95]) {
  row(`Study cold LCP p${q * 100}`, "ms", r => r.browser.lcpMS.samples, q, 1);
  row(`Study Check INP p${q * 100}`, "ms", r => r.browser.submitINPUpperBoundMS.samples, q, 1);
}
row("Study frame interval p95", "ms", r => r.browser.frameIntervalMS.samples, 0.95, 1);
const frameRate = runs => {
  const frames = runs.flatMap(r => r.browser.frameIntervalMS.samples);
  return 100 * frames.filter(ms => ms > 25).length / frames.length;
};
comparison.push({ metric: "Study frame gaps over 25 ms", unit: "%", before: frameRate(before), after: frameRate(after), digits: 1 });

const perfTable = comparison.map(r => {
  const delta = 100 * (r.after - r.before) / r.before;
  const change = !r.before ? "—" : (delta > 0 ? "+" : "") + fmt(delta, 1) + "%";
  return `| ${r.metric} | ${fmt(r.before, r.digits)} ${r.unit} | ${fmt(r.after, r.digits)} ${r.unit} | ${change} |`;
}).join("\n");

const scanTarget = /^SCAN (\S+)/;
const derived = new Set(["CONSTANT", "json_each", "candidates", "eligible", "page", "review_page", "new_page", "unseen", "admitted"]);
function planStats(plan) {
  if (!plan) return null;
  const scans = plan.map(s => scanTarget.exec(s)?.[1]).filter(x => x && !derived.has(x) && !x.startsWith("("));
  const sorts = plan.filter(s => s.includes("USE TEMP B-TREE"));
  return { scans, sorts };
}

const planRows = Object.entries(candidate.plans).map(([name, plan]) => {
  const a = planStats(base.plans[name]), b = planStats(plan);
  assert.deepEqual(b.scans, [], `unexpected table scan in ${name}`);
  const used = [...new Set(plan.join("\n").match(/\b(?:items|reviews|session_items)_study_\w+/g) ?? [])];
  return `| ${name} | ${a?.scans.length ?? "—"} → ${b.scans.length} | ${a?.sorts.length ?? "—"} → ${b.sorts.length} | ${used.map(s => "\`" + s + "\`").join(", ") || "Primary or existing index"} |`;
}).join("\n");

function resource(run, name) {
  const match = Object.keys(run.assetHeaders).find(url => url.split("?")[0] === name);
  return run.assetHeaders[match];
}

function encodedLabel(variant) {
  return `${fmt(variant.bytes, 0)} ${variant.encoding}`;
}

const resources = [
  ...routes, "/static/app.css", "/static/app.js", "/static/feedback.js", "/static/reminders.js",
  "/static/fonts/Geist-Variable.woff2", "/static/fonts/GeistMono-Variable.woff2",
];
const assetRows = resources.map(name => {
  const { variants: a } = resource(base, name), { variants: b } = resource(candidate, name);
  return `| \`${name}\` | ${encodedLabel(a.gzip)} → ${encodedLabel(b.gzip)} | ${encodedLabel(a.br)} → ${encodedLabel(b.br)} | ${b.identity.cacheControl} | ${b.identity.conditional ?? "—"} |`;
}).join("\n");

function bytesByType(run, route, type) {
  return run.transfers[route].filter(entry => entry.type === type).reduce((sum, entry) => sum + entry.body, 0);
}
const byteRows = routes.map(route => {
  const columns = ["html", "css", "js", "font", "other"].map(type => {
    const body = runs => percentile(runs.map(run => bytesByType(run, route, type)), 0.5);
    return `${fmt(body(before), 0)} → ${fmt(body(after), 0)}`;
  });
  return `| \`${route}\` | ${columns.join(" | ")} |`;
}).join("\n");

const { config, fixture, machine } = base;
const totals = list => list.reduce((sum, n) => sum + n, 0);
const runStats = runs => ({
  reads: totals(runs.map(r => r.batchGET.n)), writes: totals(runs.map(r => r.batchPOST.n)),
  browser: totals(runs.map(r => r.browser.lcpMS.n)),
  censored: totals(runs.map(r => r.browser.submitINPCensored)),
});
const samples = runStats(before);
const report = `# Scry S4 performance benchmark

Before \`${base.revision.slice(0, 7)}\` (master application behavior with benchmark instrumentation) and after \`${candidate.revision.slice(0, 7)}\`. The two revisions ran serially on the same host. Each reopened a disposable WAL SQLite database with ${fixture.cards} cards, ${fixture.decks} decks and ${fixture.historicReviews.toLocaleString("en-US")} historic reviews. The database used \`synchronous=FULL\` and the app used local test adapters.

## Before and after

| Metric | Before | After | Change |
| --- | ---: | ---: | ---: |
${perfTable}

## SQLite plans

| Query | Base table scans | Temporary sorts | Study indexes in after plan |
| --- | ---: | ---: | --- |
${planRows}

SQLite still sorts the bounded result of combining the two batch pages. The general-purpose \`DueItems\` helper has a legacy order and is exercised by tests only. Browser due queries and review lookups use indexed order. Raw plans are in the JSON report.

## Asset responses

Cold Chrome measured the following **encoded body bytes** by resource type. The transfer row above includes Chrome's Resource Timing header estimate for each fetched response.

| Route | HTML bytes | CSS bytes | JS bytes | Font bytes | Other bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
${byteRows}

Direct requests below offered one encoding at a time. Values show response body bytes and the encoding actually sent. Versioned CSS, JS and fonts use one-year immutable caching, and static validators are strong and representation-specific. HTML stays private and \`no-store\`; dynamic HTML uses gzip when eligible. Static textual assets negotiate gzip and Brotli with \`Vary: Accept-Encoding\`.

| URL | gzip offered, before → after | br offered, before → after | After Cache-Control | After conditional GET |
| --- | --- | --- | --- | ---: |
${assetRows}

## Measurement protocol

- ${samples.reads} measured warm keep-alive reads per endpoint and ${samples.writes} durable POSTs per revision. Each POST scored ${config.reviewBatchSize} distinct cards and wrote idempotency receipts. HTTP pages record TTFB with gzip offered. JSON endpoints record request-to-body completion.
- ${samples.browser} cold Study Review navigations per revision in headed Chrome ${machine.chrome} on \`DISPLAY=${machine.display}\` at ${config.viewport.width}×${config.viewport.height}. Chrome used ${config.cpuThrottle}× CPU slowdown, ${config.networkLatencyMS} ms simulated latency and ${(config.downloadBytesPerSecond * 8 / 1e6).toFixed(0)} Mbps throughput. The browser followed Next, typed a fixed answer and clicked Check after the prior transition settled.
- LCP comes from Chromium's Largest Contentful Paint entries. Check INP is the longest duration of the native Event Timing entries in the measured click interaction. Values below the 16 ms reporting threshold are counted as 16 ms upper bounds (${runStats(before).censored} before and ${runStats(after).censored} after). Frame gaps are consecutive \`requestAnimationFrame\` intervals from a ${config.frameWindowMS} ms post-click window. These are local lab samples.
- Percentiles use nearest rank over the pooled samples. ${machine.go}, Node ${machine.node}, ${machine.cpu}.
`;

await fs.mkdir(output, { recursive: true });
await Promise.all([
  fs.writeFile(path.join(output, "perf-report.md"), report),
  fs.writeFile(path.join(output, "perf-before-after.json"), JSON.stringify({ before, after, comparison }, null, 2) + "\n"),
]);
console.log(perfTable);

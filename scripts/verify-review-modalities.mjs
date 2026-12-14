#!/usr/bin/env node
// Run against the local binary with DISPLAY=:0 and DBUS_SESSION_BUS_ADDRESS=/dev/null.
// Usage: node scripts/verify-review-modalities.mjs /path/to/scry "$EVOKE_OUT"
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright-core";

const binary = path.resolve(process.argv[2] || "bin/scry");
const output = process.argv[3] || process.env.EVOKE_OUT;
assert.ok(output, "Specify an evidence directory");
const out = path.resolve(output);
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "scry-review-"));
const dbPath = path.join(tmp, "scry.sqlite");
const listener = net.createServer();
await new Promise(resolve => listener.listen(0, "127.0.0.1", resolve));
const port = listener.address().port;
await new Promise((resolve, reject) => listener.close(err => err ? reject(err) : resolve()));
const base = "http://127.0.0.1:" + port;
const serverLog = await fs.open(path.join(tmp, "server.log"), "w");
const server = spawn(binary, [], {
  env: {
    PATH: process.env.PATH, PORT: String(port), SCRY_DB: dbPath,
    SCRY_MODE: "test", SCRY_TEST_JUDGMENTS: "close,right,missed,right,missed",
  },
  stdio: ["ignore", serverLog.fd, serverLog.fd],
});
const exited = new Promise(resolve => server.once("close", resolve));
const frames = new Map();
const code = 'for _, name := range names {\n\tfmt.Println(name) // each name in order\n}\n';
const questions = {
  code: "How do you iterate over values in a Go slice?",
  math: "How do you compute the mean squared error?",
  cloze: "A closure captures variables from its […], then uses them when it runs.",
  prose: "What does buffering change about a Go channel?",
  parent: "When does ranging over a channel stop?",
  bridge: "What does closing a Go channel signal to its receivers?",
};

async function prepare(page, name) {
  await page.goto(base + "/signup");
  await page.locator("#email").fill(name + "@example.test");
  await page.locator("#password").fill(randomBytes(24).toString("hex"));
  await Promise.all([
    page.waitForURL("**/study"), page.locator("main button.btn-accent").click(),
  ]);
  await page.goto(base + "/settings");
  await page.locator("input[name=name]").fill("Review fixtures");
  await page.getByRole("button", { name: "Create token" }).click();
  const token = (await page.locator(".token-value").textContent()).trim();
  const api = async (route, body) => {
    const response = await fetch(base + "/api/v1/" + route, {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 201, route);
    return response.json();
  };
  const flow = await api("ideas", {
    title: "Control flow", summary: "Loops and control flow in Go.",
    ideaResources: [{
      kind: "explainer", title: "Go range notes",
      body: "Range over a slice visits indices in ascending order. The second value is a copy of the element.",
    }],
  });
  const ideas = {
    math: "Model evaluation", cloze: "Function scope", prose: "Concurrency", code: "Go slices",
  };
  await api("ideas", {
    title: ideas.code, summary: "Iteration and indexing.", linkIdeas: [flow.idea.id],
    ideaResources: [{
      kind: "explainer", title: "Slice iteration",
      body: "A slice is a view into an underlying array.",
    }],
  });
  const channels = await api("ideas", {
    title: "Channel lifecycle",
    ideaResources: [{
      kind: "explainer", title: "Closing a channel",
      body: "A closed channel still yields its buffered values. Once those are drained, a receive reports that the channel is closed.",
    }],
  });
  const cards = await api("items", { items: [
    { idea: ideas.code, question: questions.code, answer: "```go\n" + code + "```" },
    { idea: ideas.math, question: questions.math, answer: String.raw`Average the squared residuals: $\frac{1}{n}\sum_{i=1}^{n}(y_i-\hat{y}_i)^2$.` },
    { idea: ideas.cloze, question: questions.cloze, answer: "lexical scope" },
    { idea: ideas.prose, question: questions.prose, answer: "A send can complete without a waiting receiver while there is room in the buffer." },
    { idea: channels.idea.title, question: questions.bridge, answer: "Closing signals that no more values will be sent.", sourceMaterialId: channels.resources[0].id },
    { idea: channels.idea.title, question: questions.parent, answer: "After the channel closes and buffered values have been received." },
  ] });
  // Seed the durable edge in the disposable DB. The UI then reads and
  // reviews the real held parent and bridge through its normal routes.
  const db = new DatabaseSync(dbPath);
  try {
    const [bridge, parent] = cards.ids.slice(-2);
    // Exercise scheduled reviews across all five topics. Fresh cards would
    // start with the first lesson and be limited to the active topics.
    const due = db.prepare(`UPDATE items SET reps=1, stability=3, difficulty=5,
      last_review=unixepoch()-4*86400, due_at=unixepoch()-3600 WHERE id=?`);
    for (const id of cards.ids) assert.equal(due.run(id).changes, 1);
    db.prepare(`INSERT INTO item_bridges (user_id,parent_item_id,bridge_item_id,accept_key,position,created_at)
      SELECT user_id, ?, id, 'review-proof', 1, created_at FROM items WHERE id = ?`).run(parent, bridge);
  } finally {
    db.close();
  }
}

async function shot(page, key, filename) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => !document.documentElement.hasAttribute("data-vt"));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const target = filename ? path.join(out, filename) : path.join(tmp, key + ".png");
  await page.screenshot({ path: target, animations: "disabled" });
  frames.set(key, target);
}

async function run(browser, phone, theme) {
  const name = (phone ? "phone" : "desktop") + "-" + theme;
  const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const context = await browser.newContext({
    viewport, isMobile: phone, hasTouch: phone, colorScheme: theme,
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const problems = [];
  context.on("response", res => {
    if (res.status() >= 400) problems.push("HTTP " + res.status() + " " + new URL(res.url()).pathname);
  });
  context.on("page", page => page.on("pageerror", err => problems.push("Page " + page.url() + ": " + err.message)));
  context.on("console", msg => {
    if (msg.type() === "error") problems.push("Console: " + msg.text());
  });
  await context.addInitScript(() => {
    window.reviewCSP = [];
    document.addEventListener("securitypolicyviolation", event => window.reviewCSP.push(event.violatedDirective));
  });
  const page = await context.newPage();
  const tap = locator => phone ? locator.tap() : locator.click();
  const q = selector => page.locator(selector);
  const checkFrame = async step => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute("data-vt"));
    await page.evaluate(() => document.fonts.ready);
    const facts = await page.evaluate(() => ({
      overflow: Math.max(document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - document.body.clientWidth),
      color: getComputedStyle(document.body).backgroundColor,
      csp: window.reviewCSP,
    }));
    assert.equal(facts.overflow, 0, name + " " + step + " overflow");
    assert.equal(facts.color, theme === "dark" ? "rgb(14, 17, 21)" : "rgb(236, 231, 219)");
    assert.deepEqual(facts.csp, [], name + " " + step + " CSP");
  };
  try {
    await prepare(page, name);
    await page.goto(base + "/study");
    const seen = new Set();
    while (seen.size < 5) {
      // A prefetched prompt can paint before the previous review commits.
      await q("[data-session]:not([data-unconfirmed-card]) #prompt").waitFor();
      const prompt = await q("#prompt").innerText();
      const key = Object.keys(questions).find(key => questions[key] === prompt);
      assert.ok(key && key !== "parent" && !seen.has(key), "Unexpected prompt: " + prompt);
      seen.add(key);
      assert.equal(await q("[data-related-bridges]").count(), 0);
      await checkFrame(key + " waiting");
      if (key === "cloze") {
        assert.equal(await q(".recall-blank").count(), 1);
        assert.ok(!(await page.content()).includes("lexical scope"));
        if (name === "phone-light") await shot(page, "mask", "review-cloze-mobile.png");
        if (phone) await tap(q("[data-reveal]"));
        else await q("[data-answer-input]").press("Space");
      } else {
        const answer = {
          code: "Use range to get each index.", math: "Average the squared prediction errors.",
          prose: "A buffered send can complete before a receiver is ready.",
          bridge: "The receiver should wait for another value.",
        }[key];
        await q("[data-answer-input]").fill(answer);
        if (phone) await tap(q("[data-check]"));
        else await q("[data-answer-input]").press("Enter");
      }
      await q("[data-review]").waitFor();
      await checkFrame(key + " reviewed");
      assert.equal(await q("[data-review-more]").getAttribute("open"), null);
      assert.equal(await q("[data-submitted]").isVisible(), false);
      await tap(q("[data-review-more] > summary"));
      await checkFrame(key + " expanded");

      if (key === "code") {
        assert.equal(await q("[data-core-answer] .recall-code-body").textContent(), code);
        assert.ok(await q(".syntax-keyword").count() > 0);
        assert.ok(await q(".syntax-comment").count() > 0);
        if (name === "desktop-light") await shot(page, "code", "review-code-desktop.png");
        await tap(q("[data-core-answer] [data-copy-code]"));
        await q("[data-core-answer] [data-copy-code].is-copied").waitFor();
        assert.equal(await q("[data-core-answer] [data-copy-code]").innerText(), "Copied");
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code);
        if (name === "desktop-light") await shot(page, "copy");
      } else if (key === "math") {
        assert.equal(await q("[data-core-answer] math mfrac").count(), 1);
        assert.ok(await q("[data-core-answer] math msubsup").count() > 0);
        assert.ok(!(await q("[data-core-answer]").innerText()).includes("\\frac"));
        if (name === "desktop-light") await shot(page, "math");
      } else if (key === "cloze") {
        await q("[data-cloze-revealed]").waitFor();
        assert.equal(await q("[data-core-answer]").innerText(), "lexical scope");
        assert.equal(await q("[data-submitted]").innerText(), "No answer given.");
        if (name === "phone-light") await shot(page, "reveal");
      } else if (key === "prose") {
        assert.equal(await q("[data-related-bridges]").count(), 0);
        if (name === "desktop-light") await shot(page, "prose");
      }
      if (key === "bridge" || key === "code") {
        const drawer = q("[data-related-bridges]");
        assert.equal(await drawer.getAttribute("open"), null);
        const summary = drawer.locator("summary");
        await tap(summary);
        await checkFrame(key + " connections");
        const content = await drawer.innerText();
        assert.equal(await drawer.locator(".recall-relation").count(), 0, "the heading already names the relation");
        if (key === "bridge") {
          assert.match(content, /Builds on this.*When does ranging/s);
          assert.equal(await drawer.getByRole("link", { name: /Inspect Channel lifecycle, Builds on this/ }).count(), 1);
          assert.doesNotMatch(content, /Derived from|A closed channel still yields/);
        } else {
          assert.match(content, /Related concepts.*Control flow.*Loops and control flow in Go/s);
          assert.doesNotMatch(content, /Builds on|Prerequisite/);
          assert.equal(await drawer.getByRole("link", { name: /Inspect Control flow, Related/ }).count(), 1);
        }
        if (key === "bridge" && name === "desktop-dark") {
          await page.evaluate(() => window.scrollTo(0, 0));
          await shot(page, "bridges", "review-bridges-dark.png");
        }
        if (key === "bridge" && name === "phone-dark") await shot(page, "phone-bridges");
        const opened = context.waitForEvent("page");
        await tap(drawer.getByRole("link", { name: /Inspect/ }).first());
        const popup = await opened;
        await popup.waitForLoadState();
        await popup.evaluate(() => document.fonts.ready);
        await popup.waitForTimeout(300);
        assert.ok(popup.url().startsWith(base + "/library/"));
        await popup.close();
        assert.equal(await q("[data-review]").count(), 1, "inspection keeps the review open");
        if (key === "bridge") {
          const materials = q("[data-review-materials]");
          await tap(materials.locator(":scope > summary"));
          assert.equal(await drawer.getAttribute("open"), null, "help sections are exclusive");
          const note = materials.locator("details[name='review-source-note']").filter({ hasText: "Closing a channel" });
          await tap(note.locator("summary"));
          assert.match(await note.innerText(), /A closed channel still yields/);
          await checkFrame("bridge reading");
        } else {
          await tap(summary);
        }
      }
      await tap(q("[data-next]"));
      await q("[data-review]").waitFor({ state: "detached" });
    }
    await q("[data-session-done]").waitFor();
    assert.deepEqual(problems, [], name + " errors");
    console.log(`${name}: five modalities, 0px overflow, 0 console/page/HTTP/CSP errors`);
  } finally {
    await context.close();
  }
}

let browser;
try {
  assert.ok(process.env.DISPLAY, "A headed Chrome display is required");
  await fs.mkdir(out, { recursive: true });
  for (let i = 0; ; i++) {
    const health = await fetch(base + "/healthz").then(res => res.json()).catch(() => null);
    if (health?.mode === "test") break;
    if (i >= 150 || server.exitCode !== null) throw new Error("Scry did not start");
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  browser = await chromium.launch({
    executablePath: "/usr/bin/google-chrome", headless: false, args: ["--no-sandbox"],
  });
  assert.match(browser.version(), /^151\./);
  console.log("Headed Chrome", browser.version());
  for (const phone of [false, true]) {
    for (const theme of ["light", "dark"]) await run(browser, phone, theme);
  }
  const clips = [
    ["code", 2], ["copy", 1.1], ["math", 2], ["prose", 1.5], ["bridges", 2.3],
    ["mask", 1.7], ["reveal", 1.6], ["phone-bridges", 1.5],
  ];
  const inputs = clips.flatMap(([key, seconds]) => ["-loop", "1", "-framerate", "30", "-t", String(seconds), "-i", frames.get(key)]);
  const filters = clips.map((_, i) =>
    `[${i}:v]scale=1440:900:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1440:900:(ow-iw)/2:(oh-ih)/2:color=0x171420,setsar=1,format=yuv420p[v${i}]`);
  const joins = clips.map((_, i) => `[v${i}]`).join("");
  execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...inputs,
    "-filter_complex", filters.join(";") + `;${joins}concat=n=${clips.length}:v=1:a=0[v]`,
    "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
    path.join(out, "walkthrough.mp4")], { stdio: "inherit" });
} catch (err) {
  console.error(await fs.readFile(path.join(tmp, "server.log"), "utf8").then(log => log.split("\n").slice(-12).join("\n")));
  throw err;
} finally {
  if (browser) await browser.close();
  server.kill();
  await exited;
  await serverLog.close();
  await fs.rm(tmp, { recursive: true, force: true });
}

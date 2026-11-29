#!/usr/bin/env node
// verify-ax.mjs: [AX-1] and [AX-2] on the real running path, in a real
// headed Chrome beside a real scry-cli: a learner and their agent work in
// the same library and the same study session.
//
//   make build
//   DISPLAY=:0 node scripts/verify-ax.mjs [--media ~/chief-evidence/media] [--port 18141] [--only desktop,phone]
//
// For desktop 1440x900 and phone 390x844 (touch, DPR 2) it starts its own
// Scry (bin/scry, SCRY_MODE=test, a fresh SQLite file in a new temporary
// directory, a minimal environment: no provider keys, nothing leaves the
// machine), records a video and walks this story:
//
//   1. The learner signs up and opens Settings. The API Tokens section
//      says what a token can do now ("... work in your library ...: read,
//      add, edit and remove cards, and study what is due.").
//   2. The learner types a name and presses "Create token". (The token on
//      the page is replaced by dots before the browser paints it, so it is
//      in no screenshot or video; this script keeps the real one in memory
//      and hands it to scry-cli through the environment only.)
//   3. The agent: `scry-cli items add` twice. The learner's Library shows
//      those cards.
//   4. The agent: `scry-cli due` then `scry-cli review` (verdict: almost).
//      The learner opens Study: it is on the card the CLI said is next.
//   5. The learner answers that card in the browser (verdict: correct).
//      The agent: `scry-cli items get` shows the learner's review in the
//      card's history, and `scry-cli due` has moved on.
//   6. The agent: `scry-cli items edit`. The learner's card page shows the
//      new answer.
//
// Every page is checked for the sideways scroll, console errors, page
// errors and failed requests. Exit 0 only when every check passes.

import { chromium } from "playwright-core";
import { spawn, execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => {
  if (v.startsWith("--")) a.push([v.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : "1"]);
  return a;
}, []));
const BIN = path.resolve(args.bin || path.join(here, "..", "bin", "scry"));
const CLI = path.resolve(args.cli || path.join(here, "..", "bin", "scry-cli"));
const MEDIA = path.resolve(args.media || path.join(os.homedir(), "chief-evidence", "media"));
const PORT0 = Number(args.port || 18141);
const ONLY = args.only ? args.only.split(",") : null;
const CHROME = process.env.CHROME_BIN || "/usr/bin/google-chrome";
const SENTENCE = "Programmatic access to your account. A token lets your own scripts and agents work in your library through the Scry API: read, add, edit and remove cards, and study what is due.";
const OLD_SENTENCE = "add cards to your library through the Scry API";

fs.mkdirSync(MEDIA, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "scry-ax-"));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failed = 0, passed = 0;
const check = (name, ok, detail = "") => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail && !ok ? " — " + detail : ""}`);
};

const configs = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  { name: "phone", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
].filter(c => !ONLY || ONLY.includes(c.name));

async function startScry(port, dir) {
  const env = { PATH: process.env.PATH, HOME: dir, SCRY_MODE: "test", SCRY_DB: path.join(dir, "scry.db"), PORT: String(port), SCRY_TEST_JUDGMENTS: "close,right" };
  const proc = spawn(BIN, [], { env, stdio: ["ignore", fs.openSync(path.join(dir, "server.log"), "w"), fs.openSync(path.join(dir, "server.log"), "a")] });
  for (let i = 0; i < 240; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (r.ok) return proc;
    } catch { /* not up yet */ }
    await sleep(250);
  }
  proc.kill();
  throw new Error("scry did not start");
}

// cli runs scry-cli --json with the token in its environment only.
function cli(base, token, ...argv) {
  const r = spawnSync(CLI, ["--json", ...argv], { env: { PATH: process.env.PATH, SCRY_URL: base, SCRY_API_TOKEN: token }, encoding: "utf8" });
  let json = null;
  try { json = JSON.parse(r.status === 0 ? r.stdout : r.stderr); } catch { /* reported by the caller */ }
  return { code: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

async function run(c, port) {
  const dir = fs.mkdtempSync(path.join(tmp, c.name + "-"));
  const base = `http://127.0.0.1:${port}`;
  const server = await startScry(port, dir);
  const browser = await chromium.launch({ headless: false, executablePath: CHROME, args: [`--window-size=${c.viewport.width + 20},${c.viewport.height + 160}`, "--window-position=0,0"] });
  const problems = [];
  let token = "";
  try {
    const ctx = await browser.newContext({ viewport: c.viewport, deviceScaleFactor: c.deviceScaleFactor, isMobile: !!c.isMobile, hasTouch: !!c.hasTouch,
      recordVideo: { dir, size: c.viewport } });
    const page = await ctx.newPage();
    page.on("console", m => { if (m.type() === "error") problems.push("console: " + m.text()); });
    page.on("pageerror", e => problems.push("pageerror: " + e.message));
    // A request the browser itself cancels by navigating away (the favicon,
    // mid-load) is not a failure of the page.
    page.on("requestfailed", r => { if (r.failure()?.errorText !== "net::ERR_ABORTED") problems.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`); });
    page.on("response", r => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
    // The token never reaches the screen: the page gets dots in its place.
    await page.route("**/settings/tokens", async route => {
      const resp = await route.fetch();
      let body = await resp.text();
      const m = body.match(/scry_[A-Za-z0-9_-]{20,}/);
      if (m) {
        token = m[0];
        body = body.split(token).join("scry_" + "•".repeat(24));
      }
      await route.fulfill({ response: resp, body });
    });
    const shot = async name => page.screenshot({ path: path.join(MEDIA, `ax-${c.name}-${name}.png`) });
    const noSideways = async where => check(`${c.name}: ${where} does not scroll sideways`,
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    const tag = `${c.name}:`;

    // 1. Sign up; Settings says what a token can do.
    await page.goto(base + "/signup");
    await page.fill("#email", `learner-${c.name}@example.com`);
    await page.fill("#password", "correct horse battery");
    await Promise.all([page.waitForURL("**/shelf"), page.click("button.btn-accent")]);
    await page.goto(base + "/settings#api-tokens");
    const text = await page.locator("#api-tokens").innerText();
    check(`${tag} Settings says a token can read, add, edit, remove and study`, text.includes(SENTENCE), text.slice(0, 300));
    check(`${tag} the old "add cards" sentence is gone`, !text.includes(OLD_SENTENCE));
    await page.locator("#api-tokens").scrollIntoViewIfNeeded();
    await noSideways("Settings");
    await sleep(700);
    await shot("1-settings-api-tokens");

    // 2. Create a token the way a person does.
    await page.fill("#api-tokens #name", "my agent");
    await sleep(400);
    await Promise.all([page.waitForLoadState("load"), page.click("#api-tokens form.form button.btn")]);
    await page.locator(".token-new").waitFor();
    check(`${tag} "Create token" made a token (kept off the screen, handed to scry-cli by environment)`, token.startsWith("scry_") && !(await page.content()).includes(token));
    await page.locator(".token-new").scrollIntoViewIfNeeded();
    await sleep(700);
    await shot("2-token-created");

    // 3. The agent adds cards; the learner's Library shows them.
    const a1 = cli(base, token, "items", "add", "--question", "What does velocity add to speed?", "--answer", "Direction", "--idea", "Physics");
    const a2 = cli(base, token, "items", "add", "--question", "Who wrote the Meditations?", "--answer", "Marcus Aurelius", "--idea", "Stoicism");
    check(`${tag} scry-cli items add (twice) → exit 0`, a1.code === 0 && a2.code === 0 && a1.json?.added === 1, a1.stderr + a2.stderr);
    await page.goto(base + "/library");
    // On a phone the outline is collapsed under the open idea, so the
    // second idea is in the page but not in its visible text.
    const lib = await page.locator("main").innerText();
    const outline = await page.locator("main").textContent();
    check(`${tag} the learner's Library shows the agent's cards`, lib.includes("What does velocity add to speed?") && outline.includes("Stoicism"), lib.slice(0, 300));
    await noSideways("Library");
    await sleep(900);
    await shot("3-library-shows-agent-cards");

    // 4. The agent studies one card; the learner's Study is on the next.
    const due = cli(base, token, "due");
    const first = due.json?.current?.id;
    check(`${tag} scry-cli due → the waiting card, and no answer anywhere in it`, due.code === 0 && !!first && !/"answer"|Direction|Marcus Aurelius/.test(due.stdout), due.stdout + due.stderr);
    const rv = cli(base, token, "review", String(first), "--answer", "an agent's best attempt");
    const next = rv.json?.next;
    check(`${tag} scry-cli review → verdict "almost", a reason, the correct answer and the next card`,
      rv.code === 0 && rv.json?.review?.verdict === "almost" && !!rv.json?.review?.reason && !!rv.json?.expected && !!next?.id, rv.stdout + rv.stderr);
    const why = cli(base, token, "explain", String(rv.json?.review?.id));
    check(`${tag} scry-cli explain → Ask Why? text`, why.code === 0 && (why.json?.text || "").length > 20, why.stdout + why.stderr);
    await page.goto(base + "/study");
    await page.locator("#prompt").waitFor();
    const prompt = (await page.locator("#prompt").innerText()).trim();
    const waitingID = await page.locator("[data-answer-form] input[name=item_id]").inputValue();
    check(`${tag} the learner's Study is on the card the CLI said is next ("${next?.question}")`, prompt === next?.question && Number(waitingID) === next?.id, `${prompt} / ${waitingID}`);
    await noSideways("Study");
    await sleep(900);
    await shot("4-study-on-the-cli-next-card");

    // 5. The learner answers it in the browser; the agent sees that review.
    await page.fill("#answer", "A learner's answer, typed in the browser");
    await sleep(500);
    await page.keyboard.press("Enter");
    await page.locator("[data-review]").waitFor();
    const verdict = await page.locator("[data-verdict]").first().getAttribute("data-verdict");
    check(`${tag} the learner's answer is judged in the browser (correct)`, verdict === "right", String(verdict));
    await sleep(900);
    await shot("5-learner-review-in-browser");
    const got = cli(base, token, "items", "get", String(next?.id));
    const h = got.json?.history?.[0];
    check(`${tag} scry-cli items get shows the learner's browser review in the card's history`,
      got.code === 0 && got.json?.reviews?.total === 1 && h?.verdict === "correct" && h?.answer === "A learner's answer, typed in the browser", got.stdout + got.stderr);
    const stats = cli(base, token, "stats");
    check(`${tag} scry-cli stats counts both reviews (one by the agent, one by the learner)`,
      stats.code === 0 && stats.json?.reviews?.all?.total === 2 && stats.json?.reviews?.all?.almost === 1 && stats.json?.reviews?.all?.correct === 1, stats.stdout + stats.stderr);

    // 6. The agent edits a card; the learner's card page shows it.
    const ed = cli(base, token, "items", "edit", String(first), "--answer", "Its direction of travel");
    check(`${tag} scry-cli items edit → saved`, ed.code === 0 && ed.json?.saved === true, ed.stdout + ed.stderr);
    await page.goto(`${base}/library/items/${first}`);
    const cardText = await page.locator("main").innerText();
    const cardValue = await page.locator("main").evaluate(el => [...el.querySelectorAll("textarea, input")].map(e => e.value).join("\n"));
    check(`${tag} the learner's card page shows the agent's edit`, (cardText + cardValue).includes("Its direction of travel"), cardText.slice(0, 300));
    await noSideways("the card's page");
    await sleep(900);
    await shot("6-card-page-shows-agent-edit");

    // Someone without the token gets nothing.
    const bad = cli(base, "scry_this_is_not_a_real_token_0000", "items", "list");
    check(`${tag} a wrong token → exit 3 (401)`, bad.code === 3 && bad.json?.status === 401, bad.stdout + bad.stderr);

    check(`${tag} no console errors, page errors or failed requests`, problems.length === 0, problems.join(" | "));
    const log = fs.readFileSync(path.join(dir, "server.log"), "utf8");
    check(`${tag} the token is not in the server's log`, !log.includes(token));
    const video = page.video();
    await ctx.close();
    if (video) {
      const webm = await video.path();
      const mp4 = path.join(MEDIA, `ax-${c.name}-walkthrough.mp4`);
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", webm, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", mp4]);
      console.log(`     video: ${mp4}`);
    }
  } finally {
    await browser.close();
    server.kill();
  }
}

let port = PORT0;
for (const c of configs) await run(c, port++);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} checks passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

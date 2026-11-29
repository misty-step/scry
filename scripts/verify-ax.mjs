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
//   7. Again. The agent adds an exact text and answers it wrong with
//      `scry-cli review`: the learner's Study shows that word-for-word
//      judgment with its "Again" button (the API leaves it up, as the
//      browser does). The agent repeats the same `review` (a lost
//      response): exit 0, the same judgment, and it is still on screen.
//      `scry-cli again ID --answer` is one more attempt: the learner's
//      Study shows "Practice attempt: the schedule did not move."
//   8. The learner presses "Again" in the browser. While it is open on the
//      session's last card, a new card falls due and the agent repeats
//      its scored `review`: exit 0, the same judgment, and the same
//      session with the card still back up in the learner's browser. The
//      learner types an attempt.
//      `scry-cli items get` shows one scored review and two practice
//      attempts, one made from each side, and the schedule where the
//      scored answer put it.
//   9. The agent presses Study (`scry-cli due`): the session ends. The
//      same `review` once more, on that last due card after the session
//      ended: exit 0 with the judgment already made, not 409. Again is no
//      longer on offer (exit 5).
//  10. A PATCH with bytes after its JSON value is 400 and the learner's
//      card page shows the card unchanged.
//  11. No null in a body: POST /api/v1/reviews with a bare null,
//      {"answer": null}, no answer or a null item_id is 400, and the
//      learner's Study still waits on the same card with nothing recorded;
//      {"answer": ""} is a blank attempt, scored.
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

    // 7. Again: an exact text. The API leaves its judgment up, as the
    // browser does, and the learner sees it with its Again button.
    const ex = cli(base, token, "items", "add", "--question", "Recite the Delphic maxim", "--answer", "Know thyself", "--idea", "Mottos", "--exact");
    const motto = ex.json?.ids?.[0];
    const due2 = cli(base, token, "due");
    check(`${tag} scry-cli due moves on from the judgment the learner left up on the last card; the exact text now waits`,
      ex.code === 0 && due2.code === 0 && due2.json?.current?.id === motto && due2.json?.current?.exact === true && !due2.json?.again, due2.stdout + due2.stderr);
    const early = cli(base, token, "again", String(motto), "--answer", "Know thyself");
    check(`${tag} scry-cli again before the card is answered → exit 5 (409): there is no judgment to try again from`, early.code === 5 && early.json?.status === 409, early.stdout + early.stderr);
    const scored = cli(base, token, "review", String(motto), "--answer", "Know yourself");
    const dueAt = scored.json?.schedule?.due_at;
    check(`${tag} scry-cli review of the exact text → incorrect, word for word, with a diff, and Again on offer`,
      scored.code === 0 && scored.json?.review?.verdict === "incorrect" && scored.json?.review?.judged_by === "exact" && scored.json?.diff?.length > 0 && scored.json?.again?.item_id === motto,
      scored.stdout + scored.stderr);
    await page.goto(base + "/study");
    await page.locator("[data-review]").waitFor();
    check(`${tag} the learner's Study shows the agent's word-for-word judgment with its "Again" button`,
      (await page.locator("[data-again]").count()) === 1 && (await page.locator("[data-verdict]").first().getAttribute("data-verdict")) === "missed");
    await noSideways("the exact text's review");
    await sleep(900);
    await shot("7-exact-judgment-left-up-with-again");
    // A lost response: the agent sends the same answer again.
    const lost = cli(base, token, "review", String(motto), "--answer", "Know yourself");
    check(`${tag} the same scry-cli review again (a lost response) → exit 0, already_reviewed, the same judgment`,
      lost.code === 0 && lost.json?.already_reviewed === true && lost.json?.review?.id === scored.json?.review?.id && lost.json?.review?.verdict === "incorrect" && lost.json?.again?.item_id === motto,
      lost.stdout + lost.stderr);
    await page.reload();
    check(`${tag} the retry dismissed nothing: the judgment and its "Again" are still on the learner's screen`, (await page.locator("[data-review] [data-again], [data-again]").count()) === 1);
    const pr = cli(base, token, "again", String(motto), "--answer", "know thyself");
    check(`${tag} scry-cli again → a practice attempt, correct word for word, the schedule unmoved`,
      pr.code === 0 && pr.json?.review?.practice === true && pr.json?.review?.verdict === "correct" && pr.json?.review?.id !== scored.json?.review?.id &&
      pr.json?.schedule?.due_at === dueAt && pr.json?.schedule?.reps === 1 && pr.json?.again?.item_id === motto, pr.stdout + pr.stderr);
    await page.reload();
    await page.locator("[data-review]").waitFor();
    const practiceText = await page.locator("main").innerText();
    check(`${tag} the learner's Study shows the agent's attempt: "Practice attempt: the schedule did not move."`,
      practiceText.includes("Practice attempt: the schedule did not move.") && (await page.locator("[data-verdict]").first().getAttribute("data-verdict")) === "right", practiceText.slice(0, 300));
    await sleep(900);
    await shot("8-agent-practice-attempt-in-the-browser");

    // 8. The learner presses Again in the browser: the same button, the
    // same session, the same history.
    await Promise.all([page.waitForURL("**/study**"), page.locator("[data-again]").click()]);
    await page.locator("#answer").waitFor();
    const retrying = cli(base, token, "due");
    check(`${tag} after the learner presses "Again", scry-cli due says the exact text is back up for practice`,
      retrying.code === 0 && retrying.json?.current?.id === motto && retrying.json?.again?.retrying === true, retrying.stdout + retrying.stderr);
    // While the learner's Again is open on the session's last card, a new
    // card falls due and the agent repeats its scored answer (a lost
    // response). It gets that judgment back; the session, the learner's
    // open Again and the new card are left as they were.
    const sessionID = retrying.json?.session?.id;
    const fresh = cli(base, token, "items", "add", "--question", "What is the SI unit of force?", "--answer", "The newton", "--idea", "Physics");
    const freshID = fresh.json?.ids?.[0];
    const lostRetry = cli(base, token, "review", String(motto), "--answer", "Know yourself");
    check(`${tag} the same scry-cli review while the learner's Again is open and a new card is due → exit 0, already_reviewed, the scored judgment, Again still open`,
      fresh.code === 0 && lostRetry.code === 0 && lostRetry.json?.already_reviewed === true && lostRetry.json?.review?.id === scored.json?.review?.id && !lostRetry.json?.review?.practice &&
      lostRetry.json?.again?.item_id === motto && lostRetry.json?.again?.retrying === true && lostRetry.json?.session?.id === sessionID, lostRetry.stdout + lostRetry.stderr);
    const stillRetrying = cli(base, token, "due");
    check(`${tag} scry-cli due after that retry: the same session, the exact text still back up for practice`,
      stillRetrying.code === 0 && stillRetrying.json?.session?.id === sessionID && stillRetrying.json?.current?.id === motto && stillRetrying.json?.again?.retrying === true,
      stillRetrying.stdout + stillRetrying.stderr);
    await page.reload();
    await page.locator("#answer").waitFor();
    check(`${tag} the learner's Study still has the exact text up for their practice attempt`,
      (await page.locator("main").innerText()).includes("Recite the Delphic maxim") && (await page.locator("#answer").count()) === 1);
    await noSideways("the exact text back up for practice");
    await sleep(700);
    await shot("8b-again-open-after-agent-retry");
    // The new card was never answered by the retry: read while it is still
    // in the library (a removed card's page is a 404, which proves nothing).
    const freshHist = cli(base, token, "items", "get", String(freshID));
    check(`${tag} the new card was never answered by the retry (read before it is removed)`,
      freshHist.code === 0 && freshHist.json?.item?.id === freshID && Array.isArray(freshHist.json?.history) && freshHist.json.history.length === 0 &&
      freshHist.json?.reviews?.total === 0 && freshHist.json?.item?.schedule?.new === true, freshHist.stdout + freshHist.stderr);
    // Then it goes to Recently removed so the rest of the story is the
    // session's last card, as before.
    const unfresh = cli(base, token, "items", "delete", String(freshID));
    check(`${tag} the new card goes to Recently removed`, unfresh.code === 0 && unfresh.json?.removed === true, unfresh.stdout + unfresh.stderr);
    await page.fill("#answer", "Know thyself");
    await sleep(500);
    await page.keyboard.press("Enter");
    await page.locator("[data-review]").waitFor();
    check(`${tag} the learner's own Again attempt is practice too`, (await page.locator("main").innerText()).includes("Practice attempt: the schedule did not move."));
    await sleep(700);
    await shot("9-learner-again-in-the-browser");
    const hist = cli(base, token, "items", "get", String(motto));
    check(`${tag} scry-cli items get: one scored review, two practice attempts (one from each side), the schedule where the scored answer put it`,
      hist.code === 0 && hist.json?.reviews?.total === 1 && hist.json?.reviews?.incorrect === 1 && hist.json?.reviews?.practice === 2 && hist.json?.history?.length === 3 &&
      hist.json?.history?.[0]?.practice === true && hist.json?.history?.[1]?.practice === true && !hist.json?.history?.[2]?.practice &&
      hist.json?.item?.schedule?.due_at === dueAt && hist.json?.item?.schedule?.reps === 1, hist.stdout + hist.stderr);

    // 9. Pressing Study ends the session; the retry on that last due card
    // still gets its judgment (it was a 409 with nothing in it).
    const ended = cli(base, token, "due");
    check(`${tag} scry-cli due → nothing waits behind the judgment, so the session ends`, ended.code === 0 && ended.json?.session === null && ended.json?.current === null, ended.stdout + ended.stderr);
    const lostLast = cli(base, token, "review", String(motto), "--answer", "Know yourself");
    check(`${tag} the same review on the last due card after the session ended → exit 0, already_reviewed, the scored judgment (not 409)`,
      lostLast.code === 0 && lostLast.json?.already_reviewed === true && lostLast.json?.review?.id === scored.json?.review?.id && !lostLast.json?.review?.practice &&
      lostLast.json?.session?.done === true && lostLast.json?.next === null, lostLast.stdout + lostLast.stderr);
    const gone = cli(base, token, "again", String(motto), "--answer", "Know thyself");
    check(`${tag} scry-cli again once Study has moved on → exit 5 (409)`, gone.code === 5 && gone.json?.status === 409, gone.stdout + gone.stderr);
    const after = cli(base, token, "items", "get", String(motto));
    check(`${tag} neither retry nor the refused Again recorded anything`, after.json?.history?.length === 3 && after.json?.reviews?.total === 1 && after.json?.item?.schedule?.due_at === dueAt, after.stdout);
    await page.goto(base + "/study");
    await sleep(700);
    await shot("10-session-ended");

    // 10. Bytes after the JSON value: 400, and the card is unchanged.
    const raw = async body => (await fetch(`${base}/api/v1/items/${motto}`, { method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body })).status;
    const codes = [await raw('{"answer": "Smuggled"} trailing'), await raw('{"answer": "Smuggled"}{"exact": false}'), await raw('{"answer": "Smuggled"}]')];
    check(`${tag} PATCH with bytes after its JSON value → 400, three ways`, codes.every(c => c === 400), codes.join(","));
    check(`${tag} PATCH with only white space after the value → 200`, (await raw('{"answer": "Know thyself"}\n  ')) === 200);
    await page.goto(`${base}/library/items/${motto}`);
    const mottoText = await page.locator("main").innerText();
    const mottoValue = await page.locator("main").evaluate(el => [...el.querySelectorAll("textarea, input")].map(e => e.value).join("\n"));
    check(`${tag} the learner's card page shows the exact text unchanged, with its practice attempts in the history`,
      (mottoText + mottoValue).includes("Know thyself") && !(mottoText + mottoValue).includes("Smuggled"), mottoText.slice(0, 300));
    await noSideways("the exact text's page");
    await sleep(900);
    await shot("11-exact-card-unchanged-after-malformed-patch");

    // 11. No null in a body: POST /api/v1/reviews with a bare null,
    // {"answer": null} or no answer is 400 before the session is looked at,
    // and the learner's Study still waits on the same card with nothing
    // recorded. {"answer": ""} is a blank attempt, scored.
    const compass = cli(base, token, "items", "add", "--question", "What does a compass needle point to?", "--answer", "Magnetic north", "--idea", "Navigation");
    const compassID = compass.json?.ids?.[0];
    const waits = cli(base, token, "due");
    check(`${tag} scry-cli due: the new card waits for an answer`, compass.code === 0 && waits.code === 0 && waits.json?.current?.id === compassID, waits.stdout + waits.stderr);
    const review = async body => {
      const res = await fetch(`${base}/api/v1/reviews`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body });
      return { status: res.status, json: await res.json().catch(() => null) };
    };
    const nulls = ["null", "[]", `{"item_id": ${compassID}, "answer": null}`, `{"item_id": ${compassID}}`, `{"item_id": null, "answer": "Magnetic north"}`];
    const refused = [];
    for (const body of nulls) refused.push((await review(body)).status);
    check(`${tag} POST /api/v1/reviews with null, [], {"answer": null}, no answer, a null item_id → 400 each`, refused.every(c => c === 400), refused.join(","));
    const untouched = cli(base, token, "items", "get", String(compassID));
    const stillWaits = cli(base, token, "due");
    check(`${tag} nothing was recorded or moved: no review, the schedule new, the same session on the same card`,
      untouched.code === 0 && untouched.json?.history?.length === 0 && untouched.json?.item?.schedule?.new === true &&
      stillWaits.json?.current?.id === compassID && stillWaits.json?.session?.id === waits.json?.session?.id && stillWaits.json?.session?.reviewed === 0,
      untouched.stdout + stillWaits.stdout);
    await page.goto(base + "/study");
    await page.locator("#answer").waitFor();
    check(`${tag} the learner's Study still waits on that card, unanswered`,
      (await page.locator("main").innerText()).includes("What does a compass needle point to?") && (await page.locator("[data-review]").count()) === 0);
    await noSideways("Study after the refused null answers");
    await sleep(700);
    await shot("12-study-unchanged-after-null-answers");
    const blank = await review(`{"item_id": ${compassID}, "answer": ""}`);
    check(`${tag} POST /api/v1/reviews {"answer": ""} → 201, a scored blank attempt`,
      blank.status === 201 && blank.json?.review?.answer === "" && !blank.json?.review?.practice && blank.json?.schedule?.reps === 1, JSON.stringify(blank));
    const scoredBlank = cli(base, token, "items", "get", String(compassID));
    check(`${tag} scry-cli items get: that blank attempt is the card's one review`, scoredBlank.json?.history?.length === 1 && scoredBlank.json?.history?.[0]?.answer === "", scoredBlank.stdout);
    await page.goto(`${base}/library/items/${compassID}`);
    await page.locator("main").waitFor();
    await noSideways("the card's page after the blank attempt");
    await sleep(700);
    await shot("13-card-page-after-blank-attempt");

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

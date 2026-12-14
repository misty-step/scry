#!/usr/bin/env node
// Runs the real binary and SQLite in test mode; no network interception.
// npm --prefix scripts ci; (cd scripts && npx playwright-core install ffmpeg)
// make build BUILD_SHA=$(git rev-parse HEAD)
// DISPLAY=:0 node scripts/verify-sched2.mjs "$HOME/chief-evidence/media"
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const output = path.resolve(process.argv[2] || "evidence/sched2-local");
const matrix = process.argv[3]?.split(",") || ["desktop-light", "desktop-dark", "phone-light", "phone-dark"];
const scopes = process.argv[4]?.split(",") || ["all", "focus"];
const bin = path.resolve(process.env.SCRY_BIN || "bin/scry");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "scry-sched2-"));
const pause = "New cards are paused.";
const note = "Practice only. Your review schedule hasn't changed.";
const report = {};
fs.mkdirSync(output, { recursive: true });

function dbRun(db, code, payload = {}) {
  const cmd = `
import json,sqlite3,sys,time
d=sqlite3.connect(sys.argv[1])
d.row_factory=sqlite3.Row
args=json.loads(sys.argv[2])
now=int(time.time())
def rows(q, params=()):
    return [dict(row) for row in d.execute(q,params)]
def score(card, stability, verdict, *, due=False):
    at=now-21*86400
    uid=d.execute("select user_id from items where id=?",(card,)).fetchone()[0]
    d.execute("update items set stability=?,difficulty=5,last_review=?,due_at=?,reps=1 where id=?",
              (stability,at,now-30 if due else now+9*86400,card))
    d.execute("insert into reviews (user_id,item_id,at,answer,verdict,reason,judge) values (?,?,?,?,?,?,?)",
              (uid,card,at,'Earlier study answer',verdict,'Synthetic prior history','exact'))
with d:
${code.split("\n").filter(Boolean).map(s => "    "+s).join("\n")}
`;
  const val = execFileSync("python3", ["-c", cmd, db, JSON.stringify(payload)], { encoding: "utf8" }).trim();
  return val ? JSON.parse(val) : undefined;
}

async function healthy(base) {
  for (let i = 0; i < 100; ++i) {
    try {
      const res = await fetch(base + "/healthz");
      if (res.ok) {
        const h = await res.json();
        assert.equal(h.status, "ok");
        assert.equal(h.environment, "test");
        assert.equal(h.release, h.build_sha);
        return h;
      }
    } catch (e) { if (e instanceof assert.AssertionError) throw e; }
    await new Promise(resolve => setTimeout(resolve, 70));
  }
  throw Error("Scry did not become healthy");
}

async function prepare(browser, options, base, db, cap, focus) {
  const ctx = await browser.newContext(options);
  const page = await ctx.newPage(); // signup / token never enter the recording
  await page.goto(base + "/signup");
  await page.locator("#email").fill("sched2@example.test");
  await page.locator("#password").fill(randomBytes(18).toString("hex"));
  await Promise.all([page.waitForURL("**/shelf"), page.locator("main button.btn-accent").click()]);
  await page.goto(base + "/settings");
  await page.locator("input[name=name]").fill("Practice proof");
  await page.getByRole("button", { name: "Create token" }).click();
  const token = (await page.locator(".token-value").textContent()).trim();
  const api = async (method, route, data) => {
    const res = await ctx.request.fetch(base + "/api/v1/" + route,
      { method, headers: { Authorization: "Bearer " + token }, data });
    assert.ok(res.ok(), `${method} ${route}: HTTP ${res.status()}`);
    return res.json();
  };
  const prompts = [
    ["What defines an opportunity cost?", "The best alternative forgone."],
    ["What is a sunk cost?", "A cost that cannot be recovered."],
    ["Why does random assignment help?", "It balances confounders in expectation."],
    ["What is recall practice?", "Retrieving a memory without a cue sheet."],
    ["What is a base rate?", "The frequency in a reference population."],
    ["What is experimental control?", "Holding other relevant factors constant."],
    ["What is calibration?", "Matching confidence to actual accuracy."],
    ["How is a sample mean calculated?", "Add observations, then divide by their count."],
    ["What is selection bias?", "A systematic difference caused by what got included."],
    ["What defines a Pareto improvement?", "Someone benefits and nobody is worse off."],
    ["How do you compute marginal cost?", "Take the extra cost of producing one more unit."],
    ["What is a counterfactual?", "The outcome in a plausible alternative scenario."],
    ["What is a falsifiable prediction?", "A prediction that an observation could contradict."],
    ["What is a confounding variable?", "A variable associated with cause and outcome."],
    ["What is a working hypothesis?", "A tentative explanation to test against evidence."],
    ["What is external validity?", "How well a result generalizes beyond the study."],
    ["What is survivorship bias?", "Looking only at cases that passed a selection filter."],
    ["What is an independent event?", "An event whose probability is unchanged by the other event."],
    ["What is a sensitivity analysis?", "Checking how results depend on assumptions."],
  ];
  const started = cap + 19;
  const items = Array.from({ length: started }, (_, i) => {
    const [question, answer] = prompts[i % prompts.length];
    const idea = !focus && i >= 7 && (i % 2 === 1) ? "Evidence and uncertainty" : "Decision making";
    return { question: i >= prompts.length ? "Recall: " + question : question, answer, idea };
  });
  const { ids } = await api("POST", "items", { items });
  const { ids: [outside] } = await api("POST", "items", { items: [
    { question: "What is implicit practice?", answer: "Incidental repetition.", idea: "Learning design" },
  ] });
  const { item } = await api("GET", "items/" + ids[0]);
  const { learner } = await api("GET", "stats");
  dbRun(db, `
ids,cap=args['ids'],args['cap']
for i,card in enumerate(ids[:cap-1]):
    score(card, [9, 12, 6.999, 1][i%4], ['close','missed','right','right'][i%4], due=i==0)
if args['focus']:
    score(args['outside'], 3, 'right')
score(ids[cap+10], 7, 'right')
score(ids[cap+11], 2, 'right')
d.execute("update items set deleted_at=? where id=?",(now,ids[cap+11]))
score(ids[cap+12], 1, 'right')
uid=d.execute("select user_id from items where id=?",(ids[0],)).fetchone()[0]
d.execute("insert into item_bridges (user_id,parent_item_id,bridge_item_id,accept_key,position,created_at) values (?,?,?,'proof',1,?)",
          (uid,ids[cap+12],ids[cap+13],now))
# An automatic introduction can legitimately pick the first prerequisite.
# Keep the parent held throughout this test of active-set accounting.
d.execute("insert into item_bridges (user_id,parent_item_id,bridge_item_id,accept_key,position,created_at) values (?,?,?,'proof',2,?)",
          (uid,ids[cap+12],ids[cap+14],now))
d.execute("update items set due_at=?,snoozed_until=? where id=?",(now+86400,now+86400,ids[cap+14]))
for card in ids[cap+2:cap+9]:
    score(card, 15, 'right')
    d.execute("insert into first_presentations (user_id,item_id,day,at,shown) values (?,?,?,?,1)",(uid,card,args['day'],now-60))
`, { ids, cap, focus, outside, day: learner.day });
  return { ctx, state: await ctx.storageState(), api, ids, idea: item.idea_id, items };
}

async function visual(page, viewport, seenImages) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(210); // wait for the real cross-document view transition
  const metrics = await page.evaluate(async () => {
    const imgs = [...document.images].filter(el => el.checkVisibility() && el.getBoundingClientRect().width);
    await Promise.all(imgs.map(el => el.decode()));
    const main = document.querySelector("main");
    const clipped = [...main.querySelectorAll("a, button, input, textarea")].filter(el => {
      if (!el.checkVisibility()) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && (r.left < -0.5 || r.right > innerWidth + 0.5);
    }).length;
    return {
      width: innerWidth, height: innerHeight, images: imgs.length, csp: window.proofCSP, clipped,
      overflow: Math.max(document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - document.body.clientWidth),
      styled: getComputedStyle(document.body).fontFamily.includes("Scry") || document.styleSheets.length > 0,
    };
  });
  assert.equal(metrics.width, viewport.width);
  assert.equal(metrics.height, viewport.height);
  assert.equal(metrics.overflow, 0);
  assert.equal(metrics.clipped, 0);
  assert.equal(metrics.styled, true);
  assert.deepEqual(metrics.csp, []);
  seenImages.push(metrics.images);
  return metrics;
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
  headless: false, args: ["--no-sandbox", "--window-size=1440,1020"] });
try {
  let index = 0;
  for (const shape of matrix) for (const scope of scopes) {
    const run = shape + "-" + scope, focus = scope === "focus", phone = shape.startsWith("phone");
    const cap = focus ? 7 : 15;
    const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
    const options = { viewport, colorScheme: shape.endsWith("dark") ? "dark" : "light", isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 };
    const port = Number(process.env.SCRY_PROOF_PORT || 18250) + index++;
    const db = path.join(root, run + ".db"), base = `http://127.0.0.1:${port}`;
    const child = spawn(bin, [], { stdio: "ignore", env: { PATH: process.env.PATH, HOME: root, TZ: "UTC",
      PORT: String(port), SCRY_MODE: "test", SCRY_DB: db,
      SCRY_TEST_JUDGE_DELAY: "0s", SCRY_TEST_JUDGMENTS: ["close", ...Array(cap + 2).fill("right"), "close", "right", "right"].join(","),
    } });
    const childExit = once(child, "exit");
    let ctx, fixture;
    try {
      const health = await healthy(base);
      fixture = await prepare(browser, options, base, db, cap, focus);
      const { ids, idea, api, items } = fixture;
      const route = focus ? "/study/idea/" + idea : "/study";
      const query = focus ? "?idea=" + idea : "";
      const get = path => api("GET", path);
      async function stats(active, count) {
        const sts = await get("stats" + query);
        assert.deepEqual(sts.working_set, { active, cap, new_cards_gated: active >= cap });
        assert.deepEqual(sts.new_cards, { presented_today: count, daily_limit: 10 });
        const other = await get("stats" + (focus ? "" : "?idea=" + idea));
        assert.equal(other.working_set.cap, focus ? 15 : 7);
        assert.deepEqual(other.new_cards, sts.new_cards);
        if (focus) assert.equal(other.working_set.active, active + 1);
        return sts.working_set;
      }
      await stats(cap - 1, 7);
      const queued = await get("due" + query);
      assert.equal(queued.current.id, ids[0]);
      assert.equal(queued.queue.filter(c => c.new).length, 1);
      dbRun(db, "score(args['id'], 2, 'right')", { id: ids[cap+9] });
      const atCap = await stats(cap, 7);
      const resumed = await get("due" + query);
      assert.equal(resumed.session.id, queued.session.id);
      assert.deepEqual(resumed.queue.map(c => c.id), [ids[0]]);

      ctx = await browser.newContext({ ...options, storageState: fixture.state, recordVideo: { dir: root, size: viewport } });
      await ctx.addInitScript(() => {
        window.proofCSP = [];
        document.addEventListener("securitypolicyviolation", e => window.proofCSP.push(e.violatedDirective));
      });
      const page = await ctx.newPage(), video = page.video(), errors = [], images = [];
      page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
      page.on("pageerror", e => errors.push(e.message));
      page.on("response", r => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`); });
      page.on("requestfailed", r => { if (r.failure()?.errorText !== "net::ERR_ABORTED") errors.push("resource " + new URL(r.url()).pathname); });
      const act = l => phone ? l.tap() : l.click();
      const answerID = async () => {
        // Wait for the server to confirm an optimistic card before submitting.
        // Newly admitted cards start with an introduction.
        const ready = page.locator("[data-session]:not([data-unconfirmed-card])");
        await ready.locator("#answer, [data-learn-done]").first().waitFor();
        if (await ready.locator("[data-learn-done]").first().isVisible()) {
          await act(ready.locator("[data-learn-done]").first());
        }
        return ready.locator('form[action="/study/answer"] input[name="item_id"]').inputValue().then(Number);
      };
      const snapshot = name => page.screenshot({ path: path.join(output, run + "-" + name + ".png") });
      const checkVisual = () => visual(page, viewport, images);
      const checkAnswer = async text => {
        await page.locator("#answer").fill(text);
        if (phone) await act(page.getByRole("button", { name: "Check", exact: true }));
        else await page.locator("#answer").press("Enter");
        await page.locator("[data-review]").waitFor();
      };
      const next = () => act(page.locator("[data-next]"));
      const practice = page.getByRole("link", { name: "Keep practicing", exact: true });
      const override = page.getByRole("link", { name: "Study new cards", exact: true });
      const status = page.getByText(pause, { exact: true });
      const assertPaused = async (done, canOverride) => {
        await status.waitFor();
        assert.equal(await status.count(), 1);
        assert.equal(await page.locator("main [data-done-continue]").count(), 1);
        assert.equal(await practice.count(), 1);
        assert.equal(await override.count(), canOverride ? 1 : 0);
        const box = await practice.boundingBox();
        assert.ok(box.height >= 44);
        assert.ok(box.y > (await status.boundingBox()).y);
        if (canOverride) {
          const second = await override.boundingBox();
          assert.ok(second.y >= box.y + box.height && second.height >= 44);
          assert.equal(await override.evaluate(el => getComputedStyle(el).textDecorationLine), "none");
        }
        if (done) assert.ok((await status.boundingBox()).y > (await page.locator(".done-next").boundingBox()).y);
        else assert.ok((await status.boundingBox()).y > (await page.locator("main h1").boundingBox()).y);
        await checkVisual();
      };
      await page.goto(base + route);
      assert.equal(await answerID(), ids[0]);
      await checkAnswer(items[0].answer);
      assert.match(await page.locator(".verdict").innerText(), /Almost/);
      // A held browser judgment with an unseen tail must not advertise it
      // through GET /due. The capped queue reopens as an explicit choice.
      await next();
      await assertPaused(true, true);
      assert.equal(await page.locator("[data-done-new]").innerText(), "0");
      await snapshot("done-paused");
      await page.goto(base + route);
      await assertPaused(false, true);
      await snapshot("study-paused");
      assert.deepEqual((await get("due" + query)).queue, []);

      if (phone) await act(practice);
      else {
        await practice.focus();
        await page.keyboard.press("Tab");
        assert.equal(await override.evaluate(el => document.activeElement === el && getComputedStyle(el).outlineStyle !== "none"), true);
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Enter");
      }
      const practiced = await answerID();
      assert.equal(practiced, ids[3]); // Lowest stability; stable tie order.
      const currentCard = () => get("items/" + practiced);
      const before = (await currentCard()).item.schedule;
      const attemptsBefore = dbRun(db, "print(json.dumps(rows('select practice,verdict from reviews where item_id=? order by id',(args['id'],))))", { id: practiced });
      await checkAnswer(items[ids.indexOf(practiced)].answer);
      await page.getByText(note, { exact: true }).waitFor();
      assert.equal(await page.getByText(note, { exact: true }).count(), 1);
      assert.equal(await override.count(), 0);
      assert.deepEqual((await currentCard()).item.schedule, before);
      const after = dbRun(db, "print(json.dumps(rows('select practice,verdict from reviews where item_id=? order by id',(args['id'],))))", { id: practiced });
      assert.deepEqual(after, [...attemptsBefore, { practice: 1, verdict: "right" }]);
      await stats(cap, 7);
      await checkVisual();
      await snapshot("practice-review");
      await next();
      for (let i = 1; i < cap; i++) {
        const id = await answerID();
        assert.ok([...ids.slice(0, cap-1), ids[cap+9]].includes(id));
        await checkAnswer(items[ids.indexOf(id)].answer);
        await next();
      }
      await assertPaused(true, true);
      assert.equal(await page.locator("[data-done-practice]").innerText(), String(cap));
      const firstGraduated = ids[1]; // high stability, previously missed
      dbRun(db, "d.execute('update items set due_at=? where id=?',(now-1,args['id']))", { id: firstGraduated });
      await page.goto(base + route);
      assert.equal(await answerID(), firstGraduated);
      assert.equal(await override.count(), 0);
      await checkAnswer(items[1].answer);
      await next();
      await page.getByRole("link", { name: "Study new cards" }).waitFor();
      assert.equal(await status.count(), 0);
      const graduated = await stats(cap - 1, 7);
      const fsrs = dbRun(db, "print(json.dumps(rows('select stability from items where id=?',(args['id'],))[0]))", { id: firstGraduated });
      assert.ok(fsrs.stability >= 7);
      // Browser continuation takes the one free headroom slot, API resumes
      // the same card without charging a second presentation.
      await act(page.getByRole("link", { name: "Study new cards" }));
      const auto = await answerID();
      assert.ok(ids.slice(cap-1).includes(auto));
      assert.equal((await get("due" + query)).queue.length, 1);
      await stats(cap - 1, 8);
      await checkVisual();
      await snapshot("automatic-resumed");
      await checkAnswer(items[ids.indexOf(auto)].answer);
      await next();
      await assertPaused(true, true);
      // An additional previously reviewed card becomes visible in the scope.
      dbRun(db, "score(args['id'], 10, 'missed', due=True)", { id: ids[cap+15] });
      const above = await stats(cap + 1, 8);
      assert.deepEqual((await get("due" + query)).queue.map(c => c.id), [ids[cap+15]]);
      await page.goto(base + route);
      assert.equal(await answerID(), ids[cap+15]);
      await checkAnswer(items[cap+15].answer);
      assert.match(await page.locator(".verdict").innerText(), /Almost/);
      await next();
      await assertPaused(true, true);
      assert.deepEqual((await get("due" + query)).queue, []);
      await act(override);
      for (let n = 0; n < 2; n++) {
        const id = await answerID();
        assert.ok(ids.slice(cap-1).includes(id));
        await stats(cap + 1 + n, 9 + n);
        await checkAnswer(items[ids.indexOf(id)].answer);
        await next();
      }
      await assertPaused(true, false);
      await snapshot("override-exhausted");
      await page.goto(base + route);
      await assertPaused(false, false);
      assert.deepEqual((await get("due" + query)).queue, []);
      await stats(cap + 3, 10);
      await page.waitForTimeout(500);
      assert.deepEqual(errors, []);
      await ctx.close();
      ctx = null;
      await video.saveAs(path.join(output, run + "-walkthrough.webm"));
      report[run] = { build: health.release, chromium: browser.version(), viewport, scope, atCap, above, graduated,
        graduationStability: fsrs.stability, overrideIntroductions: 2, presentations: 10, practiceAttempts: cap,
        maxVisibleImagesDecoded: Math.max(...images), visualErrors: errors, overflow: 0 };
      fs.writeFileSync(path.join(output, "sched2-checks.json"), JSON.stringify(report, null, 2) + "\n");
      console.log(run + " PASS: " + JSON.stringify(report[run]));
    } catch (e) {
      console.error(run + " failed");
      throw e;
    } finally {
      if (ctx) await ctx.close();
      if (fixture) await fixture.ctx.close();
      child.kill();
      await childExit;
    }
  }
} finally {
  await browser.close();
  fs.rmSync(root, { recursive: true, force: true });
}

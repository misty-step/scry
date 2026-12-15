// Run from the repo root with SCRY_BIN and CHROME set to local executables.
// The demo learner, service and database are disposable for every walk.
// Chrome captures the same unmodified pages a learner gets, in both themes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";

const out = path.resolve(process.argv[2] || "/tmp/scry-concepts");
const bin = path.resolve(process.env.SCRY_BIN || "bin/scry");
const record = process.env.RECORD !== "0";
const tmp = await mkdtemp(path.join(os.tmpdir(), "scry-concepts-"));
const results = [];
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  headless: process.env.HEADLESS === "1",
  args: ["--window-size=1460,980", "--window-position=-2600,0"],
});
try {
  for (const [name, viewport] of Object.entries({ desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } })) {
    for (const colorScheme of ["light", "dark"]) {
      const tag = name + "-" + colorScheme;
      const port = Number(process.env.SCRY_PROOF_PORT || 18893) + results.length;
      const base = "http://127.0.0.1:" + port;
      const server = spawn(bin, [], {
        env: { HOME: tmp, PATH: process.env.PATH, TZ: "UTC", SCRY_MODE: "test", SCRY_SEED_DEMO: "1",
          SCRY_DB: path.join(tmp, tag + ".db"), PORT: String(port) },
        stdio: ["ignore", "ignore", "inherit"],
      });
      let context;
      try {
        for (let i = 0; ; i++) {
          if (await fetch(base + "/healthz").then(r => r.ok, () => false)) break;
          assert.ok(server.exitCode === null && i < 150, "service did not become healthy");
          await sleep(100);
        }
        context = await browser.newContext({ viewport, colorScheme, isMobile: name === "phone", hasTouch: name === "phone",
          recordVideo: record ? { dir: tmp, size: viewport } : undefined });
        const page = await context.newPage();
        page.setDefaultTimeout(8000);
        const errors = [];
        page.on("pageerror", e => errors.push(e.message));
        page.on("response", r => { if (r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname]); });
        page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
        const q = s => page.locator(s);
        const act = async link => name === "phone" ? link.tap() : link.press("Enter");
        const shot = async label => {
          await page.evaluate(() => document.fonts.ready);
          await sleep(record ? 1050 : 300);
          const check = await page.evaluate(() => {
            const root = document.documentElement;
            const targets = [...document.querySelectorAll(".phase-link, .row-action, .concept-name, .index-tools a, .index-tools button, header.top :is(a,button)")];
            return {
              ground: getComputedStyle(document.body).backgroundColor,
              overflow: Math.max(0, root.scrollWidth - root.clientWidth),
              small: targets.filter(el => el.getClientRects().length && el.getBoundingClientRect().height < 44).map(el => el.className),
            };
          });
          assert.equal(check.overflow, 0, tag + " " + label + " horizontal overflow");
          assert.deepEqual(check.small, [], label + " small targets " + check.small);
          assert.equal(check.ground, colorScheme === "dark" ? "rgb(14, 17, 21)" : "rgb(236, 231, 219)");
          await page.screenshot({ path: path.join(out, tag + "-" + label + ".png") });
        };
        const counts = () => q(".phase-count").evaluateAll(nodes => nodes.map(n => Number(n.innerText.replaceAll(",", ""))));
        const phase = async (state, count) => {
          const link = q('[data-filter="' + state + '"]');
          await act(link);
          await page.waitForURL(base + "/library?state=" + state);
          assert.equal(await link.getAttribute("aria-current"), "page");
          assert.equal(await q("[data-concept-row]").count(), count);
          const states = await q(".concept-phase").allTextContents();
          assert.ok(states.every(word => word.toLowerCase() === state));
        };
        await page.goto(base);
        await shot("landing");
        const login = await context.request.post(base + "/signin", { form: {
          email: "phaedrus@example.com", password: "know-thyself",
        } });
        assert.ok(login.ok());
        await page.goto(base + "/library");
        const before = await counts();
        assert.equal(before.length, 3);
        assert.ok(before.every(n => n > 0));
        assert.equal(before.reduce((a, n) => a + n, 0), parseInt((await q("[data-totals] span").nth(1).innerText()).replaceAll(",", "")));
        await shot("topics");
        await phase("mastering", before[2]);
        await shot("mastering");
        await phase("queued", before[0]);
        await shot("queued");
        const fresh = q('[data-concept-row]:has(.row-action[href^="/study/idea/"])').first();
        const title = await fresh.locator(".concept-name > span:last-child").innerText();
        const id = await fresh.locator(".concept-name").getAttribute("href");
        await act(fresh.locator(".row-action"));
        await q("[data-learn-stuck]").waitFor();
        assert.equal(await q("[data-card-state]").innerText(), "Queued");
        await shot("preview");
        await act(q("[data-learn-stuck]"));
        await q("[data-learn-what]").waitFor();
        await shot("lesson");
        await act(q('nav.nav a[href="/library"]'));
        await page.waitForURL(base + "/library");
        const after = await counts();
        assert.deepEqual(after, [before[0] - 1, before[1] + 1, before[2]]);
        await phase("learning", after[1]);
        await shot("learning");
        if (name === "desktop") {
          await page.keyboard.press("/");
          assert.ok(await q("#find").evaluate(el => el === document.activeElement));
        }
        await q("#find").fill(title);
        await q("#find").press("Enter");
        await page.waitForURL(url => url.searchParams.get("find") === title && url.searchParams.get("state") === "learning");
        assert.equal(await q('a.concept-name[href="' + id + '"]').count(), 1);
        await shot("found");
        await act(q('a.concept-name[href="' + id + '"]'));
        await page.waitForURL(base + id);
        await shot("detail");
        await act(q('nav.nav a[href="/study"]'));
        await q("[data-session]").waitFor();
        if (await q("[data-learn-done]").count()) await act(q("[data-learn-done]").first());
        await q("#answer").waitFor();
        await shot("study");
        await q("#answer").fill("Alfa");
        await q("#answer").press("Enter");
        await q("[data-review]").waitFor();
        await shot("review");
        assert.equal(await q("[data-memory-field], canvas[data-plate]").count(), 0);
        assert.deepEqual(errors, []);
        const video = page.video();
        await context.close();
        if (video) await video.saveAs(path.join(out, tag + ".webm"));
        results.push({ tag, viewport, title, before, after, errors });
        console.log(tag, title, before, "→", after);
      } finally {
        await context?.close();
        if (server.exitCode === null) await new Promise(resolve => { server.once("exit", resolve); server.kill(); });
      }
    }
  }
  await writeFile(path.join(out, "results.json"), JSON.stringify(results, null, 2) + "\n");
} finally {
  await browser.close();
  await rm(tmp, { recursive: true, force: true });
}

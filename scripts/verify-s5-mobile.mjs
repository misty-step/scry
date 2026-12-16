#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { chromium } from "playwright-core";

const bin = path.resolve(process.argv[2] || "bin/scry");
const out = path.resolve(process.argv[3] || process.env.EVOKE_OUT || "evidence");
const tmp = await mkdtemp(path.join(os.tmpdir(), "scry-s5-"));
await mkdir(out, { recursive: true });
const port = process.env.SCRY_S5_PORT || "18452";
const base = `http://127.0.0.1:${port}`;
const server = spawn(bin, [], {
  env: {
    PATH: process.env.PATH, HOME: tmp, PORT: port, SCRY_DB: path.join(tmp, "demo.db"),
    SCRY_MODE: "test", SCRY_SEED_DEMO: "1", SCRY_TEST_WEB_PUSH: "1", SCRY_TEST_JUDGMENTS: "right,missed"
  },
  stdio: ["ignore", "ignore", "inherit"]
});
const problems = [];
let browser;

async function phone(width, height, options = {}) {
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    colorScheme: "light", ...options
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", error => problems.push(`page: ${error.message}`));
  page.on("console", message => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  page.on("response", response => {
    if (response.status() >= 400) problems.push(`HTTP ${response.status()} ${response.url()}`);
  });
  await page.exposeFunction("recordScryCSP", directive => problems.push(`CSP: ${directive}`));
  await page.addInitScript(() => document.addEventListener("securitypolicyviolation", event => {
    void window.recordScryCSP(event.violatedDirective);
  }));
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, topMax: 47, bottom: 34, bottomMax: 34 } });
  return { context, page };
}

async function signIn(context) {
  const response = await context.request.post(base + "/signin", {
    form: { email: "phaedrus@example.com", password: "know-thyself" }
  });
  assert.equal(response.status(), 200);
  assert.equal(new URL(response.url()).pathname, "/study");
}

async function fit(page, width) {
  const metrics = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    page: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    scale: visualViewport.scale,
    tinyInputs: [...document.querySelectorAll("input, textarea, select")]
      .filter(el => el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 16)
      .map(el => el.id || el.name)
  }));
  assert.deepEqual(metrics, { viewport: width, page: width, body: width, scale: 1, tinyInputs: [] }, page.url());
}

async function tapTarget(locator) {
  const bounds = await locator.boundingBox();
  assert.ok(bounds && bounds.width >= 44 && bounds.height >= 44, JSON.stringify(bounds));
  return bounds;
}

async function dock(page, actions, bottom) {
  for (const action of actions) {
    const bounds = await tapTarget(page.locator(action));
    assert.ok(bounds.y + bounds.height <= bottom && bounds.y >= bottom - 110, action + " is outside the thumb zone");
  }
}

// Review actions now sit with the verdict. They must be reachable together
// and clear of the phone insets, including when an exact answer wraps.
async function reviewActions(page, actions, bottom) {
  const next = page.locator("[data-next]");
  await page.waitForFunction(() => !document.activeViewTransition);
  await next.scrollIntoViewIfNeeded();
  const initial = await tapTarget(next);
  if (initial.y < 47 || initial.y + initial.height > bottom) {
    await next.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
  }
  for (const action of actions) {
    const target = page.locator(action);
    const bounds = await tapTarget(target);
    assert.ok(bounds.height >= 48 && bounds.y >= 47 && bounds.y + bounds.height <= bottom, JSON.stringify(bounds));
    assert.ok(await target.evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }), action + " is covered");
  }
}

async function verify(width, height) {
  const { context, page } = await phone(width, height, {
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1"
  });
  await page.addInitScript(() => { delete window.PushManager; });
  try {
    await page.goto(base);
    await fit(page, width);
    assert.ok((await page.locator(".brand").boundingBox()).y >= 47, "header overlaps the safe area");
    await page.goto(base + "/signin");
    await fit(page, width);
    await signIn(context);
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      for (const route of ["/", "/study", "/settings", "/library"]) {
        await page.goto(base + route);
        await fit(page, width);
        await page.evaluate(() => scrollTo(0, 600));
        await fit(page, width);
      }
    }
    await page.goto(base + "/settings#reminders");
    await page.getByText("In Safari, tap Share").waitFor();
    assert.ok(await page.getByRole("button", { name: "Send test reminder" }).isDisabled());
    await page.getByLabel("Daily reminder time").fill("17:45");
    await page.getByLabel("Time zone", { exact: true }).fill("America/Los_Angeles");
    await page.getByLabel("Minimum due cards").fill("2");
    await page.getByRole("button", { name: "Save schedule" }).tap();
    await page.getByText("Reminder schedule saved.").waitFor();
    assert.equal(await page.getByLabel("Daily reminder time").inputValue(), "17:45");
    assert.equal(await page.getByLabel("Time zone", { exact: true }).inputValue(), "America/Los_Angeles");
    assert.equal(await page.getByLabel("Minimum due cards").inputValue(), "2");
    const timing = page.getByLabel("Timing", { exact: true });
    await timing.selectOption("due");
    await page.locator("#reminder-estimate").waitFor();
    assert.ok(await page.getByLabel("Daily reminder time").isHidden());
    await fit(page, width);
    const saveSchedule = () => Promise.all([
      page.waitForEvent("domcontentloaded"),
      page.getByRole("button", { name: "Save schedule" }).tap()
    ]);
    await saveSchedule();
    await page.locator("#reminder-estimate").waitFor();
    assert.equal(await timing.inputValue(), "due");
    assert.ok(await page.getByRole("switch", { name: "Review reminders" }).isDisabled());
    await timing.selectOption("daily");
    assert.equal(await page.getByLabel("Daily reminder time").inputValue(), "17:45");
    await saveSchedule();
    await page.goto(base + "/study");
    await dock(page, ["[data-check]", "[data-teach], [data-reveal]"], height - 34);

    // Stepping out to Topics should not cost the answer in progress.
    const answer = page.locator("[data-answer-input]");
    // Create uses the normal server-backed pause. Subsequent edits in
    // this tab must take precedence over that original stored draft.
    if (await page.locator("[data-study-pause]").count()) {
      await answer.fill("Earlier thought");
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith("/study/pause") && r.request().method() === "POST"),
        page.locator('.top a[href="/learn"]').tap()
      ]);
      await page.locator(".create").waitFor();
      await page.locator('.top a[href="/study"]').tap();
      assert.equal(await answer.inputValue(), "Earlier thought");
    }
    const text = "Draft " + width + " · résumé";
    await answer.fill(text);
    await page.locator('.top a[href="/library"]').tap();
    await page.locator('.concept-index').waitFor();
    const stored = await page.evaluate(() => sessionStorage.getItem("scry.pending-answer"));
    assert.ok(stored && !stored.includes("résumé"), "tab draft must be sealed");
    await page.locator('.top a[href="/study"]').tap();
    await page.waitForFunction(text => document.querySelector("[data-answer-input]")?.value === text, text);
    await answer.fill("This belongs only to the current prompt.");

    const ideas = await context.request.get(base + "/api/v1/ideas?q=Apostles", {
      headers: { Authorization: "Bearer scry_demo_reading_agent_token" }
    }).then(response => response.json());
    const exactDeck = ideas.ideas.find(idea => idea.title === "Apostles' Creed");
    await page.goto(base + "/study/idea/" + exactDeck.id);
    assert.equal(await answer.inputValue(), "", "different questions cannot receive the draft");
    await page.locator("[data-reveal]").tap();
    await page.locator('[data-review][data-kind="exact"]').waitFor();
    await fit(page, width);
    await reviewActions(page, ["[data-again]", "[data-next]"], height - 34);
    await page.locator("[data-again]").tap();
    await page.locator("[data-answer-input]").waitFor();

    // Desktop Chrome has no iOS soft keyboard. Exercise its visual viewport
    // resize contract without rescaling the actual headed mobile page.
    await page.locator("[data-answer-input]").tap();
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, "height", { configurable: true, value: innerHeight - 300 });
      visualViewport.dispatchEvent(new Event("resize"));
    });
    try {
      await page.locator("[data-answer-input]").fill("a reasonably long multiline answer\n".repeat(12));
      await pause(180);
      await dock(page, ["[data-check]", "[data-reveal]"], height - 300);
      const positions = await page.evaluate(() => ({
        answer: document.querySelector("[data-answer-input]").getBoundingClientRect().bottom,
        dock: document.querySelector(".answer-actions").getBoundingClientRect().top
      }));
      assert.ok(positions.answer <= positions.dock, JSON.stringify(positions));
    } finally {
      await page.evaluate(() => {
        delete visualViewport.height;
        visualViewport.dispatchEvent(new Event("resize"));
      });
    }
    await dock(page, ["[data-check]", "[data-teach], [data-reveal]"], height - 34);

    await page.waitForFunction(() => navigator.serviceWorker.controller);
    assert.deepEqual(await page.evaluate(async () => {
      const owned = (await caches.keys()).filter(name => name.startsWith("scry-offline-"));
      return (await (await caches.open(owned[0])).keys()).map(request => new URL(request.url).pathname).sort();
    }), ["/offline", "/static/icon-192.png", "/static/offline.css"]);
    await page.goto(base + "/settings");
    await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
    await context.setOffline(true);
    await page.reload();
    await page.getByRole("heading", { name: "You’re offline." }).waitFor();
    assert.equal(await page.locator("[data-reminders], [name=csrf], .nav").count(), 0, "offline reload exposed a private page");
    assert.equal(await page.locator("main img").evaluate(img => img.naturalWidth), 192);
    await fit(page, width);
    await context.setOffline(false);
    await page.getByRole("link", { name: "Try again" }).tap();
    await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
    await Promise.all([
      page.waitForURL(base + "/"),
      page.getByRole("button", { name: "Sign out" }).tap()
    ]);
    await page.goto(base + "/settings");
    await page.getByRole("heading", { name: "Sign in" }).waitFor();
    await context.setOffline(true);
    await page.goto(base + "/settings");
    await page.getByRole("heading", { name: "You’re offline." }).waitFor();
    assert.equal(await page.locator("[name=password], [data-reminders]").count(), 0);
    console.log(`PASS ${width}×${height} · all routes fit, safe areas, keyboard geometry, exact-text retry, iOS guidance and offline privacy`);
  } finally {
    await context.close();
  }
}

function fakePushDevice() {
  const storage = "scry.s5.fixture-push";
  const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const current = () => {
    const data = JSON.parse(sessionStorage.getItem(storage));
    return data ? {
      endpoint: data.endpoint, toJSON: () => data,
      unsubscribe: async () => { sessionStorage.removeItem(storage); return true; }
    } : null;
  };
  PushManager.prototype.getSubscription = async () => current();
  PushManager.prototype.subscribe = async options => {
    if (!options.userVisibleOnly || options.applicationServerKey.length !== 65) throw Error("Invalid Web Push options");
    const key = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveKey"]);
    const data = {
      endpoint: "https://fcm.googleapis.com/wp/s5-" + crypto.randomUUID(),
      keys: {
        p256dh: encode(await crypto.subtle.exportKey("raw", key.publicKey)),
        auth: encode(crypto.getRandomValues(new Uint8Array(16)))
      }
    };
    sessionStorage.setItem(storage, JSON.stringify(data));
    return current();
  };
}

async function capture() {
  const viewport = { width: 390, height: 844 };
  const { context, page } = await phone(viewport.width, viewport.height, {
    permissions: ["notifications"], recordVideo: { dir: tmp, size: viewport }
  });
  const video = page.video();
  const shot = name => page.screenshot({ path: path.join(out, name + ".png"), animations: "disabled" });
  await page.addInitScript(fakePushDevice);
  try {
    await signIn(context);
    await page.goto(base + "/study");
    await fit(page, viewport.width);
    await dock(page, ["[data-check]", "[data-teach], [data-reveal]"], viewport.height - 34);
    const prompt = await page.locator("#prompt").innerText();
    console.log("First demo prompt:", prompt);
    await pause(750);
    await page.locator("[data-answer-input]").tap();
    await page.keyboard.type(/NATO|phonetic/i.test(prompt) ? "Alpha" : "Time or money already spent that you cannot get back.", { delay: 16 });
    await page.locator("[data-check]").tap();
    await page.locator("[data-review]").waitFor();
    await fit(page, viewport.width);
    await reviewActions(page, ["[data-next]"], viewport.height - 34);
    await shot("mobile-study-light");
    await pause(1150);
    await page.locator("[data-next]").tap();
    await page.locator("[data-answer-input]").waitFor();
    await pause(600);
    const teaching = await page.locator("[data-teach]").count() > 0;
    if (teaching) {
      await page.locator("[data-teach]").tap();
      await page.locator("[data-learn][data-phase=teach]").waitFor();
    } else {
      await page.locator("[data-reveal]").tap();
      await page.getByText("No answer given.").waitFor();
    }
    await pause(950);
    await page.getByRole("navigation", { name: "Footer" }).getByRole("link", { name: "Settings" }).tap();
    const themeSave = page.waitForResponse(response => response.url().endsWith("/settings/theme") && response.request().method() === "POST");
    await pause(650);
    await page.getByText("Dark", { exact: true }).tap();
    assert.ok((await themeSave).status() < 400);
    assert.deepEqual(await page.locator('meta[name="theme-color"]').evaluateAll(nodes => nodes.map(node => node.content)), ["#0E1115"]);
    await pause(700);
    await page.locator(".nav").getByRole("link", { name: "Study" }).tap();
    if (teaching) {
      await page.locator("[data-learn][data-phase=teach]").waitFor();
    } else {
      await page.getByText("No answer given.").waitFor();
      await reviewActions(page, ["[data-next]"], viewport.height - 34);
    }
    await fit(page, viewport.width);
    await shot("mobile-study-dark");
    await pause(1000);
    await page.getByRole("navigation", { name: "Footer" }).getByRole("link", { name: "Settings" }).tap();
    await page.locator("#reminders").evaluate(node => node.scrollIntoView({ block: "start" }));
    const toggle = page.getByRole("switch", { name: "Review reminders" });
    await tapTarget(page.locator(".reminders-controls .check"));
    await tapTarget(page.getByRole("button", { name: "Send test reminder" }));
    await pause(600);
    await toggle.tap();
    await page.getByText("On for your account. Turning off stops reminders on all devices.").waitFor();
    await page.getByRole("button", { name: "Send test reminder" }).tap();
    await page.getByText("Test reminder sent.").waitFor();
    await fit(page, viewport.width);
    await shot("mobile-settings-push");
    await pause(2600);

  } finally {
    await context.close();
  }
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", await video.path(), "-vf",
    "fps=30,tpad=stop_mode=clone:stop_duration=14", "-t", "14", "-c:v", "libx264", "-crf", "19",
    "-preset", "fast", "-pix_fmt", "yuv420p", "-movflags", "+faststart", path.join(out, "walkthrough.mp4")]);
  console.log("PASS 390×844 · Check, Next, resume Study, dark appearance, Web Push enrollment and explicit test send");
}

try {
  for (let i = 0; ; i++) {
    if (server.exitCode !== null || i === 100) throw Error("Scry failed to start");
    if (await fetch(base + "/healthz").then(response => response.ok, () => false)) break;
    await pause(100);
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", headless: false,
    args: ["--no-sandbox", "--disable-background-networking", "--window-size=520,950"]
  });
  await verify(390, 844);
  await verify(375, 812);
  await verify(320, 640);
  await capture();
  assert.deepEqual(problems, []);
  console.log("PASS · 0 console, page, CSP or HTTP errors");
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    server.kill();
    await once(server, "exit");
  }
  await rm(tmp, { recursive: true, force: true });
}

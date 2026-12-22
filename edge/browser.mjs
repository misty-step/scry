import { chromium } from "../scripts/node_modules/playwright-core/index.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const origin = process.argv[2] || "http://localhost:8787";
assert(
  [
    "http://localhost:8787",
    "https://scry-cf-preview-20433793.misty-step.workers.dev",
  ].includes(origin),
);
const browser = await chromium.launch({
  channel: "chrome",
  headless: false,
  args: [
    "--user-agent=Mozilla/5.0 MistyStep-QA/1.0",
    "--no-sandbox",
    "--disable-dev-shm-usage",
  ],
});
for (const width of [1280, 390]) {
  const ctx = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 800 },
    reducedMotion: "reduce",
  });
  const p = await ctx.newPage();
  const dev = await ctx.newCDPSession(p);
  await dev.send("WebAuthn.enable");
  await dev.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  p.setDefaultTimeout(15000);
  p.on("pageerror", (err) => console.error(err.message));
  p.on("response", (r) => {
    if (r.status() >= 400) console.error(r.status(), new URL(r.url()).pathname);
  });
  const snap = async (label) => {
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: "/tmp/" + width + "-" + label + ".png" });
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  };
  try {
    await p.goto(origin);
    await snap("home");
    await p.locator('a.btn-accent[href="/signup"]').click();
    await p.waitForLoadState("domcontentloaded");
    await p.getByRole("button", { name: "Start my free trial" }).waitFor();
    assert.equal(await p.locator("#pass").count(), 0);
    await p.goto(origin + "/signin");
    await p.locator("#sample").click();
    await p.locator("#begin").waitFor();
    await snap("empty");
    await p.locator("#begin").click();
    await p.locator("textarea").fill("I met a traveller from an antique land");
    await snap("study");
    await p.locator("#answer button[type=submit]").click();
    await p.getByRole("heading", { name: "Correct", exact: true }).waitFor();
    await snap("review");
    await p.locator("#finish").click();
    await p.locator('a[href="/library"]').first().click();
    await p.locator("#search").waitFor();
    await snap("library");
    assert.equal(await p.locator("#list .entry").count(), 1);
    await p.locator("#theme").click();
    await p.locator("#theme:not(:disabled)").waitFor();
    assert.equal(
      await p.evaluate(() => document.documentElement.dataset.theme),
      "dark",
    );
    await snap("dark");
    await p.locator('[aria-label="Settings"]').click();
    await p.locator('a[href="/progress"]').click();
    await p.getByText("14 cards · 1 review", { exact: true }).waitFor();
    assert.equal(await p.locator(".tabs [aria-current]").count(), 0);
    await p.locator('a[href="/billing"]').click();
    await p.getByRole("heading", { name: "Free trial" }).waitFor();
    await snap("billing");
    await p.locator('main a[href="/settings"]').click();
    await p.locator("#backup").click();
    await p.locator("#discard").waitFor();
    const backup = await ctx.request.get(origin + "/api/backup");
    assert.equal(backup.status(), 200);
    assert.equal((await backup.json()).tables.reviews.length, 1);
    await p.locator("#discard").click();
    await p.locator("#discard").waitFor({ state: "detached" });
    assert.equal((await ctx.request.get(origin + "/api/backup")).status(), 404);
    await p.locator("#register").click();
    await p.getByText("1 passkey saved").waitFor();
    await p.locator("#out").click();
    await p.waitForURL(origin + "/");
    await p.locator('a[href="/signin"]').click();
    await p.locator("#pass").click();
    await p.locator("textarea").waitFor();
    const data = await (await ctx.request.get(origin + "/api/v1/stats")).json();
    assert.equal(data.reviews.all.total, 1);
    const key = await (
      await ctx.request.post(origin + "/api/keys", {
        data: { name: "CLI check" },
        headers: { Origin: origin },
      })
    ).json();
    assert(key.key);
    const stats = JSON.parse(
      execFileSync("../bin/scry-cli", ["--json", "stats"], {
        env: { ...process.env, SCRY_API_TOKEN: key.key, SCRY_URL: origin },
      }),
    );
    assert.equal(stats.library.items, 14);
    console.log(
      width,
      "passed: sign-in, exact study, library, progress + billing, R2 backup + delete, passkey recovery, CLI",
    );
  } catch (e) {
    console.error((await p.locator("body").innerText()).slice(-400));
    throw e;
  } finally {
    await ctx.close();
  }
}
await browser.close();

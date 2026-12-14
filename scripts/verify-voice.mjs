#!/usr/bin/env node
// [VOICE-1] Run after make build and npm --prefix scripts ci:
// node scripts/verify-voice.mjs /tmp/scry-voice-proof
// Set SCRY_VOICE_WAV for a synthetic spoken phrase, or use the generated
// tone. Chrome captures the fixture, and Scry runs with its test adapters.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright-core";

const tmp = await mkdtemp(path.join(os.tmpdir(), "scry-mic-"));
const out = path.resolve(process.argv[2] || "/tmp/scry-voice-proof");
const port = Number(process.env.SCRY_PROOF_PORT || 19341);
const bin = path.resolve(process.env.SCRY_BIN || "bin/scry");
const audio = path.resolve(process.env.SCRY_VOICE_WAV || path.join(tmp, "tone.wav"));
const results = [];

// Three seconds of non-silent, mono 16-bit PCM. Chrome streams this
// through getUserMedia and Scry must encode its own recording from it.
function tone() {
  const rate = 16000, size = rate * 3 * 2, file = Buffer.alloc(44 + size);
  file.write("RIFF"); file.writeUInt32LE(36 + size, 4); file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24); file.writeUInt32LE(2 * rate, 28);
  file.writeUInt16LE(2, 32); file.writeUInt16LE(16, 34);
  file.write("data", 36); file.writeUInt32LE(size, 40);
  for (let i = 0; i < size / 2; i++) file.writeInt16LE(Math.sin(2 * Math.PI * 440 * i / rate) * 12000, 44 + i * 2);
  return file;
}

async function run(browser, phone, colorScheme) {
  const name = (phone ? "phone-" : "desktop-") + colorScheme;
  const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const base = "http://127.0.0.1:" + port;
  const server = spawn(bin, [], { stdio: "ignore", env: {
    HOME: tmp, PATH: process.env.PATH, PORT: String(port), SCRY_MODE: "test",
    SCRY_DB: path.join(tmp, name + ".db"), SCRY_SEED_DEMO: "1",
    SCRY_TEST_SPEECH: "Alfa", SCRY_TEST_JUDGMENTS: "right",
  } });
  const exited = once(server, "exit");
  let ctx, video;
  try {
    for (let i = 0; ; i++) {
      assert.ok(i < 100 && server.exitCode === null, "Scry did not start");
      const health = await fetch(base + "/healthz").then(r => r.json(), () => null);
      if (health?.mode === "test" && health.database === "ok") break;
      await wait(100);
    }
    ctx = await browser.newContext({ viewport, colorScheme, isMobile: phone, hasTouch: phone,
      reducedMotion: colorScheme === "dark" ? "reduce" : "no-preference",
      recordVideo: { dir: tmp, size: viewport } });
    const signIn = await ctx.request.post(base + "/signin", {
      form: { email: "phaedrus@example.com", password: "know-thyself", next: "/library" },
    });
    assert.ok(signIn.ok());
    await ctx.grantPermissions(["microphone"], { origin: base });
    const page = await ctx.newPage();
    video = page.video();
    page.setDefaultTimeout(6000);
    const errors = [], uploads = [], grades = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => {
      if (r.method() !== "POST") return;
      const route = new URL(r.url()).pathname;
      if (route === "/study/speech") uploads.push(r.postDataBuffer());
      if (route === "/study/answer" || route === "/study/learn/answer") grades.push(route);
    });
    await page.addInitScript(() => {
      // Observe the actual tracks so a hidden recorder can't pass as stopped.
      window.tracks = [];
      // Observe the real recorder startup. A mic opened while the worklet
      // is loading can lose the beginning of a short answer.
      const load = Worklet.prototype.addModule;
      Worklet.prototype.addModule = async function (...args) {
        await load.apply(this, args);
        window.recorderReady = true;
      };
      const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        window.startedReady = !!window.recorderReady;
        window.recorderReady = false;
        const stream = await capture(constraints);
        // A disabled live Chrome track emits digital silence through the
        // real Web Audio graph. Permission is still granted throughout.
        if (window.silentMic) stream.getAudioTracks()[0].enabled = false;
        window.requestedInput = constraints.audio.deviceId?.exact;
        window.tracks.push(...stream.getAudioTracks());
        return stream;
      };
    });
    const q = selector => page.locator(selector);
    const mic = q("[data-mic]"), draft = q("[data-answer-input]");
    const settle = async () => {
      await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
      await wait(250); // allow the prefetched card's local entrance to finish
    };
    const click = el => phone ? el.tap() : el.click();
    const snapshot = async step => {
      await wait(230);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + " overflow at " + step);
      await page.screenshot({ path: path.join(out, name + "-" + step + ".png") });
    };
    const start = async () => {
      await click(mic);
      await q('[data-voice-state="listening"]').waitFor();
      assert.ok(await page.evaluate(() => window.startedReady), "mic opened before the recorder was ready");
      assert.ok(await page.evaluate(() => window.tracks.some(t => t.readyState === "live")));
      assert.ok(await draft.or(q("[data-learn-input]")).evaluate(el => el.readOnly));
    };
    const released = () => page.waitForFunction(() => window.tracks.every(t => t.readyState === "ended"));
    await page.goto(base + "/study");
    await mic.waitFor();
    const box = await mic.boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44);
    assert.equal(await q(".shortcuts-trigger").isVisible(), !phone);
    assert.equal(await q(".session-tick:visible").count(), Number(await q("[data-session-gauge]").getAttribute("data-total")));
    assert.equal(await q("[data-session-ratio]").count(), 0);
    if (phone) assert.ok(await draft.evaluate(el => document.activeElement !== el));
    const disc = q(".study-phase summary");
    if (phone) await disc.tap(); else await disc.hover();
    await q("[data-card-state]").waitFor();
    assert.equal(await q("[data-card-state]").innerText(), await disc.getAttribute("aria-label"));
    await snapshot("phase");
    await page.keyboard.press("Escape");
    await q("[data-card-state]").waitFor({ state: "hidden" });
    assert.deepEqual(uploads, []);
    assert.equal(await page.evaluate(() => window.tracks.length), 0);

    await draft.fill("Keep this");
    await page.evaluate(() => { window.silentMic = true; });
    await start();
    await q("[data-voice-label]").filter({ hasText: "No sound" }).waitFor();
    await snapshot("silent");
    await click(mic);
    await released();
    await q("[data-status]").filter({ hasText: /no sound/i }).waitFor();
    const picker = q("[data-voice-input]");
    await picker.waitFor();
    await snapshot("choose-mic");
    assert.equal(await draft.inputValue(), "Keep this");
    assert.ok(await draft.isEditable());
    const chosen = await picker.locator("option").last().getAttribute("value");
    assert.ok(chosen);
    await picker.selectOption(chosen);
    await page.evaluate(() => { window.silentMic = false; });
    assert.equal(await page.evaluate(() => window.tracks.length), 1, "changing mic must not record");
    assert.deepEqual(uploads, []);
    assert.deepEqual(grades, []);

    // Delay only the response to make the real pending state observable.
    const delayTranscript = () => page.route("**/study/speech", async route => {
      const response = await route.fetch();
      await wait(800);
      await route.fulfill({ response });
    }, { times: 1 });
    await delayTranscript();
    await start();
    assert.equal(await page.evaluate(() => window.requestedInput), chosen);
    assert.equal(await picker.count(), 0);
    await wait(1100);
    await snapshot("listening");
    await click(mic);
    await q('[data-voice-state="transcribing"]').waitFor();
    await released();
    await snapshot("transcribing");
    await page.waitForFunction(() => document.querySelector("[data-answer-input]").value === "Keep this Alfa");
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].toString("ascii", 0, 4), "RIFF");
    assert.equal(uploads[0].toString("ascii", 8, 12), "WAVE");
    const seconds = (uploads[0].length - 44) / 32000;
    assert.ok(seconds >= 1, "lost audio after Listening (" + seconds + "s recorded)");
    assert.ok(await draft.isEditable());
    await snapshot("draft");
    assert.equal(grades.length, 0);
    await draft.fill("Alfa.");
    if (phone) await click(q("[data-check]")); else await draft.press("Enter");
    await q("[data-review]").waitFor();
    assert.deepEqual(grades, ["/study/answer"]);
    await snapshot("review");
    await click(q("[data-next]"));
    await q("[data-session]:not([data-unconfirmed-card]) [data-answer-input]").waitFor();
    await settle();
    if (phone) await page.setViewportSize({ width: 320, height: 700 });
    await draft.fill("Keep this");
    await start();
    await click(q("[data-voice-cancel]"));
    await released();
    await snapshot("cancelled");
    assert.equal(await draft.inputValue(), "Keep this");
    assert.equal(uploads.length, 1);

    await ctx.clearPermissions();
    await ctx.grantPermissions([], { origin: base });
    assert.equal(await page.evaluate(async () => (await navigator.permissions.query({ name: "microphone" })).state), "denied");
    await click(mic);
    await q("[data-status]").filter({ hasText: /microphone|permission/i }).waitFor();
    await snapshot("denied");
    assert.equal(await draft.inputValue(), "Keep this");
    assert.equal(uploads.length, 1);
    await ctx.grantPermissions(["microphone"], { origin: base });
    await page.route("**/study/speech", r => r.fulfill({ status: 503, json: { error: "Try typing instead." } }), { times: 1 });
    await start();
    await wait(850);
    await click(mic);
    await released();
    await q("[data-status]").filter({ hasText: /try|type|typing/i }).waitFor();
    await snapshot("unavailable");
    assert.equal(await draft.inputValue(), "Keep this");
    assert.equal(uploads.length, 2);
    await start();
    await wait(1000);
    await click(mic);
    await released();
    await page.waitForFunction(() => document.querySelector("[data-answer-input]").value === "Keep this Alfa");
    await snapshot("retry");
    assert.equal(uploads.length, 3);
    assert.equal(grades.length, 1);

    // Move a real lesson into practice. A cancelled response must not
    // replace the learner's draft, even after the upload has reached Scry.
    await page.goto(base + "/study/idea/6"); // seeded first-principles lesson
    await click(q("[data-teach]"));
    await q(".learn-head").waitFor();
    await settle();
    await click(q("[data-learn-check]"));
    const practice = q("[data-learn-input]");
    await practice.waitFor();
    await settle();
    await practice.fill("My own words");
    await delayTranscript();
    await start();
    await wait(900);
    await snapshot("lesson");
    await Promise.all([page.waitForRequest("**/study/speech"), click(mic)]);
    await released();
    await click(q("[data-voice-cancel]"));
    await wait(1100);
    assert.equal(await practice.inputValue(), "My own words");
    assert.ok(await practice.isEditable());
    assert.equal(uploads.length, 4);
    assert.deepEqual(grades, ["/study/answer"]);
    assert.deepEqual(errors, []);
    results.push({ name, uploadBytes: uploads.map(b => b.length), grades });
    console.log(name, "passed silent input, microphone switch, capture, edit, grade, cancellation, denied permission, retry and late lesson response");
  } finally {
    await ctx?.close();
    await video?.saveAs(path.join(out, name + ".webm"));
    if (server.exitCode === null) server.kill();
    await exited;
  }
}

let browser;
try {
  await mkdir(out, { recursive: true });
  if (!process.env.SCRY_VOICE_WAV) await writeFile(audio, tone());
  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome",
    headless: process.env.HEADLESS === "1", args: ["--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + audio] });
  for (const phone of [true, false]) for (const color of ["light", "dark"]) await run(browser, phone, color);
  await writeFile(path.join(out, "report.json"), JSON.stringify(results, null, 2));
} finally {
  await browser?.close();
  await rm(tmp, { recursive: true, force: true });
}

/** The study submit action and answer box stay in view on short and long cards across laptops and phones, and Enter still submits. */
import { existsSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { root } from '../scripts/host.mjs';
import { world, type World } from './world.ts';

const CHROMIUM = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser'].find((p): p is string => !!p && existsSync(p));
const FLAGS = ['--disable-features=IsolateSandboxedIframes', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

const SHORT_PROMPT = 'What gas makes up most of Earth’s atmosphere?';
const LONG_PROMPT = 'In distributed consensus protocols like Raft, why is a newly elected leader prohibited from committing log entries from previous terms solely by counting replicas that hold them, and why must it instead wait until an entry from its own current term has been replicated to a majority of servers before treating earlier entries as safely committed? Explain the exact safety counterexample that occurs if that rule is relaxed.';
const VERY_LONG_PROMPT = 'In nineteenth-century marine navigation, why did carrying an accurate shipboard chronometer set to Greenwich Mean Time allow a navigator to determine longitude from a single midday sighting of the sun, whereas measuring the sun’s maximum altitude alone could establish only the ship’s latitude north or south of the equator? Furthermore, how did a constant clock drift of four seconds per day accumulate into a dangerous positional error over a three-month Atlantic voyage near the equator, and why did lunar distance tables remain an essential cross-check at sea?';
const LONG_ANSWER = 'Because a leader from an earlier term could have replicated an entry to a majority without committing it, and a later leader elected from a different quorum could overwrite that entry unless an entry from the current term is first committed on a majority, locking in the entire prefix via the Log Matching Property.';

const DESKTOP_SIZES = [
  { name: 'laptop 1366x768', width: 1366, height: 768 },
  { name: 'laptop 1280x720', width: 1280, height: 720 },
  { name: 'laptop 1280x650', width: 1280, height: 650 },
];
const PHONE_SIZES = [
  { name: 'phone 390x844', width: 390, height: 844 },
  { name: 'phone keyboard 390x520', width: 390, height: 520 },
];

const freePort = () => new Promise<number>((ok, fail) => {
  const s = createNetServer().once('error', fail).listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); });
});
const settled = (page: Page) => page.evaluate(async () => {
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
});

let w: World, vite: ViteDevServer, browser: Browser, base: string, email: string;
const qids: Record<string, string> = {};

beforeAll(async () => {
  if (!CHROMIUM) throw new Error('No Chromium binary found; set CHROMIUM to run study layout tests.');
  const vport = await freePort();
  base = `http://localhost:${vport}/`;
  w = await world({ MOUNTS: `${base},http://127.0.0.1:${vport}/` });
  const proxy = Object.fromEntries(['/api', '/media', '/speech'].map((p) => [p, { target: w.url.slice(0, -1), changeOrigin: false }]));
  vite = await createViteServer({ configFile: `${root}vite.config.ts`, logLevel: 'silent', server: { port: vport, strictPort: true, host: '127.0.0.1', proxy } });
  await vite.listen();

  email = 'layout@example.test';
  const headers = { origin: base.slice(0, -1), 'content-type': 'application/json', 'x-scry-tz': 'America/Chicago' };
  await fetch(`${base}api/auth/email-otp/send-verification-otp`, { method: 'POST', headers, body: JSON.stringify({ email, type: 'sign-in' }) });
  const { code } = (await (await fetch(`${base}api/local/code?email=${encodeURIComponent(email)}`)).json()) as { code: string };
  const signIn = await fetch(`${base}api/auth/sign-in/email-otp`, { method: 'POST', headers, body: JSON.stringify({ email, otp: code }) });
  if (!signIn.ok) throw new Error('sign-in failed: ' + (await signIn.text()));
  const cookie = signIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const call = async <T = any>(name: string, input: unknown): Promise<T> => {
    const r = await fetch(`${base}api/v2/${name}`, { method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify(input) });
    const j = (await r.json()) as T & { error?: { message: string } };
    if (!r.ok) throw new Error(`${name}: ${j.error?.message}`);
    return j;
  };
  await call('me', {});
  const made = await call<{ ideas: string[] }>('write_topic', {
    title: 'Study Layout Cards',
    kind: 'subject',
    about: 'Short and long questions for viewport fit checks',
    start: true,
    ideas: [
      {
        title: 'Short',
        claim: 'Nitrogen makes up most of Earth’s atmosphere.',
        text: 'About 78% of air is nitrogen.',
        kind: 'fact',
        why: 'About 78% by volume.',
        questions: [{ rung: 3, prompt: SHORT_PROMPT, answer: 'Nitrogen', parts: [{ says: 'Nitrogen', core: true }], why: 'About 78% by volume.', body: { kind: 'recall', accept: [], long: false } }],
      },
      {
        title: 'Long',
        claim: 'Raft only commits previous-term entries indirectly via a current-term entry replicated to a majority.',
        text: 'Figure 8 of the Raft paper shows why.',
        kind: 'concept',
        why: 'Otherwise a later leader can overwrite an uncommitted majority entry.',
        questions: [{ rung: 3, prompt: LONG_PROMPT, answer: 'A current-term entry on a majority anchors all prior entries.', parts: [{ says: 'Commits previous-term entries only via a current-term majority', core: true }], why: 'Raft Figure 8.', body: { kind: 'recall', accept: [], long: true } }],
      },
      {
        title: 'VeryLong',
        claim: 'Chronometer time difference from Greenwich gives longitude; drift accumulates directly into positional error.',
        text: 'Every 4 seconds is 1 arcminute of longitude.',
        kind: 'concept',
        why: 'Earth rotates 15 degrees per hour.',
        questions: [{ rung: 3, prompt: VERY_LONG_PROMPT, answer: 'Chronometer compares local solar noon to Greenwich time; 4 s/day over 90 days is 1.5 degrees.', parts: [{ says: '15 degrees per hour from Greenwich time', core: true }], why: 'Longitude is time difference.', body: { kind: 'recall', accept: [], long: true } }],
      },
      {
        title: 'LongOrder',
        claim: 'Raft leader election and log commitment proceed in strict order.',
        text: 'Consensus steps.',
        kind: 'concept',
        why: 'Order ensures safety.',
        questions: [{
          rung: 2,
          prompt: 'In distributed consensus protocols like Raft, when a follower’s election timeout expires without hearing a valid heartbeat from the current leader, place the following protocol steps in the exact chronological order required before a newly elected leader may safely treat a previous-term entry as committed across the cluster:',
          answer: 'Increment term, Request votes, Append current-term entry, Commit prefix',
          parts: [],
          why: 'Safety requires a current-term commit.',
          body: {
            kind: 'order',
            items: [
              'Increment currentTerm, transition to candidate, and vote for self',
              'Send RequestVote RPCs with lastLogIndex and lastLogTerm to peers',
              'Win a majority quorum and append a new entry from the current term',
              'Replicate the current-term entry to a majority so prior entries commit',
            ],
          },
        }],
      },
    ],
  });
  for (const idea of made.ideas) {
    await call('learned', { idea });
    const detail = await call<{ title: string; questions: { id: string }[] }>('idea', { id: idea });
    qids[detail.title] = detail.questions[0]!.id;
  }

  browser = await chromium.launch({ executablePath: CHROMIUM, args: FLAGS });
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await vite?.close();
  await w?.stop();
});

async function signedInContext(vp: { width: number; height: number; phone: boolean }, dark = false) {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: 2,
    isMobile: vp.phone,
    hasTouch: vp.phone,
    colorScheme: dark ? 'dark' : 'light',
    timezoneId: 'America/Chicago',
  });
  const headers = { origin: base.slice(0, -1) };
  await context.request.post(`${base}api/auth/email-otp/send-verification-otp`, { headers, data: { email, type: 'sign-in' } });
  const { code } = (await (await context.request.get(`${base}api/local/code?email=${encodeURIComponent(email)}`)).json()) as { code: string };
  const signed = await context.request.post(`${base}api/auth/sign-in/email-otp`, { headers, data: { email, otp: code } });
  if (!signed.ok()) throw new Error('sign-in failed');
  return context;
}

async function checkGroup(sizes: { name: string; width: number; height: number }[], phone: boolean) {
  const context = await signedInContext({ ...sizes[0]!, phone });
  const page = await context.newPage();
  const navClearance = phone ? 44 : 64;
  try {
    for (const card of ['Short', 'Long', 'VeryLong'] as const) {
      await page.setViewportSize({ width: sizes[0]!.width, height: sizes[0]!.height });
      await page.goto(`${base}?q=${qids[card]}`);
      await page.waitForSelector('main textarea');
      const box = page.locator('main textarea').first();

      const measure = () => page.evaluate(() => {
        const main = document.querySelector('main')!;
        const h1 = main.querySelector('h1')!;
        const words = h1.closest('section')!;
        const form = main.querySelector('form')!;
        const action = (form.querySelector('button[type=submit]') ?? form.querySelector('button')) as HTMLElement | null;
        const rect = (el: Element | null) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, height: r.height };
        };
        return {
          innerH: window.innerHeight,
          mainOver: main.scrollHeight - main.clientHeight,
          font: parseFloat(getComputedStyle(h1).fontSize),
          words: rect(words)!,
          form: rect(form)!,
          action: rect(action)!,
          hasSubmit: !!form.querySelector('button[type=submit]'),
        };
      });

      for (const vp of sizes) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await box.fill('');
        await settled(page);
        const empty = await measure();
        expect(empty.mainOver, `${vp.name} ${card} empty mainOver`).toBeLessThanOrEqual(1);
        expect(empty.words.top, `${vp.name} ${card} empty words below nav`).toBeGreaterThanOrEqual(navClearance - 1);
        expect(empty.form.top, `${vp.name} ${card} empty form below words`).toBeGreaterThanOrEqual(empty.words.bottom - 1);
        expect(empty.form.bottom, `${vp.name} ${card} empty form in viewport`).toBeLessThanOrEqual(empty.innerH + 1);
        expect(empty.action.bottom, `${vp.name} ${card} empty action in viewport`).toBeLessThanOrEqual(empty.innerH + 1);

        await box.fill('Nitrogen');
        await settled(page);
        const shortAns = await measure();
        expect(shortAns.hasSubmit, `${vp.name} ${card} short submit shown`).toBe(true);
        expect(shortAns.action.bottom, `${vp.name} ${card} short submit in viewport`).toBeLessThanOrEqual(shortAns.innerH + 1);
        expect(shortAns.form.top, `${vp.name} ${card} short form below words`).toBeGreaterThanOrEqual(shortAns.words.bottom - 1);
        expect(shortAns.font, `${vp.name} ${card} short no font jump`).toBe(empty.font);

        await box.fill(LONG_ANSWER);
        await settled(page);
        const longAns = await measure();
        expect(longAns.hasSubmit, `${vp.name} ${card} long submit shown`).toBe(true);
        expect(longAns.mainOver, `${vp.name} ${card} long mainOver`).toBeLessThanOrEqual(1);
        expect(longAns.words.top, `${vp.name} ${card} long words below nav`).toBeGreaterThanOrEqual(navClearance - 1);
        expect(longAns.form.top, `${vp.name} ${card} long form below words`).toBeGreaterThanOrEqual(longAns.words.bottom - 1);
        expect(longAns.form.bottom, `${vp.name} ${card} long form in viewport`).toBeLessThanOrEqual(longAns.innerH + 1);
        expect(longAns.action.top, `${vp.name} ${card} long submit top in viewport`).toBeGreaterThanOrEqual(0);
        expect(longAns.action.bottom, `${vp.name} ${card} long submit in viewport`).toBeLessThanOrEqual(longAns.innerH + 1);
        expect(longAns.font, `${vp.name} ${card} long no font jump`).toBe(empty.font);
      }
    }

    // Structured question (Order) with long prompt and Done button
    await page.setViewportSize({ width: sizes[0]!.width, height: sizes[0]!.height });
    await page.goto(`${base}?q=${qids.LongOrder}`);
    await page.waitForSelector('main h1');
    for (const vp of sizes) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await settled(page);
      const order = await page.evaluate(() => {
        const main = document.querySelector('main')!;
        const words = main.querySelector('h1')!.closest('section')!;
        const done = [...main.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Done')!;
        return {
          innerH: window.innerHeight,
          mainOver: main.scrollHeight - main.clientHeight,
          wordsTop: words.getBoundingClientRect().top,
          doneBottom: done.getBoundingClientRect().bottom,
        };
      });
      expect(order.mainOver, `${vp.name} LongOrder mainOver`).toBeLessThanOrEqual(1);
      expect(order.wordsTop, `${vp.name} LongOrder words below nav`).toBeGreaterThanOrEqual(navClearance - 1);
      expect(order.doneBottom, `${vp.name} LongOrder Done in viewport`).toBeLessThanOrEqual(order.innerH + 1);
    }
  } finally {
    await context.close();
  }
}

describe('study screen viewport fit', () => {
  it('keeps the submit button and answer box in view without overlap on laptop viewports', () => checkGroup(DESKTOP_SIZES, false), 60_000);
  it('keeps the submit button and answer box in view without overlap on phone and simulated keyboard viewports', () => checkGroup(PHONE_SIZES, true), 60_000);

  it('keeps the submit button in view at 150% text size with a hint on a tight phone keyboard viewport, and submits on Enter', async () => {
    const context = await signedInContext({ width: 390, height: 520, phone: true }, true);
    const page = await context.newPage();
    try {
      await page.goto(`${base}?q=${qids.Long}`);
      await page.waitForSelector('main textarea');
      await settled(page);
      await page.getByRole('button', { name: 'Hint' }).click();
      await page.waitForTimeout(250);
      const box = page.locator('main textarea').first();
      await box.fill(LONG_ANSWER);
      await page.evaluate(() => { document.documentElement.style.fontSize = '24px'; });
      await settled(page);

      const tight = await page.evaluate(() => {
        const main = document.querySelector('main')!;
        const words = main.querySelector('h1')!.closest('section')!;
        const form = main.querySelector('form')!;
        const send = form.querySelector('button[type=submit]')!;
        return {
          innerH: window.innerHeight,
          mainOver: main.scrollHeight - main.clientHeight,
          wordsTop: words.getBoundingClientRect().top,
          wordsBottom: words.getBoundingClientRect().bottom,
          formTop: form.getBoundingClientRect().top,
          sendBottom: send.getBoundingClientRect().bottom,
        };
      });
      expect(tight.mainOver).toBeLessThanOrEqual(1);
      expect(tight.wordsTop).toBeGreaterThanOrEqual(43);
      expect(tight.formTop).toBeGreaterThanOrEqual(tight.wordsBottom - 1);
      expect(tight.sendBottom).toBeLessThanOrEqual(tight.innerH + 1);

      // Reset font size and verify Enter still submits as before
      await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
      await box.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('main')?.dataset.phase === 'told', undefined, { timeout: 10_000 });
    } finally {
      await context.close();
    }
  }, 30_000);
});

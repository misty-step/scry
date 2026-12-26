/** The study screen keeps the submit control in view, the question readable, and the layout steady while typing on long cards. */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium, webkit, type Browser, type Page } from 'playwright-core';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundleServer } from '../scripts/bundle.mjs';
import { host, root } from '../scripts/host.mjs';
import { models, type Models } from './models.ts';

const FLAGS = ['--disable-features=IsolateSandboxedIframes', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const BROWSERS = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser'].filter((p): p is string => Boolean(p && existsSync(p)));

const SHORT_Q = 'What causes a thundercloud to separate positive and negative electric charges?';
const LONG_Q = 'In maritime meteorology and high-altitude atmospheric physics, when supercooled water droplets, graupel pellets, and tiny ice crystals collide repeatedly inside a rapidly rising updraft above the freezing level, what specific physical mechanism transfers negative charge onto the heavier falling graupel while carrying positive charge upward to the anvil of the storm?';
const XLONG_Q = (LONG_Q + ' Explain also how the reversal temperature threshold determines which particle acquires negative charge and why the resulting dipole structure eventually initiates stepped leaders toward the ground.').slice(0, 595);

const SHORT_ANS = 'Ice crystals colliding with graupel in updrafts.';
const LONG_ANS = 'Collisions between falling soft hail pellets called graupel and rising ice crystals in the presence of supercooled liquid water transfer negative charge to the heavier graupel below the reversal temperature, while the lighter positively charged crystals are lofted upward to the cloud top, building a strong vertical electric field.';

const VIEWPORTS = [
  { name: 'desktop 1440x900', phone: false, size: { width: 1440, height: 900 } },
  { name: 'laptop 1366x768', phone: false, size: { width: 1366, height: 768 } },
  { name: 'laptop 1280x720', phone: false, size: { width: 1280, height: 720 } },
  { name: 'laptop 1280x650', phone: false, size: { width: 1280, height: 650 } },
  { name: 'phone 390x844', phone: true, size: { width: 390, height: 844 } },
  { name: 'phone keyboard 390x520', phone: true, size: { width: 390, height: 520 } },
] as const;

interface Layout {
  H: number;
  W: number;
  fit: string;
  mainScrollOver: number;
  h1Font: number;
  h1Top: number;
  h1Bottom: number;
  wordsTop: number;
  wordsBottom: number;
  wordsOverflowY: string;
  wordsCanReadAll: boolean;
  mainTop: number;
  mainBottom: number;
  navTop: number;
  navBottom: number;
  formTop: number | null;
  formBottom: number | null;
  formScrollOver: number;
  btnTop: number;
  btnBottom: number;
  btnLeft: number;
  btnRight: number;
  btnHeight: number;
  btnWidth: number;
  restBottom: number;
  overlap: number;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function settled(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {})));
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
}

async function measure(page: Page): Promise<Layout> {
  return page.evaluate(() => {
    const main = document.querySelector('main')!;
    const h1 = main.querySelector('h1')!;
    const words = main.querySelector('main > section')! as HTMLElement;
    const part = main.querySelector('main > ul, [class*="part"]') as HTMLElement | null;
    const form = main.querySelector('form') as HTMLElement | null;
    const mainRow = (form?.parentElement ?? main.querySelector('[class*="main"]')) as HTMLElement | null;
    const btn = (main.querySelector('form button[type="submit"]') || main.querySelector('form button') || mainRow?.querySelector('button'))! as HTMLElement;
    const nav = document.querySelector('nav')!;
    const rest = (mainRow?.nextElementSibling && !mainRow.nextElementSibling.matches('p.sr') ? mainRow.nextElementSibling : main.querySelector('[class*="rest"]'))! as HTMLElement;
    const vv = window.visualViewport, vvTop = vv?.offsetTop ?? 0, vvH = Math.round(vv?.height ?? window.innerHeight);
    const mr = main.getBoundingClientRect(), wr = words.getBoundingClientRect(), hr = h1.getBoundingClientRect(), fr = form?.getBoundingClientRect() ?? null, pr = part?.getBoundingClientRect() ?? null, br = btn.getBoundingClientRect(), nr = nav.getBoundingClientRect(), rr = rest.getBoundingClientRect();
    const above = pr && pr.height > 0 ? Math.max(wr.bottom, pr.bottom) : wr.bottom;
    const below = fr ? fr.top : br.top;
    const overflowY = getComputedStyle(words).overflowY;
    let wordsCanReadAll = overflowY !== 'hidden';
    if (overflowY === 'auto' && words.scrollHeight > words.clientHeight + 1) {
      const prev = words.scrollTop;
      words.scrollTop = words.scrollHeight;
      wordsCanReadAll = words.scrollTop + words.clientHeight >= words.scrollHeight - 2;
      words.scrollTop = prev;
    }
    const formScrollOver = form && mainRow ? Math.max(0, Math.round(fr!.height - mainRow.clientHeight)) : 0;
    return {
      H: vvH,
      W: window.innerWidth,
      fit: main.dataset.fit ?? '',
      mainTop: Math.round(mr.top - vvTop),
      mainBottom: Math.round(mr.bottom - vvTop),
      mainScrollOver: main.scrollHeight - main.clientHeight,
      h1Font: Math.round(parseFloat(getComputedStyle(h1).fontSize) * 10) / 10,
      h1Top: Math.round(hr.top - vvTop),
      h1Bottom: Math.round(hr.bottom - vvTop),
      wordsTop: Math.round(wr.top - vvTop),
      wordsBottom: Math.round(wr.bottom - vvTop),
      wordsOverflowY: overflowY,
      wordsCanReadAll,
      navTop: Math.round(nr.top - vvTop),
      navBottom: Math.round(nr.bottom - vvTop),
      formTop: fr ? Math.round(fr.top - vvTop) : null,
      formBottom: fr ? Math.round(fr.bottom - vvTop) : null,
      formScrollOver,
      btnTop: Math.round(br.top - vvTop),
      btnBottom: Math.round(br.bottom - vvTop),
      btnLeft: Math.round(br.left),
      btnRight: Math.round(br.right),
      btnHeight: Math.round(br.height),
      btnWidth: Math.round(br.width),
      restBottom: Math.round(rr.bottom - vvTop),
      overlap: Math.max(0, Math.round(above - below)),
    };
  });
}

function assertInView(m: Layout, label: string) {
  expect(m.btnHeight, `${label}: submit button height`).toBeGreaterThan(0);
  expect(m.btnWidth, `${label}: submit button width`).toBeGreaterThan(0);
  expect(m.btnTop, `${label}: submit button top >= 0`).toBeGreaterThanOrEqual(0);
  expect(m.btnBottom, `${label}: submit button bottom <= viewport`).toBeLessThanOrEqual(m.H);
  expect(m.btnLeft, `${label}: submit button left >= 0`).toBeGreaterThanOrEqual(0);
  expect(m.btnRight, `${label}: submit button right <= viewport`).toBeLessThanOrEqual(m.W);
  if (m.formTop !== null && m.formBottom !== null) {
    expect(m.formTop, `${label}: answer box top >= 0`).toBeGreaterThanOrEqual(0);
    expect(m.formBottom, `${label}: answer box bottom <= viewport`).toBeLessThanOrEqual(m.H);
    expect(m.formScrollOver, `${label}: answer box never compressed`).toBe(0);
  }
  expect(m.restBottom, `${label}: quiet row in view`).toBeLessThanOrEqual(m.H);
  expect(m.mainScrollOver, `${label}: study screen does not overflow viewport`).toBeLessThanOrEqual(1);
  expect(m.overlap, `${label}: nothing covers question or options`).toBe(0);
  expect(m.mainTop, `${label}: study top aligned with visual viewport`).toBeGreaterThanOrEqual(-1);
  expect(m.mainBottom, `${label}: study bottom within visual viewport`).toBeLessThanOrEqual(m.H + 1);
  expect(m.navTop, `${label}: nav top visible in visual viewport`).toBeGreaterThanOrEqual(-1);
  expect(m.wordsTop, `${label}: question clears top nav`).toBeGreaterThanOrEqual(m.navBottom - 1);
  expect(m.wordsCanReadAll, `${label}: question can be read in full`).toBe(true);
  if (m.wordsOverflowY !== 'auto') {
    expect(m.h1Top, `${label}: full question below nav`).toBeGreaterThanOrEqual(m.navBottom - 1);
    expect(m.h1Bottom, `${label}: full question above answer box`).toBeLessThanOrEqual((m.formTop ?? m.btnTop) + 1);
  }
}

describe('study screen keeps answering controls in view on long cards', () => {
  let tmp = '', url = '', browser: Browser | null = null, safariBrowser: Browser | null = null, stand: Models | null = null, stopHost: (() => Promise<void>) | null = null;
  let cookie = '', tShort = '', tLong = '', tXLong = '', tOrder = '', tRecite = '', tSubmit = '', tRecall = '', tChoose = '', tSmallest = '', tNumbers = '';

  beforeAll(async () => {
    const baseTmp = join(homedir(), '.cache/tmp');
    await mkdir(baseTmp, { recursive: true });
    tmp = await mkdtemp(join(baseTmp, 'scry-fit-test-'));
    const [code] = await Promise.all([
      bundleServer(),
      build({ configFile: join(root, 'vite.config.ts'), logLevel: 'silent', build: { outDir: join(tmp, 'web'), emptyOutDir: true, sourcemap: false } }),
    ]);
    stand = await models();
    const port = await freePort();
    url = `http://localhost:${port}/`;
    const h = await host({ port, script: code, assets: join(tmp, 'web'), state: join(tmp, 'state'), mounts: url, quiet: true, env: { MODEL_API: stand.url, OPENROUTER_API_KEY: 'test' } });
    stopHost = h.stop;

    const origin = url.slice(0, -1);
    const post = (path: string, body: unknown) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', origin, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
    const email = 'fit-test@example.test';
    await post('api/auth/email-otp/send-verification-otp', { email, type: 'sign-in' });
    const { code: otp } = (await (await fetch(url + 'api/local/code?email=' + encodeURIComponent(email))).json()) as { code: string };
    const signed = await post('api/auth/sign-in/email-otp', { email, otp });
    cookie = signed.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    await post('api/v2/me', {});
    await post('api/v2/set_prefs', { minutes: 60 });

    const mk = async (title: string, prompt: string, answer: string, body: Record<string, unknown> = { kind: 'recall', accept: [], long: true }, why = 'Core mechanism.') => {
      const r = await post('api/v2/write_topic', {
        title, kind: 'subject', about: '', start: true,
        ideas: [{ title, claim: answer, text: answer, kind: 'concept', why: 'Core mechanism.', questions: [{ rung: 3, prompt, answer, parts: [{ says: answer, core: true }], why, body }] }],
      });
      const made = (await r.json()) as { topic: string; ideas: string[] };
      if (!r.ok) throw new Error('write_topic failed: ' + JSON.stringify(made));
      for (const idea of made.ideas) await post('api/v2/learned', { idea });
      return made.topic;
    };
    const prompt = 'What does {漢字|かんじ} mean?';
    tRecall = await mk('Kanji recall', prompt, 'Chinese characters', undefined, 'In Mandarin, the same characters are read *hànzì*.');
    tChoose = await mk('Kanji choice', prompt, 'Chinese characters', {
      kind: 'choose', right: 0, options: [{ text: 'Chinese characters', note: '' }, { text: 'Alphabet', note: 'Each {字|じ} is a *character*.' }],
    });
    const items = ['{一|いち} · *one*', '{二|に} · **[two](https://example.test)**', '{三|さん} · `three`'];
    tSmallest = await mk('Kanji numbers', 'Which number is smallest?', 'One', {
      kind: 'choose', right: 0, options: items.map((text) => ({ text, note: '' })),
    }, 'One is less than two or three.');
    tNumbers = await mk('Kanji order', 'Put these numbers in ascending order.', 'One, two, three', { kind: 'order', items }, 'Count the strokes in each character.');
    tShort = await mk('Fit Short', SHORT_Q, SHORT_ANS);
    tLong = await mk('Fit Long', LONG_Q, SHORT_ANS);
    tXLong = await mk('Fit XLong', XLONG_Q, SHORT_ANS);
    tSubmit = await mk('Fit Submit', LONG_Q, SHORT_ANS);
    tRecite = await mk('Fit Recite', 'Recite the opening two lines of Ozymandias.', 'I met a traveller from an antique land,\nWho said—Two vast and trunkless legs of stone', { kind: 'recite', before: 'Percy Bysshe Shelley (1818)', line: 'I met a traveller from an antique land,\nWho said—Two vast and trunkless legs of stone', hide: 'all' });
    tOrder = await mk('Fit Order', LONG_Q, 'First, Second, Third, Fourth', {
      kind: 'order',
      items: [
        'Supercooled droplets freeze onto the falling graupel pellet surface',
        'Rising ice crystals collide briefly with rimed graupel pellets',
        'Below the reversal temperature, graupel gains negative charge',
        'Strong updrafts loft lighter positive ice crystals toward the anvil',
      ],
    });

    browser = await chromium.launch({ ...(BROWSERS[0] ? { executablePath: BROWSERS[0] } : {}), args: FLAGS });
    const wkPath = webkit.executablePath();
    if (wkPath && existsSync(wkPath)) safariBrowser = await webkit.launch({ executablePath: wkPath }).catch(() => null);
  }, 60_000);

  afterAll(async () => {
    await safariBrowser?.close();
    await browser?.close();
    await stopHost?.();
    await stand?.stop();
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  async function openPage(vp: (typeof VIEWPORTS)[number], dark = false) {
    const context = await browser!.newContext({ viewport: vp.size, deviceScaleFactor: 1, isMobile: vp.phone, hasTouch: vp.phone, colorScheme: dark ? 'dark' : 'light' });
    const [name, value] = cookie.split('=');
    await context.addCookies([{ name: name!, value: value!, url }]);
    const page = await context.newPage();
    return { page, close: () => context.close() };
  }

  it('keeps readings and italics in feedback for recall and choice questions', async () => {
    const { page, close } = await openPage(VIEWPORTS[4]);
    try {
      for (const [topic, action, emphasis] of [[tRecall, 'I don’t know', 'hànzì'], [tChoose, 'Alphabet', 'character']] as const) {
        await page.goto(url + 'study/' + topic);
        await page.waitForSelector('main[data-phase="ask"]');
        expect(await page.locator('main h1 ruby rt').allTextContents()).toEqual(['かんじ']);
        await page.getByRole('button', { name: action }).click();
        const feedback = page.locator('main[data-phase="told"] > section');
        await feedback.waitFor();
        await settled(page);
        expect(await feedback.locator('ruby rt').allTextContents()).toEqual(topic === tRecall ? ['かんじ'] : ['かんじ', 'じ']);
        expect(await feedback.locator('em').allTextContents()).toEqual([emphasis]);
        expect(await feedback.locator('em').evaluate((el) => getComputedStyle(el).fontStyle)).toBe('italic');
        expect(await feedback.innerText()).not.toMatch(/[{}|*]/);
      }
    } finally {
      await close();
    }
  });

  it('selects a lesson choice when tapping a formatted link label', async () => {
    const { page, close } = await openPage(VIEWPORTS[4]);
    try {
      await page.route('**/api/v2/study', async (route) => {
        const response = await route.fetch(), study = await response.json();
        const focus = { x: 0.5, y: 0.5, zoom: 1 };
        const guess = { prompt: 'Which [number](https://example.test) comes next?', options: ['{二|に} · **[two](https://example.test)**', 'Three'], right: 0 };
        const steps = [{ say: 'Start at one.', focus, guess }, { say: 'Two comes after one.', focus }];
        study.steps[0] = { ...study.steps[0], do: 'learn', lesson: { id: 'l_numbers', body: { kind: 'steps', steps } } };
        await route.fulfill({ response, json: study });
      });
      await page.goto(url + 'study/' + tSmallest);
      await page.getByRole('button', { name: 'Next' }).tap();
      const choice = page.getByRole('button', { name: /two/ });
      await choice.waitFor();
      await settled(page);
      expect(await choice.locator('a').count()).toBe(0);
      expect(await page.getByRole('link', { name: 'number' }).count()).toBe(1);
      expect(await choice.locator('rt').textContent()).toBe('に');
      await choice.locator('strong').tap();
      await page.locator('[data-right]').waitFor();
      await settled(page);
      expect(await page.locator('[data-right] strong').textContent()).toBe('two');
      expect(page.context().pages()).toHaveLength(1);
    } finally {
      await close();
    }
  });

  it('formats choices and ordered items before and after answering', async () => {
    const { page, close } = await openPage(VIEWPORTS[4]);
    try {
      for (const topic of [tSmallest, tNumbers]) {
        await page.goto(url + 'study/' + topic);
        await page.waitForSelector('main[data-phase="ask"]');
        const rows = page.locator('main > ul');
        const check = async () => {
          expect((await rows.locator('ruby rt').allTextContents()).sort()).toEqual(['いち', 'さん', 'に']);
          expect(await rows.locator('em').allTextContents()).toEqual(['one']);
          expect(await rows.locator('em').evaluate((el) => getComputedStyle(el).fontStyle)).toBe('italic');
          expect(await rows.locator('strong').allTextContents()).toEqual(['two']);
          expect(await rows.locator('code').allTextContents()).toEqual(['three']);
          expect(await rows.locator('a').count()).toBe(0);
          expect(await rows.innerText()).not.toMatch(/[{}|*`]/);
        };
        await settled(page);
        await check();
        await rows.locator('em').click();
        if (topic === tNumbers) {
          await rows.locator('strong').click();
          await page.getByRole('button', { name: 'Done' }).click();
        }
        await page.waitForSelector('main[data-phase="told"]');
        await settled(page);
        await check();
        expect(await rows.locator('[data-is="right"]').count()).toBe(topic === tSmallest ? 1 : 3);
      }
    } finally {
      await close();
    }
  });

  async function checkViewport(vp: (typeof VIEWPORTS)[number]) {
    const { page, close } = await openPage(vp, false);
    try {
      for (const card of [{ name: 'short', topic: tShort }, { name: 'long368', topic: tLong }, { name: 'xlong595', topic: tXLong }]) {
        await page.goto(url + 'study/' + card.topic);
        await page.waitForSelector('main[data-phase="ask"]');
        for (const scheme of ['light', 'dark'] as const) {
          await page.emulateMedia({ colorScheme: scheme });
          await settled(page);

          const ta = page.locator('main textarea');
          await ta.fill('');
          const mEmpty = await measure(page);
          assertInView(mEmpty, `${scheme} / ${vp.name} / ${card.name} / empty`);

          await ta.fill(SHORT_ANS);
          const mShort = await measure(page);
          assertInView(mShort, `${scheme} / ${vp.name} / ${card.name} / short`);
          expect(await page.getByRole('button', { name: 'Send' }).isVisible()).toBe(true);

          await ta.fill(LONG_ANS);
          const mLong = await measure(page);
          assertInView(mLong, `${scheme} / ${vp.name} / ${card.name} / long`);
          expect(await page.getByRole('button', { name: 'Send' }).isVisible()).toBe(true);

          // Nothing jumps while typing: neither the question size nor the submit button's bottom edge shifts.
          expect(mShort.h1Font, `${scheme} / ${vp.name} / ${card.name}: question font steady on short answer`).toBe(mEmpty.h1Font);
          expect(mLong.h1Font, `${scheme} / ${vp.name} / ${card.name}: question font steady on long answer`).toBe(mEmpty.h1Font);
          expect(Math.abs(mShort.btnBottom - mEmpty.btnBottom), `${scheme} / ${vp.name} / ${card.name}: button steady on short answer`).toBe(0);
          expect(Math.abs(mLong.btnBottom - mEmpty.btnBottom), `${scheme} / ${vp.name} / ${card.name}: button steady on long answer`).toBe(0);
        }
      }

      // Long non-typed cards (Order with Done button) also stay in view and clear the nav bar in both themes.
      await page.goto(url + 'study/' + tOrder);
      await page.waitForSelector('main[data-phase="ask"]');
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await settled(page);
        assertInView(await measure(page), `${scheme} / ${vp.name} / order368`);
      }
    } finally {
      await close();
    }
  }

  it('keeps the send button and answer box fully in view with 0px overlap and 0px jump while typing across desktop, laptop, and phone viewports (Light & Dark)', async () => {
    const groups = [VIEWPORTS.slice(0, 2), VIEWPORTS.slice(2, 4), VIEWPORTS.slice(4, 6)];
    await Promise.all(groups.map(async (group) => { for (const vp of group) await checkViewport(vp); }));
  }, 120_000);

  it('handles Hint (before and after typing), web-font loads, 150% text scale, dynamic resizes, and Enter submit cleanly', async () => {
    // 1. Desktop 1280x650 dark: Hint requested while empty still reserves room for a long answer (0px jump), and Enter submits cleanly.
    const desk = await openPage(VIEWPORTS[3], true);
    try {
      await desk.page.goto(url + 'study/' + tSubmit);
      await desk.page.waitForSelector('main[data-phase="ask"]');
      await settled(desk.page);
      await desk.page.getByRole('button', { name: 'Hint' }).click();
      await desk.page.waitForSelector('main p[aria-live="polite"]:not([data-wait])');
      await settled(desk.page);
      const beforeType = await measure(desk.page);
      assertInView(beforeType, '1280x650 dark long + hint (empty)');

      const ta = desk.page.locator('main textarea');
      await ta.fill(LONG_ANS);
      const afterType = await measure(desk.page);
      assertInView(afterType, '1280x650 dark long + hint + long answer');
      expect(Math.abs(afterType.btnBottom - beforeType.btnBottom), '1280x650 dark hint->type button steady').toBe(0);

      // Horizontal resize (narrower then wider) re-settles cleanly.
      await desk.page.setViewportSize({ width: 920, height: 650 });
      await settled(desk.page);
      assertInView(await measure(desk.page), '920x650 dark narrow desktop + hint + long answer');
      await desk.page.setViewportSize({ width: 1280, height: 650 });
      await settled(desk.page);
      assertInView(await measure(desk.page), '1280x650 dark re-widened + hint + long answer');

      // Enter still submits as before, and the post-answer screen keeps Next in view.
      await ta.focus();
      await ta.press('Enter');
      await desk.page.waitForSelector('main[data-phase="told"]');
      const next = await desk.page.getByRole('button', { name: 'Next' }).boundingBox();
      expect(next).not.toBeNull();
      expect(next!.y + next!.height).toBeLessThanOrEqual(650);
    } finally {
      await desk.close();
    }

    // 2. Phone: open at 390x844 dark, type a long answer, shrink to 390x520 (simulated keyboard), plus 150% text scale + Hint.
    const phone = await openPage(VIEWPORTS[4], true);
    try {
      await phone.page.goto(url + 'study/' + tXLong);
      await phone.page.waitForSelector('main[data-phase="ask"]');
      await settled(phone.page);
      await phone.page.locator('main textarea').fill(LONG_ANS);
      assertInView(await measure(phone.page), '390x844 dark xlong + long answer');
      await phone.page.setViewportSize({ width: 390, height: 520 });
      await settled(phone.page);
      assertInView(await measure(phone.page), '390x844 -> 390x520 dark xlong + long answer');

      // 150% text scale on 390x520 dark with Hint + long answer.
      await phone.page.evaluate(() => { document.documentElement.style.fontSize = '24px'; });
      await phone.page.getByRole('button', { name: 'Hint' }).click();
      await phone.page.waitForSelector('main p[aria-live="polite"]:not([data-wait])');
      await settled(phone.page);
      assertInView(await measure(phone.page), '390x520 dark 150% text scale + hint + long answer');
    } finally {
      await phone.close();
    }

    // 3. Delayed web-font load: hold back woff2 fonts on cold-cache contexts for both 1280x650 long and borderline 1280x720 xlong595 cards.
    for (const check of [
      { vp: VIEWPORTS[3], topic: tLong, label: '1280x650 long card' },
      { vp: VIEWPORTS[2], topic: tXLong, label: '1280x720 xlong595 card' },
    ]) {
      const slow = await openPage(check.vp, false);
      try {
        let releaseFonts!: () => void;
        const gate = new Promise<void>((r) => { releaseFonts = r; });
        await slow.page.route('**/*.woff2', async (route) => {
          await gate;
          await route.continue();
        });
        await slow.page.goto(url + 'study/' + check.topic, { waitUntil: 'domcontentloaded' });
        await slow.page.waitForSelector('main[data-phase="ask"]');
        await slow.page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
        const preFont = await measure(slow.page);
        assertInView(preFont, `${check.label} pre-font`);

        releaseFonts();
        await settled(slow.page);
        const afterFont = await measure(slow.page);
        assertInView(afterFont, `${check.label} post-font`);
        expect(afterFont.fit, `${check.label} web-font load keeps fit tier steady`).toBe(preFont.fit);
        expect(Math.abs(afterFont.btnBottom - preFont.btnBottom), `${check.label} web-font load keeps submit button steady`).toBe(0);

        await slow.page.locator('main textarea').fill(LONG_ANS);
        const afterFontTyped = await measure(slow.page);
        assertInView(afterFontTyped, `${check.label} post-font + long answer`);
        expect(afterFontTyped.h1Font, `${check.label} post-font question font steady while typing`).toBe(afterFont.h1Font);
        expect(Math.abs(afterFontTyped.btnBottom - afterFont.btnBottom), `${check.label} post-font submit button steady while typing`).toBe(0);
      } finally {
        await slow.close();
      }
    }
  }, 45_000);
  it('keeps study aligned under iOS Safari visualViewport keyboard pan, safe areas, iPhone SE, and landscape keyboards', async () => {
    const engines: Array<{ name: string; b: Browser }> = [{ name: 'chromium', b: browser! }];
    if (safariBrowser) engines.push({ name: 'webkit', b: safariBrowser });

    const [cname, cval] = cookie.split('=');
    for (const { name, b } of engines) {
      // 1. Simulated iOS Safari keyboard: layout viewport stays 844px, visualViewport shrinks to 430px AND pans offsetTop to +210px.
      const panCtx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      await panCtx.addCookies([{ name: cname!, value: cval!, url }]);
      await panCtx.addInitScript(() => {
        const listeners: Record<string, Set<(e: Event) => void>> = { resize: new Set(), scroll: new Set() };
        const state = { width: 390, height: 844, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 };
        const fakeVV = {
          get width() { return state.width; },
          get height() { return state.height; },
          get offsetTop() { return state.offsetTop; },
          get offsetLeft() { return state.offsetLeft; },
          get pageTop() { return state.pageTop; },
          get pageLeft() { return state.pageLeft; },
          get scale() { return state.scale; },
          addEventListener(type: string, fn: (e: Event) => void) { listeners[type]?.add(fn); },
          removeEventListener(type: string, fn: (e: Event) => void) { listeners[type]?.delete(fn); },
        };
        Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => fakeVV });
        (window as unknown as { __iosKbd: (next: { height: number; offsetTop: number }) => void }).__iosKbd = ({ height, offsetTop }) => {
          state.height = height; state.offsetTop = offsetTop; state.pageTop = offsetTop;
          for (const fn of listeners.resize!) fn(new Event('resize'));
          for (const fn of listeners.scroll!) fn(new Event('scroll'));
        };
      });
      try {
        const page = await panCtx.newPage();
        for (const card of [{ label: 'short', topic: tShort }, { label: 'long368', topic: tLong }, { label: 'xlong595', topic: tXLong }, { label: 'recite', topic: tRecite }]) {
          await page.goto(url + 'study/' + card.topic);
          await page.waitForSelector('main[data-phase="ask"]');
          await page.evaluate(() => { document.documentElement.style.setProperty('--safe-t', '47px'); document.documentElement.style.setProperty('--safe-b', '34px'); });
          await settled(page);

          await page.locator('main textarea').focus();
          await page.evaluate(() => (window as unknown as { __iosKbd: (x: { height: number; offsetTop: number }) => void }).__iosKbd({ height: 430, offsetTop: 210 }));
          await settled(page);
          const mOpen = await measure(page);
          assertInView(mOpen, `${name} / iOS-pan 430@+210 / ${card.label} / empty`);

          await page.locator('main textarea').fill(LONG_ANS);
          await settled(page);
          const mTyped = await measure(page);
          assertInView(mTyped, `${name} / iOS-pan 430@+210 / ${card.label} / typed`);
          expect(Math.abs(mTyped.btnBottom - mOpen.btnBottom), `${name} / iOS-pan ${card.label}: 0px button jump`).toBe(0);

          // Dismiss keyboard: visualViewport restores to 844@+0.
          await page.evaluate(() => (window as unknown as { __iosKbd: (x: { height: number; offsetTop: number }) => void }).__iosKbd({ height: 844, offsetTop: 0 }));
          await settled(page);
          assertInView(await measure(page), `${name} / iOS-pan closed 844@+0 / ${card.label}`);
        }
      } finally {
        await panCtx.close();
      }

      // 2. Tight physical phone keyboard heights: iPhone SE portrait (375x330) and landscape phone keyboard (844x200).
      for (const size of [{ label: 'iPhone SE kbd 375x330', width: 375, height: 330 }, { label: 'landscape kbd 844x200', width: 844, height: 200 }]) {
        const ctx = await b.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        await ctx.addCookies([{ name: cname!, value: cval!, url }]);
        try {
          const page = await ctx.newPage();
          for (const card of [{ label: 'long368', topic: tLong }, { label: 'recite', topic: tRecite }]) {
            await page.goto(url + 'study/' + card.topic);
            await page.waitForSelector('main[data-phase="ask"]');
            await settled(page);
            const m0 = await measure(page);
            assertInView(m0, `${name} / ${size.label} / ${card.label} / empty`);
            await page.locator('main textarea').fill(LONG_ANS);
            await settled(page);
            const m1 = await measure(page);
            assertInView(m1, `${name} / ${size.label} / ${card.label} / typed`);
            expect(Math.abs(m1.btnBottom - m0.btnBottom), `${name} / ${size.label} / ${card.label}: 0px button jump`).toBe(0);
          }
        } finally {
          await ctx.close();
        }
      }
    }
  }, 90_000);
});

import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';

const binary = process.env.SCRY_BINARY || './bin/scry';
const output = process.env.SCRY_MEDIA || '/home/user/reading-room';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
try {
  const verdict = process.env.SCRY_TEST_JUDGMENTS || 'right,close,missed';
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    for (const colorScheme of ['light', 'dark']) {
      const prefix = `${width}-${colorScheme}`;
      // Each walk starts with its own immutable seed, so judging in one
      // recording cannot alter the starting card in the next.
      const db = await mkdtemp(join(tmpdir(), 'scry-reading-room-'));
      const port = process.env.SCRY_QA_PORT || '18080';
      const baseURL = `http://127.0.0.1:${port}`;
      const app = spawn(binary, [], { stdio: 'ignore', env: { ...process.env,
        SCRY_MODE: 'test', SCRY_TEST_JUDGMENTS: verdict, SCRY_SEED_DEMO: '1', SCRY_DB: join(db, 'demo.db'), PORT: port } });
      try {
        for (let attempt = 0;; attempt++) {
          if (app.exitCode !== null || attempt >= 100) throw Error('QA fixture did not start');
          try { if ((await fetch(baseURL + '/healthz')).ok) break; } catch {}
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        const context = await browser.newContext({ baseURL, viewport: { width, height }, colorScheme,
          recordVideo: { dir: output, size: { width, height } } });
        const page = await context.newPage();
        const foreignFonts = [];
        page.on('request', request => {
          if (request.resourceType() === 'font' && new URL(request.url()).origin !== new URL(baseURL).origin) foreignFonts.push(request.url());
        });
        const background = () => page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor);
        const canvas = { light: 'rgb(236, 231, 219)', dark: 'rgb(14, 17, 21)' };
        const other = colorScheme === 'light' ? 'dark' : 'light';
        const toggle = page.locator('[data-theme-button]');
        async function capture(name) {
          await page.evaluate(() => document.fonts.ready);
          assert.equal(await background(), canvas[colorScheme], name);
          assert.ok(await toggle.isVisible(), name);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${prefix}: ${name} overflow`);
          await page.screenshot({path: `${output}/${prefix}-${name}.png`, animations: 'disabled'});
        }
        await page.goto('/');
        await capture('landing');
        await page.emulateMedia({ colorScheme: other });
        assert.equal(await background(), canvas[other]);
        await toggle.click(); // System → opposite of the effective OS theme
        assert.equal(await background(), canvas[colorScheme]);
        await page.reload();
        assert.equal(await background(), canvas[colorScheme]);
        await toggle.click(); // opposite → explicit OS-matching theme
        await page.goto('/signin');
        assert.equal(await background(), canvas[other]);
        await toggle.click(); // explicit OS-matching theme → System
        await page.emulateMedia({ colorScheme });
        await capture('signin');
        await page.fill('#email', 'phaedrus@example.com');
        await page.fill('#password', 'know-thyself');
        await Promise.all([page.waitForNavigation(), page.locator('main form button.btn-accent').click()]);
        await page.goto('/library');
        await capture('dashboard');
        const deck = page.locator('.pane-outline a[href^="/library/ideas/"]').nth(1);
        await page.goto(await deck.getAttribute("href"));
        await capture('deck');
        for (const route of ['/learn', '/settings', '/billing']) {
          await page.goto(route);
          await capture(route.slice(1));
        }
        await page.goto('/study');
        await capture('active-study');
        for (const [index, grade] of verdict.split(',').entries()) {
          if (index) {
            await page.locator('[data-next]').click();
            await page.locator('[data-asking]').waitFor();
          }
          await page.locator('#answer').fill('A fixture answer for the demo verdict cycle.');
          await page.locator('[data-check]').click();
          await page.locator(`[data-judged] [data-verdict="${grade}"]`).waitFor();
          await capture(`review-${grade}`);
        }
        const why = page.locator('[data-explain]');
        if (await why.isVisible()) {
          await why.click();
          await page.locator('#explanation').waitFor({ state: 'visible' });
          await capture('why');
        }
        const tutor = page.locator('[data-learn-concept]');
        if (await tutor.isVisible()) {
          await tutor.click();
          await page.locator('#concept-tutor[open]').waitFor();
          await capture('tutor');
          await page.keyboard.press('Escape');
          await page.locator('#concept-tutor[open]').waitFor({ state: 'hidden' });
        }
        await page.locator('[data-next]').click();
        const teach = page.locator('[data-teach]');
        await teach.waitFor();
        await teach.click();
        await page.locator('[data-learn]').waitFor();
        await capture('teach-me');

        await page.goto('/library?q=premortem');
        const held = page.locator('.row-main').filter({ hasText: 'How do you use a premortem' }).first();
        await held.click();
        await page.locator('.struggle.is-held').waitFor();
        await capture('bridge-hold');

        const added = await context.request.post('/api/v1/items', {
          headers: { Authorization: 'Bearer scry_demo_reading_agent_token' },
          data: { items: [{
            idea: 'Beta blockers: mechanism, indications and contraindications in chronic cardiovascular conditions',
            question: 'What beta blocker considerations should a clinician review before prescribing?',
            answer: 'Compare indications, contraindications and drug interactions before selecting any medication.'
          }] }
        });
        assert.equal(added.status(), 201, await added.text());
        await page.goto('/library?q=beta');
        const result = page.locator('.item-row').filter({ hasText: 'chronic cardiovascular conditions' }).first();
        const measure = await result.locator('.row-main').boundingBox();
        assert.ok(measure?.width >= 240, `Question and answer measure: ${measure?.width}px`);
        await capture('long-search-results');
        const feedback = page.locator('[data-feedback-open]');
        if (width === 390) {
          const box = await feedback.boundingBox();
          const main = await page.locator('main').boundingBox();
          assert.ok(box && main && box.y + box.height <= main.y, 'Feedback sits above content');
        }

        assert.deepEqual(foreignFonts, []);
        const video = page.video();
        await context.close();
        await video.saveAs(`${output}/${prefix}-walkthrough.webm`);
      } finally {
        if (app.exitCode === null) {
          const stopped = once(app, 'exit');
          app.kill();
          await stopped;
        }
        await rm(db, { recursive: true, force: true });
      }
    }
  }
} finally {
  await browser.close();
}

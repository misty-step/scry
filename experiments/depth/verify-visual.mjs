/**
 * Visual & end-to-end browser verification of prototype.html at Phone (390x844) and Desktop (1440x900),
 * Light and Dark modes, using Playwright + system Chrome. Saves proof screenshots to /tmp/depth-proof/.
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const outDir = '/tmp/depth-proof';
mkdirSync(outDir, { recursive: true });
const fileUrl = 'file://' + resolve('experiments/depth/prototype.html');

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];

async function checkViewport(name, viewport, dark) {
  const ctx = await browser.newContext({ viewport, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: pageerror ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: console.error ${m.text()}`); });

  await page.goto(fileUrl, { waitUntil: 'load' });
  await page.waitForTimeout(350);

  // Check zero horizontal overflow on Tab 1
  const ov1 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (ov1 > 1) errors.push(`${name} tab1 horizontal overflow: ${ov1}px`);

  // Start 19s placement and answer 4 probes
  await page.click('#btnStart');
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${outDir}/${name}-1-probe.png`, fullPage: false });

  for (let step = 0; step < 4; step++) {
    await page.click('.choice-btn:first-child');
    await page.waitForTimeout(160);
  }
  await page.waitForTimeout(300);

  // Trigger Live Explain-Back with curated sample + custom text check
  await page.click('.sample-btn:first-child');
  await page.waitForTimeout(250);
  const markText = await page.textContent('.mark-badge');
  if (!markText || !/Right|Close|Not yet/.test(markText)) {
    errors.push(`${name}: expected Scry Mark after explain-back, got ${JSON.stringify(markText)}`);
  }
  await page.screenshot({ path: `${outDir}/${name}-2-explain.png`, fullPage: false });

  // Switch to Tab 2: RWKV-P vs FSRS-7 Shootout
  await page.click('#tab-sched');
  await page.waitForTimeout(350);
  const ov2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (ov2 > 1) errors.push(`${name} tab2 horizontal overflow: ${ov2}px`);
  await page.screenshot({ path: `${outDir}/${name}-3-shootout.png`, fullPage: false });

  // Switch to High-Interference Lookalikes suite and scrub trajectory
  await page.click('#suite-high_interference');
  await page.waitForTimeout(250);
  const rows = await page.locator('#schedTableBody tr').count();
  if (rows !== 5) errors.push(`${name}: expected 5 arm rows, got ${rows}`);
  await page.screenshot({ path: `${outDir}/${name}-4-interference.png`, fullPage: false });

  await ctx.close();
  console.log(`ok  ${name} (${viewport.width}x${viewport.height}, ${dark ? 'dark' : 'light'}) · overflow=[${ov1},${ov2}] · mark=${markText?.trim()}`);
}

await checkViewport('phone-light', { width: 390, height: 844 }, false);
await checkViewport('phone-dark', { width: 390, height: 844 }, true);
await checkViewport('desktop-light', { width: 1440, height: 900 }, false);
await checkViewport('desktop-dark', { width: 1440, height: 900 }, true);

await browser.close();
if (errors.length) {
  console.error('VISUAL CHECK ERRORS:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('All 4 viewports x 4 states verified cleanly. Screenshots saved in', outDir);

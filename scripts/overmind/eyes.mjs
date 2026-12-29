import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const [, , file, out] = process.argv;
if (!file || !out) throw new Error('Usage: node scripts/overmind/eyes.mjs BRIEF.html SCREENSHOT_DIR');
mkdirSync(out, { recursive: true, mode: 0o700 });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
console.log('Google Chrome', browser.version());
try {
  for (const [width, height] of [[1440, 900], [390, 844]]) for (const colorScheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width, height }, colorScheme, offline: true });
    const errors = [], url = pathToFileURL(file).href;
    page.on('console', event => { if (event.type() === 'error') errors.push(event.text()); });
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', request => { if (request.url() !== url) errors.push('External resource'); });
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('iframe,script').count(), 0);
    assert.equal(await page.locator('body').evaluate(e => getComputedStyle(e).backgroundColor),
      colorScheme === 'light' ? 'rgb(247, 248, 251)' : 'rgb(8, 9, 11)');
    const check = async () => {
      const overflow = await page.evaluate(() => [...document.querySelectorAll('html, body, main, main *')]
        .filter(e => e instanceof HTMLElement && e.clientWidth && (e.scrollWidth > e.clientWidth + 1 ||
          e.getBoundingClientRect().left < -1 || e.getBoundingClientRect().right > innerWidth + 1))
        .map(e => e.localName));
      assert.deepEqual(overflow, []);
    };
    await check();
    await page.screenshot({ path: `${out}/${width}-${colorScheme}.png`, fullPage: true });
    await page.locator('a[href="#scry"]').click();
    for (const summary of await page.locator('summary').all()) await summary.click();
    await check();
    assert.equal(await page.locator('details:not([open])').count(), 0);
    assert.deepEqual(errors, []);
    console.log(`${width}×${height} ${colorScheme}: collapsed and expanded, no overflow, external requests or errors`);
    await page.close();
  }
} finally { await browser.close(); }

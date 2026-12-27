export const name = 'home', what = 'a visitor can read while the app loads and take a topic into sign-up', as = { signIn: false };
export const expects = [/401 POST .*\/me$|status of 401/];

export async function walk({ page, go, step, must, fits, press }) {
  await step('an answer opened before the script arrives stays open', async () => {
    let release;
    const wait = new Promise((resolve) => { release = resolve; });
    await page.route('**/assets/home-*.js', async (route) => { await wait; await route.continue(); });
    const opened = go('/');
    try { await page.locator('.still summary').click(); } finally { release(); await opened; }
    must(await page.locator('.still p').isVisible(), 'the answer disappeared');
    await page.locator('.still summary').click();
    await page.getByPlaceholder('Your answer').waitFor();
  });
  await step('the sample verdict, Start free and the monthly price fit together', async () => {
    await page.getByPlaceholder('Your answer').fill('Light travels faster than sound.');
    await press('Answer');
    await page.locator('.told h3').waitFor();
    await page.waitForFunction(() => ['.told', '.start'].every((selector) => {
      const box = document.querySelector(selector).getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight;
    }));
    must((await page.locator('.start').innerText()).includes('$5 a month'), 'the price is missing');
  });
  await step('the paper stays under the ink throughout a fade', async () => {
    const scene = page.locator('.stage picture[data-on]');
    await scene.scrollIntoViewIfNeeded();
    const paper = await scene.evaluate((picture) => {
      const ink = picture.querySelector('img');
      return getComputedStyle(picture).backgroundColor === getComputedStyle(document.body).backgroundColor &&
        getComputedStyle(ink).mixBlendMode !== 'normal';
    });
    must(paper, 'the engraving will fade against an empty background');
  });
  await step('the page fits at double text size with a question open', async () => {
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    await page.locator('.asked summary').last().click();
    must((await fits()).wide === 0, 'the page scrolls sideways');
  });
  await step('the topic stays out of the sign-up address', async () => {
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    const topic = 'Reading a tide chart';
    await page.locator('#learn').fill(topic);
    const request = page.waitForRequest((r) => r.isNavigationRequest());
    await page.locator('#learn').press('Enter');
    must(!new URL((await request).url()).search, 'the form sent a query');
    await page.locator('input[type=email]').waitFor();
    must(await page.evaluate((t) => JSON.parse(localStorage.getItem('scry.wish')).say === t, topic), 'the topic was lost');
  });
}

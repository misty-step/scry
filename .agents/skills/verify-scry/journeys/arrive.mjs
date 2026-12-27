export const name = 'arrive', what = 'someone new signs in, picks a topic and is asked something', as = { signIn: false };
export async function walk({ page, step, press, button, must, wait, go, phase, api, fits, context }) {
  const email = `new-${Date.now().toString(36)}@example.test`;
  await step('Start free opens a single email field', async () => { await go('/'); await page.locator('.start a').click(); await page.getByLabel('Email').waitFor(); await page.getByText('$5 a month only if you subscribe.').waitFor(); must((await page.locator('input').count()) === 1, 'there is more than one field'); });
  await step('the code arrives and signs in', async () => {
    await page.getByLabel('Email').fill(email); await press('Email me a code'); await page.getByText('Here is your code').waitFor();
    const later = button('Not now'); await Promise.race([page.getByPlaceholder(/./).first().waitFor({ state: 'attached' }), later.waitFor()]).catch(() => {}); await wait(2600); if (await later.count()) await press('Not now');
    await page.waitForFunction(() => !document.querySelector('input[type=email]')); must((await api('me')).email === email, 'the server does not know who this is');
  });
  await step('there are topics to start with, and a box for anything else', async () => { await page.locator('button[aria-label^="Start "]').first().waitFor(); const n = await page.locator('button[aria-label^="Start "]').count(); must(n >= 3, `only ${n} topics`); return `${n} topics`; });
  await step('choosing one leads straight to the first idea', async () => { const one = page.locator('button[aria-label^="Start "]').first(), title = (await one.getAttribute('aria-label')).slice(6); await press(one); await phase('guess', 'lesson', 'ask'); must((await api('library', { brief: true })).topics.length === 1, 'the topic is not in the library'); return title; });
  await step('it fits the screen', async () => { await wait(900); const f = await fits(); must(f.over <= 1 && f.wide <= 0 && !f.below, JSON.stringify(f)); });
  await step('opening it again goes straight to studying, with no flash of the sign-in page', async () => {
    const seen = []; await page.exposeFunction('sawSignIn', () => seen.push(1)); await page.addInitScript(() => new MutationObserver(() => { if (document.querySelector('input[type=email]')) window.sawSignIn(); }).observe(document, { childList: true, subtree: true }));
    await page.reload(); await phase('guess', 'lesson', 'ask'); must(!seen.length, 'the sign-in page was there for a moment');
  });
  await step('it opens without a connection', async () => { await wait(1500); await context.setOffline(true); await page.reload(); await phase('guess', 'lesson', 'ask'); await context.setOffline(false); });
}
/** Asking who is signed in is how the app finds out that nobody is. */
export const expects = [/ERR_INTERNET_DISCONNECTED/, /401 POST .*\/me$|status of 401/];

export const name = 'account', what = 'settings, paying, taking everything along, and leaving for good', as = { email: `walk-${Date.now().toString(36)}@example.test` };
export async function walk({ page, step, press, button, must, wait, go, api, context, base }) {
  await step('a setting is kept', async () => { await go('/settings'); await page.getByRole('heading', { name: 'Settings' }).waitFor(); await press(page.getByText('20', { exact: true })); await wait(700); must((await api('me')).prefs.minutes === 20, 'the server still has the old one'); });
  await step('a new account is free for a week, without a card', async () => { const { plan } = await api('me'); must(plan.state === 'trial', plan.state); await page.getByText(/^Free until /).waitFor(); return page.getByText(/^Free until /).textContent(); });
  await step('a delayed payment offers to check again without another checkout', async () => {
    await page.clock.install();
    await go('/settings/plan?checkout=done');
    await page.getByText('Confirming your payment').waitFor();
    await page.clock.fastForward(41_000);
    await page.getByText('Payment still pending').waitFor();
    must(!(await button('Subscribe').count()), 'it offers to pay twice');
    const refreshed = page.waitForRequest((r) => r.url().endsWith('/api/v2/me'));
    await press('Check again'); await refreshed;
    must((await api('me')).plan.state === 'trial', 'checking started a subscription');
  });
  await go('/settings/plan');
  await step('subscribing leads to payment and back', async () => {
    await press('Subscribe'); await page.waitForURL((u) => !u.pathname.endsWith('/settings')); await wait(600); const pay = page.getByRole('button', { name: /pay|subscribe/i }).first(); await pay.waitFor(); await pay.click(); await page.waitForURL(/settings/); await page.getByText('You are subscribed.').waitFor(); must((await api('me')).plan.state === 'active', 'the plan is not active');
  });
  await step('an active plan can be managed', async () => { await go('/settings/plan'); await wait(600); const b = page.locator('#plan button').first(); return b.textContent(); });
  await step('everything can be taken along', async () => { await api('add', { wish: 'why the sea is salty' }); for (let i = 0; i < 40 && (await api('library', { brief: true })).topics.some((t) => t.making); i++) await wait(500); const r = await context.request.get(new URL('api/v2/export.zip', base).href), b = await r.body(); must(r.ok() && b[0] === 0x50 && b[1] === 0x4b, `${r.status()}`); must(b.length > 2000, `only ${b.length} bytes`); return `${Math.round(b.length / 1024)} KB`; });
  await step('deleting the account takes everything, and only after typing the address', async () => {
    await go('/settings'); await press('Delete account'); const sure = page.getByRole('dialog').getByRole('button', { name: 'Delete everything' }); await sure.waitFor(); must(await sure.isDisabled(), 'one tap would have been enough'); await page.getByRole('dialog').getByRole('textbox').fill(as.email); await press(sure);
    await page.getByLabel('Email').waitFor(); const r = await context.request.post(new URL('api/v2/me', base).href, { headers: { origin: new URL(base).origin }, data: {} }); must(r.status() === 401, `still signed in: ${r.status()}`);
  });
}
export const expects = [/401/];

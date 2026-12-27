export const name = 'offline', what = 'without a connection the app opens, the next questions are there, and answers go up by themselves later';
export async function walk({ page, step, press, button, must, wait, go, phase, api, context, type }) {
  const DAY = 86_400_000, prompt = () => page.evaluate(() => document.querySelector('main h1')?.textContent ?? ''), known = new Map(); let ahead = 0; const when = () => (ahead ? Date.now() + ahead : 0);
  page.on('response', async (r) => { if (r.url().endsWith('/api/v2/study') && r.ok()) for (const s of (await r.json().catch(() => ({ steps: [] }))).steps) for (const q of s.do === 'ask' ? [s.question] : [s.guess, s.prove]) if (q) known.set(q.id, q); });
  await step('everything is kept on the device while there is a connection', async () => {
    while ((await api('study', { n: 40 }, when())).steps.filter((s) => s.do === 'ask').length < 3) { ahead += DAY; must(ahead < 7 * DAY, 'too little is waiting for a week. Start this copy again with --fresh'); }
    await page.addInitScript((ms) => localStorage.setItem('scry.ahead', String(ms)), ahead); await go('/'); await phase('guess', 'lesson', 'ask'); await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 20_000 }).catch(() => {}); await go('/'); await phase('guess', 'lesson', 'ask'); 
    // After a few seconds the library and the topics being learned are set aside too.
    const read = () => page.evaluate(async () => (await (await caches.open('scry-read')).keys()).map((r) => decodeURIComponent(r.url)).filter((u) => /\/(library|topic)\?/.test(u)).length); let n = 0; for (let i = 0; i < 50 && n < 2; i++) { await wait(500); n = await read(); } await wait(2500);
    must(await page.evaluate(() => !!navigator.serviceWorker?.controller), 'nothing would answer without a connection'); must(n >= 2, 'the library was not kept'); return `${await read()} pages kept`;
  });
  const had = new Set((await api('history', { limit: 200 })).answers.map((a) => a.id)); let given = 0;
  await context.setOffline(true);
  await step('it opens with no connection at all', async () => { await page.reload(); await phase('guess', 'lesson', 'ask'); return prompt(); });
  await step('answers are judged right here', async () => {
    for (let i = 0; i < 14 && given < 2; i++) {
      const p = await page.evaluate(() => document.querySelector('main')?.dataset.phase);
      if (p === 'guess') { await press('Teach me').catch(() => press(page.locator('main li button').first())); await wait(500); continue; }
      if (p === 'lesson' || p === 'whole') { await press(page.locator('main').getByRole('button', { name: /^(Next|Show me|Go on)$/ }).first()).catch(() => {}); await wait(600); continue; }
      if (p === 'told') { await press('Next'); await wait(700); continue; }
      const q = known.get(await page.locator('main').getAttribute('data-question')); must(q, 'a question it never got from the server'); if (q.body.kind === 'choose') await press(page.locator(`main li[data-key="${q.body.right}"] button`)); else if (q.body.kind === 'recall') await type(q.answer.replace(/\.$/, '')); else await press('I don’t know');
      await phase('told'); given++; await wait(500);
    }
    must(given === 2, `only ${given} answered`); return prompt();
  });
  await step('the library is there too', async () => { await page.goto(new URL('library', page.url()).href); await page.locator('main section a').first().waitFor(); await wait(900); return page.locator('main h1').first().textContent(); });
  await step('and every topic being learned can be read', async () => { const t = (await page.evaluate(async () => (await (await caches.open('scry-read')).keys()).map((r) => /\/topic\?.*?(t_\w+)/.exec(decodeURIComponent(r.url))?.[1]).filter(Boolean)))[0]; await page.goto(new URL('read/' + t, new URL('.', page.url())).href); await page.locator('main h1').waitFor(); await wait(900); must((await page.locator('main p').count()) > 1, 'there is nothing to read'); return page.locator('main h1').first().textContent(); });
  await step('changing something says that it cannot be done now', async () => { await page.goto(new URL('../library', page.url()).href); await press(page.locator('main section a').first()); await press('More'); await press(page.getByRole('menuitem', { name: 'Pause' }).or(page.getByRole('menuitem', { name: 'Study first' })).first()); const said = page.getByText(/You are offline\.|Scry cannot be reached\./); await said.waitFor(); return said.textContent(); });
  await context.setOffline(false);
  await step('back online, both answers reach the server once', async () => { await page.evaluate(() => dispatchEvent(new Event('online'))); let n = 0; for (let i = 0; i < 40 && n < given; i++) { await wait(500); n = (await api('history', { limit: 200 })).answers.filter((a) => !had.has(a.id)).length; } await wait(1500); n = (await api('history', { limit: 200 })).answers.filter((a) => !had.has(a.id)).length; must(n === given, `${given} given, ${n} arrived`); return `${n} answers`; });
}
// Failing requests are the point here.
export const expects = [/ERR_INTERNET_DISCONNECTED|Failed to fetch|Failed to load|offline|internal error|connection/i];

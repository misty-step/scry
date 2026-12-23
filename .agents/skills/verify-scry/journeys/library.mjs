export const name = 'library', what = 'everything that is known, now and later, and changing any of it';
export async function walk({ page, step, press, button, must, wait, go, api, desk }) {
  const line = () => page.locator('main h1').first().textContent(), numbers = (s) => (s.match(/\d+/g) ?? []).map(Number);
  await step('it says how much is known', async () => { await go('/library'); await page.locator('main section a').first().waitFor(); await wait(900); const [knows, of] = numbers(await line()); must(of > 20 && knows > 0 && knows < of, await line()); return line(); });
  await step('a year on, without study, less is left', async () => { const now = numbers(await line())[0], bar = page.getByLabel('Look ahead, if you stopped today'); await bar.focus(); await page.keyboard.press('End'); await wait(1600); const later = await line(); must(numbers(later)[0] < now && /next year/i.test(later), later); await page.keyboard.press('Home'); await wait(700); return later; });
  const { topics } = await api('library', { brief: true }), t = topics.find((x) => x.kind === 'subject' && x.ideas.some((i) => i.memory)) ?? topics[0], idea = t.ideas.find((i) => i.memory);
  await step('a topic opens from its name', async () => { await press(page.getByRole('link', { name: t.title, exact: true }).first()); await page.waitForURL('**/topic/' + t.id); await page.getByRole('heading', { name: t.title }).waitFor(); });
  await step('how well it is kept can be changed, with the cost shown first', async () => { await press(page.getByRole('button', { name: /^Kept / })); await page.getByRole('radio').first().waitFor(); await wait(600); const says = await page.getByRole('radio').evaluateAll((all) => all.map((r) => r.closest('label')?.textContent ?? r.textContent)); must(says.filter((x) => /min/.test(x)).length >= 3, says.join(' | ')); await page.keyboard.press('Escape'); await wait(400); return says.join(' | '); });
  await step('an idea shows its lesson, its questions and what memory has done', async () => { await go('/idea/' + idea.id); await page.getByRole('heading', { name: idea.title }).first().waitFor(); await wait(900); await page.getByLabel('Your memory of it', { exact: true }).waitFor(); });
  await step('its words can be changed, and changed back', async () => {
    await press('More'); await press(page.getByRole('menuitem', { name: 'Edit' })); const box = page.getByLabel('Title'), was = await box.inputValue(); await box.fill(was + ', Again'); await press('Save'); await page.getByText('Undo').waitFor(); must((await api('idea', { id: idea.id })).title === was + ', Again', 'the server has the old title');
    await press('Undo'); await wait(900); must((await api('idea', { id: idea.id })).title === was, 'Undo did not bring the old title back');
  });
  await step('the topic reads as one page', async () => { await go('/read/' + t.id); await page.getByRole('heading', { level: 1 }).waitFor(); await wait(700); must((await page.locator('main p').count()) >= t.ideas.length, 'there is hardly anything to read'); });
  await step('the map shows all of it, and opens at one idea', async () => { await go('/map?idea=' + idea.id); await page.getByRole('heading', { name: idea.title }).waitFor(); await wait(1200); });
  await step('the declaration can be edited, and says what would change before it does', async () => {
    await go('/declaration'); const box = page.getByLabel('Everything as text'); await box.waitFor(); await wait(800); const was = await box.inputValue(); must(was.includes('# ' + t.title), 'the topic is not in it');
    await box.fill(was.replace('# ' + t.title, `# ${t.title} Today`)); await press('See what changes'); await page.getByRole('dialog').waitFor(); await wait(500); const says = await page.getByRole('dialog').innerText(); await press('Apply'); await wait(1500);
    must((await api('topic', { id: t.id })).title === `${t.title} Today`, 'nothing changed'); await press('Undo'); await wait(900); must((await api('topic', { id: t.id })).title === t.title, 'Undo did not take it back'); return says.replace(/\s+/g, ' ').slice(0, 90);
  });
  await step('predictions are held against what happened', async () => { await go('/predictions'); await page.locator('main h1').waitFor(); await wait(900); return line(); });
}

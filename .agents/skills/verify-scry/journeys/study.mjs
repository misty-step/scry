export const name = 'study', what = 'a session: right, wrong, a hint, giving up, being overruled, until there is nothing left to ask';
const mercator = ([lon, lat]) => { const f = (lat * Math.PI) / 180; return [lon / 360 + 0.5, 0.5 - Math.log(Math.tan(Math.PI / 4 + f / 2)) / (2 * Math.PI)]; };

export async function walk(k) {
  const { page, step, press, button, must, wait, go, phase, api, fits, desk, type, context } = k, known = new Map(), DAY = 86_400_000; let ahead = 0;
  const when = () => (ahead ? Date.now() + ahead : 0);
  const learn = (steps) => { for (const s of steps) for (const q of s.do === 'ask' ? [s.question] : [s.guess, s.prove]) if (q) known.set(q.id, q); };
  page.on('response', async (r) => { if (r.url().endsWith('/api/v2/study') && r.ok()) learn((await r.json().catch(() => ({ steps: [] }))).steps); });
  const now = () => page.evaluate(() => document.querySelector('main')?.dataset.phase), prompt = () => page.evaluate(() => document.querySelector('main h1')?.textContent ?? ''), row = (index) => page.locator(`main li[data-key="${index}"] button`), before = new Set((await api('history', { limit: 200 })).answers.map((a) => a.id)), mine = [];
  /** The answer just given: the one that was not there before. An earlier walk may have left some that lie in the future. */
  const given = async () => { for (let i = 0; i < 12; i++) { const one = (await api('history', { limit: 200 })).answers.find((a) => !before.has(a.id)); if (one) return one; await wait(250); } throw new Error('the server has no new answer'); };
  const drag = async (points) => { await page.mouse.move(...points[0]); await page.mouse.down(); for (const p of points.slice(1)) await page.mouse.move(...p, { steps: 6 }); await page.mouse.up(); };

  /** Answer what is on the screen, by the means it offers. */
  async function reply({ answer, body: b }, right) {
    if (b.kind === 'recall') return type(right ? answer.replace(/\.$/, '') : 'the wind blows the clouds together');
    if (b.kind === 'choose') return press(row(right ? b.right : (b.right + 1) % b.options.length));
    if (b.kind === 'order') { const order = b.items.map((_, i) => i); if (!right) order.reverse(); for (const i of order.slice(0, -1)) await press(row(i)); return press('Done'); }
    if (b.kind === 'estimate') { const v = Math.round(right ? b.value : b.scale === 'log' ? b.low * 3 : b.low + (b.high - b.low) * 0.93), box = page.getByLabel('Your estimate'); await box.fill(String(v)); return box.press('Enter'); }
    if (b.kind === 'spell') return type(b.units.map((u, i) => (!right && i === 1 ? 'tiger' : u.says.toLowerCase())).join(' '));
    if (b.kind === 'recite') {
      const words = b.line.split(/\s+/), holes = page.getByLabel(/^Missing word \d+ of \d+\./), n = await holes.count(); if (!n) return type(right ? words.join(' ') : words.slice(0, 3).join(' '));
      const at = await page.evaluate(() => { const out = []; let n = 0; for (const x of document.querySelectorAll('main [class*=verseLine] > span')) { if (x.querySelector('input')) out.push(n); n++; } return out; });
      for (const [i, w] of at.entries()) await holes.nth(i).fill(right ? words[w].replace(/[^\p{L}\p{N}’'-]/gu, '') : 'sand'); return (await now()) === 'ask' ? press('Done') : undefined;
    }
    if (b.kind === 'draw') { const c = await page.locator('canvas[role=img]').last().boundingBox(), p = (x, y) => [c.x + x * c.width, c.y + y * c.height]; await drag([p(.2, .25), p(.5, .1), p(.8, .25), p(.2, .25)]); await drag([p(.5, .3), p(.5, .6)]); if (right) await drag([p(.45, .7), p(.5, .9), p(.55, .7)]); return press('Done'); }
    const c = await page.locator('[data-board]').boundingBox(), s = Math.min(c.width, c.height / 0.638), photo = page.locator('[data-board] img'), [u, v] = mercator(right ? b.at : [20, 10]); await wait(700);
    const i = b.on === 'world' ? null : await photo.boundingBox(), x = i ? i.x + i.width * (right ? b.at[0] : 0.8) : c.x + c.width / 2 + (u - 0.5) * s, y = i ? i.y + i.height * (right ? b.at[1] : 0.8) : c.y + c.height / 2 + (v - 0.399) * s;
    await (desk ? page.mouse.click(x, y) : page.touchscreen.tap(x, y)); await wait(700); return press('Done');
  }
  const told = async (want) => { await phase('told'); await wait(1000); const f = await fits(), said = await given(); before.add(said.id); mine.push(said.id); must(f.over <= 1 && f.wide <= 0 && !f.below, `it does not fit the screen: ${JSON.stringify(f)}`); if (want) must(said.outcome === want, `it was judged “${said.outcome}”, not “${want}”`); return said; };

  await step('it opens on the next step', async () => {
    await api('set_prefs', { minutes: 60 }); while (!(await api('study', {}, when())).steps.length) { ahead += DAY; must(ahead < 7 * DAY, 'nothing is waiting for a week. Start this copy again with --fresh'); }
    await page.addInitScript((ms) => localStorage.setItem('scry.ahead', String(ms)), ahead); await go('/'); await phase('guess', 'lesson', 'ask'); return ahead ? `${await now()}, ${ahead / DAY} days from today` : now();
  });
  const kinds = new Set(), tried = new Set(); let done = 0;
  for (let n = 0; n < 40; n++) {
    let p = await now(); if (p === 'opening') { await phase('guess', 'lesson', 'whole', 'ask', 'end'); p = await now(); } if (p === 'end') break;
    if (p === 'guess') { await step('a new idea: guess first', async () => { await press('Teach me').catch(() => press(page.locator('main li button').first())); await phase('lesson', 'whole'); }); p = await now(); }
    if (p === 'lesson' || p === 'whole') await step('then the lesson, one tap at a time, then a question about it', async () => { const go = page.locator('main').getByRole('button', { name: /^(Next|Show me|Go on)$/ }).first(); for (let i = 0; i < 16 && ['lesson', 'whole'].includes(await now()); i++) { await (desk ? go.click({ timeout: 1500 }) : go.tap({ timeout: 1500 })).catch(() => {}); await wait(450); } await phase('ask'); });
    const q = known.get(await page.locator('main').getAttribute('data-question')); if (!q) { await step('a question the server sent', () => must(false, 'this question never came from the server')); break; }
    const kind = q.body.kind, first = !kinds.has(kind); kinds.add(kind); await wait(400);
    // The first of each kind is answered right. After that come the ways a session goes wrong, once each.
    const way = first ? 'right' : ['wrong', 'hint', 'given up', 'overruled'].find((w) => !tried.has(w)) ?? 'right'; tried.add(way);
    if (!(await step(`${kind}: ${way}`, async () => {
      if (way === 'hint') { await press('Hint'); await page.waitForFunction(() => [...document.querySelectorAll('main p[aria-live]')].some((p) => p.textContent.trim().length > 8)); }
      if (way === 'given up') await press('I don’t know'); else await reply(q, way === 'right' || way === 'hint');
      await told({ right: 'right', wrong: 'miss', hint: 'close', 'given up': 'miss', overruled: 'miss' }[way]); done++;
      if (way === 'hint') {
        await page.getByText('Close · with a hint', { exact: true }).waitFor();
        must(await button('I was right').isVisible(), 'Close takes more than one tap to correct');
      }
      if (way === 'overruled') { if (await button('I was right').count()) await press('I was right'); else { await press('More'); await press(page.getByRole('menuitem', { name: 'I was right' })); } await wait(700); must((await api('history', { limit: 200 })).answers.find((a) => a.id === mine.at(-1)).outcome === 'right', 'it still counts as wrong'); }
    }))) break;
    if (!(await step('Next moves on', async () => {
      const at = Date.now(); await press('Next'); await page.waitForFunction(() => document.querySelector('main')?.dataset.phase !== 'told'); return `next after ${Date.now() - at} ms`;
    }))) break;
  }
  await step('the end says what was kept and offers something', async () => { await phase('end'); await wait(1500); return prompt(); });
  await step('every answer is on the server', async () => { const more = (await api('history', { limit: 200 })).answers.filter((a) => !before.has(a.id)).length; must(mine.length === done && !more, `${done} given, ${mine.length + more} kept`); return `${done} answers, ${[...kinds].join(', ')}`; });
}

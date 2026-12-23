#!/usr/bin/env node
// Uses Scry the way a person does, in a real browser, and keeps a picture of every step.
//   node .agents/skills/verify-scry/walk.mjs [doctor | journey …]     no journey: all of them
//     --url <address>    a copy that is already running (`node test/mine.mjs <name>` starts one). Otherwise a copy called "walk" is built and started
//     --desk             1440 by 900 with a mouse, instead of a phone of 390 by 844. --small: a phone of 375 by 667
//     --dark  --safari   dark mode; the engine iPhones use
//     --out <folder>     where pictures go. Otherwise ~/.cache/tmp/verify-scry/<time>
// Ends with 0 when every step did what it says, and with 1 otherwise.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { open } from '../../../test/eyes.mjs';

const root = new URL('../../../', import.meta.url).pathname, a = process.argv.slice(2), has = (f) => a.includes(f), val = (f) => (has(f) ? a.splice(a.indexOf(f), 2)[1] : undefined);
const url = val('--url') ?? process.env.SCRY_URL, out = val('--out') ?? join(homedir(), '.cache/tmp/verify-scry', new Date().toISOString().slice(0, 19).replaceAll(':', '-')), desk = has('--desk'), small = has('--small'), look = { phone: !desk, size: small ? { width: 375, height: 667 } : undefined, dark: has('--dark'), safari: has('--safari') };
const asked = a.filter((x) => !x.startsWith('--')), all = Object.fromEntries((await Promise.all(readdirSync(new URL('journeys', import.meta.url)).filter((f) => f.endsWith('.mjs')).sort().map((f) => import(`./journeys/${f}`)))).map((m) => [m.name, m]));
const base = url ? new URL(url).href : start(); mkdirSync(out, { recursive: true });

if (asked[0] === 'doctor') { const well = await doctor(); process.exit(well ? 0 : 1); }
const unknown = asked.filter((n) => !all[n]); if (unknown.length) { console.error(`No journey called ${unknown.join(', ')}. There are: ${Object.keys(all).join(', ')}`); process.exit(2); }
if (!(await doctor())) process.exit(1);
let failed = 0, steps = 0;
for (const name of asked.length ? asked : Object.keys(all)) {
  console.log(`\n${name}: ${all[name].what}`);
  const e = await open({ base, ...look, ...all[name].as }), page = e.page; page.setDefaultTimeout(12_000); let n = 0;
  /** One step: what should be true once it is done. Throw to say it is not. What it returns is printed beside it. */
  const step = async (says, act) => {
    steps++; const at = Date.now(); let why = '', more = '';
    try { more = (await act()) ?? ''; } catch (x) { why = String(x?.message ?? x).split('\n')[0]; }
    const file = `${name}-${String(++n).padStart(2, '0')}.png`; await page.screenshot({ path: join(out, file) }).catch(() => {});
    if (why) failed++; console.log(`  ${why ? 'FAILED' : 'ok    '} ${says}${more ? ` · ${more}` : ''}${why ? `\n         ${why}\n         ${page.url()} · ${file}` : ''}${Date.now() - at > 8000 ? ` · ${Math.round((Date.now() - at) / 1000)} s` : ''}`); return !why;
  };
  await all[name].walk({ ...kit(e), step }).catch((x) => { failed++; console.log(`  FAILED and stopped: ${String(x?.message ?? x).split('\n')[0]}`); });
  const noise = e.problems.filter((p) => !(all[name].expects ?? []).some((r) => r.test(p))); await step('nothing went wrong behind the scenes', () => { if (noise.length) throw new Error([...new Set(noise)].slice(0, 4).join(' | ')); });
  await e.close();
}
console.log(`\n${steps - failed} of ${steps} steps did what they say. Pictures: ${out}`); process.exit(failed ? 1 : 0);

function start() {
  const r = spawnSync(process.execPath, ['test/mine.mjs', 'walk', '--fresh'], { cwd: root, encoding: 'utf8' }); if (r.status) { console.error(r.stderr || r.stdout); process.exit(1); }
  console.log(`Started a copy of this source at ${r.stdout.trim().split('\n').at(-1)}. Stop it with: node test/mine.mjs walk --stop`); return r.stdout.trim().split('\n').at(-1);
}
/** Is this instance worth driving? Looks, and changes nothing. */
async function doctor() {
  const get = (path) => fetch(new URL(path, base), { signal: AbortSignal.timeout(8000) }).catch((x) => ({ ok: false, status: x.cause?.code ?? x.name, text: async () => '', json: async () => ({}) }));
  const [page, ops, code] = await Promise.all([get(''), get('api/v2'), get('api/local/code?email=nobody@example.test')]), html = await page.text(), list = ops.ok ? await ops.json() : {}, count = (list.operations ?? list)?.length ?? 0;
  const checks = [['the app answers', page.ok && html.includes('<title>Scry'), page.status], ['the operations are listed', ops.ok && count > 30, `${count} of them`], ['it runs in local mode, so sign-in codes can be read', code.status !== 404 || (await code.text()).includes('code'), code.status]];
  console.log(`doctor ${base}`); for (const [says, well, seen] of checks) console.log(`  ${well ? 'ok    ' : 'FAILED'} ${says} · ${seen}`); return checks.every(([, well]) => well);
}

/** What journeys share. */
function kit(e) {
  const { page, context } = e, headers = { origin: new URL(base).origin, 'x-scry-tz': 'America/Chicago' }, wait = (ms) => page.waitForTimeout(ms), button = (n) => page.getByRole('button', { name: n, exact: true });
  /** An operation, as whoever is signed in to this browser: to check on the server what the screen says. `at` pretends it is another time. */
  const api = async (name, input = {}, at = 0) => { const r = await context.request.post(new URL('api/v2/' + name, base).href, { headers: { ...headers, ...(at ? { 'x-scry-now': String(at) } : {}) }, data: input }), j = await r.json(); if (!r.ok()) throw new Error(`${name}: ${j.error?.message}`); return j; };
  const press = async (n) => { const b = typeof n === 'string' ? button(n) : n; if (desk) await b.click(); else await b.tap(); };
  const type = async (text) => { const box = page.locator('main textarea, main input').first(); if (desk) await page.keyboard.type(text); else { await box.tap(); await box.fill(text); } await page.keyboard.press('Enter'); };
  const must = (ok, why) => { if (!ok) throw new Error(why); };
  /** Everything that matters is on the screen without scrolling. */
  const fits = () => page.evaluate(() => { const main = [...document.querySelectorAll('main button')].filter((b) => ['Next', 'Done', 'Check', 'Continue', 'Study'].includes(b.textContent)).map((b) => b.getBoundingClientRect()); return { over: Math.round(document.documentElement.scrollHeight - innerHeight), wide: document.documentElement.scrollWidth - innerWidth, below: main.some((r) => r.bottom > innerHeight + 1) }; });
  return { ...e, base, desk, api, press, type, wait, button, must, fits, go: (path) => page.goto(new URL(path.replace(/^\//, ''), base).href), phase: (...p) => page.waitForFunction((p) => p.includes(document.querySelector('main')?.dataset.phase), p), root };
}

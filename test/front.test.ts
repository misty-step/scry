/** What somebody without an account sees and may do. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { z } from 'zod';
import type { Ctx, Env } from '../src/server/env.ts';
import { NOBODY } from '../src/server/models/meter.ts';
import { write } from '../src/server/models/openrouter.ts';
import { bundleServer } from '../scripts/bundle.mjs';
import { host } from '../scripts/host.mjs';
import { ALL, EACH, neighbourhood } from '../src/server/account/sample.ts';
import { VERSION } from '../src/shared/agents.ts';
import { world, type World } from './world.ts';

test('Scry stays on v0 and the latest release notes name the package version', async () => {
  expect(VERSION).toMatch(/^0\.\d+\.\d+$/);
  const notes = await readFile(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  expect(notes.match(/^## v(\S+)/m)?.[1]).toBe(VERSION);
});

let w: World; beforeAll(async () => { w = await world(); }); afterAll(() => w.stop());
const say = (answer: unknown, from = '203.0.113.7') => fetch(w.url + 'api/sample', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': from }, body: JSON.stringify({ answer }) });
const rows = () => w.db.prepare(`SELECT key,count FROM rateLimit WHERE key LIKE 'sample:%'`).all<{ key: string; count: number }>().then((r) => r.results);

test('a visitor is judged like anyone else, and nothing they typed is kept', async () => {
  w.models.decide = (id) => (id === 'said' ? 'reversed' : undefined);
  const r = await say('SOUND-IS-FASTER'), said = (await r.json()) as { outcome: string; answer: string; why: string };
  expect(r.status).toBe(200); expect(['right', 'close', 'miss']).toContain(said.outcome); expect(said.answer).toMatch(/million times faster/);
  expect(w.models.calls.length).toBeGreaterThan(1);
  const tables = (await w.db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '%fts%' AND name NOT LIKE '\\_%' ESCAPE '\\'`).all<{ name: string }>()).results;
  for (const { name } of tables) expect(JSON.stringify((await w.db.prepare(`SELECT * FROM "${name}"`).all()).results), name).not.toMatch(/SOUND-IS-FASTER|203\.0\.113/);
});

test('a provider echoing a sample answer on failure cannot put it in the log', async () => {
  const answer = 'my private guess', env = { LOCAL: '1', OPENROUTER_API_KEY: 'test', DB: w.db } as Env;
  const ctx: Ctx = { owner: NOBODY, env, db: w.db, now: Date.now(), email: '', tz: 'UTC', actor: 'scry', home: '', later: () => {} };
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const send = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(answer, { status: 400 }))
    .mockImplementation(async () => Response.json({ choices: [{ message: { content: answer } }] }));
  try {
    const ask = () => write(ctx, 'judge_again', 'Read the answer', answer, z.object({ parts: z.array(z.string()) }));
    await expect(ask()).rejects.toMatchObject({ cause: '400' });
    await expect(ask()).rejects.toMatchObject({ cause: 'shape' });
    expect(JSON.stringify(logged.mock.calls)).not.toContain(answer);
  } finally { send.mockRestore(); logged.mockRestore(); }
});

test('each address has so many, everybody together so many, and then the answer comes without a judge', async () => {
  const visitor = (await rows()).find((x) => x.key.split(':').length === 3)!, day = visitor.key.split(':').slice(0, 2).join(':');
  await w.db.prepare('UPDATE rateLimit SET count=? WHERE key=?').bind(EACH - 1, visitor.key).run();
  expect(await (await say('light')).json()).toHaveProperty('outcome'); const asked = w.models.calls.length;
  const spent = (await (await say('light')).json()) as object; expect(spent).toMatchObject({ spent: true, answer: expect.stringContaining('faster') }); expect(spent).not.toHaveProperty('outcome'); expect(w.models.calls.length).toBe(asked);
  expect(await (await say('light', '198.51.100.1')).json()).toHaveProperty('outcome');
  await w.db.prepare('UPDATE rateLimit SET count=? WHERE key=?').bind(ALL, day).run(); const before = w.models.calls.length;
  expect(await (await say('light', '198.51.100.2')).json()).toMatchObject({ spent: true }); expect(w.models.calls.length).toBe(before);
});

test('the counts of the day before go when the next one begins', async () => {
  await w.db.prepare(`DELETE FROM rateLimit WHERE key LIKE 'sample:%'`).run(); await w.db.prepare(`INSERT INTO rateLimit VALUES('a','sample:2020-01-01',5,0),('b','sample:2020-01-01:abc',5,0),('c','127.0.0.1|/sign-in',1,0)`).run();
  await say('light'); expect((await rows()).some((x) => x.key.includes('2020'))).toBe(false); expect(await w.db.prepare(`SELECT count(*) n FROM rateLimit WHERE id='c'`).first('n')).toBe(1);
});

test('only an answer of a sensible length is read', async () => {
  const asked = w.models.calls.length;
  for (const bad of ['', '  ', 'x'.repeat(301), 7, undefined]) expect((await say(bad)).status).toBe(400);
  expect((await say('x'.repeat(9000))).status).toBeGreaterThanOrEqual(400); expect(w.models.calls.length).toBe(asked);
});

test('one home is one visitor, however its newer kind of address ends', () => {
  expect(neighbourhood('2001:db8:1:2:aaaa::1')).toBe(neighbourhood('2001:0DB8:0001:0002::9')); expect(neighbourhood('2001:db8::1')).toBe('2001:db8:0:0'); expect(neighbourhood('2001:db8:1:3::1')).not.toBe(neighbourhood('2001:db8:1:2::1')); expect(neighbourhood('203.0.113.7')).toBe('203.0.113.7');
});

test('the license, the robots and the map of the site are plain files with the right address in them', async () => {
  const get = async (p: string) => { const r = await fetch(w.url + p); return { type: r.headers.get('content-type'), text: await r.text() }; };
  const license = await get('LICENSE'); expect(license.type).toMatch(/^text\/plain/); expect(license.text).toMatch(/^MIT License/);
  expect((await get('robots.txt')).text).toContain(`Sitemap: ${w.url}sitemap.xml`); const map = await get('sitemap.xml'); expect(map.type).toMatch(/xml/); expect(map.text).toContain(`<loc>${w.url}privacy</loc>`);
  for (const p of ['privacy', 'terms']) { const { text } = await get(p); expect(text).toMatch(/<meta name="description" content="[^"]+">/); expect(text).not.toMatch(/undefined|\{price\}/); }
});

test('the root is the home page until someone has signed in here', async () => {
  const state = join(homedir(), '.cache/tmp', `scry-front-${process.pid}`), assets = join(state, 'web'), port = 28_000 + (process.pid % 900), at = `http://localhost:${port}/`; await mkdir(assets, { recursive: true });
  await mkdir(join(assets, 'assets'), { recursive: true });
  await writeFile(join(assets, 'assets/a.js'), 'export default 1');
  await writeFile(join(assets, 'index.html'), '<!doctype html><html><head><title>Scry</title><script type="module" src="./assets/a.js"></script></head>THE APP</html>'); await writeFile(join(assets, 'home.html'), '<!doctype html><html data-home><head><!--head--></head>{price} {home}mcp v{version}</html>');
  const h = await host({ port, script: await bundleServer(), state, assets, mounts: at, quiet: true }), get = (p: string, cookie = '') => fetch(at + p, { redirect: 'manual', headers: cookie ? { cookie } : {} }), signed = 'better-auth.session_token=abc.def';
  try {
    const asset = await get('assets/a.js'), tag = asset.headers.get('etag');
    expect(tag).toBeTruthy();
    const check = (etag: string) => fetch(at + 'assets/a.js', { headers: { 'if-none-match': etag } });
    const cached = await check(tag!);
    expect(cached.status).toBe(304);
    expect(cached.headers.get('cache-control')).toContain('immutable');
    expect(await cached.text()).toBe('');
    expect(await (await check('"another-version"')).text()).toBe('export default 1');
    const home = await get(''), text = await home.text(); expect(text).toContain(`$5 ${at}mcp v${VERSION}`); expect(text).toContain(`<link rel="canonical" href="${at}">`); expect(text).toContain(`content="${at}home/share.jpg"`); expect(home.headers.get('vary')).toMatch(/cookie/i); expect(home.headers.get('x-robots-tag')).toBeNull();
    for (const [p, cookie] of [['', signed], ['?app', ''], ['signin', ''], ['signup', ''], ['signup?learn=tea', ''], ['signin?error=EXPIRED', signed]] as const) { const r = await get(p, cookie); expect(r.status, p).toBe(200); expect(await r.text(), p).toContain('THE APP'); expect(r.headers.get('x-robots-tag')).toBe('noindex'); }
    for (const [p, cookie, to] of [['signin', signed, '/'], ['signup?learn=green tea', signed, '/library?add=green%20tea'], ['home', '', '/']] as const) { const r = await get(p, cookie); expect(r.headers.get('location'), p).toBe(to); }
  } finally { await h.stop(); }
}, 30_000);

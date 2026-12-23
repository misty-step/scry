import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { bundleServer } from '../scripts/bundle.mjs';
import { host } from '../scripts/host.mjs';

const state = await mkdtemp(join(homedir(), '.cache/tmp/scry-host-')), port = 29_000 + Math.floor(Math.random() * 800);
afterAll(() => rm(state, { recursive: true, force: true }));

test('everything is still there after a restart', async () => {
  const script = await bundleServer(), up = () => host({ port, script, state, mounts: `http://localhost:${port}/`, quiet: true });
  const first = await up();
  await (await first.db()).prepare(`INSERT INTO users(email,auth_subject,created_at) VALUES('a@example.test','x',1)`).run(); await (await first.files()).put('kept', 'yes'); await first.stop();
  const second = await up();
  expect(await (await second.db()).prepare('SELECT email FROM users').first('email')).toBe('a@example.test'); expect(await (await (await second.files()).get('kept'))!.text()).toBe('yes');
  await second.stop();
}, 30_000);

test('the page runs our own files, and the word that lets a plaything run is new each time', async () => {
  const assets = join(state, 'web'); await mkdir(assets, { recursive: true }); await writeFile(join(assets, 'index.html'), '<!doctype html><html><head><script type="module" src="./assets/a.js"></script></head></html>');
  const h = await host({ port: port + 1, script: await bundleServer(), state: join(state, 'page'), assets, mounts: `http://localhost:${port + 1}/`, quiet: true });
  const words = await Promise.all(['', 'library'].map(async (path) => { const r = await fetch(`http://localhost:${port + 1}/${path}`), word = /<script nonce="([^"]+)"/.exec(await r.text())?.[1], policy = r.headers.get('content-security-policy')!; expect(word).toBeTruthy(); expect(policy).toContain(`script-src 'self' 'nonce-${word}'`); expect(policy).toContain("frame-ancestors 'none'"); return word; }));
  expect(new Set(words).size).toBe(2);
  await h.stop();
}, 30_000);

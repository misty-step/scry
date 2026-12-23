/** The real server with an empty database and stand-in models. One world per test file; one person or several. */
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { z } from 'zod';
import { bundleServer } from '../scripts/bundle.mjs';
import { host } from '../scripts/host.mjs';
import type { OpName, Ops } from '../src/server/ops/index.ts';
import { models, type Models } from './models.ts';

type In<N extends OpName> = z.input<Ops[N]['input']>;
type Out<N extends OpName> = Awaited<ReturnType<Ops[N]['run']>>;
export interface Person {
  email: string; id: number;
  /** Call an operation as this person. Throws { code, message, fix, status } when it fails. */
  call<N extends OpName>(name: N, input: In<N>): Promise<Out<N>>;
  raw(path: string, init?: RequestInit): Promise<Response>;
  /** The same person's agent, with a token of its own. */
  agent(writes?: boolean): Promise<Pick<Person, 'call' | 'raw'> & { token: string }>;
}
export interface World {
  url: string; db: D1Database; files: R2Bucket; models: Models;
  /** Pretend this is the time, in Unix ms. 0 goes back to the real clock. */
  clock(at: number): void;
  person(email?: string): Promise<Person>;
  /** Wait until no work is left in the background. */
  settled(ms?: number): Promise<void>;
  stop(): Promise<void>;
}

export async function world(env: Record<string, string> = {}): Promise<World> {
  const state = await mkdtemp(join(homedir(), '.cache/tmp/scry-test-')), m = await models(), port = 20_000 + (process.pid % 400) * 20 + Math.floor(Math.random() * 20), url = `http://localhost:${port}/`;
  const h = await host({ port, script: await bundleServer(), state, mounts: url, quiet: true, env: { MODEL_API: m.url, OPENROUTER_API_KEY: 'test', ...env } }), db = await h.db(); let at = 0;
  const caller = (headers: () => Record<string, string>) => {
    const raw = (path: string, init: RequestInit = {}) => fetch(new URL(path.replace(/^\//, ''), url), { redirect: 'manual', ...init, headers: { origin: url.slice(0, -1), 'x-scry-tz': 'America/Chicago', ...(at ? { 'x-scry-now': String(at) } : {}), ...headers(), ...(init.headers as Record<string, string>) } });
    const call = async (name: string, input: unknown) => { const r = await raw('api/v2/' + name, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }), j = (await r.json()) as { error?: { code: string; message: string; fix: string } }; if (!r.ok) throw Object.assign(new Error(`${name}: ${j.error?.message}`), j.error, { status: r.status }); return j; };
    return { raw, call: call as Person['call'] };
  };
  return {
    url, db, files: await h.files(), models: m, clock: (t) => { at = t; },
    async person(email = `p${Math.random().toString(36).slice(2, 9)}@example.test`) {
      let cookie = ''; const c = caller(() => (cookie ? { cookie } : {}) as Record<string, string>), post = async (path: string, body: unknown) => { const r = await c.raw('api/auth/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(path + ' ' + (await r.text())); const set = r.headers.getSetCookie(); if (set.length) cookie = set.map((s) => s.split(';')[0]).join('; '); };
      await post('email-otp/send-verification-otp', { email, type: 'sign-in' }); const { code } = (await (await c.raw('api/local/code?email=' + encodeURIComponent(email))).json()) as { code: string }; await post('sign-in/email-otp', { email, otp: code });
      await c.call('me', {}); const id = (await db.prepare('SELECT id FROM users WHERE email=?').bind(email).first<number>('id'))!;
      return { ...c, email, id, async agent(writes = true) {
        const token = 'scry_' + Buffer.from(crypto.getRandomValues(new Uint8Array(30))).toString('base64url'), hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString('hex');
        await db.prepare('INSERT INTO agent_tokens(user_id,name,token_hash,can_add,created_at) VALUES(?,?,?,?,unixepoch())').bind(id, 'test agent', hash, writes ? 1 : 0).run();
        return { ...caller(() => ({ authorization: 'Bearer ' + token })), token };
      } };
    },
    async settled(ms = 10_000) { const end = Date.now() + ms; for (let calm = !m.calls.length; ;) { const open = await db.prepare(`SELECT kind, error FROM job WHERE state IN ('waiting','running')`).all(); const quiet = !open.results.length && m.idle() > 60; if (quiet && calm) return; calm = quiet; if (Date.now() > end) throw new Error('still working: ' + JSON.stringify(open.results)); await new Promise((r) => setTimeout(r, 40)); } },
    async stop() { await h.stop(); await m.stop(); await rm(state, { recursive: true, force: true }); },
  };
}

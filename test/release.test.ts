/** What only matters away from someone's own machine: the door of a preview, who it may write to, what a deploy reads, tables added to a database that has some, and a plan found again. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { sendCode } from '../src/server/account/mail.ts';
import { shut } from '../src/server/door.ts';
import type { Env } from '../src/server/env.ts';
// @ts-expect-error a script, without types of its own
import { link } from '../scripts/release/plan.mjs';
// @ts-expect-error a script, without types of its own
import { closed } from '../scripts/release/cloudflare.mjs';
// @ts-expect-error a script, without types of its own
import { missing } from '../scripts/release/tables.mjs';
import { tables } from '../scripts/takeover.mjs';
import { world } from './world.ts';

const from = (name: string) => JSON.parse(readFileSync(new URL(`../wrangler.${name}.jsonc`, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));

describe('the door of a preview', () => {
  const at = (path: string, headers: Record<string, string> = {}, GATE: string | undefined = 'open-sesame') => { const r = new Request('https://preview.example' + path, { headers }); return shut({ GATE } as Env, r, new URL(r.url)); };
  test('is not there in production', () => { expect(at('/', {}, '')).toBeNull(); });
  test('opens for the word, however it comes, and for what has a lock of its own', () => {
    const r = at('/study?topic=t_1&gate=open-sesame')!; expect([r.status, r.headers.get('location')]).toEqual([303, '/study?topic=t_1']); const cookie = r.headers.get('set-cookie')!; expect(cookie).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    expect(at('/study', { cookie: 'a=b; ' + cookie.split(';')[0] })).toBeNull(); expect(at('/study', { 'x-scry-gate': 'open-sesame' })).toBeNull(); expect(at('/webhooks/stripe')).toBeNull(); expect(at('/healthz')).toBeNull();
    for (const p of ['/mcp', '/api/v2/library', '/api/v1/items']) expect(at(p, { authorization: 'Bearer scry_abc' })).toBeNull();
  });
  test('tells everyone else nothing', () => { for (const [p, h] of [['/', {}], ['/?gate=open', {}], ['/study', { cookie: 'gate=nope' }], ['/api/v2/library', {}], ['/api/auth/get-session', { authorization: 'Bearer scry_abc' }], ['/mcp', { authorization: 'Bearer other' }], ['/webhooks/stripe/x', {}]] as [string, Record<string, string>][]) expect(at(p, h)?.status, p).toBe(401); });
});

test('a preview writes to nobody but its testers', async () => {
  const sent: { to: string }[] = [], env = { LOCAL: '0', FROM: 'scry@example.test', ONLY_TO: 'qa@example.test, Two@example.test', SEND_EMAIL: { send: async (m: never) => sent.push(m) } } as unknown as Env;
  await sendCode(env, 'QA@example.test', '123456'); await sendCode(env, 'two@example.test', '123456'); await expect(sendCode(env, 'someone@example.test', '123456')).rejects.toThrow('testers'); expect(sent.map((m) => m.to)).toEqual(['QA@example.test', 'two@example.test']);
});

test('a deploy can read what is missing, and nothing more', async () => {
  const w = await world({ LOCAL: '0' }); try {
    const ask = async () => { const r = await fetch(w.url + 'healthz'); return [r.status, await r.json()]; }; expect(await ask()).toMatchObject([200, { ok: true, build: 'dev', stripe: 'off', mail: 'disabled', ai: true, push: 'ready', local: false }]);
    await w.db.prepare('DROP TABLE job').run(); expect(await ask()).toMatchObject([503, { ok: false }]);
  } finally { await w.stop(); }
}, 60_000);

test('production and preview share nothing, and both run what someone’s own machine runs', () => {
  const [a, b] = [from('production'), from('preview')], names = (c: any) => [c.name, c.d1_databases[0].database_name, c.r2_buckets[0].bucket_name, ...c.queues.consumers.flatMap((q: any) => [q.queue, q.dead_letter_queue]), c.vars.MOUNTS]; expect(names(a).filter((n: string) => names(b).includes(n))).toEqual([]);
  const own = readFileSync(new URL('../scripts/host.mjs', import.meta.url), 'utf8'); for (const c of [a, b]) { expect(own).toContain(`compatibilityDate: '${c.compatibility_date}'`); expect(c.compatibility_flags).toBeUndefined(); expect(c.vars.LOCAL).toBe('0'); expect(c.vars.MOUNTS).toMatch(/^https:.*\/$/); }
  expect(a.vars.STRIPE_MODE).toBeUndefined(); expect(b.vars.STRIPE_MODE).toBe('test'); for (const c of [a, b]) expect(Object.keys(c.vars).filter((k) => c.secrets.required.includes(k))).toEqual([]);
});

test('a database is given what it lacks and nothing it has', () => {
  const db = new DatabaseSync(':memory:'), at = { ask: (sql: string) => db.prepare(sql).all() }, all = tables(); expect(missing(at)).toHaveLength(all.length);
  for (const s of missing(at)) db.exec(s); expect(missing(at)).toEqual([]);
  db.exec('DROP TABLE talk; DROP INDEX topic_owner; ALTER TABLE push_subscriptions DROP COLUMN home'); const left = missing(at).map((s: string) => s.slice(0, 60)); expect(left.some((s: string) => /TABLE IF NOT EXISTS talk/.test(s))).toBe(true); expect(left.some((s: string) => /INDEX IF NOT EXISTS topic_owner/.test(s))).toBe(true); expect(left.some((s: string) => /push_subscriptions ADD COLUMN home/.test(s))).toBe(true);
  for (const s of missing(at)) db.exec(s); expect(missing(at)).toEqual([]);
});

test('going back is over the last deploy that people got, whatever failed since, and asking twice is once', () => {
  const good = [{ before: 'V1', after: 'A' }, { before: 'A', after: 'B' }], failed = closed([...good, { before: 'B' }], 'B'); expect(failed).toEqual(good); expect(closed(failed, 'A')).toEqual(good);
  expect(closed([...good, { before: 'B' }], 'C').at(-1)).toEqual({ before: 'B', after: 'C' });                          // went through, and was cut off before it could say so
  expect(closed([{ before: 'V1' }], 'V1')).toEqual([]); expect(closed([], 'A')).toEqual([]);
});

describe('a plan Scry lost track of', () => {
  const now = Math.floor(Date.now() / 1000), MONTH = 30 * 86_400, price = { id: 'price_ours' }, asked: string[] = [], held: Record<string, any> = {};
  const sub = (id: string, more: object = {}) => ({ id, object: 'subscription', customer: 'cus_1', status: 'active', livemode: true, cancel_at_period_end: false, metadata: {}, items: { object: 'list', data: [{ id: 'si_1', current_period_start: now - 100, current_period_end: now + MONTH, price }] }, ...more });
  const server = createServer((q, r) => { asked.push(`${q.method} ${q.url}`); const [, , kind, id = ''] = q.url!.split(/[/?]/), it = q.url!.includes('customer=') ? { data: Object.values(held).filter((x) => x.object === 'subscription') } : kind === 'customers' ? { id, object: 'customer' } : held[id]; r.writeHead(it ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(it ?? {})); });
  let base: any, db: DatabaseSync; const lines: string[] = [], row = (id: number) => db.prepare('SELECT customer_ref, subscription_ref, status, trial_end, period_end, allowance_micros a, period_used_micros u, cancel_at_period_end c FROM subscriptions WHERE user_id=?').get(id);
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, r)); db = new DatabaseSync(':memory:'); for (const s of tables()) db.exec(s);
    for (const id of [1, 2, 3]) { db.exec(`INSERT INTO users(id,email,auth_subject,created_at) VALUES(${id},'u${id}@example.test','s${id}',1)`); db.exec(`INSERT INTO subscriptions(user_id,customer_ref,subscription_ref,status,trial_end,period_start,period_end,allowance_micros,period_used_micros) VALUES(${id},'','trial:${id}','trialing',5,1,5,500000,400000)`); }
    base = { stripe: `http://localhost:${(server.address() as AddressInfo).port}`, key: 'sk_live_1', vars: { STRIPE_PRICE_ID: 'price_ours' }, log: (s: string) => lines.push(s), user: 1, subscription: 'sub_1' };
  });
  afterAll(() => { server.close(); });
  const run = (o: object = {}) => link({ ask: (sql: string) => db.prepare(sql).all(), put: (sql: string) => db.exec(sql) }, { ...base, ...o });

  test('is found again as a webhook would have it, only when told to write, and twice is once', async () => {
    held.sub_1 = sub('sub_1', { cancel_at_period_end: true }); const before = row(1); await run(); expect(row(1)).toEqual(before); expect(lines.at(-1)).toMatch(/Nothing was written/);
    await run({ write: true }); expect(row(1)).toEqual({ customer_ref: 'cus_1', subscription_ref: 'sub_1', status: 'active', trial_end: 0, period_end: now + MONTH, a: 3_000_000, u: 0, c: 1 }); expect([row(2), row(3)].map((r) => r!.status)).toEqual(['trialing', 'trialing']);
    db.exec('UPDATE subscriptions SET period_used_micros=77 WHERE user_id=1'); await run({ write: true }); expect(row(1)).toMatchObject({ u: 77 }); expect(asked.every((a) => a.startsWith('GET '))).toBe(true); expect(lines.join()).not.toMatch(/cus_1|example\.test/);
  });
  test('ends on the day it was told to', async () => {
    held.sub_flex = sub('sub_flex', { cancel_at: now + MONTH }); lines.length = 0; await run({ user: 3, subscription: 'sub_flex', write: true }); expect(row(3)).toMatchObject({ status: 'active', c: 1 }); expect(lines.find((l) => l.startsWith('Stripe:'))).toMatch(/then it ends/);
    db.exec(`UPDATE subscriptions SET customer_ref='', subscription_ref='trial:3', status='trialing' WHERE user_id=3`);
  });
  test('is left alone when anything about it is not right', async () => {
    held.sub_moku = sub('sub_moku', { items: { data: [{ current_period_end: now + MONTH, price: { id: 'price_moku' } }] } }); held.sub_over = sub('sub_over', { status: 'canceled' }); held.sub_test = sub('sub_test', { livemode: false }); held.sub_2 = sub('sub_2'); held.sub_said = sub('sub_said', { metadata: { scry_user: '3' } }); const all = [1, 2, 3].map(row);
    for (const [o, why] of [[{ user: 2, subscription: 'sub_moku' }, /another product/], [{ user: 2, subscription: 'sub_over' }, /over/], [{ user: 2, subscription: 'sub_test' }, /same side/], [{ user: 2, subscription: 'sub_1' }, /Somebody else/], [{ user: 1, subscription: 'sub_2' }, /already pay/], [{ user: 2, subscription: 'sub_said' }, /somebody else’s/], [{ user: 99, subscription: 'sub_2' }, /Nobody/], [{ user: '1; DROP TABLE users' }, /number/], [{ subscription: "sub_1'--" }, /begins/], [{ user: 2, subscription: 'sub_none' }, /404/]] as const) await expect(run({ write: true, ...o }), JSON.stringify(o)).rejects.toThrow(why);
    expect([1, 2, 3].map(row)).toEqual(all);
  });
});

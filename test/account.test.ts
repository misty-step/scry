/** Who is here, what they prefer, their agents, what they tell us, and leaving for good. */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { DAY } from '../src/shared/memory.ts';
import { everything } from './everything.ts';
import { world, type Person, type World } from './world.ts';

let w: World;
beforeAll(async () => { w = await world(); }, 60_000);
afterAll(() => w.stop());
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('preferences', () => {
  test('stay as they were set, and leave the rest alone', async () => {
    const p = await w.person(); expect((await p.call('me', {})).prefs).toEqual({ minutes: 10, voice: 'Ashley', rate: 1, readAloud: false, sound: true, touch: true });
    await p.call('set_prefs', { minutes: 20, sound: false }); await p.call('set_prefs', { rate: 1.25, readAloud: true });
    expect((await p.call('me', {})).prefs).toEqual({ minutes: 20, voice: 'Ashley', rate: 1.25, readAloud: true, sound: false, touch: true });
    await expect(p.call('set_prefs', { minutes: 0 })).rejects.toMatchObject({ code: 'bad_input' }); await expect(p.call('set_prefs', { voice: 'Nobody' })).rejects.toMatchObject({ message: expect.stringContaining('Ashley') });
  });

  test('the time zone is the device’s until someone chooses one', async () => {
    const p = await w.person(), zone = async () => { const m = await p.call('me', {}); return [m.tz, m.zone.kept, m.zone.chosen]; };
    expect(await zone()).toEqual(['America/Chicago', 'UTC', false]);                       // nobody has said yet, so the device's is used
    await p.call('set_prefs', { tz: 'America/Chicago', follow: true }); await p.call('set_prefs', { tz: 'Asia/Tokyo', follow: true }); expect(await zone()).toEqual(['Asia/Tokyo', 'Asia/Tokyo', false]);
    await p.call('set_prefs', { tz: 'UTC' }); expect(await zone()).toEqual(['Etc/UTC', 'Etc/UTC', true]);   // chosen, unlike the column's default
    await expect(p.call('set_prefs', { tz: 'Mars/Olympus' })).rejects.toMatchObject({ code: 'bad_input', message: expect.stringContaining('America/Chicago') });
  });
});

describe('agents', () => {
  const as = (token: string, name: string, input: unknown = {}) => fetch(w.url + 'api/v2/' + name, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(input) });
  test('a token works at once, only as allowed, and stops at once', async () => {
    const p = await w.person(), { id, token } = await p.call('create_token', { name: ' Claude Code ', writes: false });
    expect(token).toMatch(/^scry_[\w-]{40}$/);                                              // production's format
    expect((await as(token, 'library')).status).toBe(200); expect((await as(token, 'add', { wish: 'x' })).status).toBe(403); expect((await as(token, 'create_token', { name: 'more' })).status).toBe(403);
    expect((await p.call('me', {})).agents).toMatchObject([{ id, name: 'Claude Code', writes: false, lastUsed: expect.any(Number) }]); expect((await p.call('me', {})).agents[0]!.lastUsed).toBeGreaterThan(Date.now() - 60_000);
    expect(JSON.stringify(await w.db.prepare('SELECT * FROM agent_tokens').all())).not.toContain(token);
    await p.call('revoke_token', { id }); expect((await as(token, 'library')).status).toBe(401); expect((await p.call('me', {})).agents).toEqual([]);
    await p.call('revoke_token', { id, undo: true }); expect((await as(token, 'library')).status).toBe(200);
    await p.call('revoke_token', { id }); await w.db.prepare('UPDATE agent_tokens SET revoked_at=revoked_at-61 WHERE id=?').bind(id).run(); await expect(p.call('revoke_token', { id, undo: true })).rejects.toMatchObject({ code: 'not_found' });
  });
  test('nobody can stop someone else’s', async () => { const [a, b] = [await w.person(), await w.person()], { id } = await a.call('create_token', { name: 'a' }); await expect(b.call('revoke_token', { id })).rejects.toMatchObject({ code: 'not_found' }); });
});

describe('feedback', () => {
  test('is kept with its picture, and only whoever runs Scry reads it', async () => {
    const all = await w.db.prepare('SELECT MIN(id) id FROM users').first<number>('id'), first = (await w.db.prepare('SELECT email FROM users WHERE id=?').bind(all).first<string>('email'))!, owner = await w.person(first), p = await w.person();
    await p.call('feedback', { say: 'The rain picture is upside down', screenshot: PNG, at: '/idea/i_thunder000' }); await (await p.agent()).call('feedback', { say: 'From an agent' });
    expect(await p.call('read_feedback', {})).toEqual({ notes: null });
    const { notes } = await owner.call('read_feedback', {}); expect(notes!.slice(0, 2)).toMatchObject([{ say: 'From an agent', picture: false }, { say: 'The rain picture is upside down', email: p.email, at: '/idea/i_thunder000', picture: true }]);
    const at = 'media/feedback/' + notes![1]!.id, seen = await owner.raw(at); expect(seen.headers.get('content-type')).toBe('image/png'); expect('data:image/png;base64,' + Buffer.from(await seen.arrayBuffer()).toString('base64')).toBe(PNG);
    expect((await p.raw(at)).status).toBe(404); expect((await fetch(w.url + at)).status).toBe(401);
  });
  test('a picture they drew on says enough by itself, and nothing at all is not feedback', async () => {
    const p = await w.person(); await p.call('feedback', { screenshot: PNG, at: '/map' }); await expect(p.call('feedback', { at: '/map' })).rejects.toMatchObject({ code: 'bad_input' });
  });
  test('refuses a picture that is not one, or is too big', async () => {
    const p = await w.person(); for (const screenshot of ['data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,PHN2Zz4=', PNG.slice(0, 35)]) await expect(p.call('feedback', { say: 'x', screenshot }), screenshot).rejects.toMatchObject({ code: 'bad_input' });
    await expect(p.call('feedback', { say: 'x', screenshot: 'data:image/png;base64,iVBORw0KGgo' + 'A'.repeat(700_005) })).rejects.toMatchObject({ code: 'too_much' });
  });
});

test('what is kept and who else sees it can be read by anyone, before signing up', async () => {
  const read = async (path: string) => { const r = await fetch(w.url + path); expect(r.status).toBe(200); return r.text(); }, [privacy, terms] = [await read('privacy'), await read('terms')];
  for (const said of ['Anthropic', 'Google', 'Cloudflare', 'Stripe', 'Readwise', 'ninety days']) expect(privacy, said).toContain(said); expect(terms).toContain('$5 a month');
  for (const html of [privacy, terms]) expect(html).not.toMatch(/<script|undefined|\[object/);
});

test('leaving takes everything of theirs and nothing of anyone else’s', async () => {
  type Row = Record<string, unknown>; type Dump = Record<string, string[]>;
  const schema = (await w.db.prepare(`SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'`).all<{ name: string; sql: string }>()).results;
  // The schema is the same for both people. Read it once, in batches, even on a slow preview.
  const tables = schema.map((t) => t.name);
  const read = async <T,>(query: (table: string) => string) => {
    const rows = await w.db.batch<T>(tables.map((table) => w.db.prepare(query(table))));
    return new Map(tables.map((table, i) => [table, rows[i]!.results]));
  };
  const columns = await read<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>((t) => `PRAGMA table_info("${t}")`);
  const keys = await read<{ from: string; table: string }>((t) => `PRAGMA foreign_key_list("${t}")`);
  const rows = () => read<Row>((t) => `SELECT * FROM "${t}"`);
  const dump = async (): Promise<Dump> => Object.fromEntries([...(await rows())].map(([table, all]) => [table, all.map((r) => JSON.stringify(r)).sort()]));
  const files = async () => (await w.files.list()).objects.map((o) => o.key).sort();

  /** Somebody with a row in every table that can hold one, and a file of every sort. */
  const full = async (p: Person, mark: string) => {
    await p.call('set_prefs', { minutes: 5 }); await p.call('create_token', { name: mark }); await p.call('feedback', { say: mark, screenshot: PNG }); await p.call('billing', { to: 'subscribe' }).then(({ url }) => p.raw(new URL(url).pathname, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'do=pay' }));
    await p.call('push_subscribe', { endpoint: 'https://push.example.test/' + mark, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } });
    const subject = (await w.db.prepare('SELECT subject FROM identities WHERE learner=?').bind(p.id).first<string>('subject'))!, agent = await w.db.prepare('SELECT id FROM agent_tokens WHERE user_id=?').bind(p.id).first<number>('id');
    // Whatever else a table insists on is filled in, and what it points at is something of theirs. So a column or a table added later needs no change here.
    const ids: Row = { users: p.id, user: subject, agent_tokens: agent }, put = async (table: string, row: Row = {}) => {
      const sql = schema.find((t) => t.name === table)!.sql, cols = columns.get(table)!;
      const at = new Map(keys.get(table)!.map((f) => [f.from, f.table])), counts = cols.filter((c) => c.pk).length === 1;
      const allowed = (c: string) => new RegExp(`\\b${c}\\s+IN\\s*\\('([^']+)'`).exec(sql)?.[1], fill = (c: (typeof cols)[number]) => ids[at.get(c.name)!] ?? allowed(c.name) ?? (/INT|REAL/i.test(c.type) ? (c.pk ? p.id : 1) : /BLOB/i.test(c.type) ? new Uint8Array([1]) : mark + c.name);
      const needs = cols.filter((c) => !(c.name in row) && (c.pk ? at.has(c.name) || !(counts && /INT/i.test(c.type)) : c.notnull && c.dflt_value === null)), all: Row = { ...Object.fromEntries(needs.map((c) => [c.name, fill(c)])), ...row };
      await w.db.prepare(`INSERT INTO "${table}" (${Object.keys(all).map((k) => `"${k}"`)}) VALUES (${Object.keys(all).map(() => '?')})`).bind(...Object.values(all)).run().catch((e: Error) => { throw new Error(`${table} ${JSON.stringify(all)}: ${e.message}`); });
      if (all.id) ids[table] ??= all.id;
    };
    const idea = 'i_' + mark; for (const [table, id] of Object.entries({ topic: 't_', idea: 'i_', question: 'q_', source: 's_', file: 'f_', brought: 'b_' })) await put(table, { id: id + mark, owner: p.id });
    await put('idea', { id: idea + 2, owner: p.id }); await put('answer', { id: 'a_' + mark, owner: p.id, reply: '{"how":"drawn"}', outcome: 'right' }); await put('picture', { id: 'p_' + mark, owner: p.id, files: 'pictures/p_' + mark }); await put('speech', { key: 'k' + mark, owner: p.id, file: `speech/k${mark}.mp3` });
    await put('verification', { identifier: 'sign-in-otp-' + p.email, value: 'abc:0', expiresAt: '2030-01-01' }); await put('verification', { id: mark + 2, identifier: 'magic-link:x', value: JSON.stringify({ type: 'magic-link', email: p.email }), expiresAt: '2030-01-01' }); await put('verification', { id: mark + 3, identifier: 'challenge', value: JSON.stringify({ userData: { id: subject } }), expiresAt: '2030-01-01' });
    for (const [t, had] of await rows()) {
      const cols = columns.get(t)!.map((c) => c.name), whose = cols.find((c) => c === 'owner' || c === 'user_id'), points = keys.get(t)!.length;
      if ((whose || points || cols.includes('userId')) && !had.some((r) => (whose && r[whose] === p.id) || Object.values(r).includes(subject) || JSON.stringify(r).includes(mark))) await put(t, { ...(whose ? { [whose]: p.id } : {}), ...(cols.includes('userId') ? { userId: subject } : {}), ...(cols.includes('a') && cols.includes('b') ? { a: idea, b: idea + 2 } : {}) });
    }
    for (const key of [`pictures/p_${mark}.ink`, `pictures/p_${mark}.glow`, `pictures/p_${mark}.png`, `files/f_${mark}`, `drawings/a_${mark}`, `speech/k${mark}.mp3`, `covers/f_${mark}`, `import/b_${mark}/collection`, `private/${p.id}/${mark}.bin`]) await w.files.put(key, mark);
    return subject;
  };
  /** A large file they stopped sending halfway. It is in no list of files, but the pieces are kept. */
  const half = async (p: Person) => { const { id } = (await (await p.raw('api/v2/files/pieces', { method: 'POST', body: JSON.stringify({ name: 'half.apkg', size: 9 }) })).json()) as { id: string }, upload = (await w.db.prepare('SELECT upload FROM arriving WHERE id=?').bind(id).first<string>('upload'))!; return () => w.files.resumeMultipartUpload('files/' + id, upload).uploadPart(1, 'half').then(() => true, () => false); };
  const stay = await w.person('stays@example.test'), kept = await full(stay, 'stay'), goesOn = await half(stay), before = await dump(), filesBefore = await files();
  await everything(w.db, stay.id, Date.now()); const withAll = await dump();
  const go = await w.person('goes@example.test'), gone = await full(go, 'gone'), stops = await half(go), other = await w.person('goes@example.test');   // signed in twice
  expect(tables.filter((t) => !withAll[t]!.length), 'tables with nothing in them, so not tested').toEqual(['rateLimit']);

  await expect(go.call('delete_account', { email: 'stays@example.test' })).rejects.toMatchObject({ code: 'bad_input', fix: 'Type goes@example.test to delete everything.' }); expect((await go.call('me', {})).email).toBe('goes@example.test');
  expect([await goesOn(), await stops()]).toEqual([true, true]); await go.call('delete_account', { email: ' Goes@Example.test ' }); expect([await goesOn(), await stops()]).toEqual([true, false]);

  const after = await dump(), text = JSON.stringify(after);
  for (const mine of ['goes@example.test', gone, '_gone', '"gone']) expect(text.includes(mine), mine).toBe(false);
  for (const t of tables) for (const c of ['owner', 'user_id', 'learner']) for (const r of after[t]!) expect((JSON.parse(r) as Row)[c], t).not.toBe(go.id);
  // Everything that was there before they came is there still, letter for letter. Their receipts at the payment stand-in are gone too.
  for (const t of tables) if (t !== 'processed_events') expect(after[t], t).toEqual(withAll[t]);
  expect(await files()).toEqual(filesBefore); expect(Object.keys(before).length).toBeGreaterThan(30); expect((await stay.call('me', {})).email).toBe('stays@example.test'); expect(kept).toBeTruthy();
  expect((await go.raw('api/v2/me', { method: 'POST', body: '{}' })).status).toBe(401); expect((await other.raw('api/v2/me', { method: 'POST', body: '{}' })).status).toBe(401);
});

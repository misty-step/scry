/** Getting in: codes, links production sent, staying in for months, two addresses at once, and letting a terminal in. */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { world, type Person, type World } from './world.ts';

const DAY = 86_400_000, SHARED = 'https://private.example.test';
let w: World;
beforeAll(async () => { w = await world(); }, 60_000);
afterAll(() => w.stop());

const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(w.url + 'api/auth/' + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: w.url.slice(0, -1), ...headers }, body: JSON.stringify(body) });
const ask = (email: string) => post('email-otp/send-verification-otp', { email, type: 'sign-in' }), codeFor = async (email: string) => ((await (await fetch(`${w.url}api/local/code?email=${encodeURIComponent(email)}`)).json()) as { code: string }).code, enter = (email: string, otp: string) => post('sign-in/email-otp', { email, otp });
const why = async (r: Response) => [r.status, ((await r.json()) as { code?: string }).code];
const cookieOf = (r: Response) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), me = (cookie: string) => fetch(w.url + 'api/v2/me', { method: 'POST', headers: { cookie, origin: w.url.slice(0, -1) }, body: '{}' });

describe('a code', () => {
  test('works once, whatever the case of the address, and a new one replaces it', async () => {
    const email = 'Someone@Example.test', given = (await (await ask(email)).json()) as { code: string }, first = await codeFor(email); expect(given.code).toBe(first); await ask('someone@example.test'); const second = await codeFor(email); expect(second).toMatch(/^\d{6}$/);
    if (first !== second) expect(await why(await enter(email, first))).toEqual([400, 'INVALID_OTP']);
    const r = await enter('someone@example.test', second); expect(r.status).toBe(200); expect(((await (await me(cookieOf(r))).json()) as { email: string }).email).toBe('someone@example.test'); expect((await enter(email, second)).status).toBe(400);
  });
  test('closes after three wrong tries and runs out after ten minutes', async () => {
    const email = 'guess@example.test'; await ask(email); const right = await codeFor(email), wrong = right === '000000' ? '111111' : '000000';
    for (let n = 0; n < 3; n++) expect(await why(await enter(email, wrong))).toEqual([400, 'INVALID_OTP']); expect(await why(await enter(email, right))).toEqual([403, 'TOO_MANY_ATTEMPTS']);
    await ask(email); await w.db.prepare(`UPDATE verification SET expiresAt=? WHERE identifier='sign-in-otp-guess@example.test'`).bind(new Date(Date.now() - 1000).toISOString()).run(); expect(await why(await enter(email, await codeFor(email)))).toEqual([400, 'OTP_EXPIRED']);
  });
});

test('a link production sent still signs someone in after a takeover, once, whether or not they are new', async () => {
  const known = await w.person('known@example.test');
  for (const email of ['known@example.test', 'brand-new@example.test']) {
    const token = createHash('sha256').update(email).digest('hex').replace(/\d/g, 'x').slice(0, 32), at = new Date().toISOString();       // stored as production stores it: hashed
    await w.db.prepare('INSERT INTO verification(id,identifier,value,expiresAt,createdAt,updatedAt) VALUES(?,?,?,?,?,?)').bind(token, 'magic-link:' + createHash('sha256').update(token).digest('base64url'), JSON.stringify({ type: 'magic-link', email }), new Date(Date.now() + 200_000).toISOString(), at, at).run();
    const link = `${w.url}api/auth/magic-link/verify?token=${token}&callbackURL=%2Fstudy&errorCallbackURL=%2Fsignin`, r = await fetch(link, { redirect: 'manual' }); expect([r.status, new URL(r.headers.get('location')!, w.url).pathname]).toEqual([302, '/study']);
    expect(((await (await me(cookieOf(r))).json()) as { email: string }).email).toBe(email); const again = new URL((await fetch(link, { redirect: 'manual' })).headers.get('location')!, w.url); expect([again.pathname, again.searchParams.get('error')]).toEqual(['/signin', 'INVALID_TOKEN']);
  }
  expect((await w.db.prepare(`SELECT COUNT(*) n FROM users WHERE email='known@example.test'`).first<number>('n'))).toBe(1); expect((await known.call('me', {})).email).toBe('known@example.test');
});

test('someone who comes back every day is never signed out: the cookie and the session are renewed together', async () => {
  const p = await w.person(), ends = async () => Date.parse((await w.db.prepare('SELECT s.expiresAt e FROM session s JOIN identities i ON i.subject=s.userId WHERE i.learner=?').bind(p.id).first<string>('e'))!), left = async () => Math.round((await ends() - Date.now()) / DAY);
  expect(await left()).toBe(90); await w.db.prepare('UPDATE session SET expiresAt=? WHERE userId=(SELECT subject FROM identities WHERE learner=?)').bind(new Date(Date.now() + 80 * DAY).toISOString(), p.id).run();
  expect((await p.raw('api/v2/me', { method: 'POST', body: '{}' })).headers.getSetCookie()).toEqual([]); expect(await left()).toBe(80);                         // using Scry does not renew one without the other
  const r = await p.raw('api/auth/get-session'); expect(r.headers.getSetCookie().join()).toMatch(/Max-Age=7776000/); expect(await left()).toBe(90);
});

test('signing out here leaves the others, and everywhere leaves none', async () => {
  const in1 = async () => { await ask('many@example.test'); return cookieOf(await enter('many@example.test', await codeFor('many@example.test'))); }, [a, b, c] = [await in1(), await in1(), await in1()] as [string, string, string], works = async () => Promise.all([a, b, c].map(async (x) => (await me(x)).ok));
  expect(await works()).toEqual([true, true, true]); await post('sign-out', {}, { cookie: a }); expect(await works()).toEqual([false, true, true]);
  await w.db.prepare('UPDATE session SET createdAt=?').bind(new Date(Date.now() - 40 * DAY).toISOString()).run();                                                          // also for someone who signed in long ago
  expect((await post('revoke-sessions', {}, { cookie: b })).status).toBe(200); expect(await works()).toEqual([false, false, false]);
});

test('two addresses serve one library, each with a cookie that stays with it', async () => {
  const two = await world({ MOUNTS: `http://localhost:1/,${SHARED}/scry/` }), via = (path: string, body?: unknown, more: Record<string, string> = {}) => fetch(two.url + path, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { 'x-forwarded-host': 'private.example.test', origin: SHARED, 'content-type': 'application/json', ...more }, ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    const email = 'both@example.test'; expect((await via('scry/api/auth/email-otp/send-verification-otp', { email, type: 'sign-in' })).status).toBe(200); const { code } = (await (await via('scry/api/local/code?email=' + email)).json()) as { code: string };
    const r = await via('api/auth/sign-in/email-otp', { email, otp: code }), set = r.headers.getSetCookie().join(); expect(set).toMatch(/Path=\/scry\//); expect(set).toMatch(/HttpOnly/); expect(set).toMatch(/Secure/);           // the proxy may or may not have taken /scry away
    expect((await via('scry/api/v2/me', {}, { cookie: cookieOf(r) })).status).toBe(200); expect((await via('scry/api/v2/set_prefs', { minutes: 5 }, { cookie: cookieOf(r), origin: 'https://elsewhere.example.test' })).status).toBe(403);
  } finally { await two.stop(); }
}, 60_000);

test('anywhere but on someone’s own machine, asking for codes over and over is refused', async () => {
  const live = await world({ LOCAL: '0' });
  try {
    const send = (n: number) => fetch(live.url + 'api/auth/email-otp/send-verification-otp', { method: 'POST', headers: { 'content-type': 'application/json', origin: live.url.slice(0, -1) }, body: JSON.stringify({ email: `n${n}@example.test`, type: 'sign-in' }) });
    const first = await send(0); expect([first.status, await first.json()]).toEqual([503, { code: 'EMAIL_FAILED', message: 'The email did not go out.' }]);                                                                       // nothing here can send email, and it says so instead of "sent"
    const codes = []; for (let n = 1; n < 7; n++) codes.push((await send(n)).status); expect(codes.slice(4)).toEqual([429, 429]); expect((await fetch(live.url + 'api/local/code?email=n0@example.test')).status).toBe(404);
  }
  finally { await live.stop(); }
}, 60_000);

describe('a terminal that asks to come in', () => {
  const start = async (client_id: string, scope?: string) => (await (await post('device/code', { client_id, scope })).json()) as { device_code: string; user_code: string; verification_uri_complete: string };
  const poll = async (d: { device_code: string }, client_id: string) => { await w.db.prepare('UPDATE deviceCode SET lastPolledAt=NULL').run(); const r = await post('device/token', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: d.device_code, client_id }); return (await r.json()) as { access_token?: string; token_type?: string; error?: string }; };
  const answer = async (p: Person, d: { user_code: string }, say: 'approve' | 'deny') => { const seen = await p.raw('api/auth/device?user_code=' + d.user_code); expect(seen.status).toBe(200); return p.raw('api/auth/device/' + say, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userCode: d.user_code }) }); };
  const as = (token: string, name: string, input: unknown = {}) => fetch(w.url + 'api/v2/' + name, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(input) });

  test('gets a token of its own once it is let in, and it can be stopped like any other', async () => {
    const p = await w.person(), d = await start('scry-cli'); expect(d.verification_uri_complete).toBe(`${w.url}connect?user_code=${d.user_code}`); expect(await poll(d, 'scry-cli')).toMatchObject({ error: 'authorization_pending' });
    expect((await answer(p, d, 'approve')).status).toBe(200); const sessions = () => w.db.prepare('SELECT COUNT(*) n FROM session s JOIN identities i ON i.subject=s.userId WHERE i.learner=?').bind(p.id).first<number>('n'), before = await sessions();
    const got = await poll(d, 'scry-cli'); expect(got).toMatchObject({ access_token: expect.stringMatching(/^scry_[\w-]{40}$/), token_type: 'Bearer' }); expect(await sessions()).toBe(before);
    expect((await as(got.access_token!, 'library')).status).toBe(200); expect((await as(got.access_token!, 'set_prefs', { minutes: 5 })).status).toBe(200); const [agent] = (await p.call('me', {})).agents; expect(agent).toMatchObject({ name: 'Terminal', writes: true });
    await p.call('revoke_token', { id: agent!.id }); expect((await as(got.access_token!, 'library')).status).toBe(401); expect((await poll(d, 'scry-cli')).error).toBe('invalid_grant');
  });
  test('says which computer it is on, and signing out there ends its own token and no other', async () => {
    const p = await w.person(), id = 'scry-cli@studio.local', tokens: string[] = []; for (let n = 0; n < 2; n++) { const d = await start(id); await answer(p, d, 'approve'); tokens.push((await poll(d, id)).access_token!); }
    expect((await p.call('me', {})).agents.map((a) => a.name)).toEqual(['Terminal on studio', 'Terminal on studio']);
    const out = (token: string) => fetch(w.url + 'api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json', origin: w.url.slice(0, -1), authorization: 'Bearer ' + token }, body: '{}' });
    expect((await out('scry_nothing')).status).toBe(200); expect((await out(tokens[0]!)).status).toBe(200); expect(await Promise.all(tokens.map((t) => as(t, 'library').then((r) => r.status)))).toEqual([401, 200]); expect((await p.call('me', {})).agents).toHaveLength(1);
  });
  test('may ask only to read, may be refused, and nobody else can answer for you', async () => {
    const [p, other] = [await w.person(), await w.person()], d = await start('Reading <b>agent</b>', 'read'); await answer(p, d, 'approve'); const { access_token } = await poll(d, 'Reading <b>agent</b>'); expect((await as(access_token!, 'library')).status).toBe(200); expect((await as(access_token!, 'set_prefs', { minutes: 5 })).status).toBe(403); expect((await p.call('me', {})).agents[0]).toMatchObject({ name: 'Reading b agent b', writes: false });
    const no = await start('scry'); await answer(p, no, 'deny'); expect((await poll(no, 'scry')).error).toBe('access_denied');
    const mine = await start('scry'); await p.raw('api/auth/device?user_code=' + mine.user_code); expect((await other.raw('api/auth/device/approve', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userCode: mine.user_code }) })).status).toBe(403);
  });
});

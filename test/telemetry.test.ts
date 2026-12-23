/** What Scry tells PostHog and Sentry, heard by stand-ins for both, while somebody uses all of it the way production runs. */
// @ts-expect-error Its types are there, but its package does not say where.
import { eachMapping, TraceMap } from '@jridgewell/trace-mapping';
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { root } from '../scripts/host.mjs';
import { place } from '../scripts/places.mjs';
import type { Env } from '../src/server/env.ts';
import { health } from '../src/server/health.ts';
import { asksNot, capture, counting, digest, envelope, fromBrowser, pageOf, reporting, room, route, sentry, track, trafficSource } from '../src/server/telemetry.ts';
import { invented, readwise, type Readwise } from './fixtures/bring/readwise.ts';
import { listening, secrets, SHA, type Listening } from './listening.ts';

vi.setConfig({ testTimeout: 60_000 });
const LIVE = { LOCAL: '0', MOUNTS: 'https://scry.mistystep.io/', AUTH_SECRET: 's'.repeat(40), RELEASE: SHA, POSTHOG_API_KEY: 'phc_x', SENTRY_DSN: 'https://key@o42.ingest.us.sentry.io/4507' } as unknown as Env;

describe('the rules', () => {
  test('people stay the same people: the IDs are the first version’s', async () => {
    // Both worked out with the first version's own code.
    expect(await digest('s'.repeat(40), 'learner:77')).toBe('5c7dc0c82e801d12b77d2a8ae354a49c'); expect(await digest('s'.repeat(40), 'visitor:2026-12-23:203.0.113.9|Mozilla/5.0')).toBe('20dbf14a0205553ca781d942b4000f1d');
  });
  test('nothing is sent without a key, from someone’s own machine, or from an address for trying things out', async () => {
    expect([counting(LIVE), reporting(LIVE)]).toEqual([true, true]); const sent = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response());
    for (const more of [{ LOCAL: '1' }, { POSTHOG_API_KEY: '', SENTRY_DSN: ' ' }, ...['http://localhost:4747/', 'http://127.0.0.1:1/', 'https://scry.misty.workers.dev/', 'https://box.on.boat.dev/', ''].map((MOUNTS) => ({ MOUNTS }))]) {
      const env = { ...LIVE, ...more } as Env; expect([counting(env), reporting(env)], JSON.stringify(more)).toEqual([false, false]);
      await track(env, '$pageview', { who: 'x', route: '/' }); await capture(env, fromBrowser({}));
    }
    expect(sent).not.toHaveBeenCalled(); sent.mockRestore();
  });
  test('a service that is down, slow or refuses is a line in the log and nothing more', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {}), sent = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('no phc_x here')).mockResolvedValueOnce(new Response('phc_x refused', { status: 401 }));
    await track(LIVE, '$pageview', { who: 'x', route: '/' }); await track(LIVE, '$pageview', { who: 'x', route: '/' }); expect(warned.mock.calls).toEqual([['telemetry:posthog', 'TypeError'], ['telemetry:posthog', 401]]); sent.mockRestore(); warned.mockRestore();
  });
  test('addresses come down to their route, and any word that is not ours becomes :id', () => {
    expect([route('/api/v2/add'), route('/api/auth/sign-in/email-otp?x=ada')]).toEqual(['/:id/:id/:id', '/api/auth/sign-in/email-otp'].map((r, i) => (i ? r : '/api/:id/:id'))); expect(route('/ada@example.com/secret%20words/42')).toBe('/:id/:id/:id');
    expect(['/', '/topic/t_8k2m4x1q0z', '/study/t_8k2m4x1q0z/', '/settings/plan', '/settings/ada', '/ada-lovelace', '/idea/a/b', '/privacy?x=1'].map(pageOf)).toEqual(['/', '/topic/:id', '/study/:id', '/settings/plan', 'other', 'other', 'other', '/privacy']);
  });
  test('every page of the app has a name here', () => {
    const app = readFileSync(join(root, 'src/web/App.tsx'), 'utf8'), pages = [...app.matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]!.replace(/\/:\w+\?$/, '').replace(/:\w+/, 't_0000000000')); expect(pages.length).toBeGreaterThan(9);
    expect(pages.filter((p) => pageOf(p) === 'other'), 'add these to PAGES in telemetry.ts').toEqual([]);
  });
  test('robots of ours, and those who asked not to be counted', () => {
    expect(['Mozilla/5.0 MistyStep-Simulacra/2', 'MistyStep-QA (+https://mistystep.io)', 'Mozilla/5.0', null].map(trafficSource)).toEqual(['simulacra', 'qa', '', '']);
    expect([{ dnt: '1' }, { 'sec-gpc': '1' }, { dnt: '0' }, {}].map((h) => asksNot(new Headers(h as Record<string, string>)))).toEqual([true, true, false, false]);
  });
  test('Sentry’s address, and the shape it takes', () => {
    expect(sentry('https://key@o42.ingest.us.sentry.io/4507')).toEqual({ key: 'key', dsn: 'https://key@o42.ingest.us.sentry.io/4507', endpoint: 'https://o42.ingest.us.sentry.io/api/4507/envelope/' }); expect(sentry('https://k@sentry.example.com/relay/9')?.endpoint).toBe('https://sentry.example.com/relay/api/9/envelope/');
    for (const bad of [undefined, '', 'not a url', 'http://k@h/1', 'https://h/1', 'https://k@h/x']) expect(sentry(bad)).toBeNull();
    const [head, item, event] = envelope(LIVE, 'https://key@h/1', fromBrowser({ type: 'TypeError', route: '/study/t_8k2m4x1q0z' })).split('\n').map((l) => JSON.parse(l)); expect(head.event_id).toBe(event.event_id); expect(item).toEqual({ type: 'event' });
    expect(event).toMatchObject({ release: SHA, environment: 'production', server_name: 'scry.mistystep.io', logger: 'scry-edge', tags: { route: '/study/:id', source: 'browser' }, exception: { values: [{ type: 'TypeError', value: 'TypeError on /study/:id' }] } });
  });
  test('nothing a browser writes is passed on', () => {
    const t = fromBrowser({ type: '<script>', message: 'Krebs cycle of ada@example.com', stack: 'TypeError: x\n    at OrchidAnswer (https://scry.mistystep.io/assets/ada-lovelace.js:10:5)\nada@https://cdn.example.com/x.js:1:1', route: '/ada-lovelace', extra: 'ignored' });
    expect(t).toMatchObject({ type: 'Error', message: 'Error on other', route: 'other' }); expect(t.frames.map((f) => [f.function, f.filename])).toEqual([['?', '[other]'], ['?', '[other]']]); expect(JSON.stringify(t)).not.toMatch(/ada|Orchid|Krebs|script/);
    for (const odd of [null, 1, 'x', []]) expect(fromBrowser(odd).type).toBe('Error');
  });
  test('health is honest about what is missing, and is a 503 only when nobody could study', async () => {
    const db = (works: boolean) => ({ prepare: () => ({ first: async () => { if (!works) throw new Error('no such table: topic'); return null; } }) }), FILES = { head: async () => null };
    const bare = await health({ ...LIVE, POSTHOG_API_KEY: '', SENTRY_DSN: '', RELEASE: '', DB: db(true), FILES } as unknown as Env); expect(bare).toMatchObject({ status: 200, body: { ok: true, commit: null, mode: 'off', stripe: 'off', mail: 'disabled', ai: false, telemetry: { analytics: 'off', errors: 'off' }, missing: ['mail', 'ai', 'stripe', 'push', 'analytics', 'errors', 'release'] } });
    expect(await health({ ...LIVE, DB: db(false), FILES } as unknown as Env)).toMatchObject({ status: 503, body: { ok: false, status: 'down', database: 'down', files: 'ok' } }); expect((await health({ ...LIVE, LOCAL: '1', DB: db(true), FILES } as unknown as Env)).body).toMatchObject({ environment: 'local', mode: 'test', stripe: 'local', test_routes: true, telemetry: { analytics: 'off', errors: 'off' } });
  });
  test('only so many of a kind', () => { const got = Array.from({ length: 7 }, () => room('x', 5, 60_000, 1000)); expect(got).toEqual([true, true, true, true, true, false, false]); expect(room('x', 5, 60_000, 62_000)).toBe(true); });
});

describe('a walk through all of it', () => {
  let l: Listening, rw: Readwise, dist: string; const EMAIL = 'ondine.walker@example.com', you = { id: 0 } as { id: number }, browser: { chunk: string; line: number; col: number; from: number } = {} as never;
  let me: ReturnType<Listening['visitor']>;
  beforeAll(async () => {
    rw = await readwise(invented()); dist = mkdtempSync(join(homedir(), '.cache/tmp/scry-test-dist-')); mkdirSync(join(dist, 'web/assets'), { recursive: true }); writeFileSync(join(dist, 'web/index.html'), '<!doctype html><html><head><script type="module" src="./assets/x.js"></script></head></html>');
    // One real file of ours, built as the app's are: minified, with a map nobody is shown.
    const made = (await build({ entryPoints: [join(root, 'src/shared/memory.ts')], bundle: true, minify: true, format: 'esm', write: false, sourcemap: 'external', outdir: join(dist, 'web/assets') })).outputFiles, js = made.find((f) => f.path.endsWith('.js'))!, map = made.find((f) => f.path.endsWith('.map'))!;
    browser.chunk = 'memory-abc12345.js'; writeFileSync(join(dist, 'web/assets', browser.chunk), js.text); writeFileSync(join(dist, 'web/assets', browser.chunk + '.map'), map.text);
    type Place = { source: string | null; originalLine: number; generatedLine: number; generatedColumn: number }; const all: Place[] = []; eachMapping(new TraceMap(map.text), (m: Place) => { if (m.source?.endsWith('src/shared/memory.ts')) all.push(m); }); const p = all[all.length >> 1]!; Object.assign(browser, { line: p.generatedLine, col: p.generatedColumn + 1, from: p.originalLine });
    l = await listening({ env: { READWISE_API: rw.url }, assets: join(dist, 'web'), finish: (code) => place(code, dist) }); me = l.visitor({ referer: 'http://localhost/study/t_8k2m4x1q0z' });
  }, 60_000);
  afterAll(async () => { await l?.stop(); await rw?.stop(); rmSync(dist, { recursive: true, force: true }); });
  const learner = async () => 'learner_' + (await digest('s'.repeat(40), 'learner:' + you.id));

  test('health says what is there and what is not, with every field of the first version', async () => {
    for (const path of ['healthz', 'api/health']) {
      const r = await fetch(l.url + path), h = (await r.json()) as Record<string, unknown>; expect(r.status).toBe(200);
      expect(h).toMatchObject({ ok: true, status: 'ok', database: 'ok', version: expect.any(String), commit: SHA, release: SHA, environment: 'production', preview: false, mode: 'test', stripe: 'test', auth: 'better-auth', clerk: false, test_routes: false, mailbox: false, mail: 'ready', ai: true, missing: [], license: 'MIT', telemetry: { analytics: 'posthog', errors: 'sentry', stacks: 'named' }, models: { recall: expect.any(String), multimodal: expect.any(String), drafting: expect.any(String) } });
    }
  });
  test('a visitor, then someone new, then someone who studies', async () => {
    await me.raw('privacy'); await me.raw('/'); await me.raw('api/opened', { method: 'POST', body: '/' }); await me.raw('api/opened', { method: 'POST', body: '/library' });
    await l.wait(() => l.events('$pageview').length === 3); expect(l.events('$pageview').map((e) => e.properties.$pathname).sort()).toEqual(['/', '/privacy', '/signin']); const visitor = l.events()[0]!.distinct_id as string; expect(visitor).toMatch(/^visitor_[0-9a-f]{32}$/);
    expect(l.events()[0]).toMatchObject({ api_key: 'phc_test', properties: { $host: 'scry.mistystep.io', $current_url: expect.stringMatching(/^https:\/\/scry\.mistystep\.io\//), $process_person_profile: false, $geoip_disable: true, project: 'scry', repo: 'misty-step/scry', environment: 'production', release: SHA } });
    you.id = await me.signIn(EMAIL); expect(await l.db.prepare('SELECT status, allowance_micros FROM subscriptions WHERE user_id=?').bind(you.id).first()).toEqual({ status: 'trialing', allowance_micros: 1_500_000 }); await me.call('me'); await me.raw('api/opened', { method: 'POST', body: '/' }); await me.raw('api/opened', { method: 'POST', body: '/topic/t_8k2m4x1q0z' });
    await l.wait(() => l.events('$pageview').length === 5); expect(l.events('$pageview').slice(3).map((e) => e.properties.$pathname).sort()).toEqual(['/study', '/topic/:id']);
    const joined = l.events('signup_completed'); expect(joined).toHaveLength(1); expect(joined[0]!.distinct_id).toBe(await learner());

    const { topic } = await me.call('add', { wish: 'the drowned harbour of Quillhaven', start: true }); await l.settled(); const [made] = await l.wait(() => l.events('topic_made').length === 1 && l.events('topic_made'));
    expect(made!.properties).toMatchObject({ kind: 'subject', ok: true, took: expect.any(Number), ideas: expect.any(Number), first: expect.any(Number), route: 'job/outline' }); expect(made!.distinct_id).toBe(await learner());

    const { steps } = await me.call('study', { n: 10 }), learn = steps.find((s: { do: string }) => s.do === 'learn'); await me.call('learned', { idea: learn.idea.id, took: 41_000 });
    const [lesson] = await l.wait(() => l.events('lesson_finished').length === 1 && l.events('lesson_finished')); expect(lesson!.properties).toMatchObject({ via: 'app', took: 41, again: false }); expect(l.events('study_started')).toHaveLength(1); expect(l.events('study_started')[0]!.properties).toMatchObject({ via: 'app', scoped: true });
    const q = (await l.db.prepare(`SELECT id FROM question WHERE idea=? AND state='ready' AND kind='recall' ORDER BY rung`).bind(learn.idea.id).first<string>('id'))!, reply = { how: 'typed', text: 'xylophone marmalade at noon' };
    const first = await me.call('answer', { question: q, reply, key: 'once-only' }); await me.call('answer', { question: q, reply, key: 'once-only' });
    const cards = await l.wait(() => l.events('card_reviewed').length === 2 && l.events('card_reviewed')); expect(cards[0]!.properties).toMatchObject({ via: 'app', exact: expect.any(Boolean), practice: expect.any(Boolean), outcome: first.outcome, ms: expect.any(Number), how: 'typed', from: 'app' });
    // Sent twice because the first reply got lost. The same ID and time: PostHog keeps one.
    expect(cards[0]!.uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/); expect([cards[1]!.uuid, cards[1]!.timestamp]).toEqual([cards[0]!.uuid, cards[0]!.timestamp]); expect(l.events('study_started')).toHaveLength(1);
    await me.call('overrule', { answer: first.id, outcome: 'right' }); expect((await l.wait(() => l.events('question_overruled')[0])).properties).toMatchObject({ from: first.outcome, to: 'right', by: expect.stringMatching(/^(exact|model)$/), via: 'app' });
    await me.call('ask', {}).catch(() => {}); await me.raw(`topic/${topic}`); await me.call('feedback', { say: 'The harbour is lovely, says Ondine' });
  });
  test('money, notifications, Readwise and agents', async () => {
    expect((await me.call('billing', { to: 'subscribe' })).url).toMatch(/^https:\/\/checkout/); await l.wait(() => l.events('checkout_started').length === 1);
    const event = { id: 'evt_1', type: 'checkout.session.completed', data: { object: { mode: 'subscription', subscription: 'sub_' + you.id, client_reference_id: String(you.id), customer_email: EMAIL, metadata: { scry_user: String(you.id) } } } }; expect((await l.stripe(event)).status).toBe(200); expect(await (await l.stripe(event)).json()).toMatchObject({ result: 'duplicate' });
    expect((await l.wait(() => l.events('subscription_started')[0])).distinct_id).toBe(await learner());
    const device = { endpoint: 'https://push.example.com/walker-device', keys: { p256dh: 'B'.repeat(87), auth: 'c'.repeat(22) } }; await me.call('push_subscribe', device); await me.call('push_subscribe', { ...device, again: true }); await l.wait(() => l.events('push_enabled').length === 1);
    await me.call('connect_readwise', { token: rw.token }); await l.settled(); expect((await l.wait(() => l.events('readwise_synced')[0])).properties).toMatchObject({ added: 5, daily: false });
    const { token } = await me.call('create_token', { name: 'Ondine’s terminal' }), agent = l.visitor({ authorization: 'Bearer ' + token, 'user-agent': 'scry-cli' }), n = l.events('card_reviewed').length, q = await l.db.prepare(`SELECT id FROM question WHERE state='ready' AND kind='recall' LIMIT 1`).first<string>('id');
    await agent.call('answer', { question: q, reply: { how: 'typed', text: 'said through an agent' } }); expect((await l.wait(() => l.events('card_reviewed')[n])).properties.via).toBe('agent');
    await new Promise((r) => setTimeout(r, 300)); expect([l.events('push_enabled'), l.events('subscription_started'), l.events('study_started')].map((x) => x.length)).toEqual([1, 1, 1]);
  });
  test('robots are marked, and whoever asked not to be counted is not, in the background and through an agent too', async () => {
    const robot = l.visitor({ 'user-agent': 'Mozilla/5.0 MistyStep-QA' }); await robot.signIn('robot.walker@example.com'); await robot.call('add', { wish: 'Capitals of South America', start: true }); await l.settled();
    const made = await l.wait(() => l.events('topic_made').find((e) => e.properties.kind === 'set')); expect(made.properties.traffic_source).toBe('qa'); const n = l.events().length;
    const quiet = l.visitor({ 'sec-gpc': '1' }), id = await quiet.signIn('quiet.walker@example.com'); await quiet.raw('privacy'); await quiet.raw('api/opened', { method: 'POST', body: '/' }); await quiet.call('add', { wish: 'why is the sky blue', start: true }); await quiet.call('billing', { to: 'subscribe' });
    const { token } = await quiet.call('create_token', { name: 'x' }), agent = l.visitor({ authorization: 'Bearer ' + token }); await l.settled(); const q = await l.db.prepare(`SELECT id FROM question WHERE state='ready' AND kind='recall' AND owner=? LIMIT 1`).bind(id).first<string>('id'); await agent.call('answer', { question: q, reply: { how: 'typed', text: 'nobody should know' } });
    await new Promise((r) => setTimeout(r, 400)); expect(l.events().slice(n)).toEqual([]);
  });
  test('what breaks is heard once, says where, and never what anyone wrote', async () => {
    expect(l.errors()).toEqual([]); expect((await me.raw('test/boom')).status).toBe(500);
    const boom = await l.wait(() => l.errors()[0]), [value] = boom.exception.values; expect(boom).toMatchObject({ release: SHA, environment: 'production', tags: { source: 'worker', part: 'request', status: '500' } }); expect(value).toMatchObject({ type: 'TypeError' }); expect(value.value).toMatch(/^TypeError in GET \/:id\/:id$/);
    expect(value.stacktrace.frames.at(-1).function).toBe('openCard'); const ours = value.stacktrace.frames.find((f: { filename: string }) => f.filename === 'src/server/app.ts'); expect(ours, JSON.stringify(value.stacktrace.frames)).toMatchObject({ in_app: true, lineno: expect.any(Number) }); expect(readFileSync(join(root, 'src/server/app.ts'), 'utf8').split('\n')[ours.lineno - 1]).toContain('await next(); ');

    // A model that fails after being asked twice: one report, though whoever asked for it, the reply and the clock behind it all see it.
    l.models.fail = { status: 500, times: 2 }; await expect(me.call('say', { text: 'The harbour at noon' })).rejects.toMatchObject({ status: 502 }); l.models.fail = null;
    expect(await l.wait(() => l.errors()[1])).toMatchObject({ tags: { part: 'model', route: 'model/speak' }, exception: { values: [{ type: 'ModelFailed', value: 'ModelFailed in model/speak (500)' }] } });

    // Email that does not go out: nothing is thrown that we would see, but the reply says so.
    expect((await me.send('api/auth/email-otp/send-verification-otp', { email: 'bounce.walker@example.com', type: 'sign-in' })).status).toBe(503); expect(await l.wait(() => l.errors()[2])).toMatchObject({ tags: { route: '/api/auth/email-otp/send-verification-otp', status: '503' } });

    // A job on its last try, one whose worker died each time, and a share of the clock's work.
    const job = (id: string, kind: string, state: string, tries: number) => l.db.prepare(`INSERT INTO job(id,owner,topic,kind,input,state,tries,created_at) VALUES(?,?,NULL,?,'{"ideas":7}',?,?,1)`).bind(id, you.id, kind, state, tries).run(); await job('j_brokenjob1', 'picture', 'waiting', 2); await job('j_silentjob1', 'cite', 'running', 3);
    await l.db.prepare('ALTER TABLE mind RENAME TO mind_gone').run(); await l.clock(); const more = await l.wait(() => l.errors().length >= 6 && l.errors().slice(3)); await l.db.prepare('ALTER TABLE mind_gone RENAME TO mind').run();
    const by = (at: string) => more.filter((e) => e.tags.route === at); expect([by('job/picture').length, by('job/cite').length, by('cron/minds').length], JSON.stringify(more.map((e) => [e.tags.route, e.exception.values[0].value]))).toEqual([1, 1, 1]); expect(by('cron/minds')[0]!.exception.values[0].value).toMatch(/^Error in cron\/minds \(D1_ERROR SQLITE_ERROR\)$/); expect(by('job/picture')[0]!.exception.values[0].stacktrace.frames.some((f: { filename: string }) => f.filename.startsWith('src/server/make/'))).toBe(true);
    await new Promise((r) => setTimeout(r, 300)); expect(l.errors()).toHaveLength(6);
  });
  test('a browser’s report names the file and line, and only our own pages may send one, a few a minute', async () => {
    const n = l.errors().length, report = { type: 'TypeError', message: 'Ondine wrote this', stack: `    at x (http://localhost/assets/${browser.chunk}:${browser.line}:${browser.col})`, route: '/idea/i_8k2m4x1q0z' }; expect((await me.send('api/client-error', report)).status).toBe(204);
    const e = await l.wait(() => l.errors()[n]), [frame] = e.exception.values[0].stacktrace.frames; expect(e).toMatchObject({ tags: { source: 'browser', route: '/idea/:id' }, exception: { values: [{ value: 'TypeError on /idea/:id' }] } }); expect(frame).toMatchObject({ filename: 'src/shared/memory.ts', lineno: browser.from, in_app: true }); expect(frame.function).not.toBe('?');
    const post = (body: string, headers: Record<string, string> = {}) => me.raw('api/client-error', { method: 'POST', body, headers }).then((r) => r.status); expect(await post('{}', { origin: 'https://evil.example' })).toBe(403); expect(await post(JSON.stringify({ stack: 'x'.repeat(9000) }))).toBe(413); expect([await post('{not'), await post('[1]')]).toEqual([400, 400]); expect([await post('{}'), await post('{}'), await post('{}')].filter((s) => s === 429).length).toBeGreaterThan(0);
    expect(await fetch(l.url + `assets/${browser.chunk}.map`).then((r) => r.status)).toBe(404);
  });
  // Each from another address, or sign-in's own limits would stop them.
  const from = (n: number, more: Record<string, string> = {}) => l.visitor({ 'cf-connecting-ip': `203.0.113.${n}`, ...more }), quietly = () => new Promise((r) => setTimeout(r, 400));
  const connect = async (v: ReturnType<Listening['visitor']>, email: string) => {
    const { client_id } = (await (await v.send('api/oauth/register', { client_name: 'Ondine’s program', redirect_uris: ['http://127.0.0.1/callback'], token_endpoint_auth_method: 'none' })).json()) as { client_id: string };
    const path = 'api/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id, redirect_uri: 'http://127.0.0.1:5/callback', code_challenge: 'c'.repeat(43), code_challenge_method: 'S256' }), post = (form: Record<string, string>) => v.raw(path, { method: 'POST', body: new URLSearchParams(form) });
    const sent = await (await post({ email })).text(), otp = await (await fetch(`${l.url}test/code?to=${encodeURIComponent(email)}`)).text(); if (otp) expect((await post({ email, code: otp })).status).toBe(303); return { sent, page: await (await v.raw(path)).text() };
  };
  test('someone new who comes in by connecting a program is counted, and only if their browser lets us', async () => {
    const n = l.events('signup_completed').length; expect((await connect(from(20), 'caller.walker@example.com')).page).toContain('Signed in as'); await l.wait(() => l.events('signup_completed').length === n + 1);
    const before = l.events().length; await connect(from(21, { 'sec-gpc': '1' }), 'hushed.walker@example.com'); await quietly(); expect(l.events().slice(before)).toEqual([]);
    expect(await l.db.prepare(`SELECT counted FROM prefs p JOIN users u ON u.id=p.owner WHERE email='hushed.walker@example.com'`).first('counted')).toBe('quiet');
    const errors = l.errors().length; expect((await connect(from(22), 'bounce.caller.walker@example.com')).sent).toContain('did not go through'); expect(await l.wait(() => l.errors()[errors])).toMatchObject({ tags: { route: '/api/oauth/authorize' }, exception: { values: [{ stacktrace: { frames: expect.any(Array) } }] } }); await quietly(); expect(l.errors()).toHaveLength(errors + 1);
  });
  test('a question that no push service takes is heard of, whether it refused or was not there', async () => {
    const n = l.errors().length, key = Buffer.from(await crypto.subtle.exportKey('raw', ((await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair).publicKey)).toString('base64url');
    const at = async (...endpoints: string[]) => { await l.db.prepare('DELETE FROM push_subscriptions WHERE user_id=?').bind(you.id).run(); for (const e of endpoints) await l.db.prepare(`INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth_secret,home) VALUES(?,?,?,?,'')`).bind(you.id, e, key, 'c'.repeat(22)).run(); };
    await at(l.service + 'push/403-walker', l.service + 'push/410-walker', l.service + 'push/201-walker'); expect(await me.call('push_test', {})).toEqual({ sent: 1 });
    expect((await l.wait(() => l.errors()[n])).exception.values[0]).toMatchObject({ type: 'Declined', value: 'Declined in /api/v2/push_test (push 403)' });
    // Its time has come, on a day they have not studied yet.
    await at('http://127.0.0.1:1/walker'); await l.db.batch([l.db.prepare('UPDATE answer SET at=at-172800000 WHERE owner=?').bind(you.id), l.db.prepare('UPDATE taught SET at=at-172800000 WHERE owner=?').bind(you.id), l.db.prepare('UPDATE reminder_settings SET stopped=0, sent_at=0, next_at=unixepoch()-1 WHERE user_id=?').bind(you.id)]); await l.clock();
    const e = await l.wait(() => l.errors()[n + 1]); expect(e).toMatchObject({ tags: { route: 'cron/reminders', part: 'cron' } }); expect(e.exception.values[0].stacktrace.frames.some((f: { filename: string }) => f.filename === 'src/server/account/push.ts'), JSON.stringify(e)).toBe(true); await quietly(); expect(l.errors()).toHaveLength(n + 2);
  });
  test('what fails is told once, however many it passes through and however often it was tried', async () => {
    const { token } = await me.call('create_token', { name: 'v1' }), old = l.visitor({ authorization: 'Bearer ' + token }), n = l.errors().length, seen = () => l.errors().slice(n).map((e) => e.exception.values[0].value as string).sort();
    const due = (await (await old.raw('api/v1/due')).json()) as Record<string, any>, card = due.current ?? due.card; expect(card, JSON.stringify(due).slice(0, 600)).toBeTruthy();
    l.models.fail = { status: 500, times: 999 }; expect((await old.send('api/v1/reviews', { item_id: card.id, answer: 'zanzibar pelican soup' })).status).toBe(503); await l.wait(() => seen().length >= 2); await quietly(); expect(seen()).toEqual(['ModelFailed in model/judge (500)', 'ModelFailed in model/judge_again (500)']);
    await me.call('add', { wish: 'the lighthouse of Quillhaven', start: true }); await l.settled(); await quietly(); l.models.fail = null; expect(seen().slice(2).concat(seen().slice(0, 2)).filter((v) => !v.includes('judge'))).toEqual(['ModelFailed in model/outline (500)', 'ModelFailed in model/sort (500)']);
  });
  test('an agent of the first version that says when it asked begins a sitting too', async () => {
    const { token } = await me.call('create_token', { name: 'v1 again' }), old = l.visitor({ authorization: 'Bearer ' + token }), n = l.events('study_started').length;
    await l.db.batch([l.db.prepare('UPDATE answer SET at=at-86400000 WHERE owner=?').bind(you.id), l.db.prepare('UPDATE taught SET at=at-86400000 WHERE owner=?').bind(you.id), l.db.prepare('UPDATE idea SET created_at=created_at-86400000 WHERE owner=?').bind(you.id)]);
    const due = (await (await old.raw('api/v1/study/due')).json()) as Record<string, any>, card = due.current ?? due.card, reviewed_at = new Date(Date.now() - 1000).toISOString(), r = await old.send('api/v1/study/reviews', { card_id: card.id, rating: 'good', reviewed_at }); expect(r.status, await r.clone().text()).toBe(201);
    const began = await l.wait(() => l.events('study_started')[n]); expect(began.properties).toMatchObject({ via: 'agent' }); expect(began.timestamp.slice(0, 19)).toBe(reviewed_at.slice(0, 19));
  });
  test('Stripe’s own reason is told when its page will not open', async () => {
    const payer = from(23), n = l.errors().length; await payer.signIn('payer.walker@example.com'); l.stripeSays(401); await expect(payer.call('billing', { to: 'subscribe' })).rejects.toMatchObject({ status: 503 }); l.stripeSays(200);
    const e = await l.wait(() => l.errors()[n]); expect(e).toMatchObject({ tags: { route: '/api/v2/billing', status: '503' } }); expect(e.exception.values[0]).toMatchObject({ type: 'Declined', value: 'Declined in POST /api/v2/billing (Stripe 401 api_key_expired)' }); expect(e.exception.values[0].stacktrace.frames.at(-1).filename).toBe('src/server/account/stripe.ts'); await quietly(); expect(l.errors()).toHaveLength(n + 1);
  });
  test('a service that never replies does not hold up the work behind it', async () => {
    const took = async (wish: string) => { const at = Date.now(); await me.call('add', { wish, start: true }); await l.settled(); return Date.now() - at; };
    const usual = await took('the bakery of Quillhaven'); l.hang(true); const hung = await took('the windmill of Quillhaven'); l.hang(false); console.info('jobs', usual, hung); expect(hung).toBeLessThan(usual + 2500);
  });
  test('nothing of theirs is in anything that was sent', async () => {
    const all = l.heard.map((x) => JSON.stringify(x.headers) + x.body).join('\n'), theirs = [...(await secrets(l.db)), EMAIL, 'walker', 'Ondine', 'xylophone', 'Quillhaven', 'harbour', 'Mitochondria', 'ada@', 'SpoofedByWords', '203.0.113.9', 'Mozilla', rw.token, 's'.repeat(40), me.cookie(), String(you.id).padStart(1) === '1' ? 'learner_1"' : `learner_${you.id}"`]; expect(theirs.length).toBeGreaterThan(150);
    expect(theirs.filter((s) => s && all.includes(JSON.stringify(s).slice(1, -1)))).toEqual([]); expect(all).not.toMatch(/\b[tiqaljsfkp]_[0-9a-z]{10}\b/); expect(all).not.toMatch(/@(?!127\.0\.0\.1)[\w-]+\.\w/);
    expect(new Set(l.heard.map((x) => x.path))).toEqual(new Set(['/i/v0/e/', '/api/4507/envelope/'])); expect(new Set(l.events().map((e) => e.event))).toEqual(new Set(['$pageview', 'signup_completed', 'study_started', 'card_reviewed', 'readwise_synced', 'topic_made', 'lesson_finished', 'question_overruled', 'checkout_started', 'subscription_started', 'push_enabled']));
  });
  test('when both services refuse everything, nobody notices', async () => { l.refuse(500); expect((await me.call('me')).email).toBe(EMAIL); expect((await me.raw('privacy')).status).toBe(200); l.refuse(200); });
});

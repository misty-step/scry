#!/usr/bin/env node
// Uses a Scry the way a person does, from the first page to signing out, over the internet and through a real inbox. Run it after every deploy.
//
//   QA_KEY=… QA_INBOX=… node scripts/release/smoke.mjs <address> [--no-models] [--keep]
//
// QA_KEY and QA_INBOX are ours at AgentMail; QA_EMAIL when the address that signs in is not the inbox itself. GATE opens a preview. --inbox <address> reads
// letters from test/staged.mjs instead. --no-models leaves out what costs money (a topic and a lesson, about ten cents). Nothing is ever paid: the payment
// page is opened and left. What it makes it deletes again, unless told to --keep it. It ends with 0 only if every step went well.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { root } from '../host.mjs';
import { flag, option } from './cloudflare.mjs';
import { said } from './deploy.mjs';

const args = process.argv.slice(2), inbox = option(args, '--inbox'), cheap = flag(args, '--no-models'), keep = flag(args, '--keep');
if (!args[0] || !URL.canParse(args[0])) { console.error('node scripts/release/smoke.mjs <address, like https://scry.mistystep.io> [--no-models] [--keep] [--inbox <address>]'); process.exit(64); }
const home = new URL(args[0].replace(/\/?$/, '/')), env = (n) => (process.env[n] ?? '').trim(), EMAIL = env('QA_EMAIL') || env('QA_INBOX'), GATE = env('GATE'), jar = new Map(), nap = (ms) => new Promise((r) => setTimeout(r, ms));
if (!EMAIL || (!inbox && !env('QA_KEY'))) { console.error('Set QA_KEY and QA_INBOX, or --inbox and QA_EMAIL.'); process.exit(64); }

class Off extends Error {}
const must = (right, say) => { if (!right) throw new Off(say); };
async function get(path, { body, as, method, headers = {} } = {}) {
  const r = await fetch(new URL(path.replace(/^\//, ''), home), { method: method ?? (body === undefined ? 'GET' : 'POST'), redirect: 'manual', signal: AbortSignal.timeout(60_000), body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'user-agent': 'MistyStep-QA', origin: home.origin, 'x-scry-tz': 'America/Chicago', ...(GATE ? { 'x-scry-gate': GATE } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(as ? { authorization: 'Bearer ' + as } : jar.size ? { cookie: [...jar].map((c) => c.join('=')).join('; ') } : {}), ...headers } });
  if (!as) for (const c of r.headers.getSetCookie()) { const [pair] = c.split(';'), at = pair.indexOf('='), value = pair.slice(at + 1); if (value && !/max-age=0\b/i.test(c)) jar.set(pair.slice(0, at), value); else jar.delete(pair.slice(0, at)); }
  return r;
}
const call = async (name, input = {}, as) => { const r = await get('api/v2/' + name, { body: input, as }), j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Off(`${name} said ${r.status}: ${j.error?.message ?? ''} ${j.error?.fix ?? ''}`.trim()), { status: r.status, code: j.error?.code }); return j; };
async function until(what, ms, look) { for (const end = Date.now() + ms; ;) { const found = await look(); if (found) return found; must(Date.now() < end, `${what} did not come within ${ms / 1000} seconds`); await nap(2000); } }

/** Letters to us since a moment, newest first, as { subject, text }. */
async function letters(since) {
  if (inbox) return (await (await fetch(inbox)).json()).filter((m) => m.at >= since && m.to === EMAIL).reverse();
  const ask = async (p) => { const r = await fetch(`https://api.agentmail.to/v0/inboxes/${encodeURIComponent(env('QA_INBOX'))}/messages${p}`, { headers: { authorization: 'Bearer ' + env('QA_KEY') }, signal: AbortSignal.timeout(20_000) }); must(r.ok, `the inbox answered ${r.status}`); return r.json(); };
  const fresh = ((await ask('?limit=10')).messages ?? []).filter((m) => Date.parse(m.timestamp ?? m.created_at) >= since - 5000); return Promise.all(fresh.map((m) => ask('/' + encodeURIComponent(m.message_id))));
}

const made = { topics: [], token: null }; let health = {}, bad = 0;
const step = async (name, work) => { const t = Date.now(); try { const say = await work(); console.log(`ok      ${name}${say ? `: ${say}` : ''} (${((Date.now() - t) / 1000).toFixed(1)} s)`); return true; } catch (e) { bad++; console.log(`FAILED  ${name}: ${e instanceof Off ? e.message : `${e.name} ${e.message}`}`); return false; } };

await step('it is up', async () => { const r = await get('healthz'); health = said(await r.json()); must(r.ok && health.ok, JSON.stringify(health)); must(!health.local, 'it thinks it is on someone’s own machine'); return `build ${health.build}, payments ${health.payments}, mail ${health.mail}, models ${health.models}, notifications ${health.push}`; });
if (GATE) await step('a stranger is not let in', async () => { const r = await fetch(home, { redirect: 'manual' }); must(r.status === 401, `the front page answered ${r.status}`); });
await step('the front page and what it is made of', async () => {
  const r = await get(''), html = await r.text(), script = /<script[^>]+src="\.?\/?([^"]+)"/.exec(html)?.[1]; must(r.ok && script, `${r.status}, without a script`); must(/default-src 'self'/.test(r.headers.get('content-security-policy') ?? ''), 'no policy on the front page'); must(/script-src 'self' 'nonce-/.test((await get('signin')).headers.get('content-security-policy') ?? ''), 'no policy on the app');
  const js = await get(script); must(js.ok && /immutable/.test(js.headers.get('cache-control') ?? '') && /javascript/.test(js.headers.get('content-type') ?? ''), `the script answered ${js.status} ${js.headers.get('content-type')}`);
  for (const f of ['sw.js', 'manifest.webmanifest', 'land.json', 'icon-192.png']) must((await get(f)).ok, `${f} is missing`); must((await get('assets/gone-1234.js')).status === 404, 'a script that never was is not a 404');
});
await step('privacy, terms, and what agents read', async () => { for (const [p, word] of [['privacy', 'Privacy'], ['terms', 'Terms'], ['agents.md', 'Scry'], ['skill.md', 'scry'], ['llms.txt', 'Scry'], ['openapi.json', 'openapi'], ['api/v2', 'operations']]) { const r = await get(p), t = await r.text(); must(r.ok && t.includes(word), `/${p} answered ${r.status}`); } });
await step('nobody is let in without signing in', async () => { must((await get('api/v2/me', { body: {} })).status === 401, '/api/v2/me opened'); must((await get('api/v2/library', { body: {}, as: 'scry_nothing' })).status === 401, 'a made-up token opened the library'); must((await get('api/local/code?email=' + encodeURIComponent(EMAIL))).status === 404, 'codes can be read from the outside'); });
await step('Stripe’s address takes nothing that is not signed', async () => { const r = await get('webhooks/stripe', { body: { id: 'evt_1' } }), { result } = await r.json(); must(r.status === 400 && result === (health.payments === 'off' ? 'billing-disabled' : 'bad-signature'), `${r.status} ${result}`); return result; });

const inside = await step('signing in with a code by email', async () => {
  const since = Date.now(), asked = await get('api/auth/email-otp/send-verification-otp', { body: { email: EMAIL, type: 'sign-in' } }); must(asked.ok, `asking for one said ${asked.status} ${(await asked.text()).slice(0, 200)}`);
  const code = await until('the email', 90_000, async () => (await letters(since)).map((m) => /\b\d{6}\b/.exec(m.subject ?? '')?.[0]).find(Boolean)), took = Math.round((Date.now() - since) / 1000), r = await get('api/auth/sign-in/email-otp', { body: { email: EMAIL, otp: code } });
  must(r.ok, `the code was refused: ${r.status} ${(await r.text()).slice(0, 200)}`); const me = await call('me'); must(me.email.toLowerCase() === EMAIL.toLowerCase(), 'somebody else is signed in'); return `the email took ${took} seconds. Plan: ${me.plan.state}`;
});
if (inside) {
  await step('taking a finished topic, being taught, answering', async () => {
    const { starters } = await call('starters').then((r) => ({ starters: r.starters ?? r.list ?? Object.values(r).find(Array.isArray) })), slug = (starters.find((s) => s.slug === 'blue-sky' && !s.have) ?? starters.find((s) => !s.have) ?? starters[0]).slug, { topic } = await call('start_with', { slug }); made.topics.push(topic);
    let taught = 0; for (let n = 0; n < 8; n++) {
      const { steps } = await call('study', { topic, more: true, n: 5 }), ask = steps.find((s) => s.do === 'ask'); must(steps.length, 'there was nothing to do');
      if (!ask) { const s = steps[0]; must(s.text || s.lesson, 'the lesson was empty'); await call('learned', { idea: s.idea.id, took: 1000, ...(s.lesson ? { lesson: s.lesson.id } : {}) }); taught++; continue; }
      const r = await call('answer', { question: ask.question.id, reply: { text: 'I do not know', how: 'typed' }, because: ask.because, key: crypto.randomUUID() }); must(['miss', 'close', 'right'].includes(r.outcome) && r.due > Date.now() - 1000, `the answer came back as ${JSON.stringify(r).slice(0, 200)}`);
      const word = await call('history', { limit: 1 }); must(word.answers.length === 1, 'the answer is not in the history'); return `${slug}: ${taught} taught, then “I do not know” was ${r.outcome}`;
    } throw new Off('eight steps and never a question');
  });
  await step('a picture', async () => { const t = await call('topic', { id: made.topics[0] }), id = t.ideas.find((i) => i.picture)?.picture; must(id, 'no idea has one'); const r = await get(`api/v2/grains?ids=${id}&n=1000`), n = (await r.arrayBuffer()).byteLength; must(r.ok && n > 3000, `${r.status}, ${n} bytes`); });
  if (!cheap && health.models) {
    let idea; await step('making a topic', async () => {
      const { topic } = await call('add', { wish: 'The three states of matter. Keep it very small: three ideas.' }); made.topics.push(topic);
      const t = await until('the topic', 240_000, async () => { const t = await call('topic', { id: topic }); must(t.state !== 'failed', `it stopped: ${t.note}`); return t.making ? null : t; }); must(t.ideas.length, 'it is empty'); idea = t.ideas[0].id; return `“${t.title}”, ${t.ideas.length} ideas`;
    });
    if (idea) await step('making a lesson', async () => { const had = new Set((await call('idea', { id: idea, peek: true })).lessons.map((l) => l.id)); await call('make_lesson', { idea }); await until('the lesson', 240_000, async () => (await call('idea', { id: idea, peek: true })).lessons.some((l) => !had.has(l.id) && l.body.kind === 'steps')); });
  }
  await step('the payment page opens (nothing is paid)', async () => {
    const { plan } = await call('me'), to = plan.pays && plan.state !== 'ended' ? 'manage' : 'subscribe', r = await call('billing', { to }).catch((e) => e); if (health.payments === 'off') { must(r.code === 'busy', 'payments are off and yet it opened'); return 'payments are off, and it says so'; }
    must(r.url, r.message); const url = new URL(r.url), want = to === 'manage' ? 'billing.stripe.com' : 'checkout.stripe.com'; must(url.host === want, `it goes to ${url.host}`); must(health.payments !== 'live' || !/_test_/.test(url.href), 'it is a test page'); const page = await fetch(url, { signal: AbortSignal.timeout(20_000) }); must(page.ok, `Stripe answered ${page.status}`); return `${want}, ${health.payments}`;
  });
  await step('an agent, over MCP', async () => {
    const { token, id } = await call('create_token', { name: 'Smoke test', writes: true }); made.token = token; made.tokenId = id; let n = 0;
    const rpc = async (method, params = {}) => { const r = await get('mcp', { as: token, body: { jsonrpc: '2.0', id: ++n, method, params }, headers: { accept: 'application/json, text/event-stream' } }), text = await r.text(); must(r.ok, `${method} said ${r.status} ${text.slice(0, 200)}`); const j = JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)[1]); must(!j.error, `${method}: ${j.error?.message}`); return j.result; };
    const hello = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } }), { tools } = await rpc('tools/list'); must(tools.length > 5, 'it has hardly any tools'); const r = await rpc('tools/call', { name: 'library', arguments: {} }); must(!r.isError && JSON.stringify(r).length > 100, 'the library was empty'); return `${hello.serverInfo.name}, ${tools.length} tools`;
  });
  if (made.token) await step('the scry command', () => {
    const own = mkdtempSync(join(homedir(), '.cache/tmp/scry-smoke-')); try {
      const r = spawnSync(process.execPath, [join(root, 'bin/scry.mjs'), 'library', '--json'], { encoding: 'utf8', timeout: 60_000, env: { PATH: process.env.PATH, HOME: own, SCRY_URL: home.href, SCRY_TOKEN: made.token } }); must(r.status === 0, `it ended with ${r.status}: ${r.stderr.slice(0, 300)}`); must(JSON.parse(r.stdout), 'nothing came back');
    } finally { rmSync(own, { recursive: true, force: true }); }
  });
  if (made.token) await step('the first version’s address for agents still answers', async () => { for (const p of ['stats', 'items', 'export']) must((await get('api/v1/' + p, { as: made.token })).ok, `/api/v1/${p}`); });
  await step('taking everything along', async () => { const r = await get('api/v2/export.zip'), b = new Uint8Array(await r.arrayBuffer()); must(r.ok && b[0] === 0x50 && b[1] === 0x4b && b.length > 1000, `${r.status}, ${b.length} bytes`); return `${(b.length / 1000).toFixed(0)} kB`; });
  if (!keep) await step('tidying up', async () => { if (made.topics.length) await call('remove', { ids: made.topics }); if (made.tokenId) await call('revoke_token', { id: made.tokenId }); if (made.token) must((await get('api/v2/library', { body: {}, as: made.token })).status === 401, 'the token still works'); });
  await step('signing out', async () => { const was = new Map(jar); must((await get('api/auth/sign-out', { body: {} })).ok, 'it would not'); for (const c of was) jar.set(...c); must((await get('api/v2/me', { body: {} })).status === 401, 'the old cookie still opens it'); });
}
console.log(bad ? `\n${bad} did not work at ${home.href}` : `\nAll of it works at ${home.href}`); process.exitCode = bad ? 1 : 0;

/**
 * "Connect Claude Code?" The one page between adding Scry to a program and using it there. Plain forms and no script, so it works
 * in whatever window that program opens. Signed out, the same page asks for an address and the code sent to it first.
 */
import type { Web } from '../../app.ts';
import { identity, learnerOf, mountOf, originAllowed } from '../../account/auth.ts';
import { localCode } from '../../account/mail.ts';
import { esc, page } from '../../account/pages.ts';
import { welcome } from '../../counts.ts';
import { allowed, clientOf, loopback, Refused, type Client } from './clients.ts';
import { giveCode } from './grants.ts';

export const issuerOf = (mount: URL) => mount.href.replace(/\/$/, '');
export const resourceOf = (mount: URL) => new URL('mcp', mount).href;

const STYLE = `<style>main{display:flex;flex-direction:column;justify-content:center;min-height:100dvh;max-width:440px;padding-block:24px calc(24px + var(--safe-b,0px))}main>a.home{margin:0 0 auto}main>section{margin:32px 0 auto}
h1{overflow-wrap:anywhere;font-size:clamp(31px,3vw,36px)}.ask{display:grid;margin-top:28px;gap:10px}.ask button{justify-content:center;width:100%}.ask .plain{background:none;color:var(--ink-2,#666);min-height:44px}
input{width:100%;min-height:52px;padding:0 16px;border:1px solid var(--line,#ddd);border-radius:14px;background:var(--bg,#fff);color:inherit;font:400 17px/1.2 var(--ui,system-ui)}input.code{font-variant-numeric:tabular-nums;letter-spacing:.32em;font-size:22px}
input:focus-visible,button:focus-visible,a:focus-visible{outline:2px solid var(--ink,#111);outline-offset:2px}.wrong{color:var(--ink,#111);font-weight:500}b{font-weight:600}</style>`;
/** Never inside a frame: someone could be made to press a button they do not see. */
async function show(c: Web, title: string, body: string, status = 200): Promise<Response> {
  const r = await page(c, title, `${STYLE}<section>${body}</section>`);
  return new Response(r.body, { status, headers: { ...Object.fromEntries(r.headers), 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'; base-uri 'self'" } });
}

interface Request { client: Client; redirect: string; state: string; challenge: string; writes: boolean }
/** Everything the program sent, checked. What is wrong about who it is or where it returns stays on this page; the rest is reported to the program. */
async function read(c: Web, mount: URL): Promise<Request | Response> {
  const q = (k: string) => c.req.query(k) ?? '', client = await clientOf(q('client_id')), redirect = q('redirect_uri') || (client.redirects.length === 1 ? client.redirects[0]! : '');
  if (!allowed(client, redirect)) throw new Refused('invalid_request', `${client.name} asked to be sent somewhere it did not say before.`);
  const no = (error: string, say: string) => c.redirect(back(mount, redirect, { error, error_description: say, state: q('state') }));
  if (q('response_type') !== 'code') return no('unsupported_response_type', 'Ask for response_type=code.');
  if (!/^[A-Za-z0-9_-]{43}$/.test(q('code_challenge')) || q('code_challenge_method') !== 'S256') return no('invalid_request', 'Send code_challenge with code_challenge_method=S256.');
  if (q('resource') && q('resource').replace(/\/$/, '') !== resourceOf(mount) && q('resource').replace(/\/$/, '') !== issuerOf(mount)) return no('invalid_target', `The resource here is ${resourceOf(mount)}.`);
  const scopes = q('scope').split(/\s+/).filter((s) => s === 'read' || s === 'write');
  return { client, redirect, state: q('state'), challenge: q('code_challenge'), writes: !scopes.length || scopes.includes('write') };
}
function back(mount: URL, redirect: string, say: Record<string, string>): string {
  const to = new URL(redirect); for (const [k, v] of Object.entries({ ...say, iss: issuerOf(mount) })) if (v) to.searchParams.set(k, v); return to.href;
}
/** Where the keys will go. Any program can call itself anything, so this is the part to look at. */
const from = (r: Request) => { const u = new URL(r.redirect); return u.protocol === 'https:' ? `at <b>${esc(u.hostname)}</b>` : `from <b>${loopback(r.redirect) ? 'a program' : 'an app'} on this computer</b>`; };

export async function authorize(c: Web): Promise<Response> {
  const mount = mountOf(c.env, c.req.raw);
  try {
    const asked = await read(c, mount); if (asked instanceof Response) return asked;
    const person = await learnerOf(c.env, mount, c.req.raw.headers, welcome(c));
    if (c.req.method !== 'POST') return person ? ask(c, asked, person.email) : signIn(c, asked);
    if (!originAllowed(c.env, c.req.header('origin') ?? null)) throw new Refused('invalid_request', 'That came from another page.');
    const form = await c.req.formData(), said = (k: string) => String(form.get(k) ?? '').trim();
    if (!person) return enter(c, mount, asked, said('email'), said('code'));
    const yes = said('do'); if (yes !== 'allow' && yes !== 'look') return finish(c, asked, back(mount, asked.redirect, { error: 'access_denied', error_description: 'They said no.', state: asked.state }), false);
    const code = await giveCode(c.env, person.id, { client: asked.client.id, name: asked.client.name, redirect: asked.redirect, challenge: asked.challenge, writes: asked.writes && yes === 'allow', resource: resourceOf(mount) });
    return finish(c, asked, back(mount, asked.redirect, { code, state: asked.state }), true);
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    return show(c, 'Not connected', `<h1>This cannot be connected</h1><p>${esc(e.message)}</p><p>Go back to the program and connect again from there.</p>`, e.status);
  }
}
/** Browsers follow an address by themselves. Another app has to be opened, and this page would stay behind it. */
function finish(c: Web, r: Request, to: string, yes: boolean): Response | Promise<Response> {
  if (/^https?:/.test(to)) return c.redirect(to, 303);
  return show(c, yes ? 'Connected' : 'Not connected', `<meta http-equiv="refresh" content="0;url=${esc(to)}"><h1>${yes ? `${esc(r.client.name)} is connected` : 'Nothing was connected'}</h1><p>You can close this page.</p><p class="ask"><a class="go" href="${esc(to)}">Open ${esc(r.client.name)}</a></p>`);
}

function ask(c: Web, r: Request, email: string) {
  const name = esc(r.client.name), { host } = r.client;
  return show(c, `Connect ${r.client.name}?`, `<h1>Connect ${name}?</h1><p>${r.writes ? 'It can quiz you, add and change topics, and see what you know. Every change can be undone.' : 'It can see your topics and what you know. It cannot change anything.'}</p>
<p>Say yes only if you just asked for this ${from(r)}.${host && host !== new URL(r.redirect).hostname ? ` It is made by <b>${esc(host)}</b>.` : ''}</p>
<form method="post" class="ask"><button class="main" name="do" value="allow">Connect</button>${r.writes ? '<button name="do" value="look">Let it look, not change</button>' : ''}<button class="plain" name="do" value="no">No</button></form><p class="quiet">Signed in as ${esc(email)}. You can disconnect it in Settings at any time.</p>`);
}

// ── Signed out ───────────────────────────────────────────────────────────────

const field = (s: string) => `<form method="post" class="ask">${s}<button class="main">Continue</button></form>`;
const signIn = (c: Web, r: Request, wrong = '', email = '') => show(c, 'Sign in', `<h1>Sign in to connect ${esc(r.client.name)}</h1>${field(`<input type="email" name="email" required autofocus autocomplete="email" placeholder="Email" aria-label="Email" value="${esc(email)}">`)}<p class="wrong" role="alert">${esc(wrong)}</p>`);
const askCode = (c: Web, email: string, wrong = '') => show(c, 'Enter the code', `<h1>Enter the code</h1><p>We sent six digits to ${esc(email)}.</p>${field(`<input type="hidden" name="email" value="${esc(email)}"><input class="code" name="code" required autofocus inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" aria-label="Six-digit code" value="${c.env.LOCAL === '1' ? esc(localCode(email) ?? '') : ''}">`)}<p class="wrong" role="alert">${esc(wrong)}</p>`);
/** The same sign-in as the app's, asked from here. Its limits on how often apply. */
async function enter(c: Web, mount: URL, r: Request, email: string, code: string): Promise<Response> {
  const kept = ['cookie', 'user-agent', 'cf-connecting-ip', 'x-forwarded-for'].flatMap((k) => { const v = c.req.header(k); return v ? [[k, v] as [string, string]] : []; });
  const post = (path: string, body: unknown) => identity(c.env, mount, (e) => c.set('broke', e)).handler(new Request(new URL('/api/auth/' + path, mount.origin), { method: 'POST', headers: [...kept, ['content-type', 'application/json'], ['origin', mount.origin]], body: JSON.stringify(body) }));
  if (!code) { const sent = await post('email-otp/send-verification-otp', { email, type: 'sign-in' }); return sent.ok ? askCode(c, email) : signIn(c, r, sent.status === 429 ? 'That was too often. Wait a minute and try again.' : 'That did not go through. Check the address and try again.', email); }
  const done = await post('sign-in/email-otp', { email, otp: code }); if (!done.ok) return askCode(c, email, done.status === 429 ? 'That was too often. Wait a minute and try again.' : 'That code did not work. Check it and try again.');
  const url = new URL(c.req.url), to = new Response(null, { status: 303, headers: { location: new URL('api/oauth/authorize' + url.search, mount).href, 'cache-control': 'no-store' } });
  for (const cookie of done.headers.getSetCookie()) to.headers.append('set-cookie', cookie); return to;
}

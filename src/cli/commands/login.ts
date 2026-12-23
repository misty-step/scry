/** `scry login` and `scry logout`. The token goes into a file only this person can read, and is sent to no other address than the one it came from. */
import { spawn } from 'node:child_process';
import { hostname } from 'node:os';
import { addressOf, bytes, connect } from '../api.ts';
import { config, keepConfig } from '../files.ts';
import { allOf } from '../input.ts';
import type { Run } from '../main.ts';
import type { Io } from '../terminal.ts';
import { EXIT, Trouble } from '../trouble.ts';

interface Code { device_code: string; user_code: string; verification_uri: string; verification_uri_complete?: string; expires_in: number; interval: number }
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Who is asking. Scry shows it as "Terminal on studio", so two computers can be told apart. */
const CLIENT = `scry-cli@${hostname()}`;
/** Gives a token back, so that nothing left behind still opens the library. */
const giveBack = (io: Io, url: string, token: string) => { const api = connect(io, url, token); return api.send('POST', 'api/auth/sign-out', '{}', { 'content-type': 'application/json', origin: new URL(api.url).origin }).then((r) => (r.resume(), r.statusCode === 200), () => false); };

export async function login({ t, url, json }: Run, args: string[]): Promise<number> {
  const { io } = t, api = connect(io, url, null); let token: string;
  if (args.includes('--with-token')) { token = (await allOf(io)).toString('utf8').trim(); if (!/^scry_\S+$/.test(token)) throw new Trouble(EXIT.usage, 'That is not a token.', 'Make one in Scry under Settings, then Agents, and pipe it in: scry login --with-token < token.txt'); }
  else {
    const post = async (path: string, body: object) => { const r = await api.send('POST', `api/auth/${path}`, JSON.stringify(body), { 'content-type': 'application/json', origin: new URL(api.url).origin }), text = (await bytes(r)).toString('utf8'); try { return { ok: r.statusCode === 200, said: JSON.parse(text) as Record<string, any> }; } catch { throw new Trouble(EXIT.unavailable, 'That address answers, but it is not Scry.', 'Check it: scry login --url https://…'); } };
    const { ok, said } = await post('device/code', { client_id: CLIENT }); if (!ok) throw new Trouble(EXIT.unavailable, said.error_description ?? said.message ?? 'Scry would not start signing in.', 'Try again in a moment.');
    const code = said as Code, page = new URL(code.verification_uri_complete ?? code.verification_uri, api.url), opened = /^https?:$/.test(page.protocol) && open(io, page.href), until = Date.now() + code.expires_in * 1000; let wait = Math.max(1, code.interval);
    t.note(`${opened ? 'Your browser asks whether to let this terminal in. The code there should be' : 'Open this address, on any device, and check that the code there is'}\n\n  ${t.bold(code.user_code.replace(/^(\w{4})(\w{4})$/, '$1 $2'))}\n\n${opened ? `Nothing opened? ${page.href}` : `  ${page.href}`}`);
    for (; ;) {
      await pause(wait * 1000); if (Date.now() > until) throw new Trouble(EXIT.signedOut, 'That code is too old now.', 'Run `scry login` again.');
      const { ok, said } = await post('device/token', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: code.device_code, client_id: CLIENT }); if (ok && said.access_token) { token = said.access_token; break; }
      if (said.error === 'slow_down') wait += 5; else if (said.error === 'access_denied') throw new Trouble(EXIT.refused, 'You said no, so this terminal stays out.'); else if (said.error !== 'authorization_pending') throw new Trouble(EXIT.signedOut, said.error === 'expired_token' ? 'That code is too old now.' : said.error_description ?? 'Signing in did not work.', 'Run `scry login` again.');
    }
  }
  const { email } = await connect(io, url, token).call<{ email: string }>('me'), kept = config(io.env), before = kept.accounts?.[api.url]; keepConfig(io.env, { ...kept, url: api.url, accounts: { ...kept.accounts, [api.url]: { token, email, own: !args.includes('--with-token') } } });
  if (before?.own && before.token !== token) await giveBack(io, api.url, before.token);
  if (json) t.line(JSON.stringify({ email, url: api.url })); else { t.line(`Signed in as ${email}.`); t.line(t.dim('scry study, or scry add “what you want to know”')); } return EXIT.fine;
}

export async function logout({ t, url }: Run): Promise<number> {
  const { io } = t, at = addressOf(io, url), kept = config(io.env), had = kept.accounts?.[at]; if (!had) { t.line('This computer is not signed in.'); return EXIT.fine; }
  const { [at]: _, ...accounts } = kept.accounts!; keepConfig(io.env, { ...kept, accounts });
  const over = had.own && (await giveBack(io, at, had.token)); t.line('Signed out here.'); if (!over) t.line(t.dim('The token still works. To end it, remove it in Scry under Settings, then Agents.')); if (io.env.SCRY_TOKEN) t.note('SCRY_TOKEN is still set, and counts before anything kept here.'); return EXIT.fine;
}

/** Whether a browser was asked to open it: only where there is a screen to open it on. */
function open(io: Io, address: string): boolean {
  const { env } = io, mac = process.platform === 'darwin', windows = process.platform === 'win32'; if (!io.err.isTTY && !env.BROWSER) return false; if (!env.BROWSER && !mac && !windows && !env.DISPLAY && !env.WAYLAND_DISPLAY) return false; if (env.SSH_CONNECTION && !env.BROWSER) return false;
  const [run, ...first] = env.BROWSER ? [env.BROWSER] : mac ? ['open'] : windows ? ['cmd', '/c', 'start', ''] : ['xdg-open'];
  try { const p = spawn(run!, [...first, windows && !env.BROWSER ? address.replace(/&/g, '^&') : address], { detached: true, stdio: 'ignore' }); p.on('error', () => {}); p.unref(); return true; } catch { return false; }
}

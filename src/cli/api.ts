/** Talking to one Scry: every operation is a POST with JSON, and comes back as JSON or as what went wrong. */
import type { IncomingMessage } from 'node:http';
import { config } from './files.ts';
import type { Io } from './terminal.ts';
import { EXIT, EXIT_OF, Trouble } from './trouble.ts';

/** The app as it runs on someone's own computer. */
export const HOME = 'http://localhost:4747/';
const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\]|.*\.localhost)$/;

export interface Api {
  /** Ends in a slash. */ readonly url: string; readonly token: string | null;
  call<T = unknown>(name: string, input?: object): Promise<T>;
  send(method: string, path: string, body?: string | Uint8Array, headers?: Record<string, string>): Promise<IncomingMessage>;
}
export const addressOf = (io: Io, flag?: string): string => {
  const said = flag || io.env.SCRY_URL || config(io.env).url || HOME; let url: URL;
  try { url = new URL(/^[a-z]+:\/\//i.test(said) ? said : `${LOOPBACK.test(said.replace(/[:/].*$/, '')) ? 'http' : 'https'}://${said}`); } catch { throw new Trouble(EXIT.usage, `“${said}” is not an address.`, 'It looks like https://scry.example.com or http://localhost:4747.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Trouble(EXIT.usage, `“${said}” is not a web address.`);
  url.search = url.hash = ''; if (!url.pathname.endsWith('/')) url.pathname += '/'; return url.href;
};

export function connect(io: Io, flag?: string, given?: string | null): Api {
  const url = addressOf(io, flag), at = new URL(url), token = given === undefined ? io.env.SCRY_TOKEN || config(io.env).accounts?.[url]?.token || null : given;
  async function send(method: string, path: string, body?: string | Uint8Array, headers: Record<string, string> = {}): Promise<IncomingMessage> {
    if (token && at.protocol === 'http:' && !LOOPBACK.test(at.hostname) && !io.env.SCRY_ALLOW_HTTP) throw new Trouble(EXIT.refused, `${at.host} is not reached over a safe connection, so your token stays here.`, 'Use its https address. If the network between is your own, set SCRY_ALLOW_HTTP=1.');
    // Imported the usual way these would load all of Node's own fetch and WebSocket too, which takes as long as everything else together.
    const { request } = at.protocol === 'https:' ? process.getBuiltinModule('node:https') : process.getBuiltinModule('node:http'), target = new URL(path, url);
    return new Promise((done, fail) => {
      const r = request(target, { method, headers: { 'user-agent': 'scry-cli', 'x-scry-tz': Intl.DateTimeFormat().resolvedOptions().timeZone, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(io.env.SCRY_NOW ? { 'x-scry-now': io.env.SCRY_NOW } : {}), ...(body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) }), ...headers } }, done);
      r.on('error', (e: NodeJS.ErrnoException) => fail(new Trouble(EXIT.unavailable, `Scry does not answer at ${url}`, LOOPBACK.test(at.hostname) && e.code === 'ECONNREFUSED' ? 'Start it with `npm start`, or say where yours is: scry login --url https://…' : 'Check the address and your connection.', 'offline')));
      r.end(body);
    });
  }
  return {
    url, token, send,
    async call<T>(name: string, input: object = {}): Promise<T> {
      if (!token) throw new Trouble(EXIT.signedOut, 'This computer is not signed in to Scry.', 'Run `scry login`.', 'signed_out');
      const r = await send('POST', `api/v2/${encodeURIComponent(name)}`, JSON.stringify(input), { 'content-type': 'application/json' }), text = (await bytes(r)).toString('utf8');
      return answered<T>(r, text, !!token);
    },
  };
}
export async function bytes(r: IncomingMessage): Promise<Buffer> { const all: Buffer[] = []; try { for await (const chunk of r) all.push(chunk as Buffer); } catch { throw new Trouble(EXIT.unavailable, 'The connection broke.', 'Try again.', 'offline'); } return Buffer.concat(all); }
/** What came back, or what went wrong in Scry's own words. */
export function answered<T>(r: IncomingMessage, text: string, signedIn: boolean): T {
  let said: any; try { said = JSON.parse(text); } catch { said = undefined; } const ok = r.statusCode! >= 200 && r.statusCode! < 300;
  if (ok && said !== undefined) return said as T; const e = said?.error;
  if (e?.code === 'signed_out') throw new Trouble(EXIT.signedOut, signedIn ? 'This computer is not let in any more.' : 'This computer is not signed in to Scry.', 'Run `scry login`.', e.code);
  if (e?.message) throw new Trouble(EXIT_OF[e.code as keyof typeof EXIT_OF] ?? EXIT.broken, e.message, e.fix ?? '', e.code);
  throw new Trouble(EXIT.unavailable, ok ? 'That address answers, but it is not Scry.' : `Scry is not answering properly (${r.statusCode}).`, ok ? 'Check it with `scry login --url …`.' : 'Try again in a moment.', 'offline');
}

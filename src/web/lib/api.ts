/** Every operation the server has, typed from the server's own code. The app uses the same calls an agent does. */
import type { z } from 'zod';
import type { OpName, Ops } from '../../server/ops';
import type { Me } from '../../shared/types';
import { at } from './mount';

export type In<N extends OpName> = z.input<Ops[N]['input']>;
export type Out<N extends OpName> = Awaited<ReturnType<Ops[N]['run']>>;

/** Something that went wrong, in words for a person. `fix` says what to do. */
export class Problem extends Error {
  constructor(readonly code: string, message: string, readonly fix = '', readonly status = 0) { super(message); }
}
export const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
/** The time, as the app and server agree on it. On your own machine `localStorage['scry.ahead']` (ms) moves both forward, to see what next month looks like. */
export const now = () => Date.now() + ahead();
const ahead = () => Number(localStorage.getItem('scry.ahead') ?? 0) || 0;

/** Whose device this is right now. */
export const who = () => { try { return (JSON.parse(localStorage.getItem('scry.me') ?? 'null') as Me | null)?.email ?? ''; } catch { return ''; } };

const listeners = new Set<() => void>();
/** Called when the server says nobody is signed in. */
export const onSignedOut = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

export async function problemFrom(r: Response): Promise<Problem> {
  const e = ((await r.json().catch(() => null)) as { error?: { code: string; message: string; fix: string } } | null)?.error;
  if (r.status === 401) for (const f of listeners) f();
  return new Problem(e?.code ?? 'broken', e?.message ?? 'Scry did not answer properly.', e?.fix ?? 'Try again.', r.status);
}
/** When something was last asked for that takes a while to make. */
export const wrote = { at: 0 };
export async function send(path: string, init: RequestInit = {}): Promise<Response> {
  if (/^api\/v2\/(add|ask|retry|import|connect_readwise|learn_highlights)$/.test(path)) wrote.at = Date.now();
  let r: Response;
  try { r = await fetch(at(path), { credentials: 'same-origin', ...init, headers: { 'x-scry-tz': tz, ...(ahead() ? { 'x-scry-now': String(now()) } : {}), ...init.headers } }); }
  catch (e) { if (e instanceof DOMException && e.name === 'AbortError') throw e; throw navigator.onLine ? new Problem('offline', 'Scry cannot be reached.', 'Check the connection, then try again.') : new Problem('offline', 'You are offline.', 'Try again when you are back.'); }
  if (!r.ok) throw await problemFrom(r);
  return r;
}
export async function call<N extends OpName>(name: N, input: In<N>, init: { signal?: AbortSignal; keepalive?: boolean } = {}): Promise<Out<N>> {
  return (await send('api/v2/' + name, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input), ...init })).json() as Promise<Out<N>>;
}

export interface Uploaded { id: string; name: string; type: string; size: number }
/** Send a file. `progress` is 0 to 1. */
export const upload = (file: Blob & { name?: string }, progress?: (share: number) => void) => new Promise<Uploaded>((done, fail) => {
  const x = new XMLHttpRequest(); x.open('POST', at('api/v2/files?name=' + encodeURIComponent(file.name ?? 'file'))); x.setRequestHeader('content-type', file.type || 'application/octet-stream'); x.setRequestHeader('x-scry-tz', tz); x.responseType = 'json';
  x.upload.onprogress = (e) => { if (e.lengthComputable) progress?.(e.loaded / e.total); };
  x.onload = () => { if (x.status < 300) done(x.response as Uploaded); else { const e = (x.response as { error?: { code: string; message: string; fix: string } } | null)?.error; fail(new Problem(e?.code ?? 'broken', e?.message ?? 'That file did not go through.', e?.fix ?? 'Try again.', x.status)); } };
  x.onerror = () => fail(new Problem('offline', 'You are offline.', 'Try again when you are back.')); x.send(file);
});

/** Which program is asking to connect. Two ways to say so: an address where it describes itself, or a registration we hand back to it. Neither is stored. */
import { z } from 'zod';

export interface Client { id: string; name: string; redirects: string[]; /** Where it describes itself: a name we can trust as far as we trust that host. */ host: string }
/** What went wrong, in the words OAuth has for it. */
export class Refused extends Error { constructor(readonly error: string, message: string, readonly status: 400 | 401 | 429 = 400) { super(message); } }

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']), NEVER = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'about:', 'view-source:', 'ws:', 'wss:', 'ftp:']);
export const loopback = (uri: string) => { const u = new URL(uri); return u.protocol === 'http:' && LOOPBACK.has(u.hostname); };
/** An encrypted address, this computer, or another app on it. */
function returnable(uri: string): boolean {
  let u: URL; try { u = new URL(uri); } catch { return false; }
  if (u.hash || u.username || u.password || uri.length > 1000) return false;
  return u.protocol === 'https:' || loopback(uri) || (u.protocol !== 'http:' && !NEVER.has(u.protocol));
}
/** Exactly one of its own addresses. On this computer the port is whatever was free (RFC 8252). */
export function allowed(client: Client, uri: string): boolean {
  if (!returnable(uri)) return false; if (client.redirects.includes(uri)) return true;
  if (!loopback(uri)) return false;
  const u = new URL(uri); return client.redirects.some((r) => { if (!loopback(r)) return false; const w = new URL(r); return w.hostname === u.hostname && w.pathname === u.pathname && w.search === u.search; });
}

const Words = z.string().transform((s) => s.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60));
const Said = z.object({ client_name: Words.optional(), redirect_uris: z.array(z.string()).min(1).max(20) });
const packed = (v: unknown) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(v)))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const unpacked = (s: string): unknown => { try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0)))); } catch { return null; } };

/** RFC 7591, without a table: the ID we give out is the registration itself, so there is nothing to fill up or clean. */
export function register(body: unknown) {
  const said = Said.safeParse(body), uris = said.data?.redirect_uris ?? [];
  if (!said.success) throw new Refused('invalid_client_metadata', 'Send client_name and redirect_uris.');
  if (!uris.every(returnable)) throw new Refused('invalid_redirect_uri', 'Every redirect_uri has to be https, an address on this computer, or an app’s own scheme.');
  const id = 'app_' + packed([said.data.client_name || 'An agent', ...uris]); if (id.length > 4000) throw new Refused('invalid_client_metadata', 'That is too much. Send fewer redirect_uris.');
  return { client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: said.data.client_name || 'An agent', redirect_uris: uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' };
}

/** A public name on the open internet. Never an address inside the network this runs in. */
function reachable(u: URL): boolean {
  const h = u.hostname; return u.protocol === 'https:' && !u.port && !u.username && !u.password && !u.hash && u.pathname.length > 1 && h.includes('.') && !h.startsWith('[') && !/^[\d.]+$/.test(h) && !/\.(local|localhost|internal|intranet|lan|home|corp|arpa|test|example|invalid|onion|ts\.net)$/i.test(h);
}
const seen = new Map<string, { client: Client; until: number }>();
/** Read what a program says about itself at its own address: small, quick, no detours, and only if it names that very address. */
async function describe(id: string): Promise<Client> {
  const known = seen.get(id); if (known && known.until > Date.now()) return known.client;
  const sorry = (why: string) => new Refused('invalid_client', `Scry could not read who is asking at ${new URL(id).hostname}: ${why}.`);
  let r: Response; try { r = await fetch(id, { headers: { accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(5000) }); } catch { throw sorry('it did not answer'); }
  if (r.status !== 200) throw sorry(`it answered ${r.status}`);
  const reader = r.body?.getReader(), chunks: Uint8Array[] = []; let size = 0;
  if (reader) for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 20_000) { await reader.cancel(); throw sorry('it is too long'); } chunks.push(value); }
  let body: { client_id?: unknown } | null = null; try { body = JSON.parse(await new Blob(chunks as BlobPart[]).text()); } catch { /* said below */ }
  const said = Said.safeParse(body); if (!said.success || body?.client_id !== id) throw sorry('it does not describe itself properly');
  const client: Client = { id, name: said.data.client_name || new URL(id).hostname, redirects: said.data.redirect_uris.filter(returnable), host: new URL(id).hostname };
  const age = Number(/max-age=(\d+)/.exec(r.headers.get('cache-control') ?? '')?.[1] ?? 300); seen.set(id, { client, until: Date.now() + Math.min(Math.max(age, 60), 86_400) * 1000 }); if (seen.size > 200) seen.delete(seen.keys().next().value!);
  return client;
}

export async function clientOf(id: string): Promise<Client> {
  if (id.startsWith('app_')) {
    const [name, ...redirects] = z.array(z.string()).min(2).catch([]).parse(unpacked(id.slice(4)));
    if (name && redirects.length && redirects.every(returnable)) return { id, name: Words.parse(name) || 'An agent', redirects, host: '' };
  }
  let url: URL | null = null; try { url = new URL(id); } catch { /* not an address */ }
  if (url && reachable(url) && id.length < 1000) return describe(id);
  throw new Refused('invalid_client', 'Scry does not know that program. Remove the connection there and add it again.');
}

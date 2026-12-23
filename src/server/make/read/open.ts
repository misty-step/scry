/**
 * Opening an address someone gave us. This server may sit inside a private network, beside routers, printers and other people's machines,
 * so it only ever opens the public web: every name is looked up and refused if any of its addresses is private, and every redirect is checked again.
 */
import { Fault, type Env } from '../../env.ts';

export interface Opened { url: string; type: string; bytes: Uint8Array }

const inside = () => new Fault('bad_input', 'That address is not on the public web.', 'Paste its text, or attach the file.');
const shut = (why = 'That page would not open.') => new Fault('bad_input', why, 'Paste its text instead.');

const numbers = (ip: string) => ip.split('.').map(Number);
function publicV4(ip: string): boolean {
  const [a, b, c] = numbers(ip) as [number, number, number, number];
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 192 && b === 88 && c === 99) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113));
}
/** Eight groups, or null when it is not an IPv6 address. */
function groups(ip: string): number[] | null {
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip); if (tail) { const [a, b, c, d] = numbers(tail[1]!) as [number, number, number, number]; ip = ip.slice(0, tail.index) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16); }
  const [head, rest, more] = ip.split('::'); if (more !== undefined || head === undefined) return null;
  const left = head ? head.split(':') : [], right = rest ? rest.split(':') : [], gap = 8 - left.length - right.length;
  if (rest === undefined ? gap !== 0 : gap < 1) return null;
  const all = [...left, ...Array<string>(rest === undefined ? 0 : gap).fill('0'), ...right].map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? Number.parseInt(g, 16) : NaN));
  return all.some(Number.isNaN) ? null : all;
}
/** Is this an address on the public internet? Everything set aside for private, local, testing or tunnelling use is not. */
export function isPublic(ip: string): boolean {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return numbers(ip).every((n) => n < 256) && publicV4(ip);
  const g = groups(ip.replace(/^\[|\]$/g, '').replace(/%.*$/, '')); if (!g) return false;
  const [a, b] = g as [number, number];
  // Only 2000::/3 is given out. Inside it: tunnels that carry an older address (Teredo, 6to4), documentation and benchmarking.
  return a >= 0x2000 && a < 0x4000 && !(a === 0x2001 && (b < 0x200 || b === 0xdb8)) && a !== 0x2002 && a !== 0x3fff;
}

/** Endings that only mean something inside one network. */
const LOCAL = /(?:^|\.)(?:localhost|local|localdomain|internal|intranet|lan|home|corp|private|home\.arpa|test|invalid|example|onion|ts\.net|tailscale\.net)$/;
/** What the address alone says, before looking anything up. */
export function allowed(address: string): URL {
  let url: URL; try { url = new URL(address); } catch { throw new Fault('bad_input', 'That is not a web address.', 'Check it, or paste the text instead.'); }
  const host = url.hostname.toLowerCase().replace(/\.$/, ''), number = /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith('[');
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || (url.port && url.port !== '80' && url.port !== '443')) throw inside();
  if (number ? !isPublic(host) : !host.includes('.') || LOCAL.test(host)) throw inside();
  return url;
}

/** Beside stand-in models on this machine the web is a stand-in too, so a test never leaves it. */
const pretend = (env: Env) => (/^http:\/\/127\.0\.0\.1[:/]/.test(env.MODEL_API ?? '') ? env.MODEL_API : undefined);

async function lookUp(env: Env, host: string, signal: AbortSignal): Promise<string[]> {
  const from = pretend(env) ? [`${pretend(env)}/dns?`] : ['https://cloudflare-dns.com/dns-query?', 'https://dns.google/resolve?'];
  for (const base of from) {
    try {
      const both = await Promise.all([['A', 1], ['AAAA', 28]].map(async ([type, code]) => {
        const r = await fetch(`${base}name=${encodeURIComponent(host)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal }); if (!r.ok) throw new Error(String(r.status));
        return ((await r.json<{ Answer?: { type: number; data: string }[] }>()).Answer ?? []).filter((a) => a.type === code).map((a) => a.data);
      }));
      return both.flat();
    } catch { /* the next one may answer */ }
  }
  throw new Fault('busy', 'That address could not be looked up.', 'Try again in a moment, or paste its text instead.');
}

/** Read a public address, whole, or refuse. `most` is in bytes. */
export async function open(env: Env, address: string, most = 30_000_000, within = 15_000): Promise<Opened> {
  const signal = AbortSignal.timeout(within); let url = allowed(address);
  try {
    for (let hop = 0; hop < 6; hop++) {
      if (!/^[\d.]+$|^\[/.test(url.hostname)) { const found = await lookUp(env, url.hostname, signal); if (!found.length) throw shut('There is nothing at that address.'); if (!found.every(isPublic)) throw inside(); }
      const base = pretend(env), r = await fetch(base ? `${base}/web?url=${encodeURIComponent(url.href)}` : url.href, { redirect: 'manual', signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; reader)', accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8', 'accept-language': 'en,*;q=0.5' } });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { await r.body?.cancel(); url = allowed(new URL(r.headers.get('location')!, url).href); continue; }
      if (!r.ok) { await r.body?.cancel(); throw r.status === 404 || r.status === 410 ? shut('There is no page at that address any more.') : r.status === 401 || r.status === 403 || r.status === 429 ? shut('That page does not let itself be read from here.') : shut(); }
      if (Number(r.headers.get('content-length') ?? 0) > most) { await r.body?.cancel(); throw tooMuch(); }
      const parts: Uint8Array[] = []; let size = 0;
      for await (const part of r.body ?? []) { size += part.length; if (size > most) throw tooMuch(); parts.push(part as Uint8Array); }
      const bytes = new Uint8Array(size); let at = 0; for (const p of parts) { bytes.set(p, at); at += p.length; }
      return { url: url.href, type: (r.headers.get('content-type') ?? '').toLowerCase(), bytes };
    }
    throw shut('That address only leads to other addresses.');
  } catch (e) {
    if (e instanceof Fault) throw e;
    if (signal.aborted) throw shut('That page took too long to open.');
    throw shut();
  }
}
const tooMuch = () => new Fault('bad_input', 'That is too large to read in one go.', 'Send the part you want to learn.');

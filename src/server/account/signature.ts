import type { Env } from '../env.ts';

const enc = new TextEncoder(), TOLERANCE = 300;                          // seconds a signed event may be early or late

async function hmac(secret: string, text: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text))), (n) => n.toString(16).padStart(2, '0')).join('');
}
/** Takes as long whether the first letter differs or the last. */
export function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Stripe-Signature: t=<unix>,v1=<hex hmac of "t.payload">[,v1=…] */
export const sign = async (secret: string, payload: string, t: number) => `t=${t},v1=${await hmac(secret, `${t}.${payload}`)}`;
export async function verify(secret: string, payload: string, header: string, now = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!secret) return false;
  let t = NaN; const given: string[] = [];
  for (const part of header.split(',')) { const [k, v = ''] = part.trim().split('=', 2); if (k === 't' && /^\d+$/.test(v)) t = Number(v); if (k === 'v1') given.push(v); }
  if (!Number.isSafeInteger(t) || !given.length || Math.abs(now - t) > TOLERANCE) return false;
  const want = await hmac(secret, `${t}.${payload}`);
  return given.some((g) => same(g, want));
}

/** The stand-in signs with a key made from this machine's own secret, so only this server can produce events it will accept. */
export const localSecret = async (env: Env) => 'whsec_' + (await hmac(env.AUTH_SECRET, 'stripe-stand-in'));

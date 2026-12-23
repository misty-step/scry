import { Declined, type Env } from '../env.ts';
import { base64url } from './tokens.ts';

/** Web Push with nothing but WebCrypto: RFC 8291 seals the message for one device, RFC 8292 says who sent it. */
const enc = new TextEncoder();
const bytes = (text: string) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
const join = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const CURVE = { name: 'ECDH', namedCurve: 'P-256' };

async function stretch(salt: Uint8Array, secret: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', secret as BufferSource, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource }, key, length * 8));
}

/** Readable only by the device whose keys these are. */
export async function seal(device: { p256dh: string; auth: string }, text: string): Promise<Uint8Array> {
  const theirs = bytes(device.p256dh), pair = (await crypto.subtle.generateKey(CURVE, true, ['deriveBits'])) as CryptoKeyPair, ours = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, CURVE, false, []) } as unknown as Parameters<typeof crypto.subtle.deriveBits>[0], pair.privateKey, 256));
  const secret = await stretch(bytes(device.auth), shared, join(enc.encode('WebPush: info\0'), theirs, ours), 32), salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', await stretch(salt, secret, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: await stretch(salt, secret, enc.encode('Content-Encoding: nonce\0'), 12) }, key, join(enc.encode(text), new Uint8Array([2])) as BufferSource);
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, new Uint8Array(box));             // record size 4096
}

/** A signed note for the push service: this is Scry, and here is how to reach whoever runs it. */
export async function passport(env: Env, endpoint: string): Promise<string> {
  const point = bytes(env.VAPID_PUBLIC!), scalar = bytes(env.VAPID_PRIVATE!), d = new Uint8Array(32); d.set(scalar, 32 - scalar.length);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: base64url(point.slice(1, 33)), y: base64url(point.slice(33)), d: base64url(d) }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const say = (o: object) => base64url(enc.encode(JSON.stringify(o))), body = `${say({ typ: 'JWT', alg: 'ES256' })}.${say({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT ?? env.MOUNTS.split(',')[0]!.trim() })}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(body));
  return `vapid t=${body}.${base64url(new Uint8Array(signature))}, k=${env.VAPID_PUBLIC}`;
}

/** Push services are on the open web. Plain http is only for a stand-in on someone's own machine. */
export const canPushTo = (env: Env, endpoint: string) => { const u = new URL(endpoint); return u.protocol === 'https:' || (env.LOCAL === '1' && u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname)); };

export interface Device { id: number; endpoint: string; p256dh: string; auth: string; home: string }
export async function push(env: Env, device: Device, message: object): Promise<'sent' | 'gone'> {
  const r = await fetch(device.endpoint, {
    method: 'POST', signal: AbortSignal.timeout(10_000), body: (await seal(device, JSON.stringify(message))) as unknown as BodyInit,
    // Worth reading for the rest of the day, and never two of a kind waiting.
    headers: { authorization: await passport(env, device.endpoint), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '28800', urgency: 'normal', topic: (message as { scry?: { tag?: string } }).scry?.tag ?? 'daily' },
  });
  await r.body?.cancel(); if (r.ok) return 'sent'; if (r.status === 404 || r.status === 410) return 'gone';
  throw new Declined('push', r.status);
}

/** To every device someone has. One failing does not stop another, and one that is gone is forgotten. `broke` hears why each of the others was not reached. */
export async function pushAll(env: Env, owner: number, message: (home: string) => object, broke: (e: unknown) => void): Promise<number> {
  const db = env.DB, first = env.MOUNTS.split(',')[0]!.trim(), devices = (await db.prepare('SELECT id, endpoint, p256dh, auth_secret auth, home FROM push_subscriptions WHERE user_id=?').bind(owner).all<Device>()).results;
  const went = await Promise.all(devices.map((d) => push(env, d, message(d.home || first)).catch((e: unknown) => { console.error('push', d.id, e); broke(e); return 'failed' as const; })));
  if (devices.length) await db.batch(devices.map((d, i) => went[i] === 'gone' ? db.prepare('DELETE FROM push_subscriptions WHERE id=?').bind(d.id) : db.prepare(`UPDATE push_subscriptions SET attempted_at=unixepoch()${went[i] === 'sent' ? ', sent_at=unixepoch()' : ''} WHERE id=?`).bind(d.id)));
  return went.filter((w) => w === 'sent').length;
}

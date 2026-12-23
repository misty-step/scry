/** A push service and phones of our own, using none of Scry's code: what a phone does with a message is RFC 8291, with nothing but the keys only it has. */
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify, type ECDH } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export const b64 = (s: string) => Buffer.from(s, 'base64url');
export function unseal(body: Buffer, keys: ECDH, auth: Buffer): string {
  const salt = body.subarray(0, 16), size = body[20]!, from = body.subarray(21, 21 + size), box = body.subarray(21 + size), hkdf = (secret: Uint8Array, s: Uint8Array, info: Buffer, n: number) => Buffer.from(hkdfSync('sha256', secret, s, info, n));
  const secret = hkdf(keys.computeSecret(from), auth, Buffer.concat([Buffer.from('WebPush: info\0'), keys.getPublicKey(), from]), 32);
  const open = createDecipheriv('aes-128-gcm', hkdf(secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12)); open.setAuthTag(box.subarray(-16));
  const text = Buffer.concat([open.update(box.subarray(0, -16)), open.final()]); let end = text.length; while (text[end - 1] === 0) end--;
  if (text[end - 1] !== 2) throw new Error('not the last record'); return text.subarray(0, end - 1).toString();
}
export interface Got { headers: Record<string, string>; message: { web_push: number; notification: { title: string; body: string; navigate: string }; scry: { question?: string; key?: string; tag?: string } } }
export interface Phone { endpoint: string; keys: { p256dh: string; auth: string }; got: Got[] }

/** `keys` go to the server under test. Every message is checked: signed by those keys, meant for this service, and not for long. */
export async function phones() {
  const all = new Map<string, Phone & { ecdh: ECDH }>(), pair = createECDH('prime256v1'); pair.generateKeys(); let base = '';
  const keys = { VAPID_PUBLIC: pair.getPublicKey().toString('base64url'), VAPID_PRIVATE: pair.getPrivateKey().toString('base64url'), VAPID_SUBJECT: 'https://scry.example.test' };
  const service = createServer((q, r) => { const parts: Buffer[] = []; q.on('data', (d) => parts.push(d as Buffer)).on('end', () => {
    const p = all.get(q.url!); if (!p) { r.writeHead(410).end(); return; }
    const headers = q.headers as Record<string, string>, [, jwt, key] = /^vapid t=(\S+), k=(\S+)$/.exec(headers.authorization!)!, [head, claims, signature] = jwt!.split('.') as [string, string, string], point = b64(key!), says = JSON.parse(b64(claims).toString()) as { aud: string; exp: number };
    const signed = verify('sha256', Buffer.from(`${head}.${claims}`), { key: createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } }), dsaEncoding: 'ieee-p1363' }, b64(signature));
    if (!signed || key !== keys.VAPID_PUBLIC || says.aud !== base || says.exp > Date.now() / 1000 + 86_400) { r.writeHead(403).end(); return; }
    p.got.push({ headers, message: JSON.parse(unseal(Buffer.concat(parts), p.ecdh, b64(p.keys.auth))) as Got['message'] }); r.writeHead(201).end();
  }); });
  await new Promise<void>((r) => service.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  return {
    keys, stop: () => { service.close(); },
    phone(): Phone { const ecdh = createECDH('prime256v1'); ecdh.generateKeys(); const path = '/' + randomBytes(12).toString('hex'), p = { endpoint: base + path, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') }, got: [], ecdh }; all.set(path, p); return p; },
  };
}

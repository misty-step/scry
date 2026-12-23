/** Handing out and taking back the keys to /mcp: a code for one minute, access for some hours, and a refresh token that changes every time it is used. */
import { base64url, tokenHash } from '../../account/tokens.ts';
import type { Env } from '../../env.ts';
import { Refused } from './clients.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE, CODE = MINUTE, ACCESS = 8 * HOUR, REFRESH = 365 * 24 * HOUR, /** Two windows of one program may renew at the same moment. */ RACE = 2 * MINUTE;
const fresh = (kind: string) => `scry_${kind}_${base64url(crypto.getRandomValues(new Uint8Array(32)))}`;
export interface Asked { client: string; name: string; redirect: string; challenge: string; writes: boolean; resource: string }
export interface Keys { access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: string }
const bad = (say: string) => new Refused('invalid_grant', say);

export async function giveCode(env: Env, owner: number, a: Asked): Promise<string> {
  const code = fresh('code'), now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM connection_code WHERE until<?').bind(now - 10 * MINUTE), env.DB.prepare('DELETE FROM connection_key WHERE until<?').bind(now),
    env.DB.prepare('INSERT INTO connection_code(hash,owner,client,name,redirect,challenge,writes,resource,until) VALUES(?,?,?,?,?,?,?,?,?)').bind(await tokenHash(code), owner, a.client, a.name, a.redirect, a.challenge, Number(a.writes), a.resource, now + CODE),
  ]);
  return code;
}
const close = (env: Env, token: number) => env.DB.batch([env.DB.prepare('UPDATE agent_tokens SET revoked_at=unixepoch() WHERE id=? AND revoked_at=0').bind(token), env.DB.prepare('DELETE FROM connection_key WHERE token=?').bind(token)]);

/** Keys for a code, once. A code that turns up twice was read by someone else, so what it opened is closed. */
export async function redeem(env: Env, q: { code: string; client: string; redirect: string; verifier: string; resource: string }): Promise<Keys> {
  const hash = await tokenHash(q.code), row = await env.DB.prepare('SELECT * FROM connection_code WHERE hash=?').bind(hash).first<{ owner: number; client: string; name: string; redirect: string; challenge: string; writes: number; resource: string; until: number; token: number }>();
  if (!row) throw bad('That code does not exist.');
  if (row.token) { await close(env, row.token); throw bad('That code was used already. Connect again.'); }
  if (row.until < Date.now()) throw bad('That code has run out. Connect again.');
  if (row.client !== q.client || row.redirect !== (q.redirect || row.redirect)) throw bad('That code was given to another program.');
  if (q.resource && q.resource !== row.resource) throw new Refused('invalid_target', `That code is for ${row.resource}.`);
  if (base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(q.verifier)))) !== row.challenge) throw bad('The code verifier does not match.');
  // The fingerprint of something nobody has: this row names the connection in Settings and opens nothing by itself.
  const token = (await env.DB.prepare('INSERT INTO agent_tokens(user_id,name,token_hash,can_add,created_at) VALUES(?,?,?,?,unixepoch()) RETURNING id').bind(row.owner, row.name, await tokenHash(fresh('none')), row.writes).first<number>('id'))!;
  if (!await env.DB.prepare('UPDATE connection_code SET token=? WHERE hash=? AND token=0 RETURNING hash').bind(token, hash).first()) { await close(env, token); throw bad('That code was used already. Connect again.'); }
  await env.DB.prepare('INSERT INTO connection(token,client,resource) VALUES(?,?,?)').bind(token, row.client, row.resource).run();
  return keys(env, token, !!row.writes);
}
async function keys(env: Env, token: number, writes: boolean): Promise<Keys> {
  const access = fresh('mcp'), refresh = fresh('refresh'), now = Date.now(), add = env.DB.prepare('INSERT INTO connection_key(hash,token,kind,until) VALUES(?,?,?,?)');
  await env.DB.batch([env.DB.prepare('DELETE FROM connection_key WHERE token=? AND until<?').bind(token, now), add.bind(await tokenHash(access), token, 'access', now + ACCESS), add.bind(await tokenHash(refresh), token, 'refresh', now + REFRESH)]);
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS / 1000, refresh_token: refresh, scope: writes ? 'read write' : 'read' };
}

const KEY = 'SELECT k.hash, k.token, k.used, k.until, c.client, c.resource, t.can_add writes, t.revoked_at FROM connection_key k JOIN connection c ON c.token=k.token JOIN agent_tokens t ON t.id=k.token WHERE k.hash=? AND k.kind=?';
interface Key { hash: string; token: number; used: number; until: number; client: string; resource: string; writes: number; revoked_at: number }
export async function renew(env: Env, refresh: string, client: string): Promise<Keys> {
  const now = Date.now(), k = await env.DB.prepare(KEY).bind(await tokenHash(refresh), 'refresh').first<Key>();
  if (!k || k.revoked_at || k.until < now) throw bad('This connection was ended. Connect again.');
  if (k.client !== client) throw bad('That token was given to another program.');
  if (k.used && k.used < now - RACE) { await close(env, k.token); throw bad('That token was replaced long ago, so someone may have copied it. Connect again.'); }
  await env.DB.prepare('UPDATE connection_key SET used=? WHERE hash=? AND used=0').bind(now, k.hash).run();
  return keys(env, k.token, !!k.writes);
}

/** Ends the whole connection, whichever of its keys is sent. */
export async function end(env: Env, given: string): Promise<void> {
  const token = await env.DB.prepare('SELECT token FROM connection_key WHERE hash=?').bind(await tokenHash(given)).first<number>('token'); if (token) await close(env, token);
}

export interface Connected { id: number; email: string; tz: string; name: string; writes: boolean }
/** Whose agent this is. The key has to be one made for this very address. */
export async function connected(env: Env, access: string, resource: string): Promise<Connected | null> {
  const row = await env.DB.prepare(`SELECT u.id, u.email, u.tz, t.id token, t.name, t.can_add, t.last_used FROM connection_key k JOIN connection c ON c.token=k.token JOIN agent_tokens t ON t.id=k.token JOIN users u ON u.id=t.user_id WHERE k.hash=? AND k.kind='access' AND k.until>? AND t.revoked_at=0 AND c.resource=?`).bind(await tokenHash(access), Date.now(), resource).first<{ id: number; email: string; tz: string; token: number; name: string; can_add: number; last_used: number }>();
  if (!row) return null;
  if (row.last_used < Date.now() / 1000 - 60) await env.DB.prepare('UPDATE agent_tokens SET last_used=unixepoch() WHERE id=?').bind(row.token).run();
  return { id: row.id, email: row.email, tz: row.tz, name: row.name, writes: !!row.can_add };
}

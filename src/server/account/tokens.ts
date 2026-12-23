import { Fault, type Env } from '../env.ts';

export const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
/** Tokens are stored as production stores them: SHA-256 of the whole string, `scry_` included. */
export const tokenHash = async (token: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))), (x) => x.toString(16).padStart(2, '0')).join('');

/** Shown once. Only its fingerprint is kept. */
export async function makeToken(db: D1Database, owner: number, name: string, writes: boolean): Promise<{ id: number; token: string }> {
  const token = 'scry_' + base64url(crypto.getRandomValues(new Uint8Array(30)));
  const id = await db.prepare('INSERT INTO agent_tokens(user_id,name,token_hash,can_add,created_at) VALUES(?,?,?,?,unixepoch()) RETURNING id').bind(owner, name, await tokenHash(token), Number(writes)).first<number>('id');
  return { id: id!, token };
}

/** Stops it at once. For a minute it can be taken back, for a slip of the finger. */
export async function revokeToken(db: D1Database, owner: number, id: number, undo: boolean): Promise<void> {
  const row = await db.prepare(undo ? 'UPDATE agent_tokens SET revoked_at=0 WHERE user_id=? AND id=? AND revoked_at>unixepoch()-60 RETURNING id' : 'UPDATE agent_tokens SET revoked_at=unixepoch() WHERE user_id=? AND id=? AND revoked_at=0 RETURNING id').bind(owner, id).first();
  if (!row) throw new Fault('not_found', undo ? 'It is too late to bring that token back.' : 'That token is already gone.', undo ? 'Make a new one.' : '');
}

/** Whoever holds a token may end it: a terminal signing out leaves nothing behind that still opens the library. */
export const endToken = async (db: D1Database, token: string) => { await db.prepare('UPDATE agent_tokens SET revoked_at=unixepoch() WHERE token_hash=? AND revoked_at=0').bind(await tokenHash(token)).run(); };

/** Whose agent this is, and what it may do. */
export async function agentOf(env: Env, token: string): Promise<{ id: number; email: string; tz: string; name: string; writes: boolean } | null> {
  if (!/^scry_[A-Za-z0-9_-]{1,256}$/.test(token)) return null;
  const row = await env.DB.prepare('SELECT t.id token, t.name, t.can_add, t.last_used, u.id, u.email, u.tz FROM agent_tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=? AND t.revoked_at=0').bind(await tokenHash(token)).first<{ id: number; email: string; tz: string; token: number; name: string; can_add: number; last_used: number }>();
  if (!row) return null;
  if (row.last_used < Date.now() / 1000 - 60) await env.DB.prepare('UPDATE agent_tokens SET last_used=unixepoch() WHERE id=?').bind(row.token).run();
  return { id: row.id, email: row.email, tz: row.tz, name: row.name, writes: !!row.can_add };
}

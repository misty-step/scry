/** Signing in and out. The server's part speaks Better Auth's own language; here it becomes ours. */
import { Problem } from '../lib/api';
import { forgetMe } from '../lib/data';
import { at } from '../lib/mount';
import { forgetStudy, outbox } from '../lib/offline';
import { silence, stopHere } from './push';

/** What went wrong, in words for a person. Codes are Better Auth's. */
const WORDS: Record<string, string> = {
  INVALID_OTP: 'That is not the code. Check it and try again.', OTP_EXPIRED: 'That code has run out.', TOO_MANY_ATTEMPTS: 'That was the third try, so this code is closed.', INVALID_EMAIL: 'That address does not look right.', EMAIL_FAILED: 'The email did not go out. Try again in a minute.',
  SESSION_NOT_FRESH: 'You signed in a while ago.', CHALLENGE_NOT_FOUND: 'That took too long. Try again.', PASSKEY_NOT_FOUND: 'That passkey was removed from Scry. Use your email instead.', AUTHENTICATION_FAILED: 'That passkey did not work. Use your email instead.', YOU_ARE_NOT_ALLOWED_TO_REGISTER_THIS_PASSKEY: 'That took too long. Try again.',
  invalid_request: 'That code is not one of ours, or it was used already.', expired_token: 'That code has run out. Start again where it was shown.', access_denied: 'Someone else opened this code first.',
};

export async function auth<T>(path: string, body?: unknown): Promise<T> {
  let r: Response; try { r = await fetch(at('api/auth/' + path), body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw new Problem('offline', 'You are offline. Try again when you are back.'); }
  const out = (await r.json().catch(() => null)) as (T & { code?: string; error?: string }) | null, why = out?.code ?? (typeof out?.error === 'string' ? out.error : '');
  if (r.ok) return out as T;
  if (r.status === 429) throw new Problem('slow_down', 'That was a lot of tries. Wait a minute, then try again.');
  throw new Problem(why || 'broken', WORDS[why] ?? 'That did not go through. Try again in a minute.');
}

/** Sends six digits. On someone's own machine nothing is sent: they come straight back. */
export const askCode = (email: string) => auth<{ code?: string | null }>('email-otp/send-verification-otp', { email, type: 'sign-in' }).then((r) => r.code ?? null);

/** Study changes on this device that the server does not have yet. Signing out would lose them. */
export const unsent = () => outbox.unsent();
export async function signOut(everywhere = false): Promise<void> {
  await stopHere(everywhere).catch(() => {});
  await auth(everywhere ? 'revoke-sessions' : 'sign-out', {});
  await forgetHere(); location.assign(at(''));
}
/**
 * Leave nothing of theirs on this device: what they studied, said, saw, or a way to reach them. Found by name, so what another part begins to keep goes too.
 * The app itself stays, and that there is a passkey here to come back with, unless the account is gone.
 */
export async function forgetHere(forGood = false) {
  await silence().catch(() => {}); forgetStudy(); forgetMe(); const stays = ['scry.ahead', ...(forGood ? [] : ['scry.passkey', 'scry.offered'])];
  for (const k of Object.keys(localStorage)) if (k.startsWith('scry.') && !stays.includes(k)) localStorage.removeItem(k);
  for (const k of await caches.keys().catch(() => [])) if (/^(scry|grains)/.test(k) && !['scry-page', 'scry-files'].includes(k)) await caches.delete(k);
  for (const { name } of (await indexedDB.databases?.().catch(() => [])) ?? []) if (name?.startsWith('scry')) indexedDB.deleteDatabase(name);
}

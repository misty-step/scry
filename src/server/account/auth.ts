import { passkey } from '@better-auth/passkey';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { deviceAuthorization, emailOTP, magicLink } from 'better-auth/plugins';
import { clientName, PLAN } from '../../shared/account.ts';
import type { Env } from '../env.ts';
import { localCode, sendCode } from './mail.ts';
import { endToken, makeToken } from './tokens.ts';
export { agentOf, tokenHash } from './tokens.ts';

const mounts = (env: Env) => env.MOUNTS.split(',').map((m) => new URL(m.trim()));
/** The address this request came in on, if it is one of ours. A private hostname and localhost can both serve one library. */
export function mountOf(env: Env, request: Request): URL {
  const all = mounts(env), h = request.headers, url = new URL(request.url), host = h.get('x-forwarded-host') ?? h.get('host') ?? url.host;
  return all.find((m) => m.host === host) ?? all[0]!;
}
export const originAllowed = (env: Env, origin: string | null) => !!origin && mounts(env).some((m) => m.origin === origin);

const DAY = 86_400;
/** `broke` hears why a code did not go out. */
export function identity(env: Env, mount: URL, broke?: (e: unknown) => void) {
  const { origin, pathname } = mount; let unsent = false;
  return betterAuth({
    baseURL: origin, basePath: '/api/auth', database: env.DB as never, secret: env.AUTH_SECRET, trustedOrigins: mounts(env).map((m) => m.origin),
    session: { expiresIn: 90 * DAY, updateAge: DAY, freshAge: DAY },
    // Several private apps can share one hostname; the cookie stays with this one.
    advanced: { defaultCookieAttributes: { path: pathname }, ipAddress: { ipAddressHeaders: ['cf-connecting-ip', 'x-forwarded-for'] } },
    // On someone's own machine every request comes from one address, so a limit would only ever stop them.
    rateLimit: { enabled: env.LOCAL !== '1', storage: 'database', customRules: { '/email-otp/send-verification-otp': { window: 60, max: 5 }, '/sign-in/email-otp': { window: 60, max: 10 } } },
    plugins: [
      emailOTP({ otpLength: 6, expiresIn: 600, storeOTP: 'hashed', async sendVerificationOTP({ email, otp, type }) { if (type === 'sign-in') await sendCode(env, email, otp).catch((e) => { console.error('sending a code', e); unsent = true; broke?.(e); }); } }),
      // Production still sends links. One opened after a takeover must work, for someone new too: that it exists proves the address.
      magicLink({ storeToken: 'hashed', expiresIn: 300, async sendMagicLink() { throw new Error('Codes replaced links.'); } }),
      // Kept in the device with the account's name, so it can be offered before an address is typed.
      passkey({ rpID: mount.hostname, rpName: 'Scry', origin, authenticatorSelection: { residentKey: 'required' } }),
      deviceAuthorization({ verificationUri: new URL('connect', mount).href, expiresIn: '15m', interval: '3s' }),
    ],
    hooks: {
      // Signing out ends whatever someone came in with: a person's session, or the token a terminal was given.
      before: createAuthMiddleware(async (c) => { const [, token] = (c.path === '/sign-out' && /^Bearer (\S+)$/i.exec(c.headers?.get('authorization') ?? '')) || []; if (token) await endToken(env.DB, token); }),
      after: createAuthMiddleware(async (c) => {
        if (c.path === '/email-otp/send-verification-otp') {
          // Left alone, Better Auth says "sent" whatever happened, and someone waits for an email that is not coming.
          if (unsent) throw new APIError('SERVICE_UNAVAILABLE', { code: 'EMAIL_FAILED', message: 'The email did not go out.' });
          return env.LOCAL === '1' ? c.json({ success: true, code: localCode(String(c.body.email)) }) : undefined;
        }
        // A terminal or agent that was let in gets a token of its own, listed and revoked under Agents, and never someone's browser session.
        const made = c.path === '/device/token' && c.context.newSession; if (!made) return;
        await c.context.internalAdapter.deleteSession(made.session.token);
        const owner = (await env.DB.prepare('SELECT learner FROM identities WHERE subject=?').bind(made.user.id).first<number>('learner'))!, { scope = '' } = c.context.returned as { scope?: string };
        const { token } = await makeToken(env.DB, owner, clientName(String(c.body.client_id)), scope !== 'read');
        return c.json({ access_token: token, token_type: 'Bearer', scope });
      }),
    },
  });
}

export interface Learner { id: number; email: string; tz: string }

/** The library that belongs to a signed-in person. `joined` hears about someone new, once. Same rules as production: identity follows the account, never a mutable email. */
export async function learnerOf(env: Env, mount: URL, headers: Headers, joined: (id: number) => void): Promise<Learner | null> {
  // Asked this way it never renews: that would push the end back here but not in their browser, whose cookie would still run out.
  // The app renews both together, once a day (GET /api/auth/get-session).
  const session = await identity(env, mount).api.getSession({ headers, query: { disableRefresh: true } });
  if (!session?.user.emailVerified) return null;
  const { id, email } = session.user, db = env.DB;
  const find = () => db.prepare('SELECT u.id, u.email, u.tz FROM identities i JOIN users u ON u.id=i.learner WHERE i.subject=?').bind(id).first<Learner>();
  const known = await find(); if (known) return known;
  const now = Math.floor(Date.now() / 1000), end = now + 7 * DAY, subject = 'better-auth:' + id;
  const allowance = env.LOCAL === '1' ? Number(env.ALLOWANCE_MICROS ?? 25_000_000) : PLAN.trialMicros;
  const [made] = await db.batch([
    db.prepare('INSERT INTO users(email,auth_subject,created_at) VALUES(?,?,?) ON CONFLICT(email) DO NOTHING').bind(email, subject, now),
    db.prepare('INSERT INTO identities(subject,learner) SELECT ?,id FROM users WHERE email=? COLLATE NOCASE ON CONFLICT(subject) DO NOTHING').bind(id, email),
    // Only a brand-new person gets a trial. Someone whose plan lapsed is never given another.
    db.prepare(`INSERT INTO subscriptions(user_id,customer_ref,subscription_ref,status,trial_end,period_start,period_end,allowance_micros) SELECT id,'','trial:'||id,'trialing',?,?,?,? FROM users WHERE auth_subject=? ON CONFLICT(user_id) DO NOTHING`).bind(end, now, end, allowance, subject),
  ]);
  const learner = await find(); if (learner && made!.meta.changes) joined(learner.id); return learner;
}

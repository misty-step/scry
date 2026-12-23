import { betterAuth } from "better-auth";
import { magicLink } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import { z } from "zod";
import type { Bindings } from "./types";

const hasCloudflareMail = (env: Bindings) =>
  typeof env.SEND_EMAIL?.send === "function";
const hasResendMail = (env: Bindings) =>
  !!env.RESEND_API_KEY?.startsWith("re_");
const isHttpsOrigin = (origin?: string) => {
  if (!origin || !URL.canParse(origin)) return false;
  const parsed = new URL(origin);
  return parsed.protocol === "https:" && parsed.origin === origin;
};

// Only an explicitly live deployment (PREVIEW=0) may dispatch mail. A missing
// flag or preview mode never dispatches real sign-in links. Resend fallback
// remains pinned to the production hostname; Cloudflare's bound SEND_EMAIL
// transport accepts any strict HTTPS origin under PREVIEW=0 so isolated
// verification previews can exercise the exact production posture safely.
export function mailReady(env: Bindings) {
  if (env.PREVIEW !== "0" || !z.email().safeParse(env.FROM).success)
    return false;
  if (hasCloudflareMail(env)) return isHttpsOrigin(env.ORIGIN);
  if (hasResendMail(env)) return env.ORIGIN === "https://scry.mistystep.io";
  return false;
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export async function sendLink(env: Bindings, email: string, url: string) {
  const link = new URL(url);
  if (
    !mailReady(env) ||
    !z.email().safeParse(email).success ||
    link.origin !== env.ORIGIN ||
    link.pathname !== "/api/auth/magic-link/verify" ||
    !link.searchParams.get("token")
  )
    throw Error("Email delivery unavailable");
  const from = env.FROM!;
  const subject = "Sign in to Scry";
  const text =
    "Use this link within five minutes to sign in:\n\n" +
    url +
    "\n\nIf you did not ask for this link, ignore it.";
  if (hasCloudflareMail(env)) {
    const safeLink = escapeHtml(url);
    try {
      await env.SEND_EMAIL!.send({
        from: { email: from, name: "Scry" },
        to: email,
        subject,
        text,
        html:
          "<p>Use this link within five minutes to sign in:</p>" +
          `<p><a href="${safeLink}">Sign in to Scry</a></p>` +
          "<p>If you did not ask for this link, ignore it.</p>",
      });
      return;
    } catch {
      throw Error("Email delivery unavailable");
    }
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: "Bearer " + env.RESEND_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "Scry <" + from + ">",
      to: [email],
      subject,
      text,
    }),
  });
  const result = res.ok ? await res.json<{ id?: string }>() : null;
  if (!result?.id) throw Error("Email delivery unavailable");
}

export function identity(env: Bindings, inbox?: (link: string) => void) {
  const baseURL = env.ORIGIN;
  return betterAuth({
    baseURL,
    database: env.DB,
    secret: env.AUTH_SECRET,
    trustedOrigins: [baseURL],
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    rateLimit: { enabled: true, storage: "database" },
    plugins: [
      passkey({
        rpID: new URL(baseURL).hostname,
        rpName: "Scry",
        origin: baseURL,
      }),
      magicLink({
        storeToken: "hashed",
        expiresIn: 300,
        async sendMagicLink({ email, url }) {
          if (inbox && env.PREVIEW === "1") return inbox(url);
          await sendLink(env, email, url);
        },
      }),
    ],
  });
}

// No preview link is ever issued for a user-supplied address.
export async function freshLibrary(env: Bindings, headers: Headers) {
  let link = "";
  const auth = identity(env, (url) => {
    link = url;
  });
  await auth.api.signInMagicLink({
    headers,
    body: {
      email: crypto.randomUUID() + "@preview.invalid",
      callbackURL: "/study",
      errorCallbackURL: "/signin",
    },
  });
  return link;
}

// Attach an imported numeric library only after mailbox verification. Once
// bound, identity is by immutable Better Auth ID, never by a mutable profile.
export async function learner(
  env: Bindings,
  headers: Headers,
  onSignup?: () => void,
) {
  const session = await identity(env).api.getSession({ headers });
  if (!session?.user.emailVerified) return 0;
  const { id, email } = session.user;
  const db = env.DB;
  const existing = await db
    .prepare("SELECT learner FROM identities WHERE subject=?")
    .bind(id)
    .first<number>("learner");
  if (existing) return existing;
  const now = Math.floor(Date.now() / 1000),
    end = now + 7 * 86400;
  const subject = "better-auth:" + id;
  // Only fresh accounts get trial rows. Never synthesize a replacement
  // subscription for a migrated user, even one whose plan has lapsed.
  const [created] = await db.batch([
    db
      .prepare(
        "INSERT INTO users(email,auth_subject,created_at) VALUES(?,?,?) ON CONFLICT(email) DO NOTHING",
      )
      .bind(email, subject, now),
    db
      .prepare(
        "INSERT INTO identities(subject,learner) SELECT ?,id FROM users WHERE email=? AND (auth_subject=? OR ?=1 OR (auth_subject='fixture:claimed:'||id AND email LIKE '%@legacy.invalid')) ON CONFLICT(subject) DO NOTHING",
      )
      .bind(id, email, subject, env.PREVIEW === "1" ? 0 : 1),
    db
      .prepare(
        `INSERT INTO subscriptions(user_id,customer_ref,subscription_ref,status,trial_end,period_start,period_end,allowance_micros)
      SELECT id,'','trial:'||id,'trialing',?,?,?,500000 FROM users WHERE auth_subject=? ON CONFLICT(user_id) DO NOTHING`,
      )
      .bind(end, now, end, subject),
  ]);
  if (created.meta.changes) onSignup?.();
  return (
    (await db
      .prepare("SELECT learner FROM identities WHERE subject=?")
      .bind(id)
      .first<number>("learner")) || 0
  );
}

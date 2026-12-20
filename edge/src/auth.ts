import { betterAuth } from "better-auth";
import { magicLink } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import type { Bindings } from "./types";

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
          if (!env.EMAIL || !env.FROM || /[\r\n]/.test(email))
            throw Error("Email delivery unavailable");
          const raw = [
            "From: Scry <" + env.FROM + ">",
            "To: " + email,
            "Subject: Sign in to Scry",
            "Content-Type: text/plain; charset=UTF-8",
            "",
            "Use this link within five minutes to sign in:",
            url,
            "",
            "If you did not ask for this link, ignore it.",
          ].join("\r\n");
          const { EmailMessage } = await import("cloudflare:email");
          await env.EMAIL.send(new EmailMessage(env.FROM, email, raw));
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
export async function learner(env: Bindings, headers: Headers) {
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
  await db.batch([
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
  return (
    (await db
      .prepare("SELECT learner FROM identities WHERE subject=?")
      .bind(id)
      .first<number>("learner")) || 0
  );
}

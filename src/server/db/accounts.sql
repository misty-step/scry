-- Kept exactly as production has them, so people who already pay keep their account, plan, tokens and devices.
-- Times in these tables are Unix SECONDS (Better Auth: ISO text). Never rename, renumber or re-key a row here.
CREATE TABLE IF NOT EXISTS "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null);
CREATE TABLE IF NOT EXISTS "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);
CREATE TABLE IF NOT EXISTS "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null);
CREATE TABLE IF NOT EXISTS "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);
CREATE TABLE IF NOT EXISTS "passkey" ("id" text not null primary key, "name" text, "publicKey" text not null, "userId" text not null references "user" ("id") on delete cascade, "credentialID" text not null, "counter" integer not null, "deviceType" text not null, "backedUp" integer not null, "transports" text, "createdAt" date, "aaguid" text);
CREATE TABLE IF NOT EXISTS "rateLimit" ("id" text not null primary key, "key" text not null unique, "count" integer not null, "lastRequest" bigint not null);
CREATE INDEX IF NOT EXISTS "session_userId_idx" on "session" ("userId");
CREATE INDEX IF NOT EXISTS "account_userId_idx" on "account" ("userId");
CREATE INDEX IF NOT EXISTS "verification_identifier_idx" on "verification" ("identifier");
CREATE INDEX IF NOT EXISTS "passkey_userId_idx" on "passkey" ("userId");
CREATE INDEX IF NOT EXISTS "passkey_credentialID_idx" on "passkey" ("credentialID");
CREATE TABLE IF NOT EXISTS users (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  email        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  auth_subject TEXT NOT NULL UNIQUE,
  tz           TEXT NOT NULL DEFAULT 'UTC',
  theme        TEXT NOT NULL DEFAULT 'system',
  about        TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
, theme_seq INTEGER NOT NULL DEFAULT 0, theme_tab TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS processed_events (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS subscriptions (
  user_id              INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  customer_ref         TEXT NOT NULL,
  subscription_ref     TEXT NOT NULL UNIQUE,
  payment_ref          TEXT NOT NULL DEFAULT '',
  status               TEXT NOT NULL CHECK (status IN ('trialing','active','past_due','ended')),
  trial_end            INTEGER NOT NULL DEFAULT 0,
  period_start         INTEGER NOT NULL,
  period_end           INTEGER NOT NULL,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  card_brand           TEXT NOT NULL DEFAULT '',
  card_last4           TEXT NOT NULL DEFAULT '',
  card_error           TEXT NOT NULL DEFAULT '',
  allowance_micros     INTEGER NOT NULL,
  period_used_micros   INTEGER NOT NULL DEFAULT 0,
  topup_micros         INTEGER NOT NULL DEFAULT 0,
  past_due_since       INTEGER NOT NULL DEFAULT 0
, period_overage_micros INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS ledger (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at           INTEGER NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('trial','charge','topup')),
  description  TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('paid','failed','none')),
  ref          TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS usage (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at            INTEGER NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('judge','draft','speech')),
  model         TEXT NOT NULL DEFAULT '',
  input_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  seconds       REAL NOT NULL DEFAULT 0,
  cost_micros   INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_tokens (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  can_add    INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_used  INTEGER NOT NULL DEFAULT 0,
  revoked_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reservations(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), amount INTEGER NOT NULL CHECK(amount>0), created_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS topups (
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token         TEXT NOT NULL,
  idem_key      TEXT NOT NULL UNIQUE,
  status        TEXT NOT NULL CHECK (status IN ('pending','succeeded','failed','refund_due')),
  amount_cents  INTEGER NOT NULL,
  credit_micros INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  settled_at    INTEGER NOT NULL DEFAULT 0,
  charge_ref    TEXT NOT NULL DEFAULT '',
  reason        TEXT NOT NULL DEFAULT '', customer_ref TEXT NOT NULL DEFAULT '', payment_ref TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, token)
);
CREATE TABLE IF NOT EXISTS feedback (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	note TEXT NOT NULL,
	path TEXT NOT NULL,
	card_ref TEXT NOT NULL,
	screenshot_png BLOB CHECK(length(screenshot_png) <= 524288),
	created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS push_subscriptions (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	endpoint TEXT NOT NULL UNIQUE,
	p256dh TEXT NOT NULL,
	auth_secret TEXT NOT NULL,
	attempted_at INTEGER NOT NULL DEFAULT 0,
	sent_at INTEGER NOT NULL DEFAULT 0
, test_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS reminder_settings (
	user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
	minute INTEGER NOT NULL CHECK(minute BETWEEN 0 AND 1439),
	timezone TEXT NOT NULL,
	threshold INTEGER NOT NULL CHECK(threshold BETWEEN 1 AND 9999),
	attempted_at INTEGER NOT NULL DEFAULT 0,
	sent_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS identities (subject TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE, learner INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS readwise_connections (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sealed TEXT, -- erased when Readwise rejects the stored token
  revision TEXT NOT NULL,
  cursor TEXT, -- reset for a new token, retain the last successful import time
  synced_at TEXT,
  reader INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, at);
CREATE INDEX IF NOT EXISTS usage_user ON usage(user_id, at);
CREATE INDEX IF NOT EXISTS push_owner ON push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS feedback_owner ON feedback(user_id,id DESC);

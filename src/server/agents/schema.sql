-- An agent connected in the browser instead of with a copied token. Settings lists and revokes it by its row in agent_tokens,
-- whose fingerprint opens nothing. What opens the door is here, runs out within hours and is only good for /mcp.
CREATE TABLE IF NOT EXISTS connection (
  token INTEGER PRIMARY KEY REFERENCES agent_tokens(id) ON DELETE CASCADE,
  client TEXT NOT NULL,
  resource TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS connection_key (
  hash TEXT PRIMARY KEY,
  token INTEGER NOT NULL REFERENCES agent_tokens(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('access','refresh')),
  until INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0                 -- when a refresh token was exchanged: using it again much later means it was copied
);
CREATE INDEX IF NOT EXISTS connection_key_token ON connection_key(token);
CREATE INDEX IF NOT EXISTS connection_key_until ON connection_key(until);

-- Good for one minute and one use. Kept a little longer, so that a second use can be told from a wrong one.
CREATE TABLE IF NOT EXISTS connection_code (
  hash TEXT PRIMARY KEY,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client TEXT NOT NULL,
  name TEXT NOT NULL,
  redirect TEXT NOT NULL,
  challenge TEXT NOT NULL,
  writes INTEGER NOT NULL,
  resource TEXT NOT NULL,
  until INTEGER NOT NULL,
  token INTEGER NOT NULL DEFAULT 0
);

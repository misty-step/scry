-- Older marks have no reliable authorship. Keep them until explicitly reset.
ALTER TABLE idea ADD COLUMN auto_glyph INTEGER NOT NULL DEFAULT 0;

-- Each declaration as it was handed out, so that what someone else changed in the meantime can be told from what was edited in it.
CREATE TABLE IF NOT EXISTS pulled (
  id TEXT PRIMARY KEY,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  scope TEXT NOT NULL DEFAULT '',                -- one topic, or nothing for everything
  text BLOB NOT NULL                             -- gzipped
);
CREATE INDEX IF NOT EXISTS pulled_owner ON pulled(owner, at);

-- Wishes made from a declaration. The same document applied again must not make them again.
CREATE TABLE IF NOT EXISTS wished (
  id TEXT PRIMARY KEY,
  owner INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic TEXT NOT NULL,
  words TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS wished_owner ON wished(owner, at);

-- Additive, applied before the Worker. Never included in library exports.
CREATE TABLE readwise_connections (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sealed TEXT NOT NULL,
  revision TEXT NOT NULL,
  synced_at TEXT
);
CREATE UNIQUE INDEX readwise_highlight ON items(user_id, source->>'external_id')
  WHERE created_by='readwise';
CREATE UNIQUE INDEX readwise_topic ON ideas(user_id, origin)
  WHERE origin GLOB 'readwise:*';

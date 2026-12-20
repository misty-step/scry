-- Additive, applied before the Worker. Never included in library exports.
CREATE TABLE readwise_connections (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sealed TEXT, -- erased when Readwise rejects the stored token
  revision TEXT NOT NULL,
  cursor TEXT, -- reset for a new token, retain the last successful import time
  synced_at TEXT
);
CREATE UNIQUE INDEX readwise_highlight ON items(user_id, source->>'external_id')
  WHERE created_by='readwise';
CREATE UNIQUE INDEX readwise_topic ON ideas(user_id, origin)
  WHERE origin GLOB 'readwise:*';

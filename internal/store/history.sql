-- The caller populates this singleton inside a write transaction and
-- clears it before COMMIT. SQLite admits only one writer at a time.
-- No request metadata is left in committed rows or in a pooled connection.
CREATE TABLE IF NOT EXISTS interaction_context (
  owner INTEGER PRIMARY KEY,
  actor TEXT,
  timing TEXT,
  restoring INTEGER NOT NULL DEFAULT 0
);

-- Point to the one immutable review instead of copying the answer. The
-- previous version of edited content is retained for the owner's export.
CREATE TABLE IF NOT EXISTS interactions (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  kind TEXT NOT NULL,
  idea_id INTEGER,
  item_id INTEGER REFERENCES items(id) ON DELETE CASCADE,
  review_id INTEGER REFERENCES reviews(id) ON DELETE CASCADE,
  session_id INTEGER,
  effect TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER,
  timing TEXT,
  previous_version TEXT,
  backfilled INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS interactions_owner ON interactions(user_id,sequence);
CREATE INDEX IF NOT EXISTS interactions_card ON interactions(item_id,user_id,sequence);
CREATE INDEX IF NOT EXISTS interactions_review ON interactions(review_id);
CREATE INDEX IF NOT EXISTS interactions_idea ON interactions(idea_id,user_id) WHERE item_id IS NULL;
CREATE TRIGGER IF NOT EXISTS history_erase_idea AFTER DELETE ON ideas BEGIN
  -- A card moved elsewhere before the deletion keeps its own history.
  DELETE FROM interactions WHERE user_id=OLD.user_id AND idea_id=OLD.id AND item_id IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS history_immutable BEFORE UPDATE ON interactions BEGIN
  SELECT RAISE(ABORT,'interaction history is append only');
END;

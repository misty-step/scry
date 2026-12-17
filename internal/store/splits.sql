CREATE TABLE IF NOT EXISTS split_settings (
 user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 remaining INTEGER NOT NULL, automatic INTEGER NOT NULL, ceiling INTEGER NOT NULL,
 generation INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS question_splits (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
 original TEXT NOT NULL, revision TEXT NOT NULL, idea INTEGER NOT NULL,
 state TEXT NOT NULL, proposed TEXT NOT NULL DEFAULT '{}',
 source TEXT NOT NULL, actor TEXT NOT NULL DEFAULT '', child INTEGER NOT NULL DEFAULT 0,
 ceiling INTEGER NOT NULL DEFAULT 0, automatic INTEGER NOT NULL DEFAULT 0,
 generation INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, changed INTEGER NOT NULL,
 latest INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS split_history ON question_splits(user_id,id DESC);
CREATE INDEX IF NOT EXISTS split_original ON question_splits(user_id,item_id,id DESC);
CREATE INDEX IF NOT EXISTS split_child ON question_splits(user_id,child) WHERE child<>0;
CREATE INDEX IF NOT EXISTS split_jobs ON question_splits(state,changed,id)
 WHERE state IN ('queued','checking','waiting');
CREATE UNIQUE INDEX IF NOT EXISTS split_open ON question_splits(user_id,item_id)
 WHERE state IN ('queued','checking','waiting','suggested');
-- Disallow a stale preview even after an edit and exact-text round trip.
CREATE TRIGGER IF NOT EXISTS split_edited AFTER UPDATE OF prompt,answer,idea_id,exact,deleted_at ON items
WHEN old.prompt<>new.prompt OR old.answer<>new.answer OR old.idea_id<>new.idea_id
 OR old.exact<>new.exact OR old.deleted_at<>new.deleted_at BEGIN
 UPDATE question_splits SET state='superseded' WHERE user_id=new.user_id AND item_id=new.id
 AND state IN ('queued','checking','waiting','suggested','applied');
 UPDATE question_splits SET state='superseded' WHERE user_id=new.user_id AND child<>0 AND child=new.id AND state='applied';
END;

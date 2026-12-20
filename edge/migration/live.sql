-- Additions to the Go schema in the live Scry revision edc77c7a.
-- Reviewed from internal/store, never taken from snapshot DDL.
ALTER TABLE reminder_settings ADD COLUMN when_due INTEGER NOT NULL DEFAULT 0 CHECK(when_due IN (0,1));
ALTER TABLE ideas ADD COLUMN topic_focus INTEGER NOT NULL DEFAULT 0 CHECK(topic_focus IN (0,1));
CREATE INDEX ideas_topic_focus ON ideas(user_id, id) WHERE deleted_at=0 AND parent_id IS NULL AND topic_focus=1;
CREATE TRIGGER history_topic_focus AFTER UPDATE OF topic_focus ON ideas WHEN NEW.topic_focus<>OLD.topic_focus BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id,effect)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,'learner'),'topic_focus',NEW.id,CASE WHEN NEW.topic_focus THEN 'focused' ELSE 'unfocused' END
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
END;
CREATE TABLE application_checks (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 version TEXT NOT NULL, comparison INTEGER NOT NULL, predict INTEGER NOT NULL,
 started_at INTEGER NOT NULL, prediction TEXT NOT NULL DEFAULT '',
 taught_at INTEGER NOT NULL DEFAULT 0, finished_at INTEGER NOT NULL DEFAULT 0, opened_at INTEGER NOT NULL DEFAULT 0,
 answered_at INTEGER NOT NULL DEFAULT 0, answer TEXT NOT NULL DEFAULT '',
 verdict TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
 assisted INTEGER NOT NULL DEFAULT 0, repeated INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(user_id, version)
);

CREATE TABLE kept_questions (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
 question TEXT NOT NULL, saved_at INTEGER NOT NULL,
 UNIQUE(user_id, review_id, question)
);
CREATE INDEX kept_by_user ON kept_questions(user_id,id);
CREATE TABLE split_settings (
 user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 remaining INTEGER NOT NULL, automatic INTEGER NOT NULL, ceiling INTEGER NOT NULL,
 generation INTEGER NOT NULL
);
CREATE TABLE question_splits (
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
CREATE INDEX split_history ON question_splits(user_id,id DESC);
CREATE INDEX split_original ON question_splits(user_id,item_id,id DESC);
CREATE INDEX split_child ON question_splits(user_id,child) WHERE child<>0;
CREATE INDEX split_jobs ON question_splits(state,changed,id)
 WHERE state IN ('queued','checking','waiting');
CREATE UNIQUE INDEX split_open ON question_splits(user_id,item_id)
 WHERE state IN ('queued','checking','waiting','suggested');
-- Disallow a stale preview even after an edit and exact-text round trip.
CREATE TRIGGER split_edited AFTER UPDATE OF prompt,answer,idea_id,exact,deleted_at ON items
WHEN old.prompt<>new.prompt OR old.answer<>new.answer OR old.idea_id<>new.idea_id
 OR old.exact<>new.exact OR old.deleted_at<>new.deleted_at BEGIN
 UPDATE question_splits SET state='superseded' WHERE user_id=new.user_id AND item_id=new.id
 AND state IN ('queued','checking','waiting','suggested','applied');
 UPDATE question_splits SET state='superseded' WHERE user_id=new.user_id AND child<>0 AND child=new.id AND state='applied';
END;

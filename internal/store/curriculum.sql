-- Proposals are private drafts. Only an explicit, revision-checked
-- decision can change content. Expensive analysis is leased in batches.
CREATE TABLE IF NOT EXISTS study_goals(
 user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 focus TEXT NOT NULL DEFAULT 'balanced', goal TEXT NOT NULL DEFAULT '',
 revision INTEGER NOT NULL DEFAULT 0, remaining INTEGER NOT NULL DEFAULT 0,
 requested INTEGER NOT NULL DEFAULT 0, run INTEGER NOT NULL DEFAULT 0,
 ceiling INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT '',
 next_at INTEGER NOT NULL DEFAULT 0, actor TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS plan_work ON study_goals(next_at) WHERE remaining>0;
-- Seeking fresh material for a named goal must not walk a topic's entire
-- review history. Mature topics should cost an empty index lookup.
CREATE INDEX IF NOT EXISTS items_goal_new ON items(user_id,idea_id,due_at,id)
 WHERE deleted_at=0 AND topology_held=0 AND reps=0;
CREATE TABLE IF NOT EXISTS plan_candidates(
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
 stamp TEXT NOT NULL, source TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL,
 PRIMARY KEY(user_id,stamp)
);
CREATE INDEX IF NOT EXISTS plan_sources ON plan_candidates(user_id,item_id);
CREATE INDEX IF NOT EXISTS plan_created ON plan_candidates(user_id,created DESC);
CREATE TABLE IF NOT EXISTS plan_decisions(
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
 stamp TEXT NOT NULL, state TEXT NOT NULL, payload TEXT NOT NULL,
 actor TEXT NOT NULL, at INTEGER NOT NULL, undo_at INTEGER NOT NULL DEFAULT 0, undo_by TEXT NOT NULL DEFAULT '',
 PRIMARY KEY(user_id,stamp)
);
CREATE INDEX IF NOT EXISTS plan_recent ON plan_decisions(user_id,at DESC);
CREATE INDEX IF NOT EXISTS plan_actions_item ON plan_decisions(item_id);
CREATE UNIQUE INDEX IF NOT EXISTS plan_single ON plan_decisions(user_id) WHERE state='planned';
CREATE TABLE IF NOT EXISTS plan_attempts(
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
 stamp TEXT NOT NULL, at INTEGER NOT NULL, verdict TEXT NOT NULL, reason TEXT NOT NULL,
 reply TEXT NOT NULL, actor TEXT NOT NULL,
 PRIMARY KEY(user_id,stamp)
);
CREATE INDEX IF NOT EXISTS plan_attempt_item ON plan_attempts(item_id);

-- One compact record per item. The historical totals survive wording
-- changes. Only direct evidence on this version can motivate a diagnostic.
CREATE TABLE IF NOT EXISTS plan_scans(
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
 repeated INTEGER NOT NULL DEFAULT 0, events INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
 successes INTEGER NOT NULL DEFAULT 0, latest INTEGER NOT NULL DEFAULT 0,
 reviewed INTEGER NOT NULL DEFAULT 0, analyzed INTEGER NOT NULL DEFAULT -1
);
CREATE INDEX IF NOT EXISTS plan_evidence ON plan_scans(user_id, reviewed DESC,item_id);
CREATE INDEX IF NOT EXISTS plan_coverage ON plan_scans(user_id,events);
CREATE INDEX IF NOT EXISTS plan_repeats ON items(user_id,substr(prompt,1,96),id) WHERE deleted_at=0 AND exact=0;

CREATE INDEX IF NOT EXISTS plan_reviewed ON plan_scans(user_id,events) WHERE events>0;
CREATE INDEX IF NOT EXISTS plan_analyzed ON plan_scans(user_id,analyzed) WHERE analyzed>=0;
CREATE INDEX IF NOT EXISTS plan_strong ON plan_scans(user_id,reviewed DESC,item_id) WHERE successes>=2;
CREATE INDEX IF NOT EXISTS plan_copies ON plan_scans(user_id,item_id) WHERE repeated=1 AND events=0;
-- Mark potential copies on writes. Revalidate the full question and key on
-- read and again on acceptance, including visibility of the original.
CREATE VIEW IF NOT EXISTS plan_duplicate AS
 SELECT t.id,EXISTS(SELECT 1 FROM items j INDEXED BY plan_repeats
 WHERE j.user_id=t.user_id AND j.deleted_at=0 AND j.exact=0
 AND substr(j.prompt,1,96)=substr(t.prompt,1,96) AND j.id<t.id
 AND j.prompt=t.prompt AND j.answer=t.answer) AS repeated FROM items t;
CREATE VIEW IF NOT EXISTS plan_rollup AS
 SELECT t.user_id, t.id item_id,count(r.id) events,
 count(*) FILTER (WHERE r.judge<>'agent' AND r.practice=0 AND r.revealed=0 AND trim(r.answer,char(9,10,11,12,13,32))<>''
  AND r.graded_prompt=t.prompt AND r.graded_expected=t.answer) attempts,
 count(*) FILTER (WHERE r.judge<>'agent' AND r.practice=0 AND r.revealed=0 AND trim(r.answer,char(9,10,11,12,13,32))<>''
  AND r.graded_prompt=t.prompt AND r.graded_expected=t.answer AND r.verdict='right') successes,
 coalesce(max(r.id),0) latest,coalesce(max(r.at),0) reviewed
 FROM items t LEFT JOIN reviews r INDEXED BY reviews_study_history ON r.item_id=t.id AND r.user_id=t.user_id GROUP BY t.id;
INSERT OR IGNORE INTO plan_scans(user_id,item_id,events,attempts,successes,latest,reviewed,repeated)
 SELECT p.*,d.repeated FROM plan_rollup p JOIN plan_duplicate d ON d.id=p.item_id WHERE NOT EXISTS(SELECT 1 FROM plan_scans LIMIT 1);
CREATE TRIGGER IF NOT EXISTS plan_add AFTER INSERT ON items BEGIN
 INSERT INTO plan_scans(user_id,item_id,repeated) SELECT new.user_id,new.id,repeated FROM plan_duplicate WHERE id=new.id;
END;
CREATE TRIGGER IF NOT EXISTS plan_scored AFTER INSERT ON reviews BEGIN
 UPDATE plan_scans SET (events,attempts,successes,latest,reviewed)=
 (SELECT events,attempts,successes,latest,reviewed FROM plan_rollup WHERE item_id=new.item_id),analyzed=-1
 WHERE item_id=new.item_id AND user_id=new.user_id;
 DELETE FROM plan_candidates WHERE user_id=new.user_id AND item_id=new.item_id;
 UPDATE plan_decisions SET state='expired' WHERE user_id=new.user_id AND item_id=new.item_id AND state='planned';
END;
CREATE TRIGGER IF NOT EXISTS plan_revised AFTER UPDATE OF prompt,answer,idea_id,exact,deleted_at ON items
WHEN old.prompt<>new.prompt OR old.answer<>new.answer OR old.idea_id<>new.idea_id OR old.exact<>new.exact OR old.deleted_at<>new.deleted_at BEGIN
 UPDATE plan_scans SET (events,attempts,successes,latest,reviewed)=
 (SELECT events,attempts,successes,latest,reviewed FROM plan_rollup WHERE item_id=new.id),analyzed=-1 WHERE item_id=new.id;
 UPDATE plan_scans SET repeated=(SELECT repeated FROM plan_duplicate WHERE id=plan_scans.item_id)
 WHERE item_id=new.id OR item_id IN (SELECT id FROM items INDEXED BY plan_repeats
 WHERE user_id=new.user_id AND deleted_at=0 AND exact=0 AND substr(prompt,1,96)=substr(new.prompt,1,96) AND id>new.id AND prompt=new.prompt AND answer=new.answer);
 DELETE FROM plan_candidates WHERE user_id=new.user_id AND item_id=new.id;
 UPDATE plan_decisions SET state='expired' WHERE user_id=new.user_id AND item_id=new.id AND state='planned';
END;
CREATE TRIGGER IF NOT EXISTS plan_answered AFTER INSERT ON plan_attempts BEGIN
 UPDATE plan_scans SET analyzed=-1 WHERE item_id=new.item_id AND user_id=new.user_id;
END;

-- One recent direct attempt per explicitly linked foundation, even for
-- concepts with a very large unreviewed backlog.
CREATE INDEX IF NOT EXISTS foundation_recent ON items(user_id,idea_id,direct_reviewed_at DESC,id DESC)
 WHERE deleted_at=0 AND reps>0;

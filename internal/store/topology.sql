CREATE TABLE variant_groups (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE
);
ALTER TABLE items ADD COLUMN variant_group_id INTEGER REFERENCES variant_groups(id) ON DELETE SET NULL;
ALTER TABLE items ADD COLUMN direct_stability REAL NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN direct_reviewed_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reviews ADD COLUMN revealed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN direct_retention REAL NOT NULL DEFAULT 0.9 CHECK(direct_retention>0 AND direct_retention<1);
ALTER TABLE items ADD COLUMN direct_due_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN direct_verdict TEXT NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN topology_held INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN verification_deadline INTEGER NOT NULL DEFAULT 0;

CREATE INDEX variant_members ON items(user_id, variant_group_id, id) WHERE variant_group_id IS NOT NULL;
CREATE INDEX proven_variants ON items(user_id, variant_group_id, id)
 WHERE variant_group_id IS NOT NULL AND direct_verdict='right' AND topology_held=0 AND deleted_at=0;
CREATE INDEX proven_foundations ON items(user_id, idea_id, direct_due_at, id)
 WHERE direct_verdict='right' AND topology_held=0 AND deleted_at=0;
CREATE INDEX verify_variant ON items(user_id, variant_group_id, verification_deadline, id)
 WHERE verification_deadline>0 AND topology_held=0 AND deleted_at=0;

CREATE TABLE concept_edges (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_concept_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
  to_concept_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
  relation TEXT NOT NULL CHECK(relation IN ('prerequisite','related_sibling')),
  confidence REAL NOT NULL CHECK(confidence BETWEEN 0 AND 1),
  live INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(user_id,relation,from_concept_id,to_concept_id),
  CHECK(from_concept_id<>to_concept_id),
  CHECK(relation<>'related_sibling' OR from_concept_id<to_concept_id)
);
CREATE INDEX incoming_prerequisites ON concept_edges(user_id,to_concept_id,confidence DESC,from_concept_id)
 WHERE relation='prerequisite' AND live=1;
CREATE INDEX edges_to ON concept_edges(to_concept_id);
CREATE INDEX edges_from ON concept_edges(from_concept_id);
CREATE TRIGGER topology_live_edges AFTER UPDATE OF deleted_at ON ideas BEGIN
 UPDATE concept_edges SET live=(
   SELECT a.deleted_at=0 AND b.deleted_at=0 FROM ideas a, ideas b
   WHERE a.id=from_concept_id AND b.id=to_concept_id
 ) WHERE from_concept_id=NEW.id OR to_concept_id=NEW.id;
END;

CREATE TABLE direct_transitions (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 review_id INTEGER PRIMARY KEY REFERENCES reviews(id) ON DELETE CASCADE,
 stability REAL NOT NULL, difficulty REAL NOT NULL, reps INTEGER NOT NULL, lapses INTEGER NOT NULL,
 reviewed_at INTEGER NOT NULL, due_at INTEGER NOT NULL, retention REAL NOT NULL, buried_group INTEGER
);
CREATE TABLE implicit_credits (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 source_review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
 target_item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
 applied_delta REAL NOT NULL CHECK(applied_delta>=0), stability REAL NOT NULL,
 due_at INTEGER NOT NULL, source_at INTEGER NOT NULL, verification_deadline INTEGER NOT NULL,
 PRIMARY KEY(user_id,source_review_id,target_item_id)
);
CREATE TABLE session_variant_burials (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 session_id INTEGER NOT NULL REFERENCES study_sessions(id) ON DELETE CASCADE,
 variant_group_id INTEGER NOT NULL REFERENCES variant_groups(id) ON DELETE CASCADE,
 PRIMARY KEY(user_id,session_id,variant_group_id)
);
CREATE TRIGGER topology_move_card AFTER UPDATE OF idea_id ON items
 WHEN NEW.variant_group_id IS NOT NULL AND NEW.idea_id<>(SELECT idea_id FROM variant_groups WHERE id=NEW.variant_group_id)
 BEGIN UPDATE items SET variant_group_id=NULL WHERE id=NEW.id; END;
CREATE TABLE review_commits (
 sequence INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 review_id INTEGER NOT NULL UNIQUE REFERENCES reviews(id) ON DELETE CASCADE,
 agent INTEGER NOT NULL DEFAULT 0, presentation_day TEXT NOT NULL DEFAULT '', presentation_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX learner_review_order ON review_commits(user_id,sequence);

-- Preserve the existing lateral-link API and its references in older exports.
INSERT INTO concept_edges(user_id,from_concept_id,to_concept_id,relation,confidence,live)
 SELECT l.user_id,a.id,b.id,'related_sibling',1,a.deleted_at=0 AND b.deleted_at=0
 FROM idea_links l JOIN ideas a ON a.id=l.a_id JOIN ideas b ON b.id=l.b_id;
CREATE TRIGGER topology_link AFTER INSERT ON idea_links BEGIN
 INSERT OR IGNORE INTO concept_edges(user_id,from_concept_id,to_concept_id,relation,confidence,live)
 SELECT NEW.user_id,a.id,b.id,'related_sibling',1,a.deleted_at=0 AND b.deleted_at=0
 FROM ideas a,ideas b WHERE a.id=NEW.a_id AND b.id=NEW.b_id;
END;
CREATE TRIGGER topology_unlink AFTER DELETE ON idea_links BEGIN
 DELETE FROM concept_edges WHERE user_id=OLD.user_id AND relation='related_sibling'
 AND from_concept_id=OLD.a_id AND to_concept_id=OLD.b_id;
END;
CREATE TRIGGER expire_variant_burials AFTER UPDATE OF ended_at ON study_sessions
 WHEN NEW.ended_at > 0 BEGIN
 DELETE FROM session_variant_burials WHERE user_id=NEW.user_id AND session_id=NEW.id;
END;

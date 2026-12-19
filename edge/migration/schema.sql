-- Generated with go run generate.go > schema.sql. No legacy sign-in state.
CREATE TABLE health (id INTEGER PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE users (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  email        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  auth_subject TEXT NOT NULL UNIQUE,
  tz           TEXT NOT NULL DEFAULT 'UTC',
  theme        TEXT NOT NULL DEFAULT 'system',
  about        TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
, theme_seq INTEGER NOT NULL DEFAULT 0, theme_tab TEXT NOT NULL DEFAULT '');
CREATE TABLE processed_events (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE subscriptions (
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
CREATE TABLE ledger (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at           INTEGER NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('trial','charge','topup')),
  description  TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('paid','failed','none')),
  ref          TEXT NOT NULL UNIQUE
);
CREATE INDEX ledger_user ON ledger(user_id, at);
CREATE TABLE usage (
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
CREATE INDEX usage_user ON usage(user_id, at);
CREATE TABLE ideas (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id  INTEGER REFERENCES ideas(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  summary    TEXT NOT NULL DEFAULT '',
  origin     TEXT NOT NULL DEFAULT '',
  position   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER NOT NULL DEFAULT 0
, pinned INTEGER NOT NULL DEFAULT 0 CHECK(pinned IN (0,1)));
CREATE INDEX ideas_user ON ideas(user_id, parent_id, position);
CREATE TABLE idea_links (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  a_id    INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
  b_id    INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
  PRIMARY KEY (a_id, b_id),
  CHECK (a_id < b_id)
);
CREATE INDEX idea_links_b ON idea_links(b_id);
CREATE TABLE items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idea_id     INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
  prompt      TEXT NOT NULL,
  answer      TEXT NOT NULL,
  exact       INTEGER NOT NULL DEFAULT 0,
  text_title  TEXT NOT NULL DEFAULT '',
  line_no     INTEGER NOT NULL DEFAULT 0,
  source      TEXT NOT NULL DEFAULT '',
  created_by  TEXT NOT NULL DEFAULT 'learner',
  created_at  INTEGER NOT NULL,
  due_at      INTEGER NOT NULL,
  stability   REAL NOT NULL DEFAULT 0,
  difficulty  REAL NOT NULL DEFAULT 0,
  reps        INTEGER NOT NULL DEFAULT 0,
  lapses      INTEGER NOT NULL DEFAULT 0,
  last_review INTEGER NOT NULL DEFAULT 0,
  deleted_at  INTEGER NOT NULL DEFAULT 0
, snoozed_until INTEGER NOT NULL DEFAULT 0, source_material_id INTEGER REFERENCES learning_resources(id) ON DELETE SET NULL, variant_group_id INTEGER REFERENCES variant_groups(id) ON DELETE SET NULL, direct_stability REAL NOT NULL DEFAULT 0, direct_reviewed_at INTEGER NOT NULL DEFAULT 0, direct_retention REAL NOT NULL DEFAULT 0.9 CHECK(direct_retention>0 AND direct_retention<1), direct_due_at INTEGER NOT NULL DEFAULT 0, direct_verdict TEXT NOT NULL DEFAULT '', topology_held INTEGER NOT NULL DEFAULT 0, verification_deadline INTEGER NOT NULL DEFAULT 0);
CREATE INDEX items_due ON items(user_id, deleted_at, due_at);
CREATE INDEX items_idea ON items(idea_id);
CREATE TABLE study_sessions (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at        INTEGER NOT NULL,
  ended_at          INTEGER NOT NULL DEFAULT 0,
  pending_review_id INTEGER NOT NULL DEFAULT 0,
  retry_item_id     INTEGER NOT NULL DEFAULT 0
, scope_idea_id INTEGER NOT NULL DEFAULT 0, study_mode INTEGER NOT NULL DEFAULT 0, studio_parent_id INTEGER NOT NULL DEFAULT 0);
CREATE INDEX study_sessions_user ON study_sessions(user_id, ended_at);
CREATE TABLE session_items (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id INTEGER NOT NULL REFERENCES study_sessions(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  item_id    INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  review_id  INTEGER NOT NULL DEFAULT 0, help_draft TEXT, answer_draft TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (session_id, position)
);
CREATE TABLE reviews (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id    INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  session_id INTEGER NOT NULL DEFAULT 0,
  at         INTEGER NOT NULL,
  answer     TEXT NOT NULL,
  verdict    TEXT NOT NULL CHECK (verdict IN ('right','close','missed')),
  reason     TEXT NOT NULL,
  detail     TEXT NOT NULL DEFAULT '{}',
  via        TEXT NOT NULL DEFAULT 'typed',
  judge      TEXT NOT NULL DEFAULT '',
  practice   INTEGER NOT NULL DEFAULT 0
, introduction INTEGER NOT NULL DEFAULT -1, graded_prompt TEXT NOT NULL DEFAULT '', graded_expected TEXT NOT NULL DEFAULT '', duration_ms INTEGER, notes TEXT NOT NULL DEFAULT '', revealed INTEGER NOT NULL DEFAULT 0);
CREATE INDEX reviews_user ON reviews(user_id, at);
CREATE INDEX reviews_item ON reviews(item_id);
CREATE TABLE drafts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  query      TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT '',
  title      TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL CHECK (status IN ('drafting','ready','empty','failed','allowance')),
  note       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE suggestions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  draft_id     INTEGER NOT NULL DEFAULT 0,
  agent        TEXT NOT NULL DEFAULT '',
  source       TEXT NOT NULL DEFAULT '',
  parent_title TEXT NOT NULL DEFAULT '',
  idea_title   TEXT NOT NULL,
  idea_summary TEXT NOT NULL DEFAULT '',
  links        TEXT NOT NULL DEFAULT '[]',
  prompt       TEXT NOT NULL,
  answer       TEXT NOT NULL,
  exact        INTEGER NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','dismissed')),
  created_at   INTEGER NOT NULL,
  decided_at   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX suggestions_user ON suggestions(user_id, draft_id, status);
CREATE TABLE agent_tokens (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  can_add    INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_used  INTEGER NOT NULL DEFAULT 0,
  revoked_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE reservations(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), amount INTEGER NOT NULL CHECK(amount>0), created_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE speech_months(
  month_utc INTEGER PRIMARY KEY, used_ns INTEGER NOT NULL CHECK(used_ns>=0));
CREATE TABLE topups (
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
CREATE TABLE subscription_attempts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idem_key         TEXT NOT NULL UNIQUE,
  status           TEXT NOT NULL CHECK (status IN ('pending','succeeded','failed')),
  email            TEXT NOT NULL,
  payment_token    TEXT NOT NULL,
  trial_end        INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL,
  settled_at       INTEGER NOT NULL DEFAULT 0,
  subscription_ref TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX subscription_attempts_pending
  ON subscription_attempts(user_id) WHERE status = 'pending';
CREATE TABLE item_bridges (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  bridge_item_id INTEGER NOT NULL UNIQUE REFERENCES items(id) ON DELETE CASCADE,
  accept_key     TEXT NOT NULL,
  position       INTEGER NOT NULL,
  created_at     INTEGER NOT NULL,
  ended_at       INTEGER NOT NULL DEFAULT 0,
  end_reason     TEXT NOT NULL DEFAULT '' CHECK (end_reason IN ('', 'mastered', 'released', 'removed')),
  UNIQUE (user_id, accept_key, position)
);
CREATE INDEX item_bridges_parent ON item_bridges(user_id, parent_item_id, ended_at);
CREATE INDEX item_bridges_active ON item_bridges(user_id, created_at, id) WHERE ended_at = 0;
CREATE TABLE first_presentations (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id    INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  day        TEXT NOT NULL,
  session_id INTEGER NOT NULL DEFAULT 0,
  at         INTEGER NOT NULL,
  shown      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, item_id)
);
CREATE TABLE review_explanations (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
	body TEXT NOT NULL, prompt_version INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (user_id, review_id)
);
CREATE TABLE studio_cache (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
	kind TEXT NOT NULL,
	fingerprint TEXT NOT NULL,
	body TEXT NOT NULL,
	expires_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, idea_id, kind)
);
CREATE TABLE tutor_cache (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	concept_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
	content_hash TEXT NOT NULL,
	body TEXT NOT NULL,
	expires_at INTEGER NOT NULL,
	PRIMARY KEY (concept_id, content_hash)
);
CREATE TABLE learn_runs (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
	level INTEGER NOT NULL DEFAULT 0 CHECK (level BETWEEN 0 AND 5),
	body TEXT NOT NULL DEFAULT '{}',
	learned_at INTEGER NOT NULL DEFAULT 0,
	updated_at INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (user_id, item_id)
);
CREATE TABLE paused_topics (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
	paused_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, idea_id)
);
CREATE TABLE feedback (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	note TEXT NOT NULL,
	path TEXT NOT NULL,
	card_ref TEXT NOT NULL,
	screenshot_png BLOB CHECK(length(screenshot_png) <= 524288),
	created_at INTEGER NOT NULL
);
CREATE INDEX feedback_owner ON feedback(user_id,id DESC);
CREATE TABLE feedback_events (
	id TEXT PRIMARY KEY,
	feedback_id INTEGER NOT NULL,
	type TEXT NOT NULL,
	body BLOB NOT NULL,
	status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','delivered','failed')),
	attempts INTEGER NOT NULL DEFAULT 0,
	next_attempt_at INTEGER NOT NULL,
	last_error TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL,
	delivered_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX feedback_events_due ON feedback_events(status, next_attempt_at);
CREATE INDEX feedback_events_feedback ON feedback_events(feedback_id);
CREATE TABLE push_subscriptions (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	endpoint TEXT NOT NULL UNIQUE,
	p256dh TEXT NOT NULL,
	auth_secret TEXT NOT NULL,
	attempted_at INTEGER NOT NULL DEFAULT 0,
	sent_at INTEGER NOT NULL DEFAULT 0
, test_at INTEGER NOT NULL DEFAULT 0);
CREATE INDEX push_owner ON push_subscriptions(user_id);
CREATE TABLE reminder_settings (
	user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
	minute INTEGER NOT NULL CHECK(minute BETWEEN 0 AND 1439),
	timezone TEXT NOT NULL,
	threshold INTEGER NOT NULL CHECK(threshold BETWEEN 1 AND 9999),
	attempted_at INTEGER NOT NULL DEFAULT 0,
	sent_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE learning_resources (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id    INTEGER REFERENCES items(id) ON DELETE CASCADE,
  idea_id    INTEGER REFERENCES ideas(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('explainer','article','video','diagram','link')),
  title      TEXT NOT NULL,
  url        TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  CHECK ((item_id IS NULL) != (idea_id IS NULL)),
  CHECK (url != '' OR body != '')
);
CREATE INDEX learning_resources_item ON learning_resources(user_id, item_id);
CREATE UNIQUE INDEX learning_resources_idea_once ON learning_resources(user_id, idea_id, kind, title, url, body) WHERE idea_id IS NOT NULL;
CREATE TABLE item_tags (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  tag     TEXT NOT NULL,
  PRIMARY KEY (item_id, tag)
);
CREATE INDEX item_tags_tag ON item_tags(user_id, tag);
CREATE TABLE idea_pending_links (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
  title   TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (idea_id, title)
);
CREATE INDEX idea_pending_links_title ON idea_pending_links(user_id, title);
CREATE TABLE visual_image_jobs (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	request_hash TEXT NOT NULL,
	estimated_cost_cents INTEGER NOT NULL CHECK(estimated_cost_cents >= 0),
	settled_cost_micros INTEGER CHECK(settled_cost_micros >= 0),
	data BLOB,
	dispatched INTEGER NOT NULL DEFAULT 0 CHECK(dispatched IN (0, 1)),
	created_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, request_hash)
);
CREATE TABLE card_visual_aids (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	card_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
	role TEXT NOT NULL CHECK(role IN ('supplemental', 'quiz_front', 'quiz_reveal')),
	request_hash TEXT NOT NULL,
	model TEXT NOT NULL DEFAULT 'google/gemini-nano-banana-3',
	prompt TEXT NOT NULL,
	alt_text TEXT NOT NULL,
	content_type TEXT NOT NULL DEFAULT 'image/png' CHECK(content_type = 'image/png'),
	data TEXT GENERATED ALWAYS AS (request_hash) VIRTUAL,
	estimated_cost_cents INTEGER NOT NULL CHECK(estimated_cost_cents >= 0),
	created_at INTEGER NOT NULL,
	active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
	FOREIGN KEY (user_id, request_hash) REFERENCES visual_image_jobs(user_id, request_hash),
	UNIQUE (user_id, card_id, role, request_hash, alt_text)
);
CREATE UNIQUE INDEX card_visual_aids_active
	ON card_visual_aids(user_id, card_id, role) WHERE active = 1;
CREATE TABLE idea_diagrams (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
	body TEXT NOT NULL,
	updated_at INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (user_id, idea_id)
);
CREATE INDEX items_source_material ON items(source_material_id) WHERE source_material_id IS NOT NULL;
CREATE INDEX topups_pending ON topups(status, created_at);
CREATE TABLE agent_review_receipts (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	retry_key TEXT NOT NULL,
	review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
	fingerprint TEXT NOT NULL,
	schedule TEXT NOT NULL,
	PRIMARY KEY (user_id, retry_key)
);
CREATE INDEX agent_review_receipts_review ON agent_review_receipts(review_id);
CREATE INDEX first_presentations_shown_item ON first_presentations(user_id, item_id) WHERE shown = 1;
CREATE INDEX ideas_study_recent ON ideas(user_id, id DESC) WHERE deleted_at = 0;
CREATE INDEX ideas_study_pinned ON ideas(user_id, id) WHERE deleted_at = 0 AND pinned = 1;
CREATE INDEX ideas_study_title ON ideas(user_id, title COLLATE NOCASE) WHERE deleted_at = 0;
CREATE INDEX reviews_scored_item ON reviews(item_id, at DESC, id DESC) WHERE practice = 0;
CREATE INDEX reviews_study_latest ON reviews(item_id, user_id, at DESC, id DESC, verdict) WHERE practice = 0;
CREATE INDEX reviews_study_history ON reviews(item_id, user_id, at DESC, id DESC);
CREATE INDEX reviews_study_session ON reviews(user_id, session_id) WHERE session_id <> 0;
CREATE INDEX session_items_study_pending ON session_items(user_id, item_id, session_id) WHERE review_id = 0;
CREATE INDEX items_study_review_due ON items(user_id, due_at, id, idea_id) WHERE deleted_at = 0 AND reps != 0;
CREATE INDEX items_study_new_id ON items(user_id, id, due_at, idea_id) WHERE deleted_at = 0 AND reps = 0;
CREATE INDEX items_study_new_created ON items(user_id, created_at, id, due_at, idea_id) WHERE deleted_at = 0 AND reps = 0;
CREATE INDEX topups_charge ON topups(charge_ref);
CREATE TABLE variant_groups (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE
);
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
 due_at INTEGER NOT NULL, source_at INTEGER NOT NULL, verification_deadline INTEGER NOT NULL, concept_id INTEGER NOT NULL DEFAULT 0, concept_title TEXT NOT NULL DEFAULT '', relation TEXT NOT NULL DEFAULT '',
 PRIMARY KEY(user_id,source_review_id,target_item_id)
);
CREATE TABLE session_variant_burials (
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 session_id INTEGER NOT NULL REFERENCES study_sessions(id) ON DELETE CASCADE,
 variant_group_id INTEGER NOT NULL REFERENCES variant_groups(id) ON DELETE CASCADE,
 PRIMARY KEY(user_id,session_id,variant_group_id)
);
CREATE TABLE review_commits (
 sequence INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 review_id INTEGER NOT NULL UNIQUE REFERENCES reviews(id) ON DELETE CASCADE,
 agent INTEGER NOT NULL DEFAULT 0, presentation_day TEXT NOT NULL DEFAULT '', presentation_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX learner_review_order ON review_commits(user_id,sequence);
CREATE TABLE concept_counts (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    idea_id INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
    cards INTEGER NOT NULL, levels INTEGER NOT NULL, mastered INTEGER NOT NULL,
    PRIMARY KEY(user_id,idea_id)
) WITHOUT ROWID;
CREATE VIEW concept_standing AS
    SELECT c.*,CASE WHEN levels=0 THEN 1 WHEN mastered=cards THEN 3 ELSE 2 END AS state
    FROM concept_counts c JOIN ideas i ON i.id=c.idea_id AND i.user_id=c.user_id
    WHERE c.cards>0 AND i.deleted_at=0;
CREATE INDEX items_concept_ready ON items(user_id,idea_id,due_at,reps)
    WHERE deleted_at=0 AND topology_held=0;
CREATE VIEW concept_levels AS
    SELECT id,user_id,idea_id,reps,
        CASE WHEN t.reps=0 THEN coalesce(
          (SELECT min(3,max(level,learned_at<>0)) FROM learn_runs
             WHERE user_id=t.user_id AND item_id=t.id),0)
        WHEN CASE WHEN t.verification_deadline>0 THEN t.direct_stability ELSE t.stability END<2 THEN 1
        WHEN CASE WHEN t.verification_deadline>0 THEN t.direct_stability ELSE t.stability END<7 THEN 2
        WHEN COALESCE((SELECT r.verdict FROM reviews r INDEXED BY reviews_study_latest
	WHERE r.item_id=t.id AND r.user_id=t.user_id AND r.practice=0 AND r.verdict IN ('right','close','missed')
	ORDER BY r.at DESC,r.id DESC LIMIT 1),'')='missed' THEN 2
        WHEN CASE WHEN t.verification_deadline>0 THEN t.direct_stability ELSE t.stability END<21 THEN 3 WHEN CASE WHEN t.verification_deadline>0 THEN t.direct_stability ELSE t.stability END<60 THEN 4 ELSE 5 END AS level
    FROM items t WHERE t.deleted_at=0;
CREATE TABLE study_goals(
 user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 focus TEXT NOT NULL DEFAULT 'balanced', goal TEXT NOT NULL DEFAULT '',
 revision INTEGER NOT NULL DEFAULT 0, remaining INTEGER NOT NULL DEFAULT 0,
 requested INTEGER NOT NULL DEFAULT 0, run INTEGER NOT NULL DEFAULT 0,
 ceiling INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT '',
 next_at INTEGER NOT NULL DEFAULT 0, actor TEXT NOT NULL DEFAULT ''
);
CREATE INDEX plan_work ON study_goals(next_at) WHERE remaining>0;
CREATE INDEX items_goal_new ON items(user_id,idea_id,due_at,id)
 WHERE deleted_at=0 AND topology_held=0 AND reps=0;
CREATE TABLE plan_candidates(
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
 stamp TEXT NOT NULL, source TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL,
 PRIMARY KEY(user_id,stamp)
);
CREATE INDEX plan_sources ON plan_candidates(user_id,item_id);
CREATE INDEX plan_created ON plan_candidates(user_id,created DESC);
CREATE TABLE plan_decisions(
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
 stamp TEXT NOT NULL, state TEXT NOT NULL, payload TEXT NOT NULL,
 actor TEXT NOT NULL, at INTEGER NOT NULL, undo_at INTEGER NOT NULL DEFAULT 0, undo_by TEXT NOT NULL DEFAULT '',
 PRIMARY KEY(user_id,stamp)
);
CREATE INDEX plan_recent ON plan_decisions(user_id,at DESC);
CREATE INDEX plan_actions_item ON plan_decisions(item_id);
CREATE UNIQUE INDEX plan_single ON plan_decisions(user_id) WHERE state='planned';
CREATE TABLE plan_attempts(
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
 stamp TEXT NOT NULL, at INTEGER NOT NULL, verdict TEXT NOT NULL, reason TEXT NOT NULL,
 reply TEXT NOT NULL, actor TEXT NOT NULL,
 PRIMARY KEY(user_id,stamp)
);
CREATE INDEX plan_attempt_item ON plan_attempts(item_id);
CREATE TABLE plan_scans(
 user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
 repeated INTEGER NOT NULL DEFAULT 0, events INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
 successes INTEGER NOT NULL DEFAULT 0, latest INTEGER NOT NULL DEFAULT 0,
 reviewed INTEGER NOT NULL DEFAULT 0, analyzed INTEGER NOT NULL DEFAULT -1
);
CREATE INDEX plan_evidence ON plan_scans(user_id, reviewed DESC,item_id);
CREATE INDEX plan_coverage ON plan_scans(user_id,events);
CREATE INDEX plan_repeats ON items(user_id,substr(prompt,1,96),id) WHERE deleted_at=0 AND exact=0;
CREATE INDEX plan_reviewed ON plan_scans(user_id,events) WHERE events>0;
CREATE INDEX plan_analyzed ON plan_scans(user_id,analyzed) WHERE analyzed>=0;
CREATE INDEX plan_strong ON plan_scans(user_id,reviewed DESC,item_id) WHERE successes>=2;
CREATE INDEX plan_copies ON plan_scans(user_id,item_id) WHERE repeated=1 AND events=0;
CREATE VIEW plan_duplicate AS
 SELECT t.id,EXISTS(SELECT 1 FROM items j INDEXED BY plan_repeats
 WHERE j.user_id=t.user_id AND j.deleted_at=0 AND j.exact=0
 AND substr(j.prompt,1,96)=substr(t.prompt,1,96) AND j.id<t.id
 AND j.prompt=t.prompt AND j.answer=t.answer) AS repeated FROM items t;
CREATE VIEW plan_rollup AS
 SELECT t.user_id, t.id item_id,count(r.id) events,
 count(*) FILTER (WHERE r.judge<>'agent' AND r.practice=0 AND r.revealed=0 AND trim(r.answer,char(9,10,11,12,13,32))<>''
  AND r.graded_prompt=t.prompt AND r.graded_expected=t.answer) attempts,
 count(*) FILTER (WHERE r.judge<>'agent' AND r.practice=0 AND r.revealed=0 AND trim(r.answer,char(9,10,11,12,13,32))<>''
  AND r.graded_prompt=t.prompt AND r.graded_expected=t.answer AND r.verdict='right') successes,
 coalesce(max(r.id),0) latest,coalesce(max(r.at),0) reviewed
 FROM items t LEFT JOIN reviews r INDEXED BY reviews_study_history ON r.item_id=t.id AND r.user_id=t.user_id GROUP BY t.id;
CREATE INDEX foundation_recent ON items(user_id,idea_id,direct_reviewed_at DESC,id DESC)
 WHERE deleted_at=0 AND reps>0;
CREATE TABLE interaction_context (
  owner INTEGER PRIMARY KEY,
  actor TEXT,
  timing TEXT,
  restoring INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE interactions (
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
, attempt TEXT);
CREATE INDEX interactions_owner ON interactions(user_id,sequence);
CREATE INDEX interactions_card ON interactions(item_id,user_id,sequence);
CREATE INDEX interactions_review ON interactions(review_id);
CREATE INDEX interactions_idea ON interactions(idea_id,user_id) WHERE item_id IS NULL;
CREATE TRIGGER discard_help_drafts AFTER UPDATE OF ended_at ON study_sessions
		 WHEN NEW.ended_at > 0 AND OLD.ended_at <= 0 BEGIN
		  UPDATE session_items SET help_draft=NULL WHERE session_id=NEW.id AND user_id=NEW.user_id AND help_draft IS NOT NULL;
		 END;
CREATE TRIGGER discard_answer_drafts AFTER UPDATE OF ended_at ON study_sessions
		 WHEN NEW.ended_at > 0 AND OLD.ended_at <= 0 BEGIN
		  UPDATE session_items SET answer_draft='' WHERE session_id=NEW.id AND user_id=NEW.user_id AND answer_draft<>'';
		 END;
CREATE TRIGGER topology_live_edges AFTER UPDATE OF deleted_at ON ideas BEGIN
 UPDATE concept_edges SET live=(
   SELECT a.deleted_at=0 AND b.deleted_at=0 FROM ideas a, ideas b
   WHERE a.id=from_concept_id AND b.id=to_concept_id
 ) WHERE from_concept_id=NEW.id OR to_concept_id=NEW.id;
END;
CREATE TRIGGER topology_move_card AFTER UPDATE OF idea_id ON items
 WHEN NEW.variant_group_id IS NOT NULL AND NEW.idea_id<>(SELECT idea_id FROM variant_groups WHERE id=NEW.variant_group_id)
 BEGIN UPDATE items SET variant_group_id=NULL WHERE id=NEW.id; END;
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
CREATE TRIGGER topology_hold_add AFTER INSERT ON item_bridges BEGIN UPDATE items SET topology_held=EXISTS(SELECT 1 FROM items t WHERE t.id=items.id AND NOT NOT EXISTS (SELECT 1 FROM item_bridges hb
	JOIN items hbi ON hbi.id = hb.bridge_item_id AND hbi.user_id = hb.user_id
	JOIN ideas hbd ON hbd.id = hbi.idea_id AND hbd.user_id = hbi.user_id
	WHERE hb.user_id = t.user_id AND hb.parent_item_id = t.id AND hb.ended_at = 0
	  AND hbi.deleted_at = 0 AND hbd.deleted_at = 0)) WHERE id IN (NEW.parent_item_id); END;
CREATE TRIGGER topology_hold_end AFTER UPDATE OF ended_at ON item_bridges BEGIN UPDATE items SET topology_held=EXISTS(SELECT 1 FROM items t WHERE t.id=items.id AND NOT NOT EXISTS (SELECT 1 FROM item_bridges hb
	JOIN items hbi ON hbi.id = hb.bridge_item_id AND hbi.user_id = hb.user_id
	JOIN ideas hbd ON hbd.id = hbi.idea_id AND hbd.user_id = hbi.user_id
	WHERE hb.user_id = t.user_id AND hb.parent_item_id = t.id AND hb.ended_at = 0
	  AND hbi.deleted_at = 0 AND hbd.deleted_at = 0)) WHERE id IN (NEW.parent_item_id); END;
CREATE TRIGGER topology_hold_remove AFTER DELETE ON item_bridges BEGIN UPDATE items SET topology_held=EXISTS(SELECT 1 FROM items t WHERE t.id=items.id AND NOT NOT EXISTS (SELECT 1 FROM item_bridges hb
	JOIN items hbi ON hbi.id = hb.bridge_item_id AND hbi.user_id = hb.user_id
	JOIN ideas hbd ON hbd.id = hbi.idea_id AND hbd.user_id = hbi.user_id
	WHERE hb.user_id = t.user_id AND hb.parent_item_id = t.id AND hb.ended_at = 0
	  AND hbi.deleted_at = 0 AND hbd.deleted_at = 0)) WHERE id IN (OLD.parent_item_id); END;
CREATE TRIGGER topology_hold_card AFTER UPDATE OF deleted_at,idea_id ON items BEGIN UPDATE items SET topology_held=EXISTS(SELECT 1 FROM items t WHERE t.id=items.id AND NOT NOT EXISTS (SELECT 1 FROM item_bridges hb
	JOIN items hbi ON hbi.id = hb.bridge_item_id AND hbi.user_id = hb.user_id
	JOIN ideas hbd ON hbd.id = hbi.idea_id AND hbd.user_id = hbi.user_id
	WHERE hb.user_id = t.user_id AND hb.parent_item_id = t.id AND hb.ended_at = 0
	  AND hbi.deleted_at = 0 AND hbd.deleted_at = 0)) WHERE id IN (SELECT parent_item_id FROM item_bridges WHERE bridge_item_id=NEW.id); END;
CREATE TRIGGER topology_hold_concept AFTER UPDATE OF deleted_at ON ideas BEGIN UPDATE items SET topology_held=EXISTS(SELECT 1 FROM items t WHERE t.id=items.id AND NOT NOT EXISTS (SELECT 1 FROM item_bridges hb
	JOIN items hbi ON hbi.id = hb.bridge_item_id AND hbi.user_id = hb.user_id
	JOIN ideas hbd ON hbd.id = hbi.idea_id AND hbd.user_id = hbi.user_id
	WHERE hb.user_id = t.user_id AND hb.parent_item_id = t.id AND hb.ended_at = 0
	  AND hbi.deleted_at = 0 AND hbd.deleted_at = 0)) WHERE id IN (SELECT b.parent_item_id FROM items c JOIN item_bridges b ON b.bridge_item_id=c.id WHERE c.idea_id=NEW.id); END;
CREATE TRIGGER concept_items_remove BEFORE DELETE ON items BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,-1,-1*level,-1*(level>=4)
				FROM concept_levels WHERE id=OLD.id AND user_id=OLD.user_id
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER concept_items_subtract BEFORE UPDATE OF idea_id, deleted_at, reps, stability, direct_stability, verification_deadline ON items WHEN OLD.idea_id <> NEW.idea_id
						OR (OLD.deleted_at=0) <> (NEW.deleted_at=0)
						OR (OLD.reps=0) <> (NEW.reps=0)
						OR (NEW.verification_deadline>0 AND OLD.direct_stability<>NEW.direct_stability)
      OR (NEW.verification_deadline=0 AND (OLD.verification_deadline>0
      OR (OLD.stability<2) <> (NEW.stability<2)
						OR (OLD.stability<7) <> (NEW.stability<7)
						OR (OLD.stability<21) <> (NEW.stability<21)
						OR (OLD.stability<60) <> (NEW.stability<60))) BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,-1,-1*level,-1*(level>=4)
				FROM concept_levels WHERE id=OLD.id AND user_id=OLD.user_id
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER concept_items_add AFTER INSERT ON items BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,1,1*level,1*(level>=4)
				FROM concept_levels WHERE id=NEW.id AND user_id=NEW.user_id
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER concept_items_replace AFTER UPDATE OF idea_id, deleted_at, reps, stability, direct_stability, verification_deadline ON items WHEN OLD.idea_id <> NEW.idea_id
						OR (OLD.deleted_at=0) <> (NEW.deleted_at=0)
						OR (OLD.reps=0) <> (NEW.reps=0)
						OR (NEW.verification_deadline>0 AND OLD.direct_stability<>NEW.direct_stability)
      OR (NEW.verification_deadline=0 AND (OLD.verification_deadline>0
      OR (OLD.stability<2) <> (NEW.stability<2)
						OR (OLD.stability<7) <> (NEW.stability<7)
						OR (OLD.stability<21) <> (NEW.stability<21)
						OR (OLD.stability<60) <> (NEW.stability<60))) BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,1,1*level,1*(level>=4)
				FROM concept_levels WHERE id=NEW.id AND user_id=NEW.user_id
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER concept_learn_runs_remove BEFORE DELETE ON learn_runs BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,0,-1*level,-1*(level>=4)
				FROM concept_levels WHERE id=OLD.item_id AND user_id=OLD.user_id AND reps=0
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER concept_learn_runs_subtract BEFORE UPDATE OF level, learned_at ON learn_runs BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,0,-1*level,-1*(level>=4)
				FROM concept_levels WHERE id=OLD.item_id AND user_id=OLD.user_id AND reps=0
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER concept_learn_runs_add AFTER INSERT ON learn_runs BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,0,1*level,1*(level>=4)
				FROM concept_levels WHERE id=NEW.item_id AND user_id=NEW.user_id AND reps=0
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER concept_learn_runs_replace AFTER UPDATE OF level, learned_at ON learn_runs BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,0,1*level,1*(level>=4)
				FROM concept_levels WHERE id=NEW.item_id AND user_id=NEW.user_id AND reps=0
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER concept_reviews_remove BEFORE DELETE ON reviews WHEN OLD.practice=0 BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,0,-1*level,-1*(level>=4)
				FROM concept_levels WHERE id=OLD.item_id AND user_id=OLD.user_id AND reps>0
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER concept_reviews_subtract BEFORE UPDATE OF at, verdict, practice ON reviews WHEN OLD.practice=0 OR NEW.practice=0 BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,0,-1*level,-1*(level>=4)
				FROM concept_levels WHERE id=OLD.item_id AND user_id=OLD.user_id AND reps>0
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER concept_reviews_add AFTER INSERT ON reviews WHEN NEW.practice=0 BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,0,1*level,1*(level>=4)
				FROM concept_levels WHERE id=NEW.item_id AND user_id=NEW.user_id AND reps>0
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER concept_reviews_replace AFTER UPDATE OF at, verdict, practice ON reviews WHEN OLD.practice=0 OR NEW.practice=0 BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,0,1*level,1*(level>=4)
				FROM concept_levels WHERE id=NEW.item_id AND user_id=NEW.user_id AND reps>0
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER concept_reviews_before_add BEFORE INSERT ON reviews WHEN NEW.practice=0 BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,0,-1*level,-1*(level>=4)
				FROM concept_levels WHERE id=NEW.item_id AND user_id=NEW.user_id AND reps>0
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER concept_reviews_after_remove AFTER DELETE ON reviews WHEN OLD.practice=0 BEGIN
				INSERT INTO concept_counts
				SELECT user_id,idea_id,0,1*level,1*(level>=4)
				FROM concept_levels WHERE id=OLD.item_id AND user_id=OLD.user_id AND reps>0
				AND EXISTS (SELECT 1 FROM ideas WHERE id=concept_levels.idea_id)
				ON CONFLICT(user_id,idea_id) DO UPDATE SET
					cards=cards+excluded.cards, levels=levels+excluded.levels, mastered=mastered+excluded.mastered;
				END;
CREATE TRIGGER plan_add AFTER INSERT ON items BEGIN
 INSERT INTO plan_scans(user_id,item_id,repeated) SELECT new.user_id,new.id,repeated FROM plan_duplicate WHERE id=new.id;
END;
CREATE TRIGGER plan_scored AFTER INSERT ON reviews BEGIN
 UPDATE plan_scans SET (events,attempts,successes,latest,reviewed)=
 (SELECT events,attempts,successes,latest,reviewed FROM plan_rollup WHERE item_id=new.item_id),analyzed=-1
 WHERE item_id=new.item_id AND user_id=new.user_id;
 DELETE FROM plan_candidates WHERE user_id=new.user_id AND item_id=new.item_id;
 UPDATE plan_decisions SET state='expired' WHERE user_id=new.user_id AND item_id=new.item_id AND state='planned';
END;
CREATE TRIGGER plan_revised AFTER UPDATE OF prompt,answer,idea_id,exact,deleted_at ON items
WHEN old.prompt<>new.prompt OR old.answer<>new.answer OR old.idea_id<>new.idea_id OR old.exact<>new.exact OR old.deleted_at<>new.deleted_at BEGIN
 UPDATE plan_scans SET (events,attempts,successes,latest,reviewed)=
 (SELECT events,attempts,successes,latest,reviewed FROM plan_rollup WHERE item_id=new.id),analyzed=-1 WHERE item_id=new.id;
 UPDATE plan_scans SET repeated=(SELECT repeated FROM plan_duplicate WHERE id=plan_scans.item_id)
 WHERE item_id=new.id OR item_id IN (SELECT id FROM items INDEXED BY plan_repeats
 WHERE user_id=new.user_id AND deleted_at=0 AND exact=0 AND substr(prompt,1,96)=substr(new.prompt,1,96) AND id>new.id AND prompt=new.prompt AND answer=new.answer);
 DELETE FROM plan_candidates WHERE user_id=new.user_id AND item_id=new.id;
 UPDATE plan_decisions SET state='expired' WHERE user_id=new.user_id AND item_id=new.id AND state='planned';
END;
CREATE TRIGGER plan_answered AFTER INSERT ON plan_attempts BEGIN
 UPDATE plan_scans SET analyzed=-1 WHERE item_id=new.item_id AND user_id=new.user_id;
END;
CREATE TRIGGER history_erase_idea AFTER DELETE ON ideas BEGIN
  -- A card moved elsewhere before the deletion keeps its own history.
  DELETE FROM interactions WHERE user_id=OLD.user_id AND idea_id=OLD.id AND item_id IS NULL;
END;
CREATE TRIGGER history_immutable BEFORE UPDATE ON interactions BEGIN
  SELECT RAISE(ABORT,'interaction history is append only');
END;
CREATE TRIGGER history_topic_created AFTER INSERT ON ideas BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id)
 SELECT NEW.user_id,NEW.created_at,COALESCE(c.actor,'learner'),'topic_created',NEW.id
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_topic_edited AFTER UPDATE OF title,summary,parent_id ON ideas WHEN NEW.title<>OLD.title OR NEW.summary<>OLD.summary OR NEW.parent_id IS NOT OLD.parent_id BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id,previous_version)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,'learner'),'topic_edited',NEW.id,json_object('title',OLD.title,'summary',OLD.summary,'parent_id',OLD.parent_id)
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_topic_pin AFTER UPDATE OF pinned ON ideas WHEN NEW.pinned<>OLD.pinned BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id,effect)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,'learner'),'topic_pin',NEW.id,CASE WHEN NEW.pinned THEN 'pinned' ELSE 'unpinned' END
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_topic_pause AFTER INSERT ON paused_topics BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id)
 SELECT NEW.user_id,NEW.paused_at,COALESCE(c.actor,'learner'),'topic_pause',NEW.idea_id
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_topic_resume AFTER DELETE ON paused_topics WHEN EXISTS(SELECT 1 FROM ideas i JOIN users u ON u.id=i.user_id WHERE i.user_id=OLD.user_id AND i.id=OLD.idea_id) BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id)
 SELECT OLD.user_id,unixepoch(),COALESCE(c.actor,'learner'),'topic_resume',OLD.idea_id
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=OLD.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_topic_status AFTER UPDATE OF deleted_at ON ideas WHEN NEW.deleted_at<>OLD.deleted_at BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id,effect)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,'learner'),'topic_status',NEW.id,CASE WHEN NEW.deleted_at=0 THEN 'restored' ELSE 'removed' END
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_card_created AFTER INSERT ON items BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id)
 SELECT NEW.user_id,NEW.created_at,COALESCE(c.actor,NEW.created_by),'card_created',NEW.id,NEW.idea_id
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_card_edited AFTER UPDATE OF idea_id,prompt,answer,exact ON items WHEN NEW.idea_id<>OLD.idea_id OR NEW.prompt<>OLD.prompt OR NEW.answer<>OLD.answer OR NEW.exact<>OLD.exact BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,previous_version)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,'learner'),'card_edited',NEW.id,NEW.idea_id,json_object('idea_id',OLD.idea_id,'prompt',OLD.prompt,'answer',OLD.answer,'exact',OLD.exact)
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_card_status AFTER UPDATE OF deleted_at ON items WHEN NEW.deleted_at<>OLD.deleted_at BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,effect)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,'learner'),'card_status',NEW.id,NEW.idea_id,CASE WHEN NEW.deleted_at=0 THEN 'restored' ELSE 'removed' END
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_snooze AFTER UPDATE OF snoozed_until ON items WHEN NEW.snoozed_until<>OLD.snoozed_until BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,effect)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,'learner'),'snooze',NEW.id,NEW.idea_id,NEW.snoozed_until
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_presented AFTER INSERT ON first_presentations WHEN NEW.shown=1 BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,session_id)
 SELECT NEW.user_id,NEW.at,COALESCE(c.actor,'learner'),'presented',NEW.item_id,(SELECT idea_id FROM items WHERE id=NEW.item_id AND user_id=NEW.user_id),NEW.session_id
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_presentation_confirmed AFTER UPDATE OF shown ON first_presentations WHEN NEW.shown=1 AND OLD.shown=0 BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,session_id)
 SELECT NEW.user_id,NEW.at,COALESCE(c.actor,'learner'),'presented',NEW.item_id,(SELECT idea_id FROM items WHERE id=NEW.item_id AND user_id=NEW.user_id),NEW.session_id
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_review AFTER INSERT ON reviews BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,review_id,session_id,effect,duration_ms,timing)
 SELECT NEW.user_id,NEW.at,COALESCE(c.actor,CASE WHEN NEW.judge='agent' THEN 'agent' ELSE 'learner' END),CASE WHEN NEW.practice=1 THEN 'practice' WHEN NEW.revealed=1 THEN 'reveal'
 WHEN NEW.judge='agent' THEN 'agent_review'
 WHEN trim(NEW.answer,char(9,10,11,12,13,32))='' THEN 'blank' ELSE 'review' END,NEW.item_id,(SELECT idea_id FROM items WHERE id=NEW.item_id AND user_id=NEW.user_id),NEW.id,NEW.session_id,NEW.verdict,COALESCE(NEW.duration_ms,json_extract(c.timing,'$.visible_ms')),c.timing
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_learn AFTER INSERT ON learn_runs BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,effect)
 SELECT NEW.user_id,NEW.updated_at,COALESCE(c.actor,'learner'),'learn',NEW.item_id,(SELECT idea_id FROM items WHERE id=NEW.item_id AND user_id=NEW.user_id),CASE WHEN json_valid(NEW.body) THEN COALESCE(json_extract(NEW.body,'$.phase'),'') ELSE '' END
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_learn_step AFTER UPDATE ON learn_runs WHEN NEW.body<>OLD.body OR NEW.level<>OLD.level OR NEW.learned_at<>OLD.learned_at BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,effect,previous_version)
 SELECT NEW.user_id,NEW.updated_at,COALESCE(c.actor,'learner'),'learn_step',NEW.item_id,(SELECT idea_id FROM items WHERE id=NEW.item_id AND user_id=NEW.user_id),CASE WHEN json_valid(NEW.body) THEN COALESCE(json_extract(NEW.body,'$.phase'),'') ELSE '' END,json_object('body',OLD.body,'level',OLD.level,'learned_at',OLD.learned_at)
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_explanation AFTER INSERT ON review_explanations BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,review_id)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,'learner'),'explanation',(SELECT item_id FROM reviews WHERE id=NEW.review_id AND user_id=NEW.user_id),(SELECT i.idea_id FROM reviews r JOIN items i ON i.id=r.item_id AND i.user_id=r.user_id WHERE r.id=NEW.review_id AND r.user_id=NEW.user_id),NEW.review_id
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_session AFTER INSERT ON study_sessions BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,session_id,effect)
 SELECT NEW.user_id,NEW.started_at,COALESCE(c.actor,'learner'),'session',NEW.id,'started'
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_session_end AFTER UPDATE OF ended_at ON study_sessions WHEN NEW.ended_at>0 AND OLD.ended_at<=0 BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,session_id,effect)
 SELECT NEW.user_id,NEW.ended_at,COALESCE(c.actor,'learner'),'session_end',NEW.id,'ended'
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_bridge AFTER INSERT ON item_bridges BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,effect)
 SELECT NEW.user_id,NEW.created_at,COALESCE(c.actor,'learner'),'bridge',NEW.parent_item_id,(SELECT idea_id FROM items WHERE id=NEW.parent_item_id AND user_id=NEW.user_id),'accepted'
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_bridge_end AFTER UPDATE OF ended_at ON item_bridges WHEN OLD.ended_at=0 AND NEW.ended_at>0 BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,effect)
 SELECT NEW.user_id,NEW.ended_at,COALESCE(c.actor,'learner'),'bridge_end',NEW.parent_item_id,(SELECT idea_id FROM items WHERE id=NEW.parent_item_id AND user_id=NEW.user_id),NEW.end_reason
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_resource AFTER INSERT ON learning_resources BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,effect)
 SELECT NEW.user_id,NEW.created_at,COALESCE(c.actor,'learner'),'resource',NEW.item_id,COALESCE(NEW.idea_id,(SELECT idea_id FROM items WHERE id=NEW.item_id AND user_id=NEW.user_id)),NEW.kind
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_resource_edited AFTER UPDATE OF title,url,kind,body ON learning_resources WHEN NEW.title<>OLD.title OR NEW.url<>OLD.url OR NEW.kind<>OLD.kind OR NEW.body<>OLD.body BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,effect,previous_version)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,'learner'),'resource_edited',NEW.item_id,COALESCE(NEW.idea_id,(SELECT idea_id FROM items WHERE id=NEW.item_id AND user_id=NEW.user_id)),NEW.kind,json_object('id',OLD.id,'kind',OLD.kind,'title',OLD.title,'url',OLD.url,'body',OLD.body)
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_visual AFTER INSERT ON card_visual_aids BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,effect)
 SELECT NEW.user_id,NEW.created_at,COALESCE(c.actor,'learner'),'visual',NEW.card_id,(SELECT idea_id FROM items WHERE id=NEW.card_id AND user_id=NEW.user_id),NEW.role
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_diagram AFTER INSERT ON idea_diagrams BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id)
 SELECT NEW.user_id,NEW.updated_at,COALESCE(c.actor,'learner'),'diagram',NEW.idea_id
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_diagram_edited AFTER UPDATE OF body ON idea_diagrams WHEN NEW.body<>OLD.body BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id,previous_version)
 SELECT NEW.user_id,NEW.updated_at,COALESCE(c.actor,'learner'),'diagram_edited',NEW.idea_id,OLD.body
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_diagram_removed AFTER DELETE ON idea_diagrams WHEN EXISTS(SELECT 1 FROM ideas i JOIN users u ON u.id=i.user_id WHERE i.user_id=OLD.user_id AND i.id=OLD.idea_id) BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id)
 SELECT OLD.user_id,unixepoch(),COALESCE(c.actor,'learner'),'diagram_removed',OLD.idea_id
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=OLD.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_link AFTER INSERT ON idea_links BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id,effect)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,'learner'),'link',NEW.a_id,NEW.b_id
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_unlink AFTER DELETE ON idea_links WHEN (SELECT count(*) FROM ideas i JOIN users u ON u.id=i.user_id WHERE i.user_id=OLD.user_id AND i.id IN(OLD.a_id,OLD.b_id))=2 BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id,effect)
 SELECT OLD.user_id,unixepoch(),COALESCE(c.actor,'learner'),'unlink',OLD.a_id,OLD.b_id
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=OLD.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_goal AFTER INSERT ON study_goals WHEN NEW.goal<>'' OR NEW.focus<>'balanced' BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,effect)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,COALESCE(NULLIF(NEW.actor,''),'learner')),'goal',NEW.focus
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_goal_changed AFTER UPDATE OF goal,focus ON study_goals WHEN NEW.goal<>OLD.goal OR NEW.focus<>OLD.focus BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,effect,previous_version)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,COALESCE(NULLIF(NEW.actor,''),'learner')),'goal_changed',NEW.focus,json_object('goal',OLD.goal,'focus',OLD.focus)
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_analysis AFTER UPDATE OF run ON study_goals WHEN NEW.run<>OLD.run BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,effect)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,COALESCE(NULLIF(NEW.actor,''),'learner')),'analysis',NEW.state
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_plan AFTER INSERT ON plan_decisions BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,effect)
 SELECT NEW.user_id,NEW.at,COALESCE(c.actor,COALESCE(NULLIF(NEW.actor,''),'learner')),'plan',NEW.item_id,(SELECT idea_id FROM items WHERE id=NEW.item_id AND user_id=NEW.user_id),NEW.state
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_plan_undo AFTER UPDATE OF undo_at ON plan_decisions WHEN NEW.undo_at>0 AND OLD.undo_at=0 BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,effect)
 SELECT NEW.user_id,NEW.undo_at,COALESCE(c.actor,COALESCE(NULLIF(NEW.undo_by,''),'learner')),'plan_undo',NEW.item_id,(SELECT idea_id FROM items WHERE id=NEW.item_id AND user_id=NEW.user_id),NEW.state
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_plan_attempt AFTER INSERT ON plan_attempts BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,item_id,idea_id,effect)
 SELECT NEW.user_id,NEW.at,COALESCE(c.actor,COALESCE(NULLIF(NEW.actor,''),'learner')),'plan_attempt',NEW.item_id,(SELECT idea_id FROM items WHERE id=NEW.item_id AND user_id=NEW.user_id),NEW.verdict
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_relation_edited AFTER UPDATE OF confidence,live ON concept_edges WHEN NEW.confidence<>OLD.confidence OR NEW.live<>OLD.live BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id,effect,previous_version)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,'learner'),'relation_edited',NEW.to_concept_id,NEW.relation,json_object('from',OLD.from_concept_id,'live',OLD.live,'confidence',OLD.confidence)
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;
CREATE TRIGGER history_relation AFTER INSERT ON concept_edges BEGIN
 INSERT INTO interactions(user_id,at,actor,kind,idea_id,effect)
 SELECT NEW.user_id,unixepoch(),COALESCE(c.actor,'learner'),'relation',NEW.to_concept_id,NEW.relation
 FROM (SELECT 1) LEFT JOIN interaction_context c ON c.owner=NEW.user_id
 WHERE c.restoring IS NULL OR c.restoring=0;
 END;

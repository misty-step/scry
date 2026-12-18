// Package store is Scry's durable state: one SQLite database.
//
// Privacy is structural. Everything a learner owns is reached through a
// UserStore, which is bound to one user id and puts that id in every
// statement. Handlers never see a query that is not already scoped.
package store

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

//go:embed schema.sql
var schema string

// ErrNotFound means the row does not exist for this user. A row that
// belongs to somebody else is indistinguishable from one that is missing.
var ErrNotFound = errors.New("not found")

// Store is the database handle for system-wide work: accounts, sessions,
// health and backup. Learner data goes through For.
type Store struct {
	agentDue, agentVoiceDue, agentReviewItem, removeAgentSessionItems *sql.Stmt
	agentReceipt, insertAgentReceipt                                  *sql.Stmt
	creditTargets, insertCredit, applyCredit, stabilityOnly           *sql.Stmt
	insertReview, updateSchedule, masterBridge                        *sql.Stmt
	db                                                                *sql.DB
	path                                                              string
}

// Open opens (and if needed creates and migrates) the database at path.
func Open(path string) (*Store, error) {
	if dir := filepath.Dir(path); dir != "." {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return nil, err
		}
	}
	fast := fastTestSync()
	if fast {
		if err := prepareTestDB(path); err != nil {
			return nil, err
		}
	}
	db, err := sql.Open("sqlite", dsn(path, fast))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(8)
	s := &Store{db: db, path: path}
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, fmt.Errorf("migrate %s: %w", path, err)
	}
	// These statements recur for each card in a review batch. Keep their
	// compiled form on the pool and bind it to each caller's transaction.
	for _, q := range []struct {
		dest  **sql.Stmt
		query string
	}{
		{&s.agentDue, agentDueSQL},
		{&s.agentVoiceDue, agentVoiceDueSQL},
		{&s.agentReviewItem, agentReviewItemSQL},
		{&s.removeAgentSessionItems, removeAgentSessionItemsSQL},
		{&s.agentReceipt, agentReceiptSQL},
		{&s.insertAgentReceipt, insertAgentReceiptSQL},
		{&s.creditTargets, targetsSQL},
		{&s.insertCredit, insertCreditSQL},
		{&s.stabilityOnly, stabilityOnlySQL},
		{&s.applyCredit, applyCreditSQL},
		{&s.insertReview, insertStudyReviewSQL},
		{&s.updateSchedule, updateStudyScheduleSQL},
		{&s.masterBridge, masterBridgeSQL},
	} {
		*q.dest, err = db.Prepare(q.query)
		if err != nil {
			db.Close()
			return nil, fmt.Errorf("prepare study statement: %w", err)
		}
	}
	return s, nil
}

func (s *Store) migrate() error {
	var v int
	if err := s.db.QueryRow(`PRAGMA user_version`).Scan(&v); err != nil {
		return err
	}
	if v >= 1 {
		return s.migrateAdded()
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(schema); err != nil {
		return err
	}
	if _, err := tx.Exec(`PRAGMA user_version = 1`); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return s.migrateAdded()
}

// migrateAdded creates the tables added after schema version 1. Each is
// idempotent, so it runs on every open.
func (s *Store) migrateAdded() error {
	for _, q := range []string{
		`CREATE TABLE IF NOT EXISTS reservations(id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), amount INTEGER NOT NULL CHECK(amount>0), created_at INTEGER NOT NULL DEFAULT 0)`,
		speechMonthsSchema,
		topupSchema,
		// Slice 36 pass 3: the durable claim on a learner's card step.
		subscriptionAttemptsSchema,
		subscriptionAttemptsIndex,
		// Slice 75: bridge cards and the holds they put on a parent card.
		bridgesSchema,
		bridgesIndex,
		// S111-1: the day's first presentations of new cards.
		firstPresentationsSchema,
		explanationsSchema,
		studioCacheSchema,
		tutorCacheSchema,
		applicationsSchema, keptSchema,
		`CREATE INDEX IF NOT EXISTS kept_by_user ON kept_questions(user_id,id)`,
		// Learn stage: Socratic tutor runs and paused topics.
		learnRunsSchema,
		pausedTopicsSchema,
		feedbackSchema,
		feedbackIndex,
		// [FB-1]: the feedback.created outbox.
		feedbackEventsSchema,
		feedbackEventsIndexes,
		pushSchema,
		pushOwnerIndex,
		reminderSettingsSchema,
		// [S139-2]: learning resources, related tags and idea links named
		// before their idea arrives.
		resourcesSchema,
		resourcesIndexes,
		tagsSchema,
		tagsIndex,
		pendingLinksSchema,
		pendingLinksIndex,
		visualImageJobsSchema,
		visualAidsSchema,
		visualAidsIndex,
		// Step diagrams attached to ideas.
		ideaDiagramsSchema,
	} {
		if _, err := s.db.Exec(q); err != nil {
			return err
		}
	}
	// Older explanations of reveals used the answer-comparison prompt.
	if err := s.addColumn("review_explanations", "prompt_version", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := s.addColumn("items", "snoozed_until", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	// MAP-1: existing cards have no explicit study material provenance.
	if err := s.addColumn("items", "source_material_id", "INTEGER REFERENCES learning_resources(id) ON DELETE SET NULL"); err != nil {
		return err
	}
	if _, err := s.db.Exec(`CREATE INDEX IF NOT EXISTS items_source_material ON items(source_material_id) WHERE source_material_id IS NOT NULL`); err != nil {
		return err
	}
	// Existing reservations predate actual presentation tracking.
	if err := s.addColumn("first_presentations", "shown", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := s.addColumn("items", "created_by", "TEXT NOT NULL DEFAULT 'learner'"); err != nil {
		return err
	}
	// A reservations table from before the TTL sweep gains created_at; its
	// old rows read 0 (age unknown) and are released by the next sweep.
	if err := s.addColumn("reservations", "created_at", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	// Slice 54: the last scripted theme save's tab token and its number on
	// that tab, so an older save from the same page arriving late never
	// overwrites a newer one (see UserStore.SetUserTheme).
	if err := s.addColumn("users", "theme_seq", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := s.addColumn("users", "theme_tab", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	// Slice 36 pass 2: a plan's period overage (Settle's write-off).
	if err := s.addColumn("subscriptions", "period_overage_micros", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := s.addColumn("push_subscriptions", "test_at", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	// Existing subscriptions keep their scheduled hour until explicitly changed.
	if err := s.addColumn("reminder_settings", "when_due", "INTEGER NOT NULL DEFAULT 0 CHECK(when_due IN (0,1))"); err != nil {
		return err
	}
	for _, c := range topupColumns {
		if err := s.addColumn("topups", c[0], c[1]); err != nil {
			return err
		}
	}
	// A topups table from before refund_due is rebuilt to admit it.
	if err := s.migrateTopupStatuses(); err != nil {
		return err
	}
	if _, err := s.db.Exec(`CREATE INDEX IF NOT EXISTS topups_pending ON topups(status, created_at)`); err != nil {
		return err
	}
	// FOCUS-1: unsubmitted words belong only to this attempt.
	if err := s.addColumn("session_items", "help_draft", "TEXT"); err != nil {
		return err
	}
	if err := s.addColumn("session_items", "answer_draft", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	// S111-1: the idea a focused session is over (0: every deck).
	if err := s.addColumn("study_sessions", "scope_idea_id", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := s.addColumn("study_sessions", "study_mode", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := s.addColumn("study_sessions", "studio_parent_id", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := s.addColumn("ideas", "pinned", "INTEGER NOT NULL DEFAULT 0 CHECK(pinned IN (0,1))"); err != nil {
		return err
	}
	if err := s.addColumn("ideas", "topic_focus", "INTEGER NOT NULL DEFAULT 0 CHECK(topic_focus IN (0,1))"); err != nil {
		return err
	}
	for _, q := range []string{
		`CREATE INDEX IF NOT EXISTS ideas_topic_focus ON ideas(user_id, id) WHERE deleted_at=0 AND parent_id IS NULL AND topic_focus=1`,
		`CREATE TRIGGER IF NOT EXISTS discard_help_drafts AFTER UPDATE OF ended_at ON study_sessions
		 WHEN NEW.ended_at > 0 AND OLD.ended_at <= 0 BEGIN
		  UPDATE session_items SET help_draft=NULL WHERE session_id=NEW.id AND user_id=NEW.user_id AND help_draft IS NOT NULL;
		 END`,
		`CREATE TRIGGER IF NOT EXISTS discard_answer_drafts AFTER UPDATE OF ended_at ON study_sessions
		 WHEN NEW.ended_at > 0 AND OLD.ended_at <= 0 BEGIN
		  UPDATE session_items SET answer_draft='' WHERE session_id=NEW.id AND user_id=NEW.user_id AND answer_draft<>'';
		 END`,
		agentReviewReceiptsSchema,
		agentReviewReceiptIndex,
		`CREATE INDEX IF NOT EXISTS first_presentations_shown_item ON first_presentations(user_id, item_id) WHERE shown = 1`,
		`CREATE INDEX IF NOT EXISTS ideas_study_recent ON ideas(user_id, id DESC) WHERE deleted_at = 0`,
		`CREATE INDEX IF NOT EXISTS ideas_study_pinned ON ideas(user_id, id) WHERE deleted_at = 0 AND pinned = 1`,
		`CREATE INDEX IF NOT EXISTS ideas_study_title ON ideas(user_id, title COLLATE NOCASE) WHERE deleted_at = 0`,
		`CREATE INDEX IF NOT EXISTS reviews_scored_item ON reviews(item_id, at DESC, id DESC) WHERE practice = 0`,
		`CREATE INDEX IF NOT EXISTS reviews_study_latest ON reviews(item_id, user_id, at DESC, id DESC, verdict) WHERE practice = 0`,
		`CREATE INDEX IF NOT EXISTS reviews_study_history ON reviews(item_id, user_id, at DESC, id DESC)`,
		`CREATE INDEX IF NOT EXISTS reviews_study_session ON reviews(user_id, session_id) WHERE session_id <> 0`,
		`CREATE INDEX IF NOT EXISTS session_items_study_pending ON session_items(user_id, item_id, session_id) WHERE review_id = 0`,
		`CREATE INDEX IF NOT EXISTS items_study_review_due ON items(user_id, due_at, id, idea_id) WHERE deleted_at = 0 AND reps != 0`,
		`CREATE INDEX IF NOT EXISTS items_study_new_id ON items(user_id, id, due_at, idea_id) WHERE deleted_at = 0 AND reps = 0`,
		`CREATE INDEX IF NOT EXISTS items_study_new_created ON items(user_id, created_at, id, due_at, idea_id) WHERE deleted_at = 0 AND reps = 0`,
	} {
		if _, err := s.db.Exec(q); err != nil {
			return err
		}
	}
	for _, c := range reviewColumns {
		if err := s.addColumn("reviews", c[0], c[1]); err != nil {
			return err
		}
	}
	if _, err := s.db.Exec(`CREATE INDEX IF NOT EXISTS topups_charge ON topups(charge_ref)`); err != nil {
		return err
	}
	if err := s.renameStarterIdeas(); err != nil {
		return err
	}
	if err := s.migrateTopology(); err != nil {
		return err
	}
	if err := s.migrateCreditMetadata(); err != nil {
		return err
	}
	if err := s.migrateConceptIndex(); err != nil {
		return err
	}
	s.retireInbox()
	if _, err := s.db.Exec(curriculumSchema); err != nil {
		return fmt.Errorf("curriculum: %w", err)
	}
	if _, err := s.db.Exec(splitSchema); err != nil {
		return fmt.Errorf("question repairs: %w", err)
	}
	return s.migrateHistory()
}

// retireInbox moves old inbox suggestions into their learners' libraries
// on every open (S106-4: old suggestions never strand anyone in a dead
// queue). Each move is logged. A failure is logged as an error (which
// alerts) and retried on the next open; it never stops Scry from starting.
func (s *Store) retireInbox() {
	ctx := context.Background()
	moves, err := s.MoveInboxToLibrary(ctx, time.Now())
	for _, m := range moves {
		slog.InfoContext(ctx, "moved pending inbox suggestions into the library", "user", m.UserID, "count", m.Moved)
	}
	if err != nil {
		slog.ErrorContext(ctx, "moving inbox suggestions into the library failed; retried on the next start", "err", err)
	}
}

// starterIdeaRenames are starter-set section titles that gave answers away
// ("Alfa to India" names two of its own cards' answers) and the neutral
// titles that replaced them. Libraries that added the set before the
// rename are brought in line, so the outline and the links a later set
// makes by title keep working.
var starterIdeaRenames = []struct{ origin, old, title string }{
	{"starter:nato-alphabet", "Alfa to India", "Letters A–I"},
	{"starter:nato-alphabet", "Juliett to Romeo", "Letters J–R"},
	{"starter:nato-alphabet", "Sierra to Zulu", "Letters S–Z"},
	{"starter:mental-models", "First principles and inversion", "Reasoning from the ground up"},
	{"starter:cognitive-biases", "Anchoring and framing", "Reference points and wording"},
}

// renameStarterIdeas applies starterIdeaRenames. It only touches ideas a
// starter set created (by origin) that still carry the old title, so it is
// idempotent and leaves a title the learner changed alone.
func (s *Store) renameStarterIdeas() error {
	for _, r := range starterIdeaRenames {
		if _, err := s.db.Exec(`UPDATE ideas SET title = ? WHERE origin = ? AND parent_id IS NOT NULL AND title = ?`,
			r.title, r.origin, r.old); err != nil {
			return err
		}
	}
	// The set's own title was reworded too.
	_, err := s.db.Exec(`UPDATE ideas SET title = 'NATO phonetic alphabet' WHERE origin = 'starter:nato-alphabet' AND parent_id IS NULL AND title = 'The NATO alphabet'`)
	return err
}

// addColumn adds a column to an existing table unless it is already there.
func (s *Store) addColumn(table, column, decl string) error {
	cols, err := s.columns(context.Background(), s.db, "main", table)
	if err != nil {
		return err
	}
	for _, c := range cols {
		if c == column {
			return nil
		}
	}
	_, err = s.db.Exec(`ALTER TABLE ` + table + ` ADD COLUMN ` + column + ` ` + decl)
	return err
}

// columns lists a table's columns in order, in the named schema.
func (s *Store) columns(ctx context.Context, db querier, schema, table string) ([]string, error) {
	rows, err := db.QueryContext(ctx, `SELECT name FROM pragma_table_info(?, ?) ORDER BY cid`, table, schema)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, err
		}
		out = append(out, name)
	}
	return out, rows.Err()
}

// Close closes the database.
func (s *Store) Close() error { return s.db.Close() }

// DB exposes the handle to adapters that keep their own tables.
func (s *Store) DB() *sql.DB { return s.db }

// Path is the database file.
func (s *Store) Path() string { return s.path }

// Check proves the database can be read and written. /healthz calls it.
func (s *Store) Check(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx,
		`INSERT INTO health (id, at) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at`, time.Now().Unix())
	return err
}

// Integrity runs SQLite's own consistency check.
func (s *Store) Integrity(ctx context.Context) error {
	var res string
	if err := s.db.QueryRowContext(ctx, `PRAGMA quick_check`).Scan(&res); err != nil {
		return err
	}
	if res != "ok" {
		return fmt.Errorf("database integrity: %s", res)
	}
	return nil
}

// Snapshot writes a consistent copy of the whole database into dir while
// the app keeps running, and returns the new file's path.
func (s *Store) Snapshot(ctx context.Context, dir string, now time.Time) (string, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	// Unique empty files also make concurrent/manual backups safe within a
	// single clock tick, and keep snapshot permissions private (0600).
	f, err := os.CreateTemp(dir, "scry-"+now.UTC().Format("20060102-150405.000000000")+"-*.db")
	if err != nil {
		return "", err
	}
	dest := f.Name()
	if err := f.Close(); err != nil {
		os.Remove(dest)
		return "", err
	}
	if _, err := s.db.ExecContext(ctx, `VACUUM INTO ?`, dest); err != nil {
		os.Remove(dest)
		return "", err
	}
	return dest, nil
}

// PruneSnapshots keeps the newest keep snapshots in dir.
func PruneSnapshots(dir string, keep int) error {
	names, err := filepath.Glob(filepath.Join(dir, "scry-*.db"))
	if err != nil {
		return err
	}
	sort.Strings(names)
	for len(names) > keep {
		if err := os.Remove(names[0]); err != nil {
			return err
		}
		names = names[1:]
	}
	return nil
}

// LatestSnapshot reports the newest snapshot in dir and when it was made.
func LatestSnapshot(dir string) (string, time.Time) {
	names, _ := filepath.Glob(filepath.Join(dir, "scry-*.db"))
	if len(names) == 0 {
		return "", time.Time{}
	}
	sort.Strings(names)
	last := names[len(names)-1]
	if fi, err := os.Stat(last); err == nil {
		return last, fi.ModTime()
	}
	return last, time.Time{}
}

// userTables lists every table holding learner-owned rows, parents first.
// Export, per-user restore and the privacy tests all walk this list.
var userTables = []string{
	"subscriptions", "subscription_attempts", "reservations", "topups", "ledger", "usage", "ideas", "concept_edges", "idea_links", "variant_groups", "items", "item_bridges",
	"study_sessions", "session_items", "first_presentations", "reviews", "review_commits", "direct_transitions", "implicit_credits", "session_variant_burials", "agent_review_receipts", "review_explanations", "drafts", "suggestions", "agent_tokens",
	"learning_resources", "studio_cache", "tutor_cache", "item_tags", "idea_pending_links", "feedback", "push_subscriptions", "reminder_settings", "visual_image_jobs", "card_visual_aids", "learn_runs", "paused_topics", "idea_diagrams",
	"study_goals", "plan_candidates", "plan_decisions", "plan_attempts", "plan_scans", "interactions", "split_settings", "question_splits", "application_checks", "kept_questions",
}

// UserTables returns the names of the tables that hold learner-owned rows.
func UserTables() []string { return append([]string(nil), userTables...) }

// RestoreUser replaces one learner's data with what a snapshot holds for
// them, leaving every other learner untouched. It returns the number of
// rows restored.
func (s *Store) RestoreUser(ctx context.Context, snapshot, email string) (int64, error) {
	if _, err := os.Stat(snapshot); err != nil {
		return 0, err
	}
	conn, err := s.db.Conn(ctx)
	if err != nil {
		return 0, err
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, `ATTACH DATABASE ? AS snap`, snapshot); err != nil {
		return 0, err
	}
	defer conn.ExecContext(context.Background(), `DETACH DATABASE snap`)
	var uid int64
	err = conn.QueryRowContext(ctx, `SELECT id FROM snap.users WHERE email = ?`, email).Scan(&uid)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, fmt.Errorf("snapshot has no account for %s", email)
	}
	if err != nil {
		return 0, err
	}
	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	// A snapshot from a different database may reuse an ID for someone else.
	// Refuse before deleting anything, even if their owned tables are empty.
	var conflicts int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM users
 WHERE (id = ? AND (email != ? OR auth_subject != (SELECT auth_subject FROM snap.users WHERE id = ?)))
 OR (email = ? AND id != ?)`, uid, email, uid, email, uid).Scan(&conflicts); err != nil {
		return 0, err
	}
	if conflicts != 0 {
		return 0, fmt.Errorf("snapshot account identity conflicts with destination")
	}
	if _, err := tx.ExecContext(ctx, `PRAGMA defer_foreign_keys = 1`); err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO users SELECT * FROM snap.users WHERE id = ?`, uid); err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO interaction_context(owner,restoring) VALUES (?,1)", uid); err != nil {
		return 0, err
	}
	var hasHistory bool
	for i := len(userTables) - 1; i >= 0; i-- {
		if _, err := tx.ExecContext(ctx, `DELETE FROM `+userTables[i]+` WHERE user_id = ?`, uid); err != nil {
			return 0, err
		}
	}
	var total int64
	for _, t := range userTables {
		// A snapshot cannot prove current device permission or opt-in.
		// The scan index is rebuilt by triggers on items and reviews.
		if t == "push_subscriptions" || t == "plan_scans" {
			continue
		}
		var present int
		if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM snap.sqlite_master WHERE type = 'table' AND name = ?`, t).Scan(&present); err != nil {
			return 0, err
		}
		if present == 0 {
			continue // the snapshot predates this table
		}
		if t == "interactions" {
			hasHistory = true
		}
		// By column name: a snapshot taken before a column was added
		// restores into the current shape, the new column taking its default.
		cols, err := s.sharedColumns(ctx, tx, t)
		if err != nil {
			return 0, err
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO `+t+` (`+cols+`) SELECT `+cols+` FROM snap.`+t+` WHERE user_id = ?`, uid)
		if err != nil {
			return 0, fmt.Errorf("restore %s: %w", t, err)
		}
		n, _ := res.RowsAffected()
		total += n
	}
	if _, err := tx.ExecContext(ctx, baselineBackfill+" AND user_id=?", uid); err != nil {
		return 0, err
	}
	// Restoring data never resumes paid work on an old authorization.
	if _, err := tx.ExecContext(ctx, `UPDATE study_goals SET remaining=0,
  state=CASE WHEN remaining>0 OR state='working' THEN 'interrupted' ELSE state END
  WHERE user_id=?`, uid); err != nil {
		return 0, err
	}
	if !hasHistory {
		if err := backfillHistory(tx, uid); err != nil {
			return 0, err
		}
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM interaction_context WHERE owner=?", uid); err != nil {
		return 0, err
	}
	return total, tx.Commit()
}

// sharedColumns is the column list a table has both here and in the
// attached snapshot, quoted for SQL.
func (s *Store) sharedColumns(ctx context.Context, db querier, table string) (string, error) {
	mine, err := s.columns(ctx, db, "main", table)
	if err != nil {
		return "", err
	}
	theirs, err := s.columns(ctx, db, "snap", table)
	if err != nil {
		return "", err
	}
	has := map[string]bool{}
	for _, c := range theirs {
		has[c] = true
	}
	var shared []string
	for _, c := range mine {
		if has[c] {
			shared = append(shared, `"`+c+`"`)
		}
	}
	if len(shared) == 0 {
		return "", fmt.Errorf("snapshot table %s has no columns in common", table)
	}
	return strings.Join(shared, ", "), nil
}

func ts(t time.Time) int64 {
	if t.IsZero() {
		return 0
	}
	return t.Unix()
}

func tm(v int64) time.Time {
	if v == 0 {
		return time.Time{}
	}
	return time.Unix(v, 0).UTC()
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}

func notFound(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

func isUnique(err error) bool {
	return err != nil && strings.Contains(err.Error(), "UNIQUE constraint failed")
}

func one(res sql.Result, err error) error {
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

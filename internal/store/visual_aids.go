package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

const visualImageJobsSchema = `CREATE TABLE IF NOT EXISTS visual_image_jobs (
	user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	request_hash TEXT NOT NULL,
	estimated_cost_cents INTEGER NOT NULL CHECK(estimated_cost_cents >= 0),
	settled_cost_micros INTEGER CHECK(settled_cost_micros >= 0),
	data BLOB,
	dispatched INTEGER NOT NULL DEFAULT 0 CHECK(dispatched IN (0, 1)),
	created_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, request_hash)
)`

// An attachment has its own identity and authorization even when its PNG
// is reused across cards. The request hash is also the local BLOB key.
const visualAidsSchema = `CREATE TABLE IF NOT EXISTS card_visual_aids (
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
)`

const visualAidsIndex = `CREATE UNIQUE INDEX IF NOT EXISTS card_visual_aids_active
	ON card_visual_aids(user_id, card_id, role) WHERE active = 1`

const (
	visualJobLifetime  = 2 * time.Minute
	VisualSupplemental = "supplemental"
	VisualQuizFront    = "quiz_front"
	VisualQuizReveal   = "quiz_reveal"
)

var (
	ErrVisualBudget  = errors.New("image generation budget cap reached")
	ErrVisualPending = errors.New("image generation is still pending")
	ErrVisualFailed  = errors.New("previous image generation did not return an image")
)

type VisualJob struct {
	Hash          string
	EstimateCents int64
	reservedAt    int64
}

type VisualAid struct {
	ID, CardID                                int64
	Role, RequestHash, Model, Prompt, AltText string
}

type VisualSet struct {
	Supplemental, Front, Reveal VisualAid
}

// ReserveVisualJobs claims every missing output together before dispatch. The
// immediate SQLite transaction makes admission and deduplication atomic even
// when separate processes share the database. A NULL settlement is a hold.
func (u *UserStore) ReserveVisualJobs(ctx context.Context, jobs []VisualJob, capCents int64, now time.Time) ([]VisualJob, error) {
	tx, err := u.s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	// Recover abandoned reservations without replaying an uncertain charge.
	// The lifetime exceeds the dispatch and settlement deadlines.
	expired := ts(now.Add(-visualJobLifetime))
	if _, err := tx.ExecContext(ctx, `DELETE FROM visual_image_jobs
		WHERE settled_cost_micros IS NULL AND dispatched = 0 AND created_at <= ?`, expired); err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE visual_image_jobs SET settled_cost_micros = estimated_cost_cents * 10000
		WHERE settled_cost_micros IS NULL AND dispatched = 1 AND created_at <= ?`, expired); err != nil {
		return nil, err
	}
	var claimed []VisualJob
	var need int64
	for _, j := range jobs {
		var settled sql.NullInt64
		var ready bool
		err := tx.QueryRowContext(ctx, `SELECT settled_cost_micros, data IS NOT NULL FROM visual_image_jobs
			WHERE user_id = ? AND request_hash = ?`, u.uid, j.Hash).Scan(&settled, &ready)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			j.reservedAt = ts(now)
			claimed = append(claimed, j)
			need += j.EstimateCents * 10000
			continue
		case err != nil:
			return nil, err
		case !settled.Valid:
			err = ErrVisualPending
		case !ready:
			err = ErrVisualFailed
		}
		if err != nil {
			return nil, errors.Join(err, tx.Commit())
		}
	}
	if len(claimed) == 0 {
		return nil, tx.Commit()
	}
	if err := u.checkVisualBudget(ctx, tx, capCents, need); err != nil {
		if errors.Is(err, ErrVisualBudget) {
			return nil, errors.Join(err, tx.Commit())
		}
		return nil, err
	}
	for _, j := range claimed {
		if _, err := tx.ExecContext(ctx, `INSERT INTO visual_image_jobs (user_id, request_hash, estimated_cost_cents, created_at)
			VALUES (?, ?, ?, ?)`, u.uid, j.Hash, j.EstimateCents, j.reservedAt); err != nil {
			return nil, err
		}
	}
	return claimed, tx.Commit()
}

func (u *UserStore) checkVisualBudget(ctx context.Context, db querier, capCents, need int64) error {
	var user, global int64
	err := db.QueryRowContext(ctx, `SELECT
		COALESCE(SUM(CASE WHEN user_id = ? THEN cost ELSE 0 END), 0), COALESCE(SUM(cost), 0)
		FROM (SELECT user_id, COALESCE(settled_cost_micros, estimated_cost_cents * 10000) AS cost FROM visual_image_jobs)`, u.uid).
		Scan(&user, &global)
	if err != nil {
		return err
	}
	if need > capCents*10000-user || need > capCents*10000-global {
		return ErrVisualBudget
	}
	return nil
}

// DispatchVisualJob rechecks the cap and records the point after which a
// provider may have charged. A crash after this point never retries the call.
func (u *UserStore) DispatchVisualJob(ctx context.Context, job VisualJob, capCents int64) error {
	return u.tx(ctx, func(tx *sql.Tx) error {
		if err := u.checkVisualBudget(ctx, tx, capCents, 0); err != nil {
			return err
		}
		return one(tx.ExecContext(ctx, `UPDATE visual_image_jobs SET dispatched = 1
			WHERE user_id = ? AND request_hash = ? AND created_at = ? AND dispatched = 0 AND settled_cost_micros IS NULL`, u.uid, job.Hash, job.reservedAt))
	})
}

func (u *UserStore) SettleVisualJob(ctx context.Context, job VisualJob, png []byte, costMicros *int64) error {
	return one(u.s.db.ExecContext(ctx, `UPDATE visual_image_jobs SET data = ?,
		settled_cost_micros = COALESCE(?, estimated_cost_cents * 10000)
		WHERE user_id = ? AND request_hash = ? AND created_at = ? AND dispatched = 1 AND settled_cost_micros IS NULL`, png, costMicros, u.uid, job.Hash, job.reservedAt))
}

// ReleaseVisualJob is only for a job this caller reserved and never dispatched.
func (u *UserStore) ReleaseVisualJob(ctx context.Context, job VisualJob) error {
	_, err := u.s.db.ExecContext(ctx, `DELETE FROM visual_image_jobs
		WHERE user_id = ? AND request_hash = ? AND created_at = ? AND dispatched = 0 AND settled_cost_micros IS NULL`, u.uid, job.Hash, job.reservedAt)
	return err
}

func (u *UserStore) VisualJobImage(ctx context.Context, hash string) ([]byte, error) {
	var data []byte
	err := u.s.db.QueryRowContext(ctx, `SELECT data FROM visual_image_jobs WHERE user_id = ? AND request_hash = ? AND data IS NOT NULL`, u.uid, hash).Scan(&data)
	return data, notFound(err)
}

func scanVisualAid(row interface{ Scan(...any) error }) (VisualAid, error) {
	var a VisualAid
	err := row.Scan(&a.ID, &a.CardID, &a.Role, &a.RequestHash, &a.Model, &a.Prompt, &a.AltText)
	return a, notFound(err)
}

const visualAidCols = `a.id, a.card_id, a.role, a.request_hash, a.model, a.prompt, a.alt_text`
const visualAidFrom = ` FROM card_visual_aids a
	JOIN items t ON t.id = a.card_id AND t.user_id = a.user_id AND t.deleted_at = 0
	JOIN ideas i ON i.id = t.idea_id AND i.user_id = t.user_id AND i.deleted_at = 0 `

// VisualAid is scoped to the owner and can reference an older revision.
func (u *UserStore) VisualAid(ctx context.Context, id int64) (VisualAid, error) {
	return scanVisualAid(u.s.db.QueryRowContext(ctx, `SELECT `+visualAidCols+visualAidFrom+`WHERE a.user_id = ? AND a.id = ?`, u.uid, id))
}

const visualRevealed = `EXISTS (
	SELECT 1 FROM study_sessions s JOIN reviews r ON r.id = s.pending_review_id
		AND r.user_id = s.user_id AND r.session_id = s.id
	WHERE s.user_id = a.user_id AND s.ended_at = 0 AND r.item_id = a.card_id
)`

// VisualAids returns the current attachments. Reveal metadata can only be
// selected in the same pending-review state that authorizes image delivery.
func (u *UserStore) VisualAids(ctx context.Context, card int64, reveal bool) (VisualSet, error) {
	var out VisualSet
	rows, err := u.s.db.QueryContext(ctx, `SELECT `+visualAidCols+visualAidFrom+`WHERE a.user_id = ? AND a.card_id = ?
		AND a.active = 1 AND (a.role != 'quiz_reveal' OR (? AND `+visualRevealed+`))`, u.uid, card, reveal)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		a, err := scanVisualAid(rows)
		if err != nil {
			return out, err
		}
		switch a.Role {
		case VisualSupplemental:
			out.Supplemental = a
		case VisualQuizFront:
			out.Front = a
		case VisualQuizReveal:
			out.Reveal = a
		}
	}
	return out, rows.Err()
}

// VisualAidImage checks authorization in the same read as the protected bytes.
func (u *UserStore) VisualAidImage(ctx context.Context, id int64) ([]byte, error) {
	var data []byte
	err := u.s.db.QueryRowContext(ctx, `SELECT j.data`+visualAidFrom+`
		JOIN visual_image_jobs j ON j.user_id = a.user_id AND j.request_hash = a.data
		WHERE a.user_id = ? AND a.id = ? AND j.data IS NOT NULL
		AND (a.role != 'quiz_reveal' OR (a.active = 1 AND `+visualRevealed+`))`, u.uid, id).Scan(&data)
	return data, notFound(err)
}

// AttachVisualAids publishes all parts of a quiz together. Attachments are
// immutable so editing by ID always uses the same source, including on retry.
func (u *UserStore) AttachVisualAids(ctx context.Context, card int64, aids []VisualAid, now time.Time) ([]VisualAid, error) {
	var out []VisualAid
	err := u.tx(ctx, func(tx *sql.Tx) error {
		var err error
		out, err = u.attachVisualAids(ctx, tx, card, aids, now)
		return err
	})
	return out, err
}

func (u *UserStore) attachVisualAids(ctx context.Context, tx *sql.Tx, card int64, aids []VisualAid, now time.Time) ([]VisualAid, error) {
	var exists bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM items t
		JOIN ideas i ON i.id = t.idea_id AND i.user_id = t.user_id AND i.deleted_at = 0
		WHERE t.user_id = ? AND t.id = ? AND t.deleted_at = 0)`, u.uid, card).Scan(&exists); err != nil {
		return nil, err
	}
	if !exists {
		return nil, ErrNotFound
	}
	out := make([]VisualAid, 0, len(aids))
	for _, a := range aids {
		if _, err := tx.ExecContext(ctx, `UPDATE card_visual_aids SET active = 0
			WHERE user_id = ? AND card_id = ? AND role = ? AND active = 1`, u.uid, card, a.Role); err != nil {
			return nil, err
		}
		err := tx.QueryRowContext(ctx, `INSERT INTO card_visual_aids
			(user_id, card_id, role, request_hash, model, prompt, alt_text, estimated_cost_cents, created_at)
			SELECT user_id, ?, ?, request_hash, ?, ?, ?, estimated_cost_cents, ? FROM visual_image_jobs
			WHERE user_id = ? AND request_hash = ? AND data IS NOT NULL
			ON CONFLICT(user_id, card_id, role, request_hash, alt_text) DO UPDATE SET active = 1 RETURNING id`,
			card, a.Role, a.Model, a.Prompt, a.AltText, ts(now), u.uid, a.RequestHash).Scan(&a.ID)
		if err != nil {
			return nil, err
		}
		a.CardID = card
		out = append(out, a)
	}
	return out, nil
}

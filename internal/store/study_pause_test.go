package store

import (
	"errors"
	"testing"
	"time"
)

// [FOCUS-1] A private, unsubmitted answer expires on either way of
// ending its session. Older tabs and other learners cannot restore it.
func TestSaveWaitingDraftExpiresOnEndOrReplacement(t *testing.T) {
	s, us, _, item, now := historyFixture(t)
	ctx := t.Context()
	user, err := s.CreateUser(ctx, "other-pause@example.com", "other-pause@example.com", "UTC", now)
	if err != nil {
		t.Fatal(err)
	}
	for _, replace := range []bool{false, true} {
		session, err := us.StartSession(ctx, []int64{item}, now)
		if err != nil {
			t.Fatal(err)
		}
		if err := us.SaveWaitingDraft(ctx, session, item, false, "up to here", now); err != nil {
			t.Fatal(err)
		}
		if err := s.For(user.ID).SaveWaitingDraft(ctx, session, item, false, "other person", now); !errors.Is(err, ErrIllegalTransition) {
			t.Fatalf("foreign write: %v", err)
		}
		if replace {
			_, err = us.StartSession(ctx, []int64{item}, now.Add(time.Minute))
		} else {
			err = us.EndSession(ctx, session, now.Add(time.Minute))
		}
		if err != nil {
			t.Fatal(err)
		}
		if err := us.SaveWaitingDraft(ctx, session, item, false, "late tab", now); !errors.Is(err, ErrIllegalTransition) {
			t.Fatalf("stale write: %v", err)
		}
		var drafts int
		if err := s.db.QueryRowContext(ctx, "SELECT count(*) FROM session_items WHERE answer_draft<>''").Scan(&drafts); err != nil || drafts != 0 {
			t.Fatalf("drafts remained after the session closed: %d, %v", drafts, err)
		}
	}
}

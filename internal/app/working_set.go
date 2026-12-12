package app

import (
	"context"
	"errors"
	"slices"

	"scry/internal/store"
)

func WorkingCap(scope int64) int {
	if scope != 0 {
		return 7
	}
	return 15
}

type Admission struct {
	Active, Cap, Pending, DailyLeft int
	Shown                           map[int64]int64
}

func (f Admission) Gated() bool { return f.Active >= f.Cap }

func (f Admission) room(mode store.StudyMode) int {
	if mode == store.StudyOverride {
		return f.DailyLeft
	}
	return max(0, min(f.DailyLeft, f.Cap-f.Active-f.Pending))
}

func (a *App) admission(ctx context.Context, u store.User, scope int64) (Admission, error) {
	us := a.Store.For(u.ID)
	f := Admission{Cap: WorkingCap(scope)}
	var err error
	f.Active, f.Pending, err = us.WorkingSet(ctx, scope)
	if err != nil {
		return f, err
	}
	today, err := us.PresentedOn(ctx, LearnerDay(u, a.now()))
	if err != nil {
		return f, err
	}
	f.DailyLeft = max(0, DailyNewCards-len(today))
	f.Shown, err = us.PresentedPending(ctx)
	return f, err
}

// StudyChoices describes the same eligibility used to plan a session,
// without opening one or presenting a card.
type StudyChoices struct {
	Due, New, Unseen, Practice, Paused, Override bool
}

func (a *App) StudyChoices(ctx context.Context, u store.User, scope int64) (StudyChoices, error) {
	us := a.Store.For(u.ID)
	reviews, fresh, err := us.StudyCandidates(ctx, EndOfDay(u, a.now()), scope, 1, newCandidates)
	if err != nil {
		return StudyChoices{}, err
	}
	f, err := a.admission(ctx, u, scope)
	if err != nil {
		return StudyChoices{}, err
	}
	c := StudyChoices{Due: len(reviews) > 0}
	for _, it := range fresh {
		_, seen := f.Shown[it.ID]
		c.Unseen = c.Unseen || !seen
		c.New = c.New || seen || f.room(store.StudyScheduled) > 0
	}
	c.Practice = !c.Due && f.Active > 0 && !c.New
	c.Paused = c.Practice && c.Unseen && f.Gated()
	c.Override = c.Paused && f.DailyLeft > 0
	return c, nil
}

func (a *App) ChooseStudy(ctx context.Context, u store.User, scope int64, mode store.StudyMode) (*store.StudySession, error) {
	if scope != 0 {
		if _, err := a.Store.For(u.ID).Idea(ctx, scope); err != nil {
			return nil, err
		}
	}
	return a.study(ctx, u, scope, true, mode)
}

func (a *App) startPractice(ctx context.Context, u store.User, scope int64) (*store.StudySession, error) {
	choices, err := a.StudyChoices(ctx, u, scope)
	if err != nil || !choices.Practice {
		return nil, err
	}
	us := a.Store.For(u.ID)
	active, err := us.ActivePractice(ctx, scope)
	if err != nil {
		return nil, err
	}
	p := store.SessionPlan{Scope: scope, Mode: store.StudyPractice, Now: a.now(), RequireOne: true}
	p.Items = a.practicePlan(active)
	if _, err := us.StartStudy(ctx, p); err != nil {
		if errors.Is(err, store.ErrNothingToStudy) {
			return nil, nil
		}
		return nil, err
	}
	return a.ResumeStudy(ctx, u)
}

func (a *App) practicePlan(active []store.Item) (items []int64) {
	budget := a.Cfg.SessionBudget.Seconds()
	// Each row is already ordered by pin, stability and most recent miss.
	// An exact text takes its highest priority line's slot, but works
	// through its eligible lines in sequence before moving to later lines.
	for len(active) > 0 && len(items) < 15 {
		pick := 0
		if group, ok := exactGroup(active[0]); ok {
			for i, item := range active[1:] {
				if g, ok := exactGroup(item); ok && g == group && item.LineNo < active[pick].LineNo {
					pick = i + 1
				}
			}
		}
		cost := cardCost(active[pick])
		if len(items) > 0 && cost > budget {
			break
		}
		items = append(items, active[pick].ID)
		budget -= cost
		active = slices.Delete(active, pick, pick+1)
	}
	return items
}

// PreviewQueue applies current eligibility to the not-yet-presented
// entries an API client can preview behind a held judgment or current card.
// It neither records a presentation nor changes the session.
func (a *App) PreviewQueue(ctx context.Context, u store.User, sess *store.StudySession) ([]store.SessionEntry, error) {
	first := slices.IndexFunc(sess.Entries, func(e store.SessionEntry) bool {
		return e.Review == nil && e.Item.Sched.Reps == 0
	})
	if first < 0 {
		return sess.Entries, nil
	}
	f, err := a.admission(ctx, u, sess.Scope)
	if err != nil {
		return nil, err
	}
	room := f.room(sess.Mode)
	out := make([]store.SessionEntry, first, len(sess.Entries))
	copy(out, sess.Entries[:first])
	for _, e := range sess.Entries[first:] {
		_, shown := f.Shown[e.Item.ID]
		if e.Review == nil && e.Item.Sched.Reps == 0 && !shown {
			if room <= 0 {
				continue
			}
			room--
		}
		out = append(out, e)
	}
	return out, nil
}

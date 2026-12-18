package app

import (
	"context"
	"errors"
	"slices"
	"sort"
	"strconv"
	"time"

	"scry/internal/store"
)

// [S111-1] Punch in and study: one interleaved session across every deck.
//
// Study never asks for a deck. It plans one session over every active
// deck (each top-level idea or starter set), sized to the session budget:
//
//  1. Room goes to due reviews first, most urgent first: lowest current
//     FSRS retrievability, then earliest due, from at most
//     ReviewCandidates of them.
//  2. Only the room left takes new cards (never reviewed, their time
//     come), pins, focused topics, then others, one accepted bridge within its class, then
//     goal matches and oldest, while the day's DailyNewCards first
//     presentations, counted across every session in the learner's time
//     zone, allow.
//  3. Alternate decks within each priority class; exhaust due reviews
//     before introducing anything new. Keep exact-text lines ordered
//     within each class.
const (
	// ReviewCandidates is how many due reviews a session plan considers.
	ReviewCandidates = 200
	// DailyNewCards is how many new cards may be presented in a day.
	DailyNewCards = 10
	// newCandidates is how many new cards a plan reads to fill its room.
	newCandidates    = 200
	learnSeconds     = 60
	maxLearnConcepts = 2
)

// LearnerDay is the learner's local date, the key of the daily limit.
func LearnerDay(u store.User, now time.Time) string {
	return now.In(u.Location()).Format("2006-01-02")
}

// cardCost is what a card spends of the session budget, in seconds.
func cardCost(it store.Item) float64 {
	if it.Exact {
		return exactSeconds
	}
	return itemSeconds
}

// planned is one card of a session plan.
type planned struct {
	store.StudyCandidate
	review bool
}

// exactGroup names the exact text a line belongs to; "" for any other card.
func exactGroup(it store.Item) (string, bool) {
	if !it.Exact || it.LineNo <= 0 {
		return "", false
	}
	return strconv.FormatInt(it.IdeaID, 10) + "\x00" + it.TextTitle, true
}

// planSession chooses and orders a session's cards (see the package
// comment above). reviews and fresh are the candidates as the store lists
// them; newLeft is how many first presentations the day still allows, and
// presented the new cards already presented today, which cost none.
func planSession(reviews, fresh []store.StudyCandidate, now time.Time, budget float64, newLeft int, presented map[int64]int64, needsLearn func(store.Item) bool) []planned {
	urgent := append([]store.StudyCandidate(nil), reviews...)
	sort.SliceStable(urgent, func(i, j int) bool {
		ri, rj := urgent[i].Sched.RetrievabilityAt(now), urgent[j].Sched.RetrievabilityAt(now)
		if ri != rj {
			return ri < rj
		}
		if !urgent[i].Sched.Due.Equal(urgent[j].Sched.Due) {
			return urgent[i].Sched.Due.Before(urgent[j].Sched.Due)
		}
		return urgent[i].ID < urgent[j].ID
	})
	// Reserve review slots by urgency before considering presentation order.
	spent := 0.0
	var revs []sessionOption
	for i := range urgent {
		c := &urgent[i]
		cost := cardCost(c.Item)
		if len(revs) >= 15 || (len(revs) > 0 && spent+cost > budget) {
			break
		}
		spent += cost
		revs = append(revs, sessionOption{StudyCandidate: c})
	}
	sort.SliceStable(revs, func(i, j int) bool {
		if revs[i].Priority() != revs[j].Priority() {
			return revs[i].Priority() > revs[j].Priority()
		}
		return revs[i].GoalPriority > revs[j].GoalPriority
	})
	var out []planned
	for len(revs) > 0 {
		c := takeNext(&revs, out)
		out = append(out, planned{*c.StudyCandidate, true})
	}
	// Even an exact review too long for the remaining time takes priority.
	if len(out) < len(urgent) || len(out) == 15 {
		return out
	}

	// Mix topics while there is still a choice. Shuffling just the few
	// cards that already fit can leave the whole session in one import.
	options := make([]sessionOption, 0, len(fresh))
	for i := range fresh {
		c := &fresh[i]
		_, free := presented[c.ID]
		cost := cardCost(c.Item)
		learn := needsLearn != nil && needsLearn(c.Item)
		if learn {
			cost += learnSeconds
		}
		options = append(options, sessionOption{c, cost, learn, free})
	}
	introduced := map[int64]bool{}
	for len(out) < 15 {
		// These limits only tighten as we go. The first card always fits
		// the time budget, even for a session shorter than a single card.
		options = slices.DeleteFunc(options, func(c sessionOption) bool {
			return (!c.free && newLeft <= 0) ||
				(len(out) > 0 && spent+c.cost > budget) ||
				(c.learn && !introduced[c.IdeaID] && len(introduced) >= maxLearnConcepts)
		})
		if len(options) == 0 {
			break
		}
		c := takeNext(&options, out)
		out = append(out, planned{*c.StudyCandidate, false})
		spent += c.cost
		if c.learn {
			introduced[c.IdeaID] = true
		}
		if !c.free {
			newLeft--
		}
	}
	return out
}

type sessionOption struct {
	*store.StudyCandidate
	cost        float64
	learn, free bool
}

// takeNext consumes one eligible card. Break a topic streak only within
// the leading priority class. Reviews and introductions use separate pools.
func takeNext(pool *[]sessionOption, out []planned) sessionOption {
	options := *pool
	first := options[0]
	pick := 0
	if len(out) > 0 && first.Deck == out[len(out)-1].Deck {
		for i, c := range options {
			if c.Priority() != first.Priority() || c.AcceptedStep != first.AcceptedStep || c.GoalPriority != first.GoalPriority {
				break
			}
			if c.Deck != first.Deck {
				pick = i
				break
			}
		}
	}
	if group, ok := exactGroup(options[pick].Item); ok {
		for i, c := range options {
			if g, ok := exactGroup(c.Item); ok && g == group && c.LineNo < options[pick].LineNo {
				pick = i
			}
		}
	}
	choice := options[pick]
	*pool = slices.Delete(options, pick, pick+1)
	return choice
}

// Study returns the learner's open session, or starts one across every
// deck ([S111-1]). It returns nil when no card is eligible.
func (a *App) Study(ctx context.Context, u store.User) (*store.StudySession, error) {
	return a.study(ctx, u, 0, false, store.StudyScheduled)
}

// StudyAll is "Study all decks": it leaves a focused session for one
// across every deck. A session already across every deck goes on.
func (a *App) StudyAll(ctx context.Context, u store.User) (*store.StudySession, error) {
	return a.study(ctx, u, 0, true, store.StudyScheduled)
}

// StudyIdea is "Study this idea" in Library: a focused session over only
// that idea and the ideas inside it, under the same rules. A session
// already focused on it goes on. Another learner's idea, or one removed, is
// store.ErrNotFound. With nothing eligible in the idea it returns nil and
// leaves the open session as it was.
func (a *App) StudyIdea(ctx context.Context, u store.User, ideaID int64) (*store.StudySession, error) {
	if _, err := a.Store.For(u.ID).Idea(ctx, ideaID); err != nil {
		return nil, err
	}
	return a.study(ctx, u, ideaID, true, store.StudyScheduled)
}

// study goes on with the open session or plans a new one over scope (0:
// every deck). switching asks for a session over scope: an open session
// over another scope is replaced (when anything in scope is eligible);
// without it the open session goes on whatever its scope, so every
// redirect back to /study keeps a focused session going.
func (a *App) study(ctx context.Context, u store.User, scope int64, switching bool, mode store.StudyMode) (*store.StudySession, error) {
	us := a.Store.For(u.ID)
	s, err := us.ActiveSession(ctx)
	if err != nil {
		return nil, err
	}
	if s != nil {
		live := s.Current() != nil || s.Phase() != store.PhaseAsking
		if live && (mode == s.Mode || mode == store.StudyScheduled) && (!switching || s.Scope == scope) {
			s, err = a.presentCurrent(ctx, u, s, true)
			if err != nil || s == nil || s.Current() != nil || s.Phase() != store.PhaseAsking {
				return s, err
			}
			scope = s.Scope
			live = false
		}
		if !live {
			if err := us.EndSession(ctx, s.ID, a.now()); err != nil && !errors.Is(err, store.ErrIllegalTransition) {
				return nil, err
			}
		}
	}
	if mode == store.StudyPractice {
		return a.startPractice(ctx, u, scope)
	}
	p, err := a.scheduledPlan(ctx, u, scope, mode)
	if err != nil || len(p.Items) == 0 {
		return nil, err
	}
	if _, err := us.StartStudy(ctx, p); err != nil {
		if errors.Is(err, store.ErrNothingToStudy) {
			return nil, nil
		}
		return nil, err
	}
	return a.ResumeStudy(ctx, u)
}

func (a *App) scheduledPlan(ctx context.Context, u store.User, scope int64, mode store.StudyMode) (store.SessionPlan, error) {
	us := a.Store.For(u.ID)
	p := store.SessionPlan{Scope: scope, Mode: mode, Now: a.now(), RequireOne: true}
	now := p.Now
	reviews, fresh, err := us.StudyCandidates(ctx, EndOfDay(u, now), scope, ReviewCandidates, newCandidates)
	if err != nil {
		return p, err
	}
	day := LearnerDay(u, now)
	facts, err := a.admission(ctx, u, scope)
	if err != nil {
		return p, err
	}
	if mode == store.StudyOverride && (!facts.Gated() || facts.DailyLeft == 0) {
		return p, nil
	}
	left := facts.room(mode)
	var needsLearn func(store.Item) bool
	if a.Cfg.LearnFirst && len(fresh) > 0 {
		runs, err := us.CandidateLearnLevels(ctx, fresh)
		if err != nil {
			return p, err
		}
		needsLearn = func(it store.Item) bool { return needsLearnFirst(it, runs[it.ID]) }
	}
	plan := planSession(reviews, fresh, now, a.Cfg.SessionBudget.Seconds(), left, facts.Shown, needsLearn)
	if len(plan) == 0 {
		return p, nil
	}
	p.Day, p.DailyNew, p.WorkingCap, p.DueBefore = day, DailyNewCards, facts.Cap, EndOfDay(u, now)
	for _, c := range plan {
		p.Items = append(p.Items, c.ID)
	}
	return p, nil
}

// ResumeStudy exposes the open session without planning another one. In
// particular the API uses it to show the next card after grading.
func (a *App) ResumeStudy(ctx context.Context, u store.User) (*store.StudySession, error) {
	s, err := a.Store.For(u.ID).ActiveSession(ctx)
	if err != nil {
		return nil, err
	}
	return a.presentCurrent(ctx, u, s, true)
}

func (a *App) presentCurrent(ctx context.Context, u store.User, s *store.StudySession, show bool) (*store.StudySession, error) {
	us := a.Store.For(u.ID)
	now := a.now()
	for s != nil && s.Phase() == store.PhaseAsking {
		cur := s.Current()
		if cur == nil {
			break
		}
		if cur.VariantGroup != 0 && !s.Mode.IsPractice() {
			changed, err := us.PromoteVerification(ctx, s.ID, cur.Item.ID, cur.VariantGroup, now)
			if err != nil {
				return nil, err
			}
			if changed {
				s, err = us.ActiveSession(ctx)
				if err != nil {
					return nil, err
				}
				continue
			}
		}
		var allowed bool
		var err error
		switch {
		case s.Mode.IsPractice():
			allowed, err = us.CheckPractice(ctx, s.ID, cur.Item.ID, now)
		case cur.Item.Sched.Reps > 0:
			return s, nil
		default:
			allowed, err = us.PresentNew(ctx, s.ID, cur.Item.ID, LearnerDay(u, now), now, DailyNewCards, WorkingCap(s.Scope), show)
		}
		if err != nil || allowed {
			return s, err
		}
		s, err = us.ActiveSession(ctx)
		if err != nil {
			return nil, err
		}
	}
	return s, nil
}

package app

import (
	"context"
	"errors"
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
//     come), pins first, one accepted bridge within its pin class, then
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
	spent := 0.0
	fits := func(c float64, n int) bool {
		// The first card always fits, so a budget smaller than one card
		// still studies something.
		if n >= 15 || (n > 0 && spent+c > budget) {
			return false
		}
		spent += c
		return true
	}
	var revs, news []planned
	for _, c := range urgent {
		if !fits(cardCost(c.Item), len(revs)) {
			break
		}
		revs = append(revs, planned{c, true})
	}
	if len(revs) < len(urgent) {
		// A review that needs the next session (e.g. a 30-second exact
		// line with only 20 seconds left) still takes priority over new.
		return interleave(revs, nil)
	}
	introduced := map[int64]bool{}
	for _, c := range fresh {
		_, free := presented[c.ID]
		if !free && newLeft <= 0 {
			continue
		}
		cost := cardCost(c.Item)
		learn := needsLearn != nil && needsLearn(c.Item)
		if learn {
			if !introduced[c.IdeaID] && len(introduced) >= maxLearnConcepts {
				continue
			}
			cost += learnSeconds // the lesson, then a separate recall
		}
		if fits(cost, len(revs)+len(news)) {
			if learn {
				introduced[c.IdeaID] = true
			}
			news = append(news, planned{c, false})
			if !free {
				newLeft--
			}
		}
	}
	return interleave(revs, news)
}

// Pins and goals change the order of the selected reviews, never which urgent reviews
// fit. New cards already arrive pinned first. Alternate decks within each
// priority group, maintaining exact-text line order.
func interleave(revs, news []planned) []planned {
	sort.SliceStable(revs, func(i, j int) bool {
		if revs[i].Pinned != revs[j].Pinned {
			return revs[i].Pinned
		}
		return revs[i].GoalPriority > revs[j].GoalPriority
	})
	out := make([]planned, 0, len(revs)+len(news))
	var last int64
	first := true
	pick := func(pool []planned, sameDeck bool) int {
		for i, c := range pool {
			if c.Pinned != pool[0].Pinned {
				break
			}
			if first || (c.Deck == last) == sameDeck {
				return i
			}
		}
		return -1
	}
	take := func(pool *[]planned, i int) planned {
		c := (*pool)[i]
		*pool = append((*pool)[:i:i], (*pool)[i+1:]...)
		return c
	}
	for len(revs)+len(news) > 0 {
		pool := &revs
		if len(revs) == 0 {
			pool = &news
		}
		i := pick(*pool, false)
		if i < 0 {
			i = 0
		}
		c := take(pool, i)
		// Keep exact lines in order without borrowing from another class.
		if g, ok := exactGroup(c.Item); ok {
			c = earliestLine(c, g, *pool)
		}
		out = append(out, c)
		last, first = c.Deck, false
	}
	return out
}

// earliestLine swaps c for the earliest line of its exact text still in
// the pools, putting c back in its pool.
func earliestLine(c planned, group string, pool []planned) planned {
	best, at := c, -1
	for i, o := range pool {
		if g, ok := exactGroup(o.Item); ok && g == group && o.LineNo < best.LineNo {
			best, at = o, i
		}
	}
	if at >= 0 {
		pool[at] = c
	}
	return best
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

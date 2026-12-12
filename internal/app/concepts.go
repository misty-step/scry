package app

import (
	"context"
	"strings"

	"scry/internal/store"
)

// ConceptQuery selects one page of concepts. An empty state includes all three.
type ConceptQuery struct {
	State, Search string
	Page, Limit   int
	Pinned        bool
}

type ConceptRow struct {
	ID, ParentID, PausedID int64
	Title, Topic, Summary  string
	Cards, New, ReviewsDue int
	Paused, Pinned         bool
	Mastery                Mastery
}

type ConceptPage struct {
	Rows                                                 []ConceptRow
	Topics, Concepts, Cards, Queued, Learning, Mastering int
	Matches, Page, Pages                                 int
}

// Concepts counts each owned card once, under its immediate concept. A
// folder without cards of its own contributes to Topics but not Concepts.
func (a *App) Concepts(ctx context.Context, u store.User, q ConceptQuery) (ConceptPage, error) {
	var state int
	switch strings.ToLower(q.State) {
	case "queued":
		state = 1
	case "learning":
		state = 2
	case "mastering":
		state = 3
	}
	if q.Limit <= 0 {
		q.Limit = 24
	}
	result, err := a.Store.For(u.ID).Concepts(ctx, store.ConceptFilter{
		State: state, Search: strings.TrimSpace(q.Search), Before: EndOfDay(u, a.now()),
		Page: max(q.Page, 1), Limit: min(q.Limit, 100), Pinned: q.Pinned,
	})
	if err != nil {
		return ConceptPage{}, err
	}
	p := ConceptPage{
		Topics: result.Topics, Concepts: result.Concepts, Cards: result.Cards,
		Queued: result.Queued, Mastering: result.Mastering, Learning: result.Concepts - result.Queued - result.Mastering,
		Matches: result.Matches, Page: result.Page, Pages: result.Pages,
	}
	for _, r := range result.Rows {
		m := conceptStanding(r.Level, r.State)
		p.Rows = append(p.Rows, ConceptRow{
			ID: r.ID, ParentID: r.ParentID, Title: r.Title, Topic: r.Topic, Summary: r.Summary,
			Cards: r.Cards, New: r.New, ReviewsDue: r.ReviewsDue, Paused: r.Paused, PausedID: r.PausedID, Pinned: r.Pinned, Mastery: m,
		})
	}
	return p, nil
}

// ConceptMastery uses the same direct cards as the browsable concept index.
func (a *App) ConceptMastery(ctx context.Context, u store.User, ideaID int64) (Mastery, error) {
	level, state, err := a.Store.For(u.ID).ConceptStanding(ctx, ideaID)
	if err != nil {
		return Mastery{}, err
	}
	return conceptStanding(level, state), nil
}

func conceptStanding(level, state int) Mastery {
	m := Mastery{Level: level, State: Learning}
	switch state {
	case 1:
		m.State = Queued
	case 3:
		m.State = Mastering
	}
	return m
}

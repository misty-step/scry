package app

import (
	"context"
	"encoding/json"
	"errors"

	"scry/internal/ai"
	"scry/internal/store"
	"scry/internal/studio"
)

// Where a concept's step diagram came from.
const (
	DiagramFromLearn   = "learn"   // generated for this card, in its Learn stage only
	DiagramFromIdea    = "idea"    // attached to the learner's idea (PUT /api/v1/ideas/{id}/diagram)
	DiagramFromCurated = "curated" // a reviewed built-in matched by concept or topic title
)

// ConceptDiagram is the step diagram a learner sees for one of their
// ideas: the spec attached to the idea itself, else a curated one matched
// by the idea's title, then its topic's. A stored spec that no longer
// validates is skipped (and logged), never drawn.
func (a *App) ConceptDiagram(ctx context.Context, us *store.UserStore, idea int64) (*studio.Diagram, string) {
	if raw, err := us.IdeaDiagram(ctx, idea); err == nil {
		d, perr := studio.ParseDiagram(raw)
		if perr == nil {
			return d, DiagramFromIdea
		}
		a.Log.WarnContext(ctx, "stored diagram no longer validates", "idea", idea, "err", perr)
	} else if !errors.Is(err, store.ErrNotFound) {
		a.Log.ErrorContext(ctx, "read idea diagram", "idea", idea, "err", err)
	}
	place, err := us.IdeaPlace(ctx, idea)
	if err != nil {
		return nil, ""
	}
	if d, ok := studio.CuratedDiagram(place.Title, place.Topic); ok {
		return d, DiagramFromCurated
	}
	return nil, ""
}

// AttachDiagram validates raw as a diagram_steps_v1 spec and stores it on
// one of the learner's ideas, replacing any earlier one. An invalid spec is
// a *FieldError naming the field ("diagram.steps[2].caption").
func (a *App) AttachDiagram(ctx context.Context, us *store.UserStore, idea int64, raw []byte) (*studio.Diagram, error) {
	if _, err := us.Idea(ctx, idea); err != nil {
		return nil, err
	}
	d, err := studio.ParseDiagram(raw)
	if err != nil {
		var de *studio.DiagramError
		if errors.As(err, &de) {
			field := "diagram"
			if de.Field != "diagram" {
				field += "." + de.Field
			}
			return nil, fieldErr(field, de.Msg)
		}
		return nil, err
	}
	// Store the normalized form: exactly the fields the renderer reads.
	body, err := json.Marshal(d)
	if err != nil {
		return nil, err
	}
	if err := us.SetIdeaDiagram(ctx, idea, body, a.now()); err != nil {
		return nil, err
	}
	return d, nil
}

// LearnDiagram draws a card-specific plate only when teaching and no
// authored visual is available. The private cache coalesces reloads and
// invalidates on edits; a generated card plate never overwrites a concept.
func (a *App) LearnDiagram(ctx context.Context, u store.User, it store.Item, example string) *studio.Diagram {
	drawer, ok := a.Explainer.(ai.LearnDiagrammer)
	if !ok {
		return nil
	}
	in, _ := a.learnInput(ctx, a.Store.For(u.ID), it)
	in.Example = example
	model := ai.ExplainModel(a.Explainer)
	return tutorCached(ctx, a, u.ID, it.IdeaID, "learn-diagram-v2", []any{in, model}, (*studio.Diagram)(nil), ai.LearnDiagramTimeout,
		func(work context.Context) (*studio.Diagram, bool) {
			reservation, err := a.reserve(work, u.ID, BudgetMicros(model, explainInTokens, ai.LearnDiagramMaxTokens))
			if err != nil {
				return nil, false
			}
			d, use, err := drawer.LearnDiagram(work, model, in)
			if use.Model != "" {
				a.settle(u.ID, reservation, "judge", use, 0)
			}
			if err != nil || d == nil || d.Validate() != nil || !d.HasVisualSteps() {
				a.Log.WarnContext(work, "learn diagram unavailable", "item", it.ID, "err", err)
				return nil, false
			}
			a.Log.InfoContext(work, "learn diagram generated", "item", it.ID, "model", use.Model, "steps", len(d.Steps))
			return d, true
		})
}

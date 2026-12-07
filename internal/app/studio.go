package app

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"scry/internal/ai"
	"scry/internal/references"
	"scry/internal/store"
	"scry/internal/studio"
)

type ConceptStudio struct {
	Idea                    store.Idea
	Lesson                  studio.Lesson
	Figure                  *studio.Figure
	References              []references.Reference
	Cards                   []store.Item
	Stable, Reviews         int
	Materials               []store.Resource
	Prerequisites, BuildsOn []store.StudioNeighbor
	Foundations, Dependents []store.ConceptNeighbor
}

func (a *App) ConceptStudio(ctx context.Context, u store.User, id, cardID int64) (ConceptStudio, error) {
	us := a.Store.For(u.ID)
	idea, err := us.Idea(ctx, id)
	if err != nil {
		return ConceptStudio{}, err
	}
	cards, err := us.StudioCards(ctx, id)
	if err != nil {
		return ConceptStudio{}, err
	}
	view := ConceptStudio{Idea: idea, Cards: cards}
	if view.Stable, view.Reviews, err = us.StudioProgress(ctx, id); err != nil {
		return ConceptStudio{}, err
	}
	if view.Materials, err = us.IdeaResources(ctx, id); err != nil {
		return ConceptStudio{}, err
	}
	if view.Prerequisites, view.BuildsOn, err = us.StudioNeighbors(ctx, id); err != nil {
		return ConceptStudio{}, err
	}
	if view.Foundations, view.Dependents, err = us.ConceptNeighbors(ctx, id); err != nil {
		return ConceptStudio{}, err
	}
	topic := studio.Topic{Title: idea.Title}
	if idea.ParentID != 0 {
		parent, err := us.Idea(ctx, idea.ParentID)
		if err != nil {
			return ConceptStudio{}, err
		}
		topic.Parent = parent.Title
	}
	var sample store.Item
	if len(cards) > 0 {
		sample = cards[0]
	}
	if cardID != 0 && cardID != sample.ID {
		if card, err := us.Item(ctx, cardID); err == nil && card.IdeaID == idea.ID {
			sample = card
		}
	}
	topic.Prompt = ai.Clip(ai.PlainLine(sample.Prompt), 150)
	topic.Answer = ai.Clip(ai.PlainLine(sample.Answer), 235)
	refResults := make(chan []references.Reference, 1)
	go func() { refResults <- a.studioReferences(ctx, u.ID, idea, topic) }()
	view.Lesson, view.Figure = studio.Curated(idea.Title)
	if view.Lesson.Intuition == "" {
		view.Lesson = a.studioLesson(ctx, u.ID, idea, cards[:min(3, len(cards))])
	}
	view.References = <-refResults
	return view, ctx.Err()
}

func (a *App) studioReferences(ctx context.Context, uid int64, idea store.Idea, topic studio.Topic) []references.Reference {
	verifier, usesModel := a.Explainer.(ai.ReferenceVerifier)
	curated := references.Editorial(topic)
	input, _ := json.Marshal(topic)
	key := fmt.Sprintf("verified-v2/%t/%s", usesModel, input)
	return studioCached(ctx, a, uid, idea.ID, "references", key, func(ctx context.Context, stale []references.Reference) ([]references.Reference, time.Duration) {
		candidates := curated
		media, ok := a.References.(interface{ CanSearchMedia() bool })
		if a.References != nil && (len(curated) == 0 || (ok && media.CanSearchMedia() && !references.HasLearningMedia(curated))) {
			found, err := a.References.Find(ctx, topic)
			if err != nil {
				a.Log.WarnContext(ctx, "studio reference discovery incomplete", "idea", idea.ID, "err", err)
			}
			candidates = append(candidates, found...)
		}
		refs := references.Select(topic, candidates)
		if usesModel && len(refs) > 0 {
			reservation, err := a.reserve(ctx, uid, a.ExplainBudget())
			if err != nil {
				return stale, 0
			}
			flags, usage, err := verifier.VerifyReferences(ctx, topic, refs)
			a.settle(uid, reservation, "judge", usage, 0)
			if err != nil || len(flags) != len(refs) {
				return stale, 0
			}
			var approved []references.Reference
			for i, ok := range flags {
				if ok {
					approved = append(approved, refs[i])
				}
			}
			refs = approved
		}
		if len(refs) < 3 {
			return refs, 5 * time.Minute
		}
		return refs, 7 * 24 * time.Hour
	})
}

func (a *App) studioLesson(ctx context.Context, uid int64, idea store.Idea, cards []store.Item) studio.Lesson {
	in := ai.StudioInput{Title: ai.Clip(idea.Title, 200), Summary: ai.Clip(ai.PlainLine(idea.Summary), 360)}
	if len(cards) > 0 {
		for _, card := range cards {
			in.Cards = append(in.Cards, ai.StudioCard{Prompt: ai.Clip(ai.PlainLine(card.Prompt), 150), Answer: ai.Clip(ai.PlainLine(card.Answer), 235)})
		}
	}
	fallback := studio.Lesson{Intuition: in.Summary}
	if len(in.Cards) > 0 {
		if fallback.Intuition == "" {
			fallback.Intuition = in.Cards[0].Answer
		}
		fallback.Example = in.Cards[0].Prompt + " " + in.Cards[0].Answer
	}
	if a.Cfg.TestMode {
		fallback.Why = "Connecting the answer to something you already know gives you another way to recall it."
		return fallback
	}
	teacher, ok := a.Explainer.(ai.StudioExplainer)
	if !ok {
		return fallback
	}
	raw, _ := json.Marshal(in)
	return studioCached(ctx, a, uid, idea.ID, "lesson", string(raw), func(ctx context.Context, stale studio.Lesson) (studio.Lesson, time.Duration) {
		reservation, err := a.reserve(ctx, uid, a.ExplainBudget())
		if err != nil {
			return fallback, 0
		}
		work, cancel := context.WithTimeout(ctx, ai.ExplainTimeout)
		defer cancel()
		lesson, usage, err := teacher.TeachConcept(work, in)
		a.settle(uid, reservation, "judge", usage, 0)
		if err == nil {
			return lesson, 30 * 24 * time.Hour
		}
		a.Log.WarnContext(ctx, "studio explanation unavailable", "idea", idea.ID, "err", err)
		if stale.Why != "" {
			return stale, 5 * time.Minute
		}
		return fallback, 5 * time.Minute
	})
}

func studioCached[T any](ctx context.Context, a *App, uid, ideaID int64, kind, input string, load func(context.Context, T) (T, time.Duration)) T {
	fingerprint := fmt.Sprintf("%x", sha256.Sum256([]byte("studio-v1\x00"+input)))
	us := a.Store.For(uid)
	read := func(ctx context.Context) (value T, fresh bool) {
		raw, expires, err := us.StudioCache(ctx, ideaID, kind, fingerprint)
		if err != nil {
			a.Log.WarnContext(ctx, "studio cache read failed", "kind", kind, "idea", ideaID, "err", err)
		}
		if len(raw) != 0 && json.Unmarshal(raw, &value) == nil {
			fresh = a.now().Before(expires)
		}
		return
	}
	if value, fresh := read(ctx); fresh {
		return value
	}
	key := fmt.Sprintf("%d/%d/%s/%s", uid, ideaID, kind, fingerprint)
	result := a.studioLoads.DoChan(key, func() (result any, err error) {
		defer func() {
			if recover() != nil {
				a.Log.Error("studio loader panicked", "kind", kind, "idea", ideaID)
				var zero T
				result = zero
			}
		}()
		work, cancel := context.WithTimeout(context.WithoutCancel(ctx), 12*time.Second)
		defer cancel()
		stale, fresh := read(work)
		if fresh {
			return stale, nil
		}
		value, ttl := load(work, stale)
		if ttl != 0 {
			raw, err := json.Marshal(value)
			if err == nil {
				err = us.SaveStudioCache(work, ideaID, kind, fingerprint, raw, a.now().Add(ttl))
			}
			if err != nil {
				a.Log.WarnContext(work, "studio cache write failed", "kind", kind, "idea", ideaID, "err", err)
			}
		}
		return value, nil
	})
	select {
	case output := <-result:
		return output.Val.(T)
	case <-ctx.Done():
		var zero T
		return zero
	}
}

// StudioStepLabels supplies labels for the built-in reading path.
func StudioStepLabels(lesson studio.Lesson) [3]string {
	labels := [3]string{"Core idea", "Why it works", "Worked example"}
	for i, step := range lesson.Steps {
		if strings.TrimSpace(step) != "" {
			labels[i] = step
		}
	}
	return labels
}

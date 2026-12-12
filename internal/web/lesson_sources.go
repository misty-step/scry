package web

import (
	"context"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/references"
	"scry/internal/store"
	"scry/internal/studio"
)

// Read the learner's own materials afresh, even when the lesson came
// from the seven-day tutor cache. A saved URL outlives the suggestion.
type lessonSources struct {
	IdeaID    int64
	CSRF      string
	Links     []lessonSource
	Materials *connectedView
}

func (s lessonSources) Count() int {
	n := len(s.Links)
	if s.Materials != nil {
		n += len(s.Materials.Resources)
	}
	return n
}

type lessonSource struct {
	references.Reference
	Saved bool
}

func sourcesFor(ctx context.Context, c *rc, idea int64, refs []references.Reference) (lessonSources, error) {
	out := lessonSources{IdeaID: idea, CSRF: c.sess.CSRF}
	materials, err := c.us.IdeaResources(ctx, idea)
	if err != nil {
		return out, err
	}
	saved := map[string]bool{}
	for _, m := range materials {
		saved[m.URL] = true
	}
	for _, ref := range refs {
		out.addLink(ref, saved[ref.URL])
	}
	return out, nil
}

func (out *lessonSources) addLink(ref references.Reference, saved bool) {
	ref.Title = ai.Clip(ref.Title, app.MaxResourceTitleChars)
	ref.Summary = ai.Clip(ref.Summary, app.MaxResourceBodyChars)
	if _, err := app.StudyMaterial(app.AgentResource{Title: ref.Title, Kind: "link", URL: ref.URL, Body: ref.Summary}); err == nil && ref.URL != "" {
		out.Links = append(out.Links, lessonSource{ref, saved})
	}
}

// Read private notes only for the rendered teaching step. They are never
// part of the lesson, diagram, tutor or search inputs.
func teachingSources(ctx context.Context, c *rc, stage app.LearnStage) (lessonSources, error) {
	const limit = 5
	out := lessonSources{IdeaID: stage.Item.IdeaID, CSRF: c.sess.CSRF}
	materials, err := c.us.LessonMaterials(ctx, stage.Item.ID, limit)
	if err != nil {
		return out, err
	}
	var kept []store.Resource
	seen := map[string]bool{}
	for _, m := range materials {
		if m.URL != "" && seen[m.URL] {
			continue
		}
		seen[m.URL] = true
		if m.ID == stage.Item.Material.ID {
			m.Kind = "Source"
		} else if m.Kind == "explainer" {
			m.Kind = "Note"
		}
		kept = append(kept, m)
	}
	out.Materials = newConnected(kept)
	// Match reviewed links locally. A named card takes priority over its deck.
	topic := references.TutorCardTopic(stage.Item.Prompt, stage.Item.Answer, stage.Concept)
	if topic.Title == "" && studio.IsOutlineChunk(stage.Concept) {
		topic.Title, topic.Parent = stage.Concept, stage.Topic
	}
	for _, ref := range references.SelectTutor(topic, references.TutorEditorial(topic)) {
		if out.Count() < limit && !seen[ref.URL] {
			out.addLink(ref, false)
		}
	}
	return out, nil
}

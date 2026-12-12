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

// Display a saved suggestion once, keeping its saved state alongside the
// matching reference. Other private notes never enter the cached lesson.
func (out *lessonSources) includeMaterials(materials []store.Resource, cited int64) {
	var kept []store.Resource
	seen := map[string]bool{}
	for _, ref := range out.Links {
		seen[ref.URL] = true
	}
	for _, m := range materials {
		if m.URL != "" && seen[m.URL] {
			continue
		}
		seen[m.URL] = true
		if m.ID == cited {
			m.Kind = "Source"
		} else if m.Kind == "explainer" {
			m.Kind = "Note"
		}
		kept = append(kept, m)
	}
	out.Materials = newConnected(kept)
}

const lessonSourceLimit = 5

// Read private notes only for the rendered teaching step. They are never
// part of the lesson, diagram, tutor or search inputs.
func teachingSources(ctx context.Context, c *rc, stage app.LearnStage) (lessonSources, error) {
	out := lessonSources{IdeaID: stage.Item.IdeaID, CSRF: c.sess.CSRF}
	materials, err := c.us.LessonMaterials(ctx, stage.Item.ID, lessonSourceLimit)
	if err != nil {
		return out, err
	}
	out.includeMaterials(materials, stage.Item.Material.ID)
	// Match reviewed links locally. A named card takes priority over its deck.
	topic := references.TutorCardTopic(stage.Item.Prompt, stage.Item.Answer, stage.Concept)
	if topic.Title == "" && studio.IsOutlineChunk(stage.Concept) {
		topic.Title, topic.Parent = stage.Concept, stage.Topic
	}
	out.suggest(topic)
	return out, nil
}

// Include a few editorial links after the learner's own notes and sources.
// Never drop an existing material to make room for a suggestion.
func (out *lessonSources) suggest(topic studio.Topic) {
	seen := map[string]bool{}
	if out.Materials != nil {
		for _, m := range out.Materials.Resources {
			seen[m.URL] = true
		}
	}
	for _, ref := range references.SelectTutor(topic, references.TutorEditorial(topic)) {
		if out.Count() >= lessonSourceLimit {
			break
		}
		if !seen[ref.URL] {
			out.addLink(ref, false)
			seen[ref.URL] = true
		}
	}
}

package web

import (
	"context"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/references"
	"scry/internal/studio"
)

// Read the learner's own materials afresh, even when the lesson came
// from the seven-day tutor cache. A saved URL outlives the suggestion.
type lessonSources struct {
	IdeaID int64
	CSRF   string
	Links  []lessonSource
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
		ref.Title = ai.Clip(ref.Title, app.MaxResourceTitleChars)
		ref.Summary = ai.Clip(ref.Summary, app.MaxResourceBodyChars)
		if _, err := app.StudyMaterial(app.AgentResource{Title: ref.Title, Kind: "link", URL: ref.URL, Body: ref.Summary}); err == nil && ref.URL != "" {
			out.Links = append(out.Links, lessonSource{ref, saved[ref.URL]})
		}
	}
	return out, nil
}

// Teaching should not submit a private card to an external search engine.
// Match reviewed links locally. A named card takes priority over its deck.
func lessonReferences(stage app.LearnStage) []references.Reference {
	topic := references.TutorCardTopic(stage.Item.Prompt, stage.Item.Answer, stage.Concept)
	if topic.Title == "" && studio.IsOutlineChunk(stage.Concept) {
		topic.Title, topic.Parent = stage.Concept, stage.Topic
	}
	return references.SelectTutor(topic, references.TutorEditorial(topic))
}

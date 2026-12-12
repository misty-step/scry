package web_test

import (
	"fmt"
	"strings"
	"testing"
)

// [CONCEPTS-1] The three states are stable, linkable views of the same
// private concepts. Teaching changes the index without a scheduled review.
func TestStory_CONCEPTS1_IndexFollowsLearning(t *testing.T) {
	w := newWorld(t)
	w.app.Cfg.LearnFirst = true
	b := w.browser()
	b.signUp("index@example.com")
	b.addSet("kitchen-numbers")
	page := b.mustGet("/library")
	has(t, page, "Queued 4", "Learning 0", "Mastering 0", "data-browse-topics", "data-search")
	for _, state := range []string{"queued", "learning", "mastering"} {
		has(t, page, `href="/library?state=`+state+`"`)
		filtered := b.mustGet("/library?state=" + state)
		has(t, filtered, `data-filter="`+state+`" aria-current="page"`)
		if state != "queued" {
			hasNot(t, filtered, "data-concept-row")
		}
	}
	hasNot(t, b.mustGet("/library?find=nonexistent&state=queued"), "data-concept-row")
	page = b.mustGet("/study")
	_, id := learnStage(t, page)
	has(t, page, "data-card-state>Queued")
	b.post("/study/learn/move", "item_id", learnID(id), "to", "teach")
	page = b.mustGet("/library?state=learning")
	has(t, page, "Learning 1", "Queued 3")
	if strings.Count(page, "data-concept-row") != 1 {
		t.Fatal("expected only the concept being learned")
	}
}

// Follow the archive link just as a learner would, keeping the numbered
// hierarchy and the card-level library search covered by their own stories.
func browseTopics(t *testing.T, b *browser) string {
	t.Helper()
	has(t, b.mustGet("/library"), `data-browse-topics href="/library?view=topics"`)
	return b.mustGet("/library?view=topics")
}

func TestStory_CONCEPTS1_SearchKeepsStatePageAndPrivacy(t *testing.T) {
	w, b, token := agentWorld(t, "catalog@example.com")
	for i := 1; i <= 25; i++ {
		title := fmt.Sprintf("Octave %02d", i)
		w.addCards(token, title, title+"?", "sample")
	}
	other := w.browser()
	other.signUp("private@example.com")
	w.addCards(w.token("private@example.com"), "Octave secret", "Private?", "secret")
	page := b.mustGet("/library?find=Octave&state=queued")
	has(t, page, "Queued 25", "Octave 01", `rel="next" href="/library?find=Octave&page=2&state=queued"`, `href="/library?find=Octave&state=learning"`)
	hasNot(t, page, "Octave 25", "Octave secret")
	if strings.Count(page, "data-concept-row") != 24 {
		t.Fatal("index did not stop at 24")
	}
	last := b.mustGet("/library?find=Octave&state=queued&page=999")
	has(t, last, "Octave 25", `rel="prev" href="/library?find=Octave&state=queued"`)
	hasNot(t, last, "Octave 01", "Octave secret")
	hasNot(t, other.mustGet("/library"), "Octave 01")
}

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
	// [DAILY-5] The archive retains insertion order. Queued reverses it
	// across the whole result, including filtered and clamped pages.
	for _, view := range []struct {
		suffix      string
		first, last int
	}{
		{"", 1, 25},
		{"&state=queued", 25, 1},
	} {
		index := "/library?find=Octave" + view.suffix
		page := b.mustGet(index)
		has(t, page, "Queued 25", `rel="next" href="/library?find=Octave&page=2`+view.suffix+`"`, `href="/library?find=Octave&state=learning"`)
		last := b.mustGet(index + "&page=999")
		has(t, last, fmt.Sprintf("Octave %02d", view.last), `rel="prev" href="`+index+`"`)
		hasNot(t, page, fmt.Sprintf("Octave %02d", view.last), "Octave secret")
		hasNot(t, last, fmt.Sprintf("Octave %02d", view.first), "Octave secret")
		if strings.Count(page, "data-concept-row") != 24 || strings.Count(last, "data-concept-row") != 1 {
			t.Fatalf("%s: expected pages of 24 and one", index)
		}
		previous := -1
		step := 1
		if view.first > view.last {
			step = -1
		}
		for i := view.first; i != view.last; i += step {
			title := fmt.Sprintf("Octave %02d", i)
			at := strings.Index(page, title)
			if at <= previous {
				t.Fatalf("%s: %s missing or out of order", index, title)
			}
			previous = at
		}
	}
	hasNot(t, other.mustGet("/library"), "Octave 01")
}

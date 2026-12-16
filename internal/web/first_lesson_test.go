package web_test

import (
	"fmt"
	"net/http"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"scry/internal/store"
)

const recognitionQuestion = "Why can I recognize a word but struggle to recall it?"

// [FOCUS-1] A real question gets a small lesson before any decision about
// storage, on an empty account and in the middle of a different session.
func TestFOCUS1_FirstLessonThenOptionalPractice(t *testing.T) {
	for _, returning := range []bool{false, true} {
		t.Run(fmt.Sprintf("returning=%t", returning), func(t *testing.T) {
			w := newWorld(t)
			b := w.browser()
			const email = "first@example.com"
			b.signUp(email)
			lib := w.lib(email)
			if returning {
				b.addSet("nato-alphabet")
				b.mustGet("/study")
			}
			before, err := lib.ActiveSession(ctx)
			if err != nil || (before != nil) != returning {
				t.Fatalf("initial session: %+v, %v", before, err)
			}
			count, _, _ := lib.Counts(ctx, w.now())
			if !returning {
				has(t, b.mustGet("/study"), `href="/learn" data-create-own`)
			}
			has(t, b.mustGet("/learn"), "data-ask-input", "Start a lesson", "Queue for later")
			b.post("/learn", "q", recognitionQuestion)
			w.app.WaitDrafts()
			draft := b.path
			lesson := b.mustGet(draft)
			first, _, ok := strings.Cut(lesson, `<details class="draft-outline" data-draft-outline>`)
			if !ok {
				t.Fatal("expected a closed outline after the lesson")
			}
			has(t, first, "data-first-lesson", "Recognition gives you the word as a cue.", "hide the list", "Keep for practice")
			hasNot(t, first, "Approve all", "Shaped to you", "Dismiss", "data-answer-form", "Saved for practice")
			if returning {
				has(t, first, `href="/study?on=1">Resume study`)
			} else {
				has(t, first, "Ask another")
			}
			if got, _, _ := lib.Counts(ctx, w.now()); got != count {
				t.Fatalf("learning silently changed the library: %d to %d", count, got)
			}
			id := draftID(t, draft)
			questions, err := lib.Suggestions(ctx, id)
			if err != nil || len(questions) < 2 {
				t.Fatalf("draft questions: %v, %v", questions, err)
			}
			keep := fmt.Sprintf("/suggestions/%d/approve", questions[0].ID)
			_, saved := b.post(keep, "keep", "1")
			has(t, saved, "Saved for practice.", questions[0].Prompt, "Try it", "More questions")
			hasNot(t, saved, "Keep for practice")
			card := s139Item(t, lib, questions[0].Prompt)
			plain := fmt.Sprintf("/concepts/%d/check?card=%d", card.IdeaID, card.ID)
			check := fmt.Sprintf("%s&draft=%d", plain, id)
			has(t, saved, `href="`+check+`"`)
			if len(w.model.drafts) != 1 || w.model.judgeCalls() != 0 {
				t.Fatal("viewing or keeping a lesson should not spend another model call")
			}
			revisit := fmt.Sprintf("%s?saved=%d", draft, card.ID)
			back := `href="/learn">Ask another`
			if returning {
				back = `href="/study?on=1">Resume study`
			}
			checkLinks := func(page string) {
				t.Helper()
				has(t, page, back, `href="`+revisit+`"`, "Revisit lesson")
				hasNot(t, page, "Back to progress")
			}
			asking := b.mustGet(check)
			checkLinks(asking)
			token := regexp.MustCompile(`name="check_id" value="([^"]+)"`).FindStringSubmatch(asking)
			if token == nil {
				t.Fatal("missing check ID")
			}
			for _, tc := range []struct {
				token, answer string
				status        int
			}{
				{"expired", "A cue", http.StatusConflict},
				{token[1], "", http.StatusUnprocessableEntity},
				{token[1], "A cue", http.StatusOK},
			} {
				status, response := b.post(check, "check_id", tc.token, "answer", tc.answer)
				if status != tc.status {
					t.Fatalf("check returned %d, want %d", status, tc.status)
				}
				checkLinks(response)
			}
			has(t, b.mustGet(revisit), "Saved for practice.", questions[0].Prompt, `href="`+check+`"`)
			for _, source := range []string{"0", strconv.FormatInt(id+1, 10), fmt.Sprintf("%d&review=1", id)} {
				if status, _ := b.get(plain + "&draft=" + source); status != http.StatusNotFound {
					t.Errorf("invalid check origin %q returned %d", source, status)
				}
			}
			has(t, b.mustGet(plain), "Back to progress")
			if remaining, err := lib.Suggestions(ctx, id); err != nil || len(remaining) != len(questions)-1 {
				t.Fatalf("lost the remaining outline: %v, %v", remaining, err)
			}
			if got, _, _ := lib.Counts(ctx, w.now()); got != count+1 {
				t.Fatalf("wanted one new card, got %d", got-count)
			}
			if after, err := lib.ActiveSession(ctx); err != nil || !reflect.DeepEqual(after, before) {
				t.Fatalf("session changed while asking or practicing: %v, %v", after, err)
			}
			if returning {
				has(t, b.mustGet("/study?on=1"), before.Entries[0].Item.Prompt)
			}
		})
	}
}

// [FOCUS-1] A saved question remains the destination of the first lesson,
// even when a generated title and the learner's truncated label differ.
func TestFOCUS1_KeepAnswerOnTheSavedQuestion(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	const email = "later@example.com"
	b.signUp(email)
	lib := w.lib(email)
	const query = recognitionQuestion + " I can pick the right answer on a test but get stuck in conversation."
	status, topic := b.post("/learn/later", "q", query)
	if status != http.StatusOK || len(w.model.drafts) != 0 {
		t.Fatalf("saving unexpectedly called a model or returned %d", status)
	}
	has(t, topic, `name="q" value="`+query+`"`, "Teach me")
	idea, err := strconv.ParseInt(strings.TrimPrefix(b.path, "/library/ideas/"), 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	materials, err := lib.IdeaResources(ctx, idea)
	if err != nil || len(materials) != 1 {
		t.Fatalf("saved material: %v, %v", materials, err)
	}
	b.post("/learn", "q", query)
	w.app.WaitDrafts()
	page := b.mustGet(b.path)
	has(t, page, "data-first-lesson", "Recognition gives you the word")
	keep := regexp.MustCompile(`action="(/suggestions/\d+/approve)"`).FindStringSubmatch(page)
	if keep == nil {
		t.Fatal("missing approval")
	}
	_, saved := b.post(keep[1], "keep", "1")
	has(t, saved, "Saved for practice.", fmt.Sprintf("/concepts/%d/check?card=", idea))
	cards, err := lib.Items(ctx, idea)
	if err != nil || len(cards) != 1 || cards[0].IdeaID != idea || cards[0].Material.ID != materials[0].ID {
		t.Fatalf("reply filed on the wrong question: %v, %v", cards, err)
	}
}

// [FOCUS-1] Once a complete explanation arrives, the reader can stay on
// it even while further ideas arrive. Only the expanded outline polls.
func TestFOCUS1_ReadFirstIdeaWhileTheOutlineIsStillArriving(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	const email = "writing@example.com"
	b.signUp(email)
	lib := w.lib(email)
	draft, err := lib.CreateDraft(ctx, recognitionQuestion, "drafting", w.now())
	if err != nil {
		t.Fatal(err)
	}
	path := fmt.Sprintf("/learn/%d", draft)
	has(t, b.mustGet(path), "data-drafting", "Preparing your lesson")
	id, err := lib.AddSuggestion(ctx, store.Suggestion{
		DraftID: draft, Source: "Vocabulary", ParentTitle: "Vocabulary", IdeaTitle: "Recall",
		Prompt: "What makes recall harder?", Answer: "You must produce the word.", IdeaSummary: "Try it without a list.",
	}, w.now())
	if err != nil {
		t.Fatal(err)
	}
	page := b.mustGet(path)
	has(t, page, "data-first-lesson", "Try it without a list.", path+"?outline=1")
	hasNot(t, page, "data-drafting", "Approve all")
	has(t, b.mustGet(path+"?outline=1"), "data-drafting", "data-draft-outline open", "You must produce the word.")
	_, kept := b.post(fmt.Sprintf("/suggestions/%d/approve", id), "keep", "1")
	has(t, kept, "Try it without a list.", "Saved for practice.", "Try it")
	hasNot(t, kept, "data-drafting", "Preparing your lesson")
	other := w.browser()
	other.signUp("other-answer@example.com")
	if status, _ := other.get(path); status != http.StatusNotFound {
		t.Fatalf("another learner could see the lesson: %d", status)
	}
}

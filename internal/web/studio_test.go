package web_test

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"reflect"
	"strconv"
	"sync/atomic"
	"testing"

	"scry/internal/references"
	"scry/internal/store"
)

const studioPrompt = "How does elaborative interrogation help you learn a fact?"

func seedStudio(t *testing.T, w *world, email string) (*browser, store.Item) {
	t.Helper()
	b, token := s139Learner(t, w, email)
	body := fmt.Sprintf(`{"items":[
		{"question":%q,"answer":"Ask why the fact holds and explain it using what you already know.","idea":"Elaborative Interrogation"},
		{"question":"How do you decide what to prioritize?","answer":"Compare the costs and benefits.","idea":"Prioritization"}
	]}`, studioPrompt)
	if status, reply := w.api("POST", "/api/v1/items", token, body); status != http.StatusCreated {
		t.Fatalf("seed cards: %d %s", status, reply)
	}
	return b, s139Item(t, w.lib(email), studioPrompt)
}

type countedStudioReferences struct{ calls atomic.Int32 }

func (f *countedStudioReferences) Find(ctx context.Context, title string) ([]references.Reference, error) {
	f.calls.Add(1)
	return (references.Fixture{}).Find(ctx, title)
}

func TestConceptStudioRoundTripPreservesReviewQueueAndSchedule(t *testing.T) {
	w := newWorld(t)
	finder := &countedStudioReferences{}
	w.app.References = finder
	const email = "studio-loop@example.com"
	b, card := seedStudio(t, w, email)
	us := w.lib(email)
	waiting := b.mustGet("/study")
	hasNot(t, waiting, "Learn this concept")
	first, ok := b.current(waiting)
	if !ok || first.ID != card.ID {
		t.Fatalf("first card = %+v", first)
	}
	review := b.answer(card, "", "reveal", "1")
	before, err := us.ActiveSession(ctx)
	if err != nil || before.PendingReviewID == 0 {
		t.Fatalf("pending review: %+v %v", before, err)
	}
	concept := fmt.Sprintf("/concepts/%d", card.IdeaID)
	from := fmt.Sprintf("%s?from=study&card=%d&session=%d&review=%d", concept, card.ID, before.ID, before.PendingReviewID)
	has(t, review, from, "Learn this concept →", "No answer given.")
	hasNot(t, review, "Word comparison", "data-again")
	page := b.mustGet(from)
	has(t, page, "Concept Learning Studio", "← Back to review", "Practice cards for this concept", "Why it works", "Worked example",
		"data-studio-diagram", "data-studio-step", "target=\"_blank\" rel=\"noopener noreferrer\"", "Example illustration")
	reopened := fmt.Sprintf("/study?on=1&resume=%d&review=%d", before.ID, before.PendingReviewID)
	has(t, b.mustGet(reopened), "data-review", studioPrompt, "No answer given.")
	after, err := us.ActiveSession(ctx)
	if err != nil || !reflect.DeepEqual(before, after) || w.model.judgeCalls() != 1 {
		t.Fatalf("round trip changed the active review: %+v %v", after, err)
	}
	b.mustGet(concept)
	has(t, b.mustGet(fmt.Sprintf("/library/ideas/%d", card.IdeaID)), concept, "Learn this concept →")
	if finder.calls.Load() != 1 {
		t.Fatalf("reference lookup count = %d, want 1", finder.calls.Load())
	}
	if raw, _, err := us.StudioCache(ctx, card.IdeaID, "references", fmt.Sprintf("%x", sha256.Sum256([]byte("studio-v1\x00"+card.IdeaTitle)))); err != nil || len(raw) == 0 {
		t.Fatalf("persistent reference cache: %s %v", raw, err)
	}
	day := w.now().Format("2006-01-02")
	presented, _ := us.PresentedOn(ctx, day)
	scheduled, _ := us.Item(ctx, card.ID)
	if status, body := b.post(concept+"/practice", "card", strconv.FormatInt(card.ID, 10),
		"session", strconv.FormatInt(before.ID, 10), "review", strconv.FormatInt(before.PendingReviewID, 10)); status != 200 {
		t.Fatalf("open practice: %d %s", status, body)
	} else {
		has(t, body, studioPrompt, "← Back to review")
		hasNot(t, body, "Learn this concept →", "How do you decide what to prioritize?")
	}
	practice, err := us.ActiveSession(ctx)
	if err != nil || practice.ID == before.ID || practice.Scope != card.IdeaID || practice.Mode != store.StudyStudioPractice {
		t.Fatalf("not in supplemental concept practice: %+v %v", practice, err)
	}
	practiceReview := b.answer(card, "It connects a fact to prior knowledge.")
	has(t, practiceReview, "Practice only. Your review schedule hasn't changed.", "← Back to review")
	afterPractice, _ := us.Item(ctx, card.ID)
	stillPresented, _ := us.PresentedOn(ctx, day)
	history, _ := us.History(ctx, card.ID)
	if !reflect.DeepEqual(scheduled.Sched, afterPractice.Sched) || !reflect.DeepEqual(presented, stillPresented) || len(history) != 2 || !history[0].Practice {
		t.Fatalf("practice changed the schedule or introductions: history %+v", history)
	}
	b.mustGet(reopened)
	restored, _ := us.ActiveSession(ctx)
	// Practice appears in history, but the original pending review and queue are unchanged.
	if !reflect.DeepEqual(before, restored) {
		t.Fatalf("restored session differs: before %+v, after %+v", before, restored)
	}
	b.post("/study/next", "study_id", strconv.FormatInt(restored.ID, 10), "review_id", strconv.FormatInt(restored.PendingReviewID, 10))
	has(t, b.mustGet("/study?on=1"), "How do you decide what to prioritize?")
}

func TestConceptStudioPrivateAndEmptyConcept(t *testing.T) {
	w := newWorld(t)
	finder := &countedStudioReferences{}
	w.app.References = finder
	_, card := seedStudio(t, w, "studio-owner@example.com")
	b := w.browser()
	b.signUpNoCard("studio-other@example.com")
	foreign := fmt.Sprintf("/concepts/%d", card.IdeaID)
	if status, _ := b.get(foreign); status != 404 {
		t.Fatalf("another user's Studio returned %d", status)
	}
	if status, _ := b.post(foreign + "/practice"); status != 404 {
		t.Fatalf("another user's practice returned %d", status)
	}
	if finder.calls.Load() != 0 {
		t.Fatal("a foreign concept triggered reference discovery")
	}
	us := w.lib("studio-other@example.com")
	id, err := us.CreateIdea(ctx, 0, "A new idea", "", "test", w.now())
	if err != nil {
		t.Fatal(err)
	}
	path := fmt.Sprintf("/concepts/%d", id)
	has(t, b.mustGet(path), "Practice cards for this concept", "Back to Concepts")
	if status, body := b.post(path + "/practice"); status != 200 {
		t.Fatalf("empty practice = %d", status)
	} else {
		has(t, body, "This concept has no cards yet.")
	}
}

func TestConceptStudioBrowserSmoke(t *testing.T) {
	if os.Getenv("SCRY_BROWSER_SMOKE") != "1" {
		t.Skip("set SCRY_BROWSER_SMOKE=1 (needs Chrome and npm ci in scripts/)")
	}
	w := newWorld(t)
	finder := &countedStudioReferences{}
	w.app.References = finder
	for _, device := range []string{"desktop-light", "desktop-dark", "mobile-light", "mobile-dark"} {
		seedStudio(t, w, "studio-"+device+"@example.com")
	}
	cmd := exec.CommandContext(t.Context(), "node", "../../scripts/studio-smoke.cjs", w.srv.URL)
	out, err := cmd.CombinedOutput()
	t.Log(string(out))
	if err != nil {
		t.Fatal(err)
	}
	if count := finder.calls.Load(); count != 4 {
		t.Fatalf("reference discovery called %d times across four concepts and repeated visits", count)
	}
}

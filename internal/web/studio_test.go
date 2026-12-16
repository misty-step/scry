package web_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"reflect"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"scry/internal/ai"
	"scry/internal/references"
	"scry/internal/store"
	"scry/internal/studio"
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

func (f *countedStudioReferences) Find(ctx context.Context, topic studio.Topic) ([]references.Reference, error) {
	f.calls.Add(1)
	return (references.Fixture{}).Find(ctx, topic)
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
	has(t, review, from, "Learn this concept", "No answer given.")
	hasNot(t, review, "Word comparison", "data-again")
	page := b.mustGet(from)
	hasNot(t, page, "Card explorer", "Add study materials", "studio-learning-science.webp")
	has(t, page, "Back to review</a>", "Try again", "Example",
		"target=\"_blank\" rel=\"noopener noreferrer\"", studioPrompt)
	reopened := fmt.Sprintf("/study?on=1&resume=%d&review=%d", before.ID, before.PendingReviewID)
	has(t, b.mustGet(reopened), "data-review", studioPrompt, "No answer given.")
	after, err := us.ActiveSession(ctx)
	if err != nil || !reflect.DeepEqual(before, after) || w.model.judgeCalls() != 1 {
		t.Fatalf("round trip changed the active review: %+v %v", after, err)
	}
	b.mustGet(concept)
	has(t, b.mustGet(fmt.Sprintf("/library/ideas/%d", card.IdeaID)), concept, "Learn this concept")
	if finder.calls.Load() != 0 {
		t.Fatalf("curated Studio called reference discovery %d times", finder.calls.Load())
	}
	has(t, page, "Improving Students’ Learning With Effective Learning Techniques")
	other := s139Item(t, us, "How do you decide what to prioritize?")
	uncurated := fmt.Sprintf("/concepts/%d/studio", other.IdeaID)
	b.mustGet(uncurated)
	b.mustGet(uncurated)
	if finder.calls.Load() != 1 {
		t.Fatalf("uncurated reference lookup count = %d, want 1", finder.calls.Load())
	}
	var cached string
	if err := w.store.DB().QueryRow(`SELECT body FROM studio_cache WHERE user_id = ? AND idea_id = ? AND kind = 'references'`,
		w.user(email).ID, other.IdeaID).Scan(&cached); err != nil {
		t.Fatalf("read persistent reference cache: %v", err)
	}
	hasNot(t, cached, "search_query=", "scholar?q=")
	day := w.now().Format("2006-01-02")
	presented, _ := us.PresentedOn(ctx, day)
	scheduled, _ := us.Item(ctx, card.ID)
	if status, body := b.post(concept+"/practice", "card", strconv.FormatInt(card.ID, 10),
		"session", strconv.FormatInt(before.ID, 10), "review", strconv.FormatInt(before.PendingReviewID, 10)); status != 200 {
		t.Fatalf("open practice: %d %s", status, body)
	} else {
		has(t, body, studioPrompt, "Back to review")
		hasNot(t, body, "Learn this concept", "How do you decide what to prioritize?")
	}
	practice, err := us.ActiveSession(ctx)
	if err != nil || practice.ID == before.ID || practice.Scope != card.IdeaID || practice.Mode != store.StudyStudioPractice {
		t.Fatalf("not in supplemental concept practice: %+v %v", practice, err)
	}
	practiceReview := b.answer(card, "It connects a fact to prior knowledge.")
	has(t, practiceReview, "Practice only. Your review schedule hasn't changed.", "Back to review")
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
	for _, path := range []string{foreign, foreign + "/studio"} {
		if status, _ := b.get(path); status != 404 {
			t.Fatalf("another user's Studio at %s returned %d", path, status)
		}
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
	has(t, b.mustGet(path), "Practice concept", "Back to Topics</a>")
	if status, body := b.post(path + "/practice"); status != 200 {
		t.Fatalf("empty practice = %d", status)
	} else {
		has(t, body, "This concept has no cards yet.")
	}
}

func TestConceptStudioUsesScheduledAdmissionForNewCards(t *testing.T) {
	w := newWorld(t)
	const email = "studio-scheduled@example.com"
	b, card := seedStudio(t, w, email)
	us := w.lib(email)
	concept := fmt.Sprintf("/concepts/%d", card.IdeaID)
	has(t, b.mustGet(concept), "Back to Topics</a>")
	status, page := b.post(concept + "/practice")
	if status != http.StatusOK {
		t.Fatalf("open recall from Concepts: %d", status)
	}
	has(t, page, studioPrompt)
	hasNot(t, page, "Back to review", "How do you decide what to prioritize?")
	session, err := us.ActiveSession(ctx)
	if err != nil || session == nil || session.Scope != card.IdeaID || session.Mode != store.StudyScheduled ||
		len(session.Entries) != 1 || session.Entries[0].Item.ID != card.ID {
		t.Fatalf("expected one scheduled card for the concept, got %+v %v", session, err)
	}
	b.answer(card, "", "reveal", "1")
	reviewed, _ := us.Item(ctx, card.ID)
	if reviewed.Sched.Reps != 1 {
		t.Fatalf("scheduled recall did not record an introduction: %+v", reviewed.Sched)
	}
}

var multimediaConcepts = []struct{ Title, Plate string }{
	{"Montessori & Waldorf", "montessori-waldorf"},
	{"Rex Fundamentals", "rex-fundamentals"},
	{"Nicene Creed", "nicene-creed"},
	{"Cognitive & Memory Science", "cognitive-memory-science"},
	{"Vygotsky & Scaffolding", "vygotsky-scaffolding"},
	{"Learning Science", "learning-science"},
	{"Ozymandias", "ozymandias"},
	{"Systems & Agent Engineering (2026-11-28)", "systems-agent-engineering"},
	{"Agent & Harness Engineering", "agent-harness-engineering"},
	{"Gettysburg Address, opening", "gettysburg-address"},
	{"Elaborative Interrogation", "learning-science"},
	{"Pre-Testing Effect", "learning-science"},
}

type countedStudioTeacher struct {
	ai.FakeExplainer
	calls atomic.Int32
}

func (f *countedStudioTeacher) TeachConcept(context.Context, ai.StudioInput) (studio.Lesson, ai.Usage, error) {
	f.calls.Add(1)
	return studio.Lesson{}, ai.Usage{}, fmt.Errorf("unexpected model call for a curated concept")
}

func TestConceptStudioReferencesAndLessonsAreImmediateForCuratedConcepts(t *testing.T) {
	w := newWorld(t)
	finder, teacher := &countedStudioReferences{}, &countedStudioTeacher{}
	w.app.References, w.app.Explainer = finder, teacher
	const email = "studio-multimedia@example.com"
	b := w.browser()
	b.signUpNoCard(email)
	us := w.lib(email)
	w.app.Cfg.TestMode = false // A missing lesson would now exercise the real model path.

	seen := map[studio.Lesson]bool{}
	for _, concept := range multimediaConcepts {
		t.Run(concept.Title, func(t *testing.T) {
			id, err := us.CreateIdea(ctx, 0, concept.Title, "", "test", w.now())
			if err != nil {
				t.Fatal(err)
			}
			lesson, figure := studio.Curated("  " + strings.ToUpper(concept.Title) + "  ")
			if lesson.Intuition == "" || lesson.Why == "" || lesson.Example == "" || seen[lesson] {
				t.Fatalf("incomplete or reused lesson: %+v", lesson)
			}
			seen[lesson] = true
			for i, label := range lesson.Steps {
				if label == "" || (i > 0 && label == lesson.Steps[i-1]) {
					t.Fatalf("invalid step labels: %+v", lesson.Steps)
				}
			}
			asset := "studio-" + concept.Plate + ".webp"
			if figure == nil || figure.Asset != asset || figure.Alt == "" || figure.Caption == "" ||
				figure.Width != 960 || figure.Height != 720 {
				t.Fatalf("unexpected plate: %+v", figure)
			}
			image, contentType := staticAsset(t, w, "/static/"+asset)
			if contentType != "image/webp" || len(image) < 12 || image[:4] != "RIFF" || image[8:12] != "WEBP" {
				t.Fatalf("asset %s is not served as WebP", asset)
			}
			page := b.mustGet(fmt.Sprintf("/concepts/%d/studio", id))
			has(t, page, `<figure class="studio-plate">`, `width="960" height="720" loading="eager" decoding="async"`,
				asset, `id="studio-intuition"`, `id="studio-why"`, `id="studio-example"`)
			hasNot(t, between(t, page, `<main id="main"`, "</main>"), "References are unavailable", "explanation isn’t available", "<details")
			refs := references.Curated(concept.Title)
			if clean := references.Clean(refs); len(clean) < 3 || len(clean) != len(refs) {
				t.Fatalf("expected at least three distinct valid references: %+v", refs)
			}
			if got := strings.Count(page, `target="_blank" rel="noopener noreferrer"`); got != len(refs) {
				t.Fatalf("rendered %d of %d references", got, len(refs))
			}
		})
	}
	if finder.calls.Load() != 0 || teacher.calls.Load() != 0 {
		t.Fatalf("curated Studios called discovery %d times and the model %d times", finder.calls.Load(), teacher.calls.Load())
	}
}

func TestConceptStudioBrowserSmoke(t *testing.T) {
	if os.Getenv("SCRY_BROWSER_SMOKE") != "1" {
		t.Skip("set SCRY_BROWSER_SMOKE=1 (needs Chrome and npm ci in scripts/)")
	}
	w := newWorld(t)
	finder := &countedStudioReferences{}
	w.app.References = finder
	type plateVisit struct{ Title, Plate, Path string }
	visits := map[string][]plateVisit{}
	for _, device := range []string{"desktop-light", "desktop-dark", "mobile-light", "mobile-dark"} {
		email := "studio-" + device + "@example.com"
		_, card := seedStudio(t, w, email)
		us := w.lib(email)
		for _, concept := range multimediaConcepts {
			id := card.IdeaID
			if concept.Title != "Elaborative Interrogation" {
				var err error
				id, err = us.CreateIdea(ctx, 0, concept.Title, "", "test", w.now())
				if err != nil {
					t.Fatal(err)
				}
			}
			visits[device] = append(visits[device], plateVisit{concept.Title, concept.Plate, fmt.Sprintf("/concepts/%d/studio", id)})
		}
	}
	payload, err := json.Marshal(visits)
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.CommandContext(t.Context(), "node", "../../scripts/studio-smoke.cjs", w.srv.URL, string(payload))
	out, err := cmd.CombinedOutput()
	t.Log(string(out))
	if err != nil {
		t.Fatal(err)
	}
	if count := finder.calls.Load(); count != 0 {
		t.Fatalf("reference discovery called %d times for curated Studios", count)
	}
}

type studioVerifier struct {
	ai.FakeExplainer
	topic studio.Topic
	calls int
	fail  bool
}

func (v *studioVerifier) VerifyReferences(_ context.Context, topic studio.Topic, refs []references.Reference) ([]bool, ai.Usage, error) {
	v.topic = topic
	v.calls++
	if v.fail {
		return nil, ai.Usage{}, fmt.Errorf("offline")
	}
	flags := make([]bool, len(refs))
	for i, r := range refs {
		flags[i] = !strings.Contains(r.URL, "youtube.com")
	}
	return flags, ai.Usage{}, nil
}

func TestNATOStudioVerifiesReviewedUniformCardBeforeRenderingOrCaching(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	const email = "nato-studio@example.com"
	b.signUp(email)
	b.addSet("nato-alphabet")
	us := w.lib(email)
	card := s139Item(t, us, "NATO alphabet: U")
	view := fmt.Sprintf("/concepts/%d/studio?card=%d", card.IdeaID, card.ID)
	v := &studioVerifier{fail: true}
	w.app.Explainer = v
	hasNot(t, b.mustGet(view), "www.icao.int", "www.youtube.com", "www.nato.int")
	v.fail = false
	body := b.mustGet(view)
	has(t, body, "www.icao.int", "www.nato.int", "NATO phonetic alphabet, codes and signals")
	hasNot(t, body, "youtube.com", "WWE", "TNA", "Caron")
	if v.topic.Parent != "NATO phonetic alphabet" || v.topic.Title != card.IdeaTitle || v.topic.Prompt != card.Prompt || v.topic.Answer != "Uniform" {
		t.Fatalf("verification context %+v", v.topic)
	}
	b.mustGet(view)
	if v.calls != 2 {
		t.Fatalf("verifier called %d times", v.calls)
	}
	var cached string
	if err := w.store.DB().QueryRow("SELECT body FROM studio_cache WHERE idea_id=? AND kind='references'", card.IdeaID).Scan(&cached); err != nil {
		t.Fatal(err)
	}
	has(t, cached, "www.icao.int", "www.nato.int")
	hasNot(t, cached, "youtube.com", "WWE", "Caron")
}

func TestConceptStudioExplorerMaterialsAndDirectedBridges(t *testing.T) {
	w := newWorld(t)
	const email = "studio-explorer@example.com"
	b, card := seedStudio(t, w, email)
	us := w.lib(email)
	concept := fmt.Sprintf("/concepts/%d/studio", card.IdeaID)
	hasNot(t, b.mustGet(concept), "Knowledge neighborhood")
	material := store.Resource{Kind: "diagram", Title: "Recall diagram", Body: "Follow the path from question to explanation."}
	if err := us.ChangeIdeaConnections(ctx, card.IdeaID, store.IdeaConnections{Materials: []store.Resource{material}}, w.now()); err != nil {
		t.Fatal(err)
	}
	var selected int64
	for i := 1; i <= 4; i++ {
		var err error
		selected, err = us.AddItem(ctx, store.NewItem{IdeaID: card.IdeaID, Prompt: fmt.Sprintf("Prompt %d", i), Answer: fmt.Sprintf("Explanation %d", i)}, w.now())
		if err != nil {
			t.Fatal(err)
		}
	}
	accepted, err := us.AcceptBridges(ctx, card.ID, "studio-test", []store.BridgeCard{{Prompt: "Identify a fact", Answer: "A verifiable statement"}}, w.now())
	if err != nil {
		t.Fatal(err)
	}
	bridge := accepted.Bridges[0]
	if _, err := us.EditItemIdea(ctx, bridge, "Identify a fact", "A verifiable statement", "Prioritization", w.now()); err != nil {
		t.Fatal(err)
	}
	other, err := us.Item(ctx, bridge)
	if err != nil {
		t.Fatal(err)
	}
	page := b.mustGet(fmt.Sprintf("%s?inspect=%d", concept, selected))
	has(t, page, "5 cards · 0 reviews", "data-answer>Explanation 4", "Recall diagram", material.Body, "Prerequisites", fmt.Sprintf("/library/items/%d", bridge))
	hasNot(t, page, ">Builds on<")
	page = b.mustGet(fmt.Sprintf("/concepts/%d/studio", other.IdeaID))
	has(t, page, ">Builds on<", fmt.Sprintf("/library/items/%d", card.ID))
	hasNot(t, page, ">Prerequisites<")
}

func TestTopologyPatchAndConceptMiniMap(t *testing.T) {
	w := newWorld(t)
	const email = "topology@example.com"
	b, token := s139Learner(t, w, email)
	us := w.lib(email)
	parent, err := us.CreateIdea(ctx, 0, "Vectors", "", "", w.now())
	if err != nil {
		t.Fatal(err)
	}
	child, err := us.CreateIdea(ctx, 0, "Vector spaces", "", "", w.now())
	if err != nil {
		t.Fatal(err)
	}
	page := func(id int64) string { return b.mustGet(fmt.Sprintf("/concepts/%d/studio", id)) }
	hasNot(t, page(child), `aria-label="Concept connections"`)
	patch := func(id, foundation int64) int {
		code, _ := w.api("PATCH", fmt.Sprintf("/api/v1/ideas/%d", id), token, fmt.Sprintf(`{"prerequisites":[{"conceptId":%d,"confidence":0.8}]}`, foundation))
		return code
	}
	if got := patch(child, parent); got != 200 {
		t.Fatal(got)
	}
	if got := patch(parent, child); got != 422 {
		t.Fatal(got)
	}
	has(t, page(child), ">Prerequisites<", fmt.Sprintf(`href="/concepts/%d">Vectors</a>`, parent))
	has(t, page(parent), ">Builds on this<", fmt.Sprintf(`href="/concepts/%d">Vector spaces</a>`, child))
}

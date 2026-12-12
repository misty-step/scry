package web_test

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"testing"
	"time"

	"scry/internal/ai"
	"scry/internal/references"
	"scry/internal/srs"
	"scry/internal/store"
	"scry/internal/studio"
)

type tutorTeacher struct {
	ai.FakeExplainer
	models []string
	inputs []ai.TutorInput
}

func (f *tutorTeacher) TutorModels() (string, string) {
	return "claude-opus-5-5", ai.DefaultOpenRouterExplainModel
}
func (f *tutorTeacher) TeachTutor(_ context.Context, model string, in ai.TutorInput, _ int) (studio.Tutorial, error) {
	f.models = append(f.models, model)
	f.inputs = append(f.inputs, in)
	explanation := "Shared tutoring explanation."
	if in.Origin.Prompt != "" {
		explanation = "Personalized tutoring explanation."
	}
	return studio.Tutorial{Explanation: explanation, Steps: []studio.TutorialStep{
		{Label: "First move", Body: "Explain why the fact holds."},
		{Label: "Second move", Body: "Connect it to prior knowledge."},
	}}, nil
}

type tutorSearch struct {
	calls int
	topic studio.Topic
}

func (*tutorSearch) CanFindTutor() bool { return true }
func (*tutorSearch) Find(context.Context, studio.Topic) ([]references.Reference, error) {
	return nil, nil
}
func (f *tutorSearch) FindTutor(_ context.Context, topic studio.Topic) ([]references.Reference, error) {
	f.calls++
	f.topic = topic
	return []references.Reference{{Title: "Reference guide", URL: "https://example.com/guide"}}, nil
}

func TestSTUDIO1TutorPersonalizesExactReviewAndCaches(t *testing.T) {
	w := newWorld(t)
	const email = "tutor-owner@example.com"
	b, card := seedStudio(t, w, email)
	b.mustGet("/study")
	b.answer(card, "", "reveal", "1")
	us := w.lib(email)
	session, err := us.ActiveSession(ctx)
	if err != nil || session == nil {
		t.Fatalf("active session: %+v %v", session, err)
	}
	neighbor := s139Item(t, us, "How do you decide what to prioritize?")
	if err := us.SetConceptEdge(ctx, neighbor.IdeaID, card.IdeaID, store.Prerequisite, 1); err != nil {
		t.Fatal(err)
	}
	at := w.now().Add(-4 * time.Hour)
	if _, err := us.RecordReview(ctx, store.Review{ItemID: neighbor.ID, At: at, Verdict: srs.Right}, srs.State{
		Reps: 1, Last: at, Due: at.Add(12 * 24 * time.Hour), Stability: 12, Difficulty: 5,
	}, false); err != nil {
		t.Fatal(err)
	}
	if _, err := us.EditItemIdea(ctx, card.ID, "Edited question?", "Edited expected answer.", card.IdeaTitle, w.now()); err != nil {
		t.Fatal(err)
	}
	teacher, search := &tutorTeacher{}, &tutorSearch{}
	w.app.Cfg.TestMode = false
	w.app.Explainer, w.app.References = teacher, search
	path := fmt.Sprintf("/concepts/%d/tutor?card=%d&review=%d", card.IdeaID, card.ID, session.PendingReviewID)
	for range 2 {
		has(t, b.mustGet(path), "Personalized tutoring explanation.", "Second move", "Improving Students’ Learning With Effective Learning Techniques")
	}
	if len(teacher.inputs) != 1 || teacher.inputs[0].Origin.Prompt != studioPrompt ||
		teacher.inputs[0].Origin.Answer != card.Answer || teacher.inputs[0].Attempt == nil ||
		*teacher.inputs[0].Attempt != "" || len(teacher.inputs[0].Mastered) != 1 ||
		teacher.inputs[0].Mastered[0] != "Prioritization" {
		t.Fatalf("model inputs: %+v", teacher.inputs)
	}
	if search.calls != 1 || search.topic.Prompt != studioPrompt || search.topic.Answer != card.Answer || search.topic.Parent != "" {
		t.Fatalf("search context or cache: %+v", search)
	}
	req, err := http.NewRequest(http.MethodGet, w.srv.URL+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Accept", "text/html")
	status, html := b.do(req)
	if status != 200 {
		t.Fatalf("fragment status %d", status)
	}
	has(t, html, "Personalized tutoring explanation.", "<ol class=\"tutor-example\">", `rel="noopener noreferrer"`)
	hasNot(t, html, "<details", "https://example.com/guide", "Card explorer", "Add study materials", "Knowledge neighborhood", "studio-plate")

	other := w.browser()
	other.signUpNoCard("tutor-other@example.com")
	if status, _ := other.get(path); status != 404 {
		t.Fatalf("foreign tutor status %d", status)
	}
	if len(teacher.models) != 1 || search.calls != 1 {
		t.Fatalf("unexpected external calls: %v, %d", teacher.models, search.calls)
	}
}

const ericssonPrompt = "How does Anders Ericsson’s deliberate practice differ from ordinary repetition?"
const ericssonAnswer = "Deliberate practice targets a specific weakness with a focused exercise, expert feedback, and repeated adjustments."
const tutorRubric = "The answer gets the concept wrong, reverses cause and effect, contradicts it, parrots keywords without showing understanding."

func seedEricsson(t *testing.T, w *world, email string) (*browser, store.Item) {
	t.Helper()
	b, token := s139Learner(t, w, email)
	body := fmt.Sprintf(`{"items":[{"question":%q,"answer":%q,"idea":"Learning Science"}]}`, ericssonPrompt, ericssonAnswer)
	if status, reply := w.api("POST", "/api/v1/items", token, body); status != http.StatusCreated {
		t.Fatalf("seed card: %d %s", status, reply)
	}
	return b, s139Item(t, w.lib(email), ericssonPrompt)
}

func TestTutorEricssonLessonDoesNotLeakJevRubric(t *testing.T) {
	w := newWorld(t)
	b, card := seedEricsson(t, w, "ericsson@example.com")
	w.model.script = []ai.Judgment{{Verdict: srs.Missed, Reason: tutorRubric}}
	b.mustGet("/study")
	review := b.answer(card, "idk")
	has(t, review, "idk", "Learn this concept")
	hasNot(t, review, "concept-tutor", "tutor-drawer", tutorRubric)
	session, err := w.lib("ericsson@example.com").ActiveSession(ctx)
	if err != nil || session == nil {
		t.Fatalf("review session: %+v, %v", session, err)
	}
	lesson := b.mustGet(fmt.Sprintf("/concepts/%d?from=study&card=%d&session=%d&review=%d", card.IdeaID, card.ID, session.ID, session.PendingReviewID))
	has(t, lesson, "data-tutor-page", "Back to review</a>", "Why it matters", "data-lesson-sources", "#material-title", "Try again")
	hasNot(t, lesson, "Practice concept", "concept-tutor", "tutor-drawer", tutorRubric)
	path := fmt.Sprintf("/concepts/%d/tutor?card=%d&review=%d", card.IdeaID, card.ID, session.PendingReviewID)
	req, err := http.NewRequest(http.MethodGet, w.srv.URL+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Accept", "text/html")
	status, html := b.do(req)
	if status != 200 {
		t.Fatalf("tutor status: %d", status)
	}
	has(t, html, "Anders Ericsson’s deliberate practice", "You skipped this one", ericssonAnswer, "violin teacher",
		"<ol class=\"tutor-example\">", "10.1037/0033-295X.100.3.363", "10.3389/fpsyg.2019.02396", `target="_blank" rel="noopener noreferrer"`)
	hasNot(t, html, "<details", "reverses cause and effect", "Test fixture:", "Dunlosky", "Retrieval practice", "Interleaving")
}

func TestSTUDIO1SpacingLessonConnectsTheExampleDiagramAndSimplerExplanation(t *testing.T) {
	w := newWorld(t)
	const email = "spacing-lesson@example.com"
	b, token := s139Learner(t, w, email)
	const question = "Why does the spacing effect beat cramming?"
	const expected = "Some forgetting between tests makes retrieval take effort and helps you remember later."
	body := fmt.Sprintf(`{"items":[{"question":%q,"answer":%q,"idea":"Learning Science","resources":[{"kind":"explainer","title":"My notes","body":"Monday word list"}]}]}`, question, expected)
	if status, reply := w.api("POST", "/api/v1/items", token, body); status != http.StatusCreated {
		t.Fatalf("seed card: %d %s", status, reply)
	}
	us := w.lib(email)
	card := s139Item(t, us, question)
	w.model.script = []ai.Judgment{{Verdict: srs.Missed, Reason: "What do you practice after the break?"}}
	waiting := b.mustGet("/study")
	hasNot(t, waiting, "manzana", "practice-mass", "Monday word list")
	review := b.answer(card, "It gives you a rest.")
	has(t, review, expected, "data-review-example", "manzana", "data-spacing-replay", "Study Strategies: Spaced Practice")
	session, err := us.ActiveSession(ctx)
	if err != nil || session == nil {
		t.Fatalf("review session: %+v, %v", session, err)
	}
	path := fmt.Sprintf("/concepts/%d?from=study&card=%d&session=%d&review=%d", card.IdeaID, card.ID, session.ID, session.PendingReviewID)
	lesson := b.mustGet(path)
	has(t, lesson, "The spacing effect", "data-spacing-replay", "Crammed", "Spaced", "manzana",
		`id="simpler"`, "Finding it again", "Monday word list", "Video · The Learning Scientists", "Article · Cepeda")
	hasNot(t, lesson, "→", "←")
	fragment := b.mustGet(fmt.Sprintf("/concepts/%d/tutor?card=%d&review=%d", card.IdeaID, card.ID, session.PendingReviewID))
	has(t, fragment, `"simpler":`)
	hasNot(t, fragment, "Monday word list")
}

func TestFB1StickyViewportAndSTUDIO1TutorBrowser(t *testing.T) {
	if os.Getenv("SCRY_BROWSER_SMOKE") != "1" {
		t.Skip("set SCRY_BROWSER_SMOKE=1 with Chrome and npm ci --prefix scripts")
	}
	w := newWorld(t)
	for _, device := range []string{"desktop-light", "desktop-dark", "mobile-light", "mobile-dark"} {
		email := "tutor-" + device + "@example.com"
		seedEricsson(t, w, email)
		w.model.script = append(w.model.script, ai.Judgment{Verdict: srs.Missed, Reason: tutorRubric})
		us := w.lib(email)
		for i := 1; i <= 30; i++ {
			_, err := us.CreateIdea(ctx, 0, fmt.Sprintf("Browser scroll fixture %02d", i), "", "test", w.now())
			if err != nil {
				t.Fatal(err)
			}
		}

	}
	cmd := exec.CommandContext(t.Context(), "node", "../../scripts/tutor-smoke.cjs", w.srv.URL)
	output, err := cmd.CombinedOutput()
	t.Log(string(output))
	if err != nil {
		t.Fatal(err)
	}
}

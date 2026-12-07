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
		has(t, b.mustGet(path), "Personalized tutoring explanation.", "Second move", "https://example.com/guide")
	}
	if len(teacher.inputs) != 2 || teacher.inputs[0].Origin.Prompt != "" || len(teacher.inputs[0].Misses) != 0 ||
		teacher.inputs[1].Origin.Prompt != studioPrompt || teacher.inputs[1].Origin.Answer != card.Answer ||
		len(teacher.inputs[1].Misses) == 0 || teacher.inputs[1].Base == nil ||
		len(teacher.inputs[1].Mastered) != 1 || teacher.inputs[1].Mastered[0] != "Prioritization" {
		t.Fatalf("model inputs: %+v", teacher.inputs)
	}
	if search.calls != 1 || search.topic.Prompt != "" || search.topic.Answer != "" {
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
	has(t, html, "Personalized tutoring explanation.", "<details", `rel="noopener noreferrer"`)
	hasNot(t, html, "Card explorer", "Add study materials", "Knowledge neighborhood", "studio-plate")

	other := w.browser()
	other.signUpNoCard("tutor-other@example.com")
	if status, _ := other.get(path); status != 404 {
		t.Fatalf("foreign tutor status %d", status)
	}
	if len(teacher.models) != 2 || search.calls != 1 {
		t.Fatalf("unexpected external calls: %v, %d", teacher.models, search.calls)
	}
}

func TestTutorBudgetDowngradeCircuitBreakerAndKillSwitch(t *testing.T) {
	w := newWorld(t)
	const email = "tutor-budget@example.com"
	b, card := seedStudio(t, w, email)
	teacher, search := &tutorTeacher{}, &tutorSearch{}
	w.app.Cfg.TestMode = false
	w.app.Explainer, w.app.References = teacher, search
	user := w.user(email)
	seedSpend := func(tokens, micros int64) {
		t.Helper()
		_, err := w.store.DB().Exec(`INSERT INTO tutor_usage VALUES (?, ?, ?, ?)
			ON CONFLICT (user_id, month) DO UPDATE SET tokens=excluded.tokens, micros=excluded.micros`,
			user.ID, w.now().UTC().Format("2006-01"), tokens, micros)
		if err != nil {
			t.Fatal(err)
		}
	}
	seedSpend(0, 640_000)
	cached := fmt.Sprintf("/concepts/%d/tutor", card.IdeaID)
	has(t, b.mustGet(cached), "Shared tutoring explanation.")
	if len(teacher.models) != 1 || teacher.models[0] != ai.DefaultOpenRouterExplainModel {
		t.Fatalf("80%% tier: %v", teacher.models)
	}

	other := s139Item(t, w.lib(email), "How do you decide what to prioritize?")
	uncached := fmt.Sprintf("/concepts/%d/tutor?card=%d", other.IdeaID, other.ID)
	for _, budget := range [][2]int64{{300_000, 0}, {0, 800_000}} {
		seedSpend(budget[0], budget[1])
		has(t, b.mustGet(uncached), "Compare the costs and benefits.", "retrieval-practice")
		has(t, b.mustGet(cached), "Shared tutoring explanation.", "https://example.com/guide")
	}
	seedSpend(0, 0)
	w.app.Cfg.AIKillSwitch = true
	has(t, b.mustGet(uncached), "Compare the costs and benefits.")
	has(t, b.mustGet(cached), "Shared tutoring explanation.")
	w.app.Cfg.AIKillSwitch = false
	healthBefore := b.mustGet("/healthz")
	has(t, healthBefore, `"tutor_ai_paused":false`)
	if _, err := w.store.DB().Exec(`INSERT INTO tutor_paused_days VALUES (?)`, w.now().UTC().Format("2006-01-02")); err != nil {
		t.Fatal(err)
	}
	has(t, b.mustGet("/healthz"), `"tutor_ai_paused":true`)
	has(t, b.mustGet(uncached), "Compare the costs and benefits.")
	if len(teacher.models) != 1 || search.calls != 1 {
		t.Fatalf("100%% cap or kill switch dispatched: %v, %d", teacher.models, search.calls)
	}
	if paused, err := w.store.TutorPaused(ctx, w.now().AddDate(0, 0, 1)); err != nil || paused {
		t.Fatalf("daily pause after UTC rollover: %v, %v", paused, err)
	}

}

func TestFB1StickyViewportAndSTUDIO1TutorBrowser(t *testing.T) {
	if os.Getenv("SCRY_BROWSER_SMOKE") != "1" {
		t.Skip("set SCRY_BROWSER_SMOKE=1 with Chrome and npm ci --prefix scripts")
	}
	w := newWorld(t)
	for _, device := range []string{"desktop", "mobile"} {
		email := "tutor-" + device + "@example.com"
		seedStudio(t, w, email)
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

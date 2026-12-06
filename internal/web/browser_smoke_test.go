package web_test

import (
	"os"
	"os/exec"
	"testing"
	"time"

	"scry/internal/ai"
	"scry/internal/srs"
	"scry/internal/store"
)

func TestReviewBrowserSmoke(t *testing.T) {
	if os.Getenv("SCRY_BROWSER_SMOKE") != "1" {
		t.Skip("set SCRY_BROWSER_SMOKE=1 (needs Chrome and: npm ci in scripts/)")
	}
	w := newWorld(t)
	explainer := &ai.FakeExplainer{}
	w.app.Explainer = explainer
	w.model.script = []ai.Judgment{
		{Verdict: srs.Right, Reason: "Your answer expresses the same idea."},
		{Verdict: srs.Missed, Reason: "The expected answer is different."},
	}
	cmd := exec.Command("node", "../../scripts/browser-smoke.cjs", w.srv.URL)
	cmd.Env = os.Environ()
	out, err := cmd.CombinedOutput()
	t.Log(string(out))
	if err != nil {
		t.Fatal(err)
	}
	w.model.mu.Lock()
	defer w.model.mu.Unlock()
	if len(w.model.judged) != 2 {
		t.Fatalf("wanted two submissions, got %d", len(w.model.judged))
	}
	if explainer.Calls() != 1 {
		t.Fatalf("explainer calls = %d, want exactly the one click", explainer.Calls())
	}

}

func TestWalkthroughBrowserSmoke(t *testing.T) {
	if os.Getenv("SCRY_BROWSER_SMOKE") != "1" {
		t.Skip("set SCRY_BROWSER_SMOKE=1 (needs Chrome and npm ci in scripts/)")
	}
	w := newWorld(t)
	w.app.Explainer = &ai.FakeExplainer{}
	for _, variant := range []string{"desktop-light", "desktop-dark", "mobile-light", "mobile-dark"} {
		w.model.script = append(w.model.script, ai.Judgment{Verdict: srs.Right,
			Reason: "You identified what is given up when you choose."})
		email := "walkthrough-" + variant + "@example.com"
		_, token := s139Learner(t, w, email)
		if status, body := w.api("POST", "/api/v1/items", token, `{"items":[
			{"question":"What is opportunity cost?","answer":"Opportunity cost is the value of the best alternative you give up.","idea":"Trade-offs and Everyday Economics"},
			{"question":"What is a sunk cost?","answer":"A sunk cost has already been paid and cannot be recovered.","idea":"Economics"},
			{"question":"What is marginal cost?","answer":"Marginal cost is the cost of producing one additional unit.","idea":"Economics"},
			{"question":"What is a trade-off?","answer":"A trade-off sacrifices one benefit to gain another.","idea":"Economics"}
		]}`); status != 201 {
			t.Fatalf("seed cards: %d %s", status, body)
		}
		// Three scored lapses qualify this review for bridge drafting even
		// after the learner recalls the concept correctly.
		library := w.lib(email)
		first := s139Item(t, library, "What is opportunity cost?")
		schedule := first.Sched
		for i, verdict := range []srs.Verdict{srs.Right, srs.Missed, srs.Missed, srs.Missed} {
			at := w.now().Add(time.Duration(i-4) * 7 * 24 * time.Hour)
			schedule = srs.Next(schedule, verdict, at)
			_, err := library.RecordReview(t.Context(), store.Review{
				ItemID: first.ID, At: at, Answer: "An earlier attempt.", Verdict: verdict, Reason: "Fixture.",
			}, schedule, false)
			if err != nil {
				t.Fatalf("seed review history: %v", err)
			}
		}
	}
	cmd := exec.Command("node", "../../scripts/walkthrough-smoke.cjs", w.srv.URL)
	out, err := cmd.CombinedOutput()
	t.Log(string(out))
	if err != nil {
		t.Fatal(err)
	}
}

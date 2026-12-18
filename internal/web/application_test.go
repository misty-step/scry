package web_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"scry/internal/ai"
	"scry/internal/app"
	"scry/internal/srs"
	"scry/internal/store"
)

func TestVision1_ApplicationAfterDelay(t *testing.T) {
	const path = "/study/try/recall-1"
	const email = "transfer@example.com"
	w, b, _ := agentWorld(t, email)
	ctx, us := context.Background(), w.lib(email)
	has(t, b.mustGet("/library"), "/study/try")
	has(t, b.mustGet("/study/try"), "Find a panic in Go", "Design a planet", path)
	for _, url := range []string{path, "/library", "/study/try"} {
		hasNot(t, b.mustGet(url), "bird", "Cover the translation")
	}
	if runs, _ := us.Applications(ctx); len(runs) != 0 {
		t.Fatal("enrolled by browsing")
	}
	if code, _ := b.post(path, "csrf", "invalid", "action", "start"); code != 403 {
		t.Fatalf("csrf %d", code)
	}
	_, body := b.post(path, "action", "start")
	has(t, body, "River · Rivière", "River · _____")
	hasNot(t, body, "bird", "Cover the translation")
	if code, _ := b.post(path, "action", "teach", "choice", "example"); code == 200 {
		t.Fatal("swapped format")
	}
	_, body = b.post(path, "action", "teach", "choice", "a")
	has(t, body, "Your prediction", "River · Rivière", "Cover the translation", "Both waited five minutes")
	hasNot(t, body, "bird")
	if w.model.judgeCalls() != 0 {
		t.Fatal("graded prediction")
	}
	w.advance(72*time.Hour - time.Second)
	if code, _ := b.post(path, "action", "open"); code == 200 {
		t.Fatal("early open")
	}
	_, body = b.post(path, "action", "answer", "answer", "early")
	hasNot(t, body, "bird")
	if w.model.judgeCalls() != 0 {
		t.Fatal("early judge")
	}
	hasNot(t, b.mustGet("/library"), "Apply an idea")
	w.advance(time.Second)
	has(t, b.mustGet("/library"), "Apply an idea", path)
	hasNot(t, b.mustGet("/library"), "birding app")
	hasNot(t, b.mustGet(path), "Rivière", "Cover the translation", "bird")
	_, body = b.post(path, "action", "open")
	has(t, body, "birding app", "I used help")
	hasNot(t, body, "Rivière", "Hide the name", "Cover the translation")
	if status, _ := b.post(path, "action", "answer", "answer", "  "); status != 422 {
		t.Fatalf("blank answer %d", status)
	}
	w.model.err = errors.New("offline")
	const draft = "Remove the label and see whether the listener can name the bird."
	code, body := b.post(path, "action", "answer", "answer", draft)
	if code != 503 {
		t.Fatalf("outage %d", code)
	}
	has(t, body, draft, "Try again")
	hasNot(t, body, "Hide the name")
	w.model.err = nil
	w.model.script = []ai.Judgment{{Verdict: srs.Right, Reason: "You tested recall."}}
	code, body = b.post(path, "action", "answer", "answer", draft, "assisted", "1", "repeated", "1")
	if code != 200 {
		t.Fatalf("submit %d", code)
	}
	has(t, body, "Correct", "Hide the name", draft, "What connects them?", "Your prediction", "River · Rivière")
	calls := w.model.judgeCalls()
	if calls != 2 || strings.Contains(fmt.Sprintf("%+v", w.model.judged), "Rivière") {
		t.Fatalf("unexpected inputs %+v", w.model.judged)
	}
	_, body = b.post(path, "action", "answer", "answer", "change my answer")
	has(t, body, draft)
	hasNot(t, body, "change my answer")
	if w.model.judgeCalls() != calls {
		t.Fatal("duplicate charge")
	}
	hasNot(t, b.mustGet("/library"), "Apply an idea")
	rows, err := us.Applications(ctx)
	v := rows["recall-1"]
	if err != nil || v.Comparison || !v.Predict || !v.Assisted || !v.Repeated || v.Verdict != "right" || v.Answer != draft || v.Answered.Sub(v.Taught) != store.ApplicationDelay {
		t.Fatalf("attempt %+v, %v", v, err)
	}
	ex, err := us.Export(ctx, w.now())
	if err != nil || len(ex.Tables["reviews"])+len(ex.Tables["items"])+len(ex.Tables["study_sessions"]) != 0 || len(ex.Tables["application_checks"]) != 1 {
		t.Fatal("lost export or touched Study", err)
	}
	other := w.browser()
	other.signUpNoCard("private@example.com")
	hasNot(t, other.mustGet(path), draft, "bird", "Cover the translation")
	if code, _ := other.post(path, "action", "open"); code == http.StatusOK {
		t.Fatal("foreign open")
	}
}

func TestVision1_LatePracticeRemainsAvailable(t *testing.T) {
	const path = "/study/try/recall-1"
	w, b, _ := agentWorld(t, "late@example.com")
	b.post(path, "action", "start")
	b.post(path, "action", "teach", "choice", "b")
	w.advance(7 * 24 * time.Hour)
	has(t, b.mustGet("/library"), "Apply an idea")
	w.advance(time.Second)
	hasNot(t, b.mustGet("/library"), "Apply an idea")
	has(t, b.mustGet("/study/try"), "New situation ready")
	_, body := b.post(path, "action", "open")
	has(t, body, "birding app")
	hasNot(t, body, "Rivière", "Cover the translation")
}

func TestVision1_KeepMyQuestion(t *testing.T) {
	const email = "keeper@example.com"
	const q = "Why do delayed cue-only judgments of learning predict recall better than immediate ratings?"
	const ask = "Could I recognize a call without being able to name the bird?"
	w, b, token := agentWorld(t, email)
	w.addCards(token, "Memory", q, "The cue must retrieve the answer from long-term memory.")
	us := w.lib(email)
	card := s139Item(t, us, q)
	w.model.script = []ai.Judgment{{Verdict: srs.Close, Reason: "Consider the cue."}}
	b.mustGet("/study")
	page := b.answer(card, "I might forget.")
	has(t, page, "Try a prediction", "/study/keep")
	id, ok := b.reviewed(page)
	if !ok {
		t.Fatal("no review")
	}
	args := []string{"review_id", fmt.Sprint(id), "item_id", fmt.Sprint(card.ID), "ask", ask}
	for range 2 {
		code, body := b.post("/study/keep", args...)
		if code != 200 {
			t.Fatalf("save %d", code)
		}
		has(t, body, "Saved in Topics.")
		if got, ok := b.reviewed(body); !ok || got != id {
			t.Fatal("lost review")
		}
	}
	has(t, b.mustGet("/library"), "Saved questions", ask)
	hasNot(t, b.mustGet("/library?find=memory"), ask)
	kept, err := us.KeptQuestions(context.Background(), 0, 10)
	if err != nil || len(kept) != 1 || kept[0].Card != card.ID {
		t.Fatalf("saved questions %+v %v", kept, err)
	}
	href := fmt.Sprint(kept[0].ID)
	has(t, b.mustGet("/library/questions"), "/learn?kept="+href, ask, q)
	has(t, b.mustGet("/learn?kept="+href), ask)
	other := w.browser()
	other.signUpNoCard("other@example.com")
	hasNot(t, other.mustGet("/library/questions"), ask)
	if code, _ := other.get("/learn?kept=" + href); code == 200 {
		t.Fatal("foreign question")
	}
	other.post("/library/questions", "id", href)
	has(t, b.mustGet("/library/questions"), ask)
	b.next()
	b.post("/study/keep", args...)
	if w.model.judgeCalls() != 1 {
		t.Fatal("regraded")
	}
	_, body := b.post("/library/questions", "id", href)
	hasNot(t, body, ask)
	hasNot(t, b.mustGet("/library"), ask)
}

func TestVision1_ComparisonArmsAndRecovery(t *testing.T) {
	const email = "assignment@example.com"
	w, b, _ := agentWorld(t, email)
	ctx, us := context.Background(), w.lib(email)
	seen := map[bool]bool{}
	for _, v := range []string{"seasons-1", "maps-1"} {
		path := "/study/try/" + v
		_, body := b.post(path, "action", "start", "compare", "1")
		run, _ := us.Applications(ctx)
		x := run[v]
		if !x.Comparison {
			t.Fatal("missing opt-in")
		}
		seen[x.Predict] = true
		val := "example"
		if x.Predict {
			val = "b"
			has(t, body, `value="b"`)
		} else {
			has(t, body, "See how it works")
		}
		b.post(path, "action", "start")
		_, body = b.post(path, "action", "teach", "choice", val)
		has(t, body, "Find a new problem")
	}
	if len(seen) != 2 {
		t.Fatal("unbalanced")
	}
	snapshot, err := w.store.Snapshot(ctx, t.TempDir(), w.now())
	if err != nil {
		t.Fatal(err)
	}
	if _, err = w.store.RestoreUser(ctx, snapshot, email); err != nil {
		t.Fatal(err)
	}
	after, err := us.Applications(ctx)
	if len(after) != 2 || err != nil {
		t.Fatal("lost comparison during restore", err)
	}
	if _, err = app.ExperimentByVersion("other"); err == nil {
		t.Fatal("unreviewed version")
	}
}

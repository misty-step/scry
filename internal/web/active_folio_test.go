package web_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"scry/internal/ai"
	"scry/internal/srs"
)

func TestAx5_PublicAgentSkillAndPrivateStableRef(t *testing.T) {
	w := newWorld(t)
	anon := w.browser()
	short := anon.mustGet("/skill.md")
	if long := anon.mustGet("/skills/scry/SKILL.md"); long != short {
		t.Fatal("skill aliases differ")
	}
	has(t, short, "name: scry", "Exposure before quizzing", "One independently gradable atomic concept per card",
		"one integrated causal relationship", "scry-cli --json items edit", "scry%2342", "items_get", "items_edit")
	has(t, anon.mustGet("/llms.txt"), "[Scry Agent Skill](/skill.md)")
	for _, route := range []string{"/skill.md", "/skills/scry/SKILL.md"} {
		res, err := http.Head(w.srv.URL + route)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusOK || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/plain") {
			t.Errorf("HEAD %s: %d", route, res.StatusCode)
		}
	}
	b, token := s139Learner(t, w, "owner@example.com")
	_, other := s139Learner(t, w, "neighbor@example.com")
	ids := w.addCards(token, "Reference", "What should I retrieve?", "A specific answer")
	refPath := fmt.Sprintf("/api/v1/items/scry%%23%d", ids[0])
	ref := fmt.Sprintf("scry#%d", ids[0])
	status, get := w.api("GET", refPath, token, "")
	if status != http.StatusOK {
		t.Fatalf("lookup: %d", status)
	}
	item := obj(t, get["item"])
	if item["ref"] != ref || item["created_by"] != "session miner" || item["created_at"] == "" || item["created_at"] == nil {
		t.Fatalf("provenance: %v", item)
	}
	if st, _ := w.api("GET", refPath, other, ""); st != http.StatusNotFound {
		t.Fatalf("cross-learner lookup: %d", st)
	}
	if st, _ := w.api("PATCH", refPath, other, `{"answer":"not yours"}`); st != http.StatusNotFound {
		t.Fatalf("cross-learner rewrite: %d", st)
	}
	status, edited := w.api("PATCH", refPath, token, `{"answer":"A specific, concrete answer"}`)
	if status != http.StatusOK {
		t.Fatalf("rewrite: %d", status)
	}
	saved := obj(t, edited["item"])
	for _, field := range []string{"ref", "created_by", "created_at"} {
		if saved[field] != item[field] {
			t.Fatalf("rewrite changed %s", field)
		}
	}
	_, list := w.api("GET", "/api/v1/items", token, "")
	listing := obj(t, list["items"].([]any)[0])
	if listing["ref"] != ref || listing["created_by"] != item["created_by"] {
		t.Fatalf("list missing stable provenance: %v", listing)
	}
	card := b.mustGet(fmt.Sprintf("/library/items/%d", ids[0]))
	has(t, card, `data-copy-ref="`+ref+`"`, "By session miner", "A specific, concrete answer")
}

func TestRev2_WebAndAPIShareSavedWhy(t *testing.T) {
	w, b, rv, ex := explainWorld(t, "cache@example.com", srs.Missed)
	token := w.token("cache@example.com")
	route := fmt.Sprintf("/api/v1/reviews/%d/explain", rv.ID)
	status, saved := w.api("POST", route, token, "")
	if status != http.StatusOK || saved["fallback"] != false || ex.Calls() != 1 {
		t.Fatalf("generate: %d %v, %d calls", status, saved, ex.Calls())
	}
	page := b.mustGet("/study")
	has(t, page, "Rebuild:", "Based on the question and answer at grading.")
	has(t, page, `data-explain aria-expanded="false" aria-controls="explanation"`, `data-explanation-block hidden`, "data-explain-label>Why<")
	if status, _ := b.explain(rv.ID, true); status != http.StatusOK || ex.Calls() != 1 {
		t.Fatalf("web re-request: %d, %d calls", status, ex.Calls())
	}
	_, other := s139Learner(t, w, "cannot-explain@example.com")
	if status, _ := w.api("POST", route, other, ""); status != http.StatusNotFound {
		t.Fatalf("cross-learner cached Why: %d", status)
	}
}

func TestSched1_DoneOffersPacedIntroductionsWhenEligible(t *testing.T) {
	w := newWorld(t)
	b, token := s139Learner(t, w, "paced@example.com")
	ids := w.addCards(token, "Focused deck", "Why use a clock?", "To measure time")
	item, err := w.lib("paced@example.com").Item(ctx, ids[0])
	if err != nil {
		t.Fatal(err)
	}
	b.mustGet(fmt.Sprintf("/study/idea/%d", item.IdeaID))
	// A newly added card in the same scope belongs to the continuation.
	w.addCards(token, "Focused deck", "What is the next topic?", "Spaced practice")
	w.model.script = []ai.Judgment{{Verdict: srs.Right, Reason: ai.CriterionSentence(srs.Right)}}
	b.answer(item, item.Answer)
	done := b.next()
	has(t, done, `data-done-reviews>0<`, `data-done-new>1<`, "1 correct", "Study new cards", "Next FSRS review", "<time datetime=")
	hasNot(t, done, "Continue due reviews", "Create new cards")
}

// Design (Post-answer review, Thumb dock): the dock's Why control keeps the
// same 4 px (--s1) gap between its help icon and label as the schedule facts.
func TestDesign_Rev2_WhyIconAndLabelSpacing(t *testing.T) {
	w := newWorld(t)
	css := w.browser().mustGet("/static/app.css")
	has(t, css,
		".review-dock .dock-secondary { justify-content: center; gap: var(--s1); padding-inline: var(--s1); font-size: var(--body); }",
		".schedule-facts, .schedule-facts > span { display: inline-flex; align-items: center; gap: var(--s1); }")
}

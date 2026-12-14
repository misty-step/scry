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
	has(t, page, "You wrote “something else”", "Based on the question and answer at grading.")
	hasNot(t, page, "Rebuild:")
	has(t, page, `data-explain aria-expanded="false" aria-controls="explanation"`, `data-explanation-block hidden`, "data-explain-label>Why?<")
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
	has(t, done, `data-done-reviews>0<`, `data-done-new>1<`, "1 correct", "Study new cards", "Next review", "<time datetime=")
	hasNot(t, done, "Continue due reviews", "Create new cards")
}

func TestRev1_ReviewedDistinctionProgressivelyDisclosesTheEvidence(t *testing.T) {
	w := newWorld(t)
	b, token := s139Learner(t, w, "distinction@example.com")
	const prompt = "How does speed differ from velocity?"
	const expected = "Speed is how fast you move. Velocity also includes direction."
	const attempt = "Both tell me how fast I go."
	const reason = "You named how fast, but left out the direction."
	w.addCards(token, "Motion", prompt, expected)
	w.model.script = []ai.Judgment{{Verdict: srs.Close, Reason: reason}}
	front := b.mustGet("/study")
	it, _ := b.current(front)
	hasNot(t, front, "data-review-teaching", "data-review-more", "You can change velocity")
	page := b.answer(it, attempt)
	has(t, page, reason, `<h2 class="review-takeaway">`, "You can change velocity without speeding up.", "data-review-example>", "data-review-more>", "data-explanation-block hidden")
	hasNot(t, page, "data-general-reason", "data-review-more open", "Rebuild:")
	note := between(t, page, `<div class="verdict"`, "</section>")
	has(t, note, "study-verdict", "data-explain-label>Why?", "data-explanation-block hidden", "data-explain-retry")
	hasNot(t, note, "data-core-answer", "data-review-teaching", "data-submitted")
	has(t, page, `class="review-index mb-accordion"`, `name="review-help" data-review-example`, `class="schedule-breakdown" name="review-help"`)
	comparison := between(t, page, "data-review-more>", "</dl>")
	for _, text := range []string{expected, attempt} {
		if n := strings.Count(comparison, text); n != 1 {
			t.Errorf("%q appeared %d times", text, n)
		}
	}
	if calls := w.model.judgeCalls(); calls != 1 {
		t.Fatalf("judge called %d times", calls)
	}
}

func TestRev2_ClippedLegacyWhyIsRepairedOnPageAndAPI(t *testing.T) {
	w, b, rv, ex := explainWorld(t, "repair@example.com", srs.Missed)
	const lead = "You named a letter. "
	if _, err := w.store.DB().Exec(`INSERT INTO review_explanations(user_id,review_id,body,prompt_version) VALUES (?,?,?,1)`,
		w.user("repair@example.com").ID, rv.ID, lead+"Rebuild: what the card asks for is…"); err != nil {
		t.Fatal(err)
	}
	page := b.mustGet("/study")
	has(t, page, `data-explanation role="status">You named a letter.</p>`)
	hasNot(t, page, "Rebuild:", "what the card asks for is")
	status, reply := w.api("POST", fmt.Sprintf("/api/v1/reviews/%d/explain", rv.ID), w.token("repair@example.com"), "")
	if status != http.StatusOK || reply["text"] != strings.TrimSpace(lead) || ex.Calls() != 0 {
		t.Fatalf("legacy repair: %d %#v, calls=%d", status, reply, ex.Calls())
	}
}

func TestRev1_CorrectConceptKeepsJustTheDecision(t *testing.T) {
	w := newWorld(t)
	b, token := s139Learner(t, w, "calm@example.com")
	const prompt = "How does elaborative interrogation help retention?"
	const reference = "You explain why a new fact fits what you already know."
	const attempt = "It connects facts to my prior knowledge."
	w.addCards(token, "Learning Science", prompt, reference)
	w.model.script = []ai.Judgment{{Verdict: srs.Right, Reason: "You connected the new fact to prior knowledge."}}
	it, _ := b.current(b.mustGet("/study"))
	page := b.answer(it, attempt)
	front := between(t, page, "data-review data-kind=", "data-review-more>")
	has(t, front, prompt, "data-next-form")
	hasNot(t, front, reference, attempt, "data-learn-concept", "data-card-tools", "data-next-rel", "data-review-example", "data-bridge-build")
	has(t, between(t, page, "data-review-more>", "</summary>"), "data-verdict-label data-verdict-grade>Correct<")
	body := between(t, page, `class="review-body"`, "</article>")
	has(t, body, "data-canonical>"+reference, "data-submitted>"+attempt, "data-learn-concept", "data-card-tools", "data-next-rel")
	hasNot(t, page, "data-review-more open", "Try a smaller step first.")
}

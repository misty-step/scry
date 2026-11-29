package web_test

import (
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

// [AX-1] Pass 5. A null is never a value in a request body. POST
// /api/v1/reviews needs item_id and answer: a bare null (or any body that
// is not a JSON object), {"answer": null}, a missing answer and a missing
// or null item_id are each 400 before the session is looked at, with no
// judge call, no review, the schedule and the session as they were.
// {"answer": ""} is still an answer: a blank attempt, judged and scored.
func TestAX1_API_ReviewRefusesANullOrMissingAnswer(t *testing.T) {
	const email = "review-nulls@example.com"
	w, _, token := agentWorld(t, email)
	lib := w.lib(email)
	status, out := w.api("POST", "/api/v1/items", token, `{"items": [
		{"question": "What does a compass needle point to?", "answer": "Magnetic north", "idea": "Navigation"},
		{"question": "What is a sextant for?", "answer": "Measuring the angle of a star above the horizon", "idea": "Navigation"}]}`)
	if status != http.StatusCreated {
		t.Fatalf("adding cards: %d %v", status, out)
	}
	_, due := w.api("GET", "/api/v1/due", token, "")
	waiting := num(obj(t, due["current"])["id"])
	sessionID := num(obj(t, due["session"])["id"])
	before, err := lib.Item(ctx, waiting)
	if err != nil {
		t.Fatal(err)
	}
	calls := w.model.judgeCalls()

	bodies := []string{
		`null`, ` null `, `[]`, `"x"`, `7`, `true`,
		fmt.Sprintf(`{"item_id": %d, "answer": null}`, waiting),
		fmt.Sprintf(`{"item_id": %d}`, waiting),
		fmt.Sprintf(`{"answer": null, "item_id": %d}`, waiting),
		`{"answer": "Magnetic north"}`,
		`{"item_id": null, "answer": "Magnetic north"}`,
		`{}`,
	}
	for _, body := range bodies {
		status, out := w.api("POST", "/api/v1/reviews", token, body)
		if status != http.StatusBadRequest || !strings.Contains(fmt.Sprint(out["error"]), `{"item_id": 12, "answer": "…"}`) {
			t.Errorf("POST reviews %q: %d %v, want 400", body, status, out)
		}
		if h, _ := lib.History(ctx, waiting); len(h) != 0 {
			t.Fatalf("POST reviews %q recorded %d reviews", body, len(h))
		}
		after, err := lib.Item(ctx, waiting)
		if err != nil || !reflect.DeepEqual(after.Sched, before.Sched) {
			t.Fatalf("POST reviews %q moved the schedule: %+v -> %+v (%v)", body, before.Sched, after.Sched, err)
		}
		sess, err := lib.ActiveSession(ctx)
		if err != nil || sess == nil || sess.ID != sessionID || sess.Reviewed() != 0 || sess.Current() == nil || sess.Current().Item.ID != waiting || w.phaseOf(email) != "asking" {
			t.Fatalf("POST reviews %q moved the session: %+v (%v)", body, sess, err)
		}
	}
	if w.model.judgeCalls() != calls {
		t.Fatal("a refused answer reached the judge")
	}
	if !strings.Contains(fmt.Sprint(w.mustAPIError(t, token, `{"answer": null}`)), "null is not a value") {
		t.Error("a null answer's 400 should say that null is not a value")
	}

	// An explicit blank answer is an attempt: judged (by the test judge here),
	// recorded and scored.
	status, out = w.api("POST", "/api/v1/reviews", token, fmt.Sprintf(`{"item_id": %d, "answer": ""}`, waiting))
	if rv := obj(t, out["review"]); status != http.StatusCreated || rv["verdict"] == nil || rv["answer"] != "" || rv["practice"] != nil {
		t.Fatalf(`POST reviews {"answer": ""}: %d %v`, status, out)
	}
	if h, _ := lib.History(ctx, waiting); len(h) != 1 {
		t.Errorf("a blank answer recorded %d reviews, want 1", len(h))
	}
	if after, _ := lib.Item(ctx, waiting); after.Sched.Reps != before.Sched.Reps+1 {
		t.Errorf("a blank answer left the schedule at %d reps", after.Sched.Reps)
	}
}

// mustAPIError is the error sentence POST /api/v1/reviews answers body with.
func (w *world) mustAPIError(t *testing.T, token, body string) any {
	t.Helper()
	_, out := w.api("POST", "/api/v1/reviews", token, body)
	return out["error"]
}

// [AX-1] Pass 5. Every other route that reads a body holds to the same
// rule: a body that is not a JSON object, or that sends any field as null,
// is 400 and changes nothing. On PATCH a null is neither a value to save
// nor a field left out, so the card stays byte for byte as it was; on POST
// /api/v1/items (and its alias) a null question, answer, idea, summary,
// source or list adds nothing; on Again a non-object body is refused like
// a null one.
func TestAX1_API_EveryBodyRefusesNull(t *testing.T) {
	const email = "body-nulls@example.com"
	w, _, token := agentWorld(t, email)
	lib := w.lib(email)
	status, out := w.api("POST", "/api/v1/items", token, `{"items": [
		{"question": "Recite the Delphic maxim", "answer": "Know thyself", "idea": "Mottos", "exact": true},
		{"question": "What is the SI unit of force?", "answer": "The newton", "idea": "Physics"}]}`)
	if status != http.StatusCreated {
		t.Fatalf("adding cards: %d %v", status, out)
	}
	ids := list(t, out["ids"])
	motto, force := num(ids[0]), num(ids[1])

	// PATCH /api/v1/items/{id}.
	path := fmt.Sprintf("/api/v1/items/%d", force)
	_, card := w.api("GET", path, token, "")
	for _, body := range []string{
		`null`, `[]`, `"The newton"`,
		`{"question": null}`, `{"answer": null}`, `{"idea": null}`, `{"exact": null}`,
		`{"answer": null, "question": "What is a newton?"}`,
		`{"question": "What is a newton?", "exact": null}`,
	} {
		if status, out := w.api("PATCH", path, token, body); status != http.StatusBadRequest {
			t.Errorf("PATCH %q: %d %v, want 400", body, status, out)
		}
		if _, now := w.api("GET", path, token, ""); !reflect.DeepEqual(now, card) {
			t.Fatalf("PATCH %q changed the card:\n%v\n%v", body, card, now)
		}
	}
	// A field left out still keeps its value.
	if status, out := w.api("PATCH", path, token, `{"answer": "The newton (N)"}`); status != http.StatusOK ||
		obj(t, out["item"])["answer"] != "The newton (N)" || obj(t, out["item"])["question"] != "What is the SI unit of force?" {
		t.Fatalf("PATCH answer only: %d %v", status, out)
	}

	// POST /api/v1/items and POST /api/v1/suggestions.
	items, _, _ := lib.Counts(ctx, w.now())
	for _, route := range []string{"/api/v1/items", "/api/v1/suggestions"} {
		for _, body := range []string{
			`null`, `[]`, `{"items": null}`, `{"items": [null]}`,
			`{"source": null, "items": [{"question": "Q?", "answer": "A", "idea": "I"}]}`,
			`{"items": [{"question": null, "answer": "A", "idea": "I"}]}`,
			`{"items": [{"question": "Q?", "answer": null, "idea": "I"}]}`,
			`{"items": [{"question": "Q?", "answer": "A", "idea": null}]}`,
			`{"items": [{"question": "Q?", "answer": "A", "idea": "I", "summary": null}]}`,
			`{"items": [{"question": "Q?", "answer": "A", "idea": "I", "exact": null}]}`,
			`{"items": [{"question": "Q?", "answer": "A", "idea": "I", "relatedTags": null}]}`,
			`{"items": [{"question": "Q?", "answer": "A", "idea": "I", "resources": [{"title": "T", "kind": "link", "url": "https://example.com", "body": null}]}]}`,
		} {
			status, out := w.api("POST", route, token, body)
			if status != http.StatusBadRequest || !strings.Contains(fmt.Sprint(out["error"]), "send JSON like") {
				t.Errorf("POST %s %q: %d %v, want 400", route, body, status, out)
			}
		}
	}
	if after, _, _ := lib.Counts(ctx, w.now()); after != items {
		t.Fatalf("refused bodies added cards: %d -> %d", items, after)
	}

	// POST /api/v1/items/{id}/again: a body that is not an object is a null one.
	if status, out := w.api("POST", "/api/v1/reviews", token, fmt.Sprintf(`{"item_id": %d, "answer": "Know"}`, motto)); status != http.StatusCreated {
		t.Fatalf("exact answer: %d %v", status, out)
	}
	again := fmt.Sprintf("/api/v1/items/%d/again", motto)
	for _, body := range []string{`[]`, `"Know thyself"`, `["Know thyself"]`, `{"answer": null}`} {
		if status, out := w.api("POST", again, token, body); status != http.StatusBadRequest {
			t.Errorf("POST again %q: %d %v, want 400", body, status, out)
		}
		if h, _ := lib.History(ctx, motto); len(h) != 1 || w.phaseOf(email) != "pending-review" {
			t.Fatalf("POST again %q recorded (%d reviews) or moved (%s) something", body, len(h), w.phaseOf(email))
		}
	}
}

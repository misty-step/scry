package web_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"scry/internal/ai"
	"scry/internal/srs"
	"scry/internal/store"
)

// [AX-1] The headless API: a learner's agent can do, with the learner's
// token, what the learner does in Library and Study, under the same rules
// and only in that learner's library.

// agentWorld is a world with one learner, signed up in a browser, and an
// API token of theirs.
func agentWorld(t *testing.T, email string) (*world, *browser, string) {
	t.Helper()
	w := newWorld(t)
	b := w.browser()
	b.signUp(email)
	return w, b, w.token(email)
}

func (w *world) token(email string) string {
	w.t.Helper()
	token, err := w.app.CreateAgentToken(ctx, w.user(email).ID, "agent")
	if err != nil {
		w.t.Fatal(err)
	}
	return token
}

// addCards adds cards through the API and returns their ids.
func (w *world) addCards(token, idea string, qa ...string) []int64 {
	w.t.Helper()
	var items []map[string]any
	for i := 0; i+1 < len(qa); i += 2 {
		items = append(items, map[string]any{"question": qa[i], "answer": qa[i+1], "idea": idea})
	}
	raw, _ := json.Marshal(map[string]any{"source": "api test", "items": items})
	status, out := w.api("POST", "/api/v1/items", token, string(raw))
	if status != http.StatusCreated {
		w.t.Fatalf("adding cards: %d %v", status, out)
	}
	var ids []int64
	for _, id := range out["ids"].([]any) {
		ids = append(ids, int64(id.(float64)))
	}
	return ids
}

func obj(t *testing.T, v any) map[string]any {
	t.Helper()
	m, ok := v.(map[string]any)
	if !ok {
		t.Fatalf("want a JSON object, got %T: %v", v, v)
	}
	return m
}

func list(t *testing.T, v any) []any {
	t.Helper()
	l, ok := v.([]any)
	if !ok {
		t.Fatalf("want a JSON array, got %T: %v", v, v)
	}
	return l
}

func num(v any) int64 {
	f, _ := v.(float64)
	return int64(f)
}

func questions(t *testing.T, v any) string {
	t.Helper()
	var qs []string
	for _, it := range list(t, v) {
		qs = append(qs, obj(t, it)["question"].(string))
	}
	return strings.Join(qs, " | ")
}

// Library: list, search, page, read one card with its history and related
// cards, edit, remove, restore and snooze; ideas and the starter shelf.
func TestAX1_API_LibraryParity_ListSearchGetEditRemoveRestoreSnooze(t *testing.T) {
	w, b, token := agentWorld(t, "lib@example.com")
	lib := w.lib("lib@example.com")

	physics := w.addCards(token, "Physics",
		"What does velocity add to speed?", "Direction",
		"What is the SI unit of force?", "The newton",
		"What does F = ma relate?", "Force, mass and acceleration")
	status, out := w.api("POST", "/api/v1/items", token, `{"items": [{"question": "Who wrote the Meditations?", "answer": "Marcus Aurelius", "idea": "Stoicism",
		"summary": "Roman Stoic practice.", "relatedIdeas": ["Physics"], "relatedTags": ["classics"],
		"resources": [{"kind": "article", "title": "Meditations", "url": "https://example.com/meditations"}]}]}`)
	if status != http.StatusCreated {
		t.Fatalf("add: %d %v", status, out)
	}
	stoic := num(list(t, out["ids"])[0])

	// The outline, with ids to act on, and searched by word.
	status, out = w.api("GET", "/api/v1/ideas", token, "")
	ideas := list(t, out["ideas"])
	if status != 200 || len(ideas) != 2 {
		t.Fatalf("ideas: %d %v", status, out)
	}
	first := obj(t, ideas[0])
	if first["title"] != "Physics" || first["number"] != "1" || num(first["items"]) != 3 || num(first["id"]) == 0 {
		t.Errorf("first idea = %v", first)
	}
	physicsID := num(first["id"])
	if _, out = w.api("GET", "/api/v1/ideas?q=stoic+roman", token, ""); len(list(t, out["ideas"])) != 1 || obj(t, list(t, out["ideas"])[0])["title"] != "Stoicism" {
		t.Errorf("ideas?q= = %v", out)
	}

	// One idea's page: its cards, what it connects to.
	status, out = w.api("GET", fmt.Sprintf("/api/v1/ideas/%d", physicsID), token, "")
	if status != 200 || obj(t, out["idea"])["title"] != "Physics" || len(list(t, out["items"])) != 3 {
		t.Fatalf("idea: %d %v", status, out)
	}
	if rel := list(t, out["related_ideas"]); len(rel) != 1 || obj(t, rel[0])["title"] != "Stoicism" {
		t.Errorf("related ideas = %v", out["related_ideas"])
	}

	// Every card, in Library order, with answers and schedules; paged.
	status, out = w.api("GET", "/api/v1/items", token, "")
	if status != 200 || num(out["total"]) != 4 || len(list(t, out["items"])) != 4 {
		t.Fatalf("items: %d %v", status, out)
	}
	card := obj(t, list(t, out["items"])[0])
	sched := obj(t, card["schedule"])
	if card["question"] != "What does velocity add to speed?" || card["answer"] != "Direction" || card["idea"] != "Physics" ||
		card["exact"] != false || sched["new"] != true || sched["due"] != "due today" || sched["due_at"] == "" {
		t.Errorf("first card = %v", card)
	}
	_, out = w.api("GET", "/api/v1/items?limit=2&offset=1", token, "")
	if got := questions(t, out["items"]); got != "What is the SI unit of force? | What does F = ma relate?" || num(out["total"]) != 4 {
		t.Errorf("page = %q of %v", got, out["total"])
	}
	_, out = w.api("GET", fmt.Sprintf("/api/v1/items?idea=%d", physicsID), token, "")
	if num(out["total"]) != 3 {
		t.Errorf("items of one idea = %v", out["total"])
	}
	// Search is Library's: every word, in the question, answer or idea.
	_, out = w.api("GET", "/api/v1/items?q=force+unit", token, "")
	if got := questions(t, out["items"]); got != "What is the SI unit of force?" {
		t.Errorf("search = %q", got)
	}
	if _, out = w.api("GET", "/api/v1/items?q=stoicism", token, ""); num(out["total"]) != 1 {
		t.Errorf("search by idea title = %v", out)
	}
	if status, _ = w.api("GET", "/api/v1/items?limit=many", token, ""); status != http.StatusBadRequest {
		t.Errorf("a bad limit: %d", status)
	}
	if status, _ = w.api("GET", "/api/v1/items?idea=99999", token, ""); status != http.StatusNotFound {
		t.Errorf("an idea that is not there: %d", status)
	}

	// One card: its resources, and nothing reviewed yet.
	status, out = w.api("GET", fmt.Sprintf("/api/v1/items/%d", stoic), token, "")
	if status != 200 || obj(t, out["item"])["answer"] != "Marcus Aurelius" || num(obj(t, out["reviews"])["total"]) != 0 || len(list(t, out["history"])) != 0 {
		t.Fatalf("item: %d %v", status, out)
	}
	if res := list(t, out["resources"]); len(res) != 1 || obj(t, res[0])["url"] != "https://example.com/meditations" {
		t.Errorf("resources = %v", out["resources"])
	}
	// Related cards carry a question, never an answer ([S139-2]).
	_, out = w.api("GET", fmt.Sprintf("/api/v1/items/%d", physics[0]), token, "")
	related := list(t, out["related"])
	if len(related) != 3 {
		t.Fatalf("related = %v", related)
	}
	for _, r := range related {
		if _, leaked := obj(t, r)["answer"]; leaked || obj(t, r)["question"] == "" {
			t.Errorf("a related card must show its question and never its answer: %v", r)
		}
	}

	// Edit card: any of question, answer, idea and exact; the rest stays.
	path := fmt.Sprintf("/api/v1/items/%d", physics[1])
	status, out = w.api("PATCH", path, token, `{"answer": "The newton (N)"}`)
	if status != 200 || out["saved"] != true || obj(t, out["item"])["answer"] != "The newton (N)" || obj(t, out["item"])["question"] != "What is the SI unit of force?" {
		t.Fatalf("edit answer: %d %v", status, out)
	}
	status, out = w.api("PATCH", path, token, `{"question": "Name the SI unit of force.", "idea": "Units", "exact": true}`)
	edited := obj(t, out["item"])
	if status != 200 || edited["question"] != "Name the SI unit of force." || edited["idea"] != "Units" || edited["exact"] != true || edited["answer"] != "The newton (N)" {
		t.Fatalf("edit question, idea and exact: %d %v", status, out)
	}
	if it, _ := lib.Item(ctx, physics[1]); it.IdeaTitle != "Units" || !it.Exact || it.Prompt != "Name the SI unit of force." {
		t.Errorf("stored card = %+v", it)
	}
	// What a person sees in Library is what the agent wrote.
	has(t, b.mustGet(fmt.Sprintf("/library/items/%d", physics[1])), "Name the SI unit of force.", "The newton (N)")
	// A broken rule is said in words, names its field, and changes nothing.
	for body, field := range map[string]string{
		`{"question": "  "}`: "question",
		`{"answer": ""}`:     "answer",
		`{"idea": " "}`:      "idea",
		`{"answer": "` + strings.Repeat("x", 2001) + `"}`: "answer",
	} {
		if status, out = w.api("PATCH", path, token, body); status != http.StatusUnprocessableEntity || out["field"] != field || out["error"] == "" {
			t.Errorf("PATCH %.40s: %d %v", body, status, out)
		}
	}
	if status, _ = w.api("PATCH", path, token, `{}`); status != http.StatusUnprocessableEntity {
		t.Errorf("an empty edit: %d", status)
	}
	for _, body := range []string{`{"colour": "red"}`, `{"question": 7}`, `not json`} {
		if status, _ = w.api("PATCH", path, token, body); status != http.StatusBadRequest {
			t.Errorf("PATCH %s: %d, want 400", body, status)
		}
	}
	if it, _ := lib.Item(ctx, physics[1]); it.Prompt != "Name the SI unit of force." || it.Answer != "The newton (N)" {
		t.Errorf("a refused edit changed the card: %+v", it)
	}

	// Remove: to Recently removed, restorable; again changes nothing.
	path = fmt.Sprintf("/api/v1/items/%d", physics[2])
	for range 2 {
		if status, out = w.api("DELETE", path, token, ""); status != 200 || out["removed"] != true || num(out["restorable_days"]) != 30 {
			t.Fatalf("remove: %d %v", status, out)
		}
	}
	if status, _ = w.api("GET", path, token, ""); status != http.StatusNotFound {
		t.Errorf("a removed card: %d", status)
	}
	if _, out = w.api("GET", "/api/v1/items", token, ""); num(out["total"]) != 3 {
		t.Errorf("after remove, items = %v", out["total"])
	}
	_, out = w.api("GET", "/api/v1/removed", token, "")
	if rows := list(t, out["removed"]); len(rows) != 1 || obj(t, rows[0])["kind"] != "card" || num(obj(t, rows[0])["id"]) != physics[2] {
		t.Fatalf("removed = %v", out)
	}
	has(t, b.mustGet("/settings"), "What does F = ma relate?") // Settings → Recently removed
	if status, out = w.api("POST", path+"/restore", token, ""); status != 200 || out["restored"] != true {
		t.Fatalf("restore: %d %v", status, out)
	}
	if status, _ = w.api("GET", path, token, ""); status != 200 {
		t.Errorf("a restored card: %d", status)
	}

	// Snooze: away until the learner's tomorrow, schedule otherwise as it was.
	status, out = w.api("POST", fmt.Sprintf("/api/v1/items/%d/snooze", physics[0]), token, "")
	if status != 200 || out["snoozed"] != true || obj(t, obj(t, out["item"])["schedule"])["due"] != "due tomorrow" {
		t.Fatalf("snooze: %d %v", status, out)
	}
	_, out = w.api("GET", "/api/v1/items?due=1", token, "")
	if num(out["total"]) != 3 || strings.Contains(questions(t, out["items"]), "velocity") {
		t.Errorf("due after a snooze = %v", out)
	}

	// An idea goes and comes back with its cards.
	if status, out = w.api("DELETE", fmt.Sprintf("/api/v1/ideas/%d", physicsID), token, ""); status != 200 || out["removed"] != true {
		t.Fatalf("remove idea: %d %v", status, out)
	}
	if _, out = w.api("GET", "/api/v1/items", token, ""); num(out["total"]) != 2 {
		t.Errorf("after removing an idea, items = %v", out["total"])
	}
	if status, _ = w.api("POST", fmt.Sprintf("/api/v1/ideas/%d/restore", physicsID), token, ""); status != 200 {
		t.Fatalf("restore idea: %d", status)
	}
	if _, out = w.api("GET", "/api/v1/items", token, ""); num(out["total"]) != 4 {
		t.Errorf("after restoring the idea, items = %v", out["total"])
	}

	// The starter shelf.
	_, out = w.api("GET", "/api/v1/starter-sets", token, "")
	sets := list(t, out["sets"])
	if len(sets) < 20 || obj(t, sets[0])["added"] != false {
		t.Fatalf("starter sets = %d", len(sets))
	}
	slug := obj(t, sets[0])["slug"].(string)
	if status, out = w.api("POST", "/api/v1/starter-sets/"+slug, token, ""); status != http.StatusCreated || out["added"] != true {
		t.Fatalf("add a starter set: %d %v", status, out)
	}
	if status, out = w.api("POST", "/api/v1/starter-sets/"+slug, token, ""); status != 200 || out["added"] != false {
		t.Errorf("adding it twice: %d %v", status, out)
	}
	if status, _ = w.api("POST", "/api/v1/starter-sets/no-such-set", token, ""); status != http.StatusNotFound {
		t.Errorf("an unknown set: %d", status)
	}

	// Stats: whose library, what is in it, the plan. No scores.
	status, out = w.api("GET", "/api/v1/stats", token, "")
	if status != 200 || obj(t, out["learner"])["email"] != "lib@example.com" || obj(t, out["token"])["name"] != "agent" {
		t.Fatalf("stats: %d %v", status, out)
	}
	library := obj(t, out["library"])
	items, due, _ := lib.Counts(ctx, w.now().Add(15*time.Hour))
	if num(library["items"]) != int64(items) || num(library["due_today"]) != int64(due) || num(library["ideas"]) < 3 {
		t.Errorf("stats library = %v, store says %d items, %d due", library, items, due)
	}
	if plan := obj(t, out["plan"]); plan["access"] != true || plan["status"] == "" || num(plan["allowance_left_micros"]) <= 0 {
		t.Errorf("stats plan = %v", plan)
	}
	raw, _ := json.Marshal(out)
	for _, word := range []string{"streak", "points", "score"} {
		if strings.Contains(strings.ToLower(string(raw)), word) {
			t.Errorf("stats must hold facts only, found %q", word)
		}
	}

	// Export: the same file Settings → Your data downloads.
	req, _ := http.NewRequest("GET", w.srv.URL+"/api/v1/export?format=csv", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	csv, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != 200 || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/csv") || !strings.Contains(string(csv), "Marcus Aurelius") {
		t.Errorf("export: %d %s\n%.200s", resp.StatusCode, resp.Header.Get("Content-Type"), csv)
	}
}

// Study: the queue never shows an answer; an answer is judged by the model
// once, recorded once and moves the schedule once; the response is the
// post-answer review; Ask Why? explains it; the session ends by itself.
func TestAX1_API_StudyParity_DueReviewGradeExplain(t *testing.T) {
	w, b, token := agentWorld(t, "study@example.com")
	w.app.Explainer = &ai.FakeExplainer{}
	lib := w.lib("study@example.com")
	answers := map[int64]string{}
	ids := w.addCards(token, "Physics",
		"What does velocity add to speed?", "Direction of travel",
		"What is the SI unit of force?", "The newton",
		"What does F = ma relate?", "Force, mass and acceleration")
	for i, a := range []string{"Direction of travel", "The newton", "Force, mass and acceleration"} {
		answers[ids[i]] = a
	}
	status, out := w.api("POST", "/api/v1/items", token, `{"items": [{"question": "Recite the Delphic maxim", "answer": "Know thyself", "idea": "Mottos", "exact": true}]}`)
	if status != http.StatusCreated {
		t.Fatalf("exact card: %d %v", status, out)
	}
	motto := num(list(t, out["ids"])[0])
	answers[motto] = "Know thyself"

	// Pressing Study: the waiting card and the queue, with no answer in it.
	status, out = w.api("GET", "/api/v1/due", token, "")
	if status != 200 || num(out["due_today"]) != 4 || num(out["library"]) != 4 {
		t.Fatalf("due: %d %v", status, out)
	}
	sess := obj(t, out["session"])
	queue := list(t, out["queue"])
	current := obj(t, out["current"])
	if num(sess["total"]) != 4 || num(sess["remaining"]) != 4 || len(queue) != 4 || num(obj(t, queue[0])["id"]) != num(current["id"]) || current["question"] == "" {
		t.Fatalf("session = %v, current = %v, queue = %v", sess, current, queue)
	}
	raw, _ := json.Marshal(out)
	if strings.Contains(string(raw), `"answer"`) {
		t.Errorf("the study queue must not carry an answer field: %s", raw)
	}
	for _, a := range answers {
		if strings.Contains(string(raw), a) {
			t.Errorf("the study queue gives away the answer %q: %s", a, raw)
		}
	}
	// Asking again changes nothing: the same session, the same card.
	if _, again := w.api("GET", "/api/v1/due", token, ""); num(obj(t, again["session"])["id"]) != num(sess["id"]) || num(obj(t, again["current"])["id"]) != num(current["id"]) {
		t.Errorf("a second GET /api/v1/due moved the session: %v", again)
	}
	// The learner's browser is in the same session, on the same card.
	if it, ok := b.current(b.mustGet("/study?on=1")); !ok || it.ID != num(current["id"]) {
		t.Errorf("the browser's waiting card is %d, the API's is %d", it.ID, num(current["id"]))
	}

	// Only the waiting card can be answered: another is 409, naming it.
	curID, second := num(current["id"]), num(obj(t, queue[1])["id"])
	calls := w.model.judgeCalls()
	status, out = w.api("POST", "/api/v1/reviews", token, fmt.Sprintf(`{"item_id": %d, "answer": "anything"}`, second))
	if status != http.StatusConflict || num(obj(t, out["current"])["id"]) != curID || !strings.Contains(out["error"].(string), "not the card waiting") {
		t.Fatalf("answering out of turn: %d %v", status, out)
	}
	if status, _ = w.api("POST", "/api/v1/reviews", token, `{"item_id": 0, "answer": "x"}`); status != http.StatusUnprocessableEntity {
		t.Errorf("POST reviews item_id 0: %d", status)
	}
	// A required field left out or sent as null is malformed, not a rule broken.
	for _, body := range []string{`{"answer": "x"}`, `{"item_id": null, "answer": "x"}`, `{"item_id": "7"}`, `{"item_id": 1, "answer": "x", "grade": "correct"}`, `nope`} {
		if status, _ = w.api("POST", "/api/v1/reviews", token, body); status != http.StatusBadRequest {
			t.Errorf("POST reviews %s: %d, want 400", body, status)
		}
	}
	if status, _ = w.api("POST", "/api/v1/reviews", token, `{"item_id": 987654, "answer": "x"}`); status != http.StatusNotFound {
		t.Errorf("answering a card that is not there: %d", status)
	}
	if w.model.judgeCalls() != calls {
		t.Fatal("a refused answer reached the judge")
	}

	// The judge is down: 503, nothing recorded, the card still waits.
	answerFor := func(id int64, text string) (int, map[string]any) {
		raw, _ := json.Marshal(map[string]any{"item_id": id, "answer": text})
		return w.api("POST", "/api/v1/reviews", token, string(raw))
	}
	exactFirst := curID == motto
	if !exactFirst {
		w.model.mu.Lock()
		w.model.err = errors.New("provider down")
		w.model.mu.Unlock()
		if status, out = answerFor(curID, "an answer"); status != http.StatusServiceUnavailable || !strings.Contains(out["error"].(string), "Nothing was recorded") {
			t.Fatalf("judge down: %d %v", status, out)
		}
		if it, _ := lib.Item(ctx, curID); it.Sched.Reps != 0 {
			t.Errorf("a failed judgment moved the schedule: %+v", it.Sched)
		}
		w.model.mu.Lock()
		w.model.err = nil
		w.model.mu.Unlock()
	}

	// Work through the session. Every model-judged answer is one judge
	// call; the exact text is judged word for word with no model.
	var reviewID, exactReview int64
	seen := map[int64]bool{}
	verdicts := []ai.Judgment{{Verdict: srs.Close, Reason: "Close, but it leaves out part of the idea."}, {Verdict: srs.Right, Reason: "It matches."}, {Verdict: srs.Missed, Reason: "That is a different thing."}}
	want := []string{"almost", "correct", "incorrect"}
	judged := 0
	for step := 0; curID != 0; step++ {
		if step > 6 {
			t.Fatal("the session never ended")
		}
		seen[curID] = true
		before := w.model.judgeCalls()
		text := answers[curID]
		if curID != motto {
			w.model.mu.Lock()
			w.model.script = []ai.Judgment{verdicts[judged]}
			w.model.mu.Unlock()
		} else {
			text = "know thyself, friend"
		}
		status, out = answerFor(curID, text)
		if status != http.StatusCreated {
			t.Fatalf("answer %d: %d %v", curID, status, out)
		}
		rv := obj(t, out["review"])
		if num(rv["item_id"]) != curID || out["expected"] != answers[curID] || rv["answer"] != text || rv["reason"] == "" || num(rv["id"]) == 0 {
			t.Errorf("review of %d = %v (expected %v)", curID, rv, out["expected"])
		}
		sched := obj(t, out["schedule"])
		if sched["new"] != false || num(sched["reps"]) != 1 || sched["last_review_at"] == "" {
			t.Errorf("schedule after the answer = %v", sched)
		}
		if curID == motto {
			exactReview = num(rv["id"])
			if rv["judged_by"] != "exact" || rv["explainable"] != false || rv["verdict"] == "correct" || len(list(t, out["diff"])) == 0 {
				t.Errorf("exact review = %v diff %v", rv, out["diff"])
			}
			if w.model.judgeCalls() != before {
				t.Error("an exact text reached the model")
			}
		} else {
			if rv["judged_by"] != "model" || rv["explainable"] != true || rv["verdict"] != want[judged] {
				t.Errorf("model review %d = %v, want %s", judged, rv, want[judged])
			}
			if w.model.judgeCalls() != before+1 {
				t.Errorf("one answer made %d judge calls", w.model.judgeCalls()-before)
			}
			if judged == 0 {
				reviewID = num(rv["id"])
			}
			judged++
		}
		// The card is recorded once, with what was graded.
		if n, _ := lib.ReviewCounts(ctx, curID); n.Total != 1 {
			t.Errorf("card %d has %d reviews", curID, n.Total)
		}
		// A retry after a lost response is not judged or charged again: it
		// is answered 200 with the judgment already made.
		prev := curID
		curID = 0
		if out["next"] != nil {
			curID = num(obj(t, out["next"])["id"])
			if seen[curID] {
				t.Fatalf("card %d came up twice", curID)
			}
		}
		n := w.model.judgeCalls()
		status, again := answerFor(prev, text)
		if status != http.StatusOK || again["already_reviewed"] != true || num(obj(t, again["review"])["id"]) != num(rv["id"]) ||
			obj(t, again["review"])["verdict"] != rv["verdict"] || again["expected"] != out["expected"] || fmt.Sprint(again["next"]) != fmt.Sprint(out["next"]) {
			t.Errorf("retrying an answered card: %d %v", status, again)
		}
		if w.model.judgeCalls() != n {
			t.Error("a retried answer was judged again")
		}
		if c, _ := lib.ReviewCounts(ctx, prev); c.Total != 1 || c.Practice != 0 {
			t.Errorf("a retried answer was recorded again: %+v", c)
		}
		page := b.mustGet("/study?on=1")
		switch {
		case prev == motto:
			// An exact text's judgment stays up, as it does on the Study
			// screen, with its "Again": the API says so, a retry does not
			// dismiss it, and the browser shows it.
			for _, body := range []map[string]any{out, again} {
				if offer := obj(t, body["again"]); num(offer["item_id"]) != motto || num(offer["review_id"]) != exactReview {
					t.Errorf("the exact text's Again offer = %v", body["again"])
				}
			}
			if id, ok := b.reviewed(page); !ok || id != motto || !strings.Contains(page, "data-again") {
				t.Errorf("the browser should show the exact text's judgment with Again (card %d, review page %v)", id, ok)
			}
		case curID != 0:
			// The browser moved on with the API: no review left on screen.
			if out["again"] != nil {
				t.Errorf("Again offered on a model-judged card: %v", out["again"])
			}
			if it, ok := b.current(page); !ok || it.ID != curID {
				t.Errorf("after the API's answer the browser waits on %d, want %d", it.ID, curID)
			}
		}
		if curID == 0 {
			if prev == motto {
				// The session's last card was the exact text: pressing Study
				// moves on from its judgment and the session ends.
				if _, due := w.api("GET", "/api/v1/due", token, ""); due["session"] != nil || due["current"] != nil {
					t.Errorf("due after a last exact card: %v", due)
				}
				if sess, _ := lib.ActiveSession(ctx); sess != nil {
					t.Error("the session should have ended")
				}
			} else if s := obj(t, out["session"]); s["done"] != true || num(s["reviewed"]) != 4 || num(out["due_today"]) != 0 {
				t.Errorf("the last answer should end the session: %v, due %v", s, out["due_today"])
			}
		}
	}
	if len(seen) != 4 || judged != 3 {
		t.Fatalf("answered %d cards, %d by model", len(seen), judged)
	}

	// The history is the learner's: one judgment, as it was made.
	status, out = w.api("GET", fmt.Sprintf("/api/v1/reviews/%d", reviewID), token, "")
	if status != 200 || obj(t, out["review"])["verdict"] != "almost" || out["expected"] == "" {
		t.Fatalf("review: %d %v", status, out)
	}
	itemID := num(obj(t, out["review"])["item_id"])
	_, out = w.api("GET", fmt.Sprintf("/api/v1/items/%d", itemID), token, "")
	if h := list(t, out["history"]); len(h) != 1 || num(obj(t, h[0])["id"]) != reviewID || num(obj(t, out["reviews"])["almost"]) != 1 {
		t.Errorf("history = %v, counts = %v", out["history"], out["reviews"])
	}

	// Ask Why?: an explanation, and the grade and schedule stay.
	before, _ := lib.Item(ctx, itemID)
	status, out = w.api("POST", fmt.Sprintf("/api/v1/reviews/%d/explain", reviewID), token, "")
	if status != 200 || out["text"] == "" || out["fallback"] != false || num(out["review_id"]) != reviewID {
		t.Fatalf("explain: %d %v", status, out)
	}
	if after, _ := lib.Item(ctx, itemID); after.Sched != before.Sched {
		t.Errorf("Ask Why? moved the schedule: %+v -> %+v", before.Sched, after.Sched)
	}
	if status, _ = w.api("POST", fmt.Sprintf("/api/v1/reviews/%d/explain", exactReview), token, ""); status != http.StatusUnprocessableEntity {
		t.Errorf("explaining an exact text: %d", status)
	}
	if status, _ = w.api("POST", "/api/v1/reviews/987654/explain", token, ""); status != http.StatusNotFound {
		t.Errorf("explaining a review that is not there: %d", status)
	}

	// Nothing left today: no session, and a line that says what is next.
	status, out = w.api("GET", "/api/v1/due", token, "")
	if status != 200 || out["session"] != nil || out["current"] != nil || out["message"] == "" || num(out["due_today"]) != 0 {
		t.Fatalf("due when done: %d %v", status, out)
	}
	// With nothing due, a card that was never in a session cannot be
	// answered; one the last session answered gets that judgment back.
	later := w.addCards(token, "Later", "Tomorrow's question?", "Tomorrow's answer")
	if err := lib.SnoozeItem(ctx, later[0], w.now().Add(48*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if status, out = answerFor(later[0], "too early"); status != http.StatusConflict || out["current"] != nil || out["already_reviewed"] != nil {
		t.Errorf("answering with nothing due: %d %v", status, out)
	}
	if status, out = answerFor(ids[0], "once more"); status != http.StatusOK || out["already_reviewed"] != true || out["next"] != nil {
		t.Errorf("answering again a card of the session that ended: %d %v", status, out)
	}
	// Stats count what happened.
	_, out = w.api("GET", "/api/v1/stats", token, "")
	all := obj(t, obj(t, out["reviews"])["all"])
	if num(all["total"]) != 4 || num(all["almost"]) != 1 || num(obj(t, obj(t, out["reviews"])["today"])["total"]) != 4 {
		t.Errorf("stats reviews = %v", out["reviews"])
	}
	if nc := obj(t, out["new_cards"]); num(nc["presented_today"]) != 4 || num(nc["daily_limit"]) != 10 {
		t.Errorf("stats new cards = %v", nc)
	}
}

// Study this idea: a focused session over one idea, and back to every deck.
func TestAX1_API_DueFocusedOnOneIdea(t *testing.T) {
	w, _, token := agentWorld(t, "focus@example.com")
	w.addCards(token, "Physics", "What does velocity add to speed?", "Direction")
	w.addCards(token, "Stoicism", "Who wrote the Meditations?", "Marcus Aurelius", "What is the dichotomy of control?", "Some things are up to us, some are not")
	_, out := w.api("GET", "/api/v1/ideas?q=stoicism", token, "")
	idea := num(obj(t, list(t, out["ideas"])[0])["id"])

	status, out := w.api("GET", fmt.Sprintf("/api/v1/due?idea=%d", idea), token, "")
	sess := obj(t, out["session"])
	if status != 200 || num(sess["focused_idea_id"]) != idea || num(sess["total"]) != 2 {
		t.Fatalf("focused due: %d %v", status, out)
	}
	// Plain due is Study in the navigation: every deck.
	_, out = w.api("GET", "/api/v1/due", token, "")
	if sess = obj(t, out["session"]); num(sess["focused_idea_id"]) != 0 || num(sess["total"]) != 3 {
		t.Errorf("due across every deck = %v", sess)
	}
	if status, _ = w.api("GET", "/api/v1/due?idea=987654", token, ""); status != http.StatusNotFound {
		t.Errorf("due for an idea that is not there: %d", status)
	}
}

// Every route refuses a missing, wrong or revoked token, and (where a
// learner needs a live plan in the browser) an ended plan.
func TestAX1_API_AuthAndPlanGateEveryRoute(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUpNoCard("gate@example.com")
	token := w.token("gate@example.com")
	ids := w.addCards(token, "Physics", "What does velocity add to speed?", "Direction")
	status, out := w.api("POST", "/api/v1/reviews", token, fmt.Sprintf(`{"item_id": %d, "answer": "Direction"}`, ids[0]))
	if status != http.StatusCreated {
		t.Fatalf("review: %d %v", status, out)
	}
	review := num(obj(t, out["review"])["id"])

	type route struct {
		method, path, body string
		anyPlan            bool // works whatever the plan's state, like Settings
	}
	routes := []route{
		{"GET", "/api/v1/ideas", "", false},
		{"GET", "/api/v1/ideas/1", "", false},
		{"DELETE", "/api/v1/ideas/1", "", false},
		{"POST", "/api/v1/ideas/1/restore", "", true},
		{"GET", "/api/v1/items", "", false},
		{"POST", "/api/v1/items", `{"items": [{"question": "Q?", "answer": "A", "idea": "I"}]}`, false},
		{"GET", fmt.Sprintf("/api/v1/items/%d", ids[0]), "", false},
		{"PATCH", fmt.Sprintf("/api/v1/items/%d", ids[0]), `{"answer": "Its direction"}`, false},
		{"POST", fmt.Sprintf("/api/v1/items/%d/snooze", ids[0]), "", false},
		{"POST", fmt.Sprintf("/api/v1/items/%d/again", ids[0]), `{"answer": "x"}`, false},
		{"DELETE", fmt.Sprintf("/api/v1/items/%d", ids[0]), "", false},
		{"POST", fmt.Sprintf("/api/v1/items/%d/restore", ids[0]), "", true},
		{"GET", "/api/v1/removed", "", true},
		{"GET", "/api/v1/starter-sets", "", false},
		{"POST", "/api/v1/starter-sets/nato-alphabet", "", false},
		{"GET", "/api/v1/due", "", false},
		{"POST", "/api/v1/study/speech", "", false},
		{"GET", "/api/v1/study/batch", "", false},
		{"POST", "/api/v1/study/reviews", `{"card_id": 1, "rating": 3}`, false},
		{"POST", "/api/v1/study/reviews/batch", `[{"card_id": 1, "rating": 3}]`, false},
		{"POST", "/api/v1/reviews", `{"item_id": 1, "answer": "x"}`, false},
		{"GET", fmt.Sprintf("/api/v1/reviews/%d", review), "", false},
		{"POST", fmt.Sprintf("/api/v1/reviews/%d/explain", review), "", false},
		{"GET", "/api/v1/stats", "", true},
		{"GET", "/api/v1/export", "", true},
	}
	before, _, _ := w.lib("gate@example.com").Counts(ctx, w.now())
	for _, rt := range routes {
		for _, bearer := range []string{"", "scry_not_a_real_token_at_all_0000", "Basic abc"} {
			status, out := w.api(rt.method, rt.path, bearer, rt.body)
			if status != http.StatusUnauthorized || out["error"] == "" {
				t.Errorf("%s %s with token %q: %d %v, want 401", rt.method, rt.path, bearer, status, out)
			}
		}
	}
	if after, _, _ := w.lib("gate@example.com").Counts(ctx, w.now()); after != before {
		t.Errorf("unauthenticated requests changed the library: %d -> %d", before, after)
	}
	// The response to a bad token never echoes it, and neither do the logs.
	if strings.Contains(w.logs.String(), token) || strings.Contains(w.logs.String(), "scry_not_a_real_token") {
		t.Error("a token reached the logs")
	}

	// The trial ends: study and library need a plan (402), as in the
	// browser; stats, export, Recently removed and restore still answer.
	w.advance(8 * 24 * time.Hour)
	for _, rt := range routes {
		status, out := w.api(rt.method, rt.path, token, rt.body)
		if rt.anyPlan {
			if status == http.StatusPaymentRequired || status == http.StatusUnauthorized || status >= 500 {
				t.Errorf("%s %s on an ended plan: %d %v, want it to answer", rt.method, rt.path, status, out)
			}
			continue
		}
		if status != http.StatusPaymentRequired || out["error"] != "this learner has no active plan" {
			t.Errorf("%s %s on an ended plan: %d %v, want 402", rt.method, rt.path, status, out)
		}
	}
	_, out = w.api("GET", "/api/v1/stats", token, "")
	if plan := obj(t, out["plan"]); plan["access"] != false {
		t.Errorf("stats on an ended plan = %v", plan)
	}

	// A revoked token stops working everywhere.
	tokens, _ := w.lib("gate@example.com").Tokens(ctx)
	if err := w.lib("gate@example.com").RevokeToken(ctx, tokens[0].ID, w.now()); err != nil {
		t.Fatal(err)
	}
	for _, rt := range routes {
		if status, _ := w.api(rt.method, rt.path, token, rt.body); status != http.StatusUnauthorized {
			t.Errorf("%s %s with a revoked token: %d, want 401", rt.method, rt.path, status)
		}
	}
	// An address the API does not have answers JSON, not a page.
	if status, out := w.api("GET", "/api/v1/nope", token, ""); status != http.StatusNotFound || out["error"] == "" {
		t.Errorf("unknown API path: %d %v", status, out)
	}
}

// "My library and history are mine alone": one learner's token never
// reads, lists, edits, removes, studies or explains anything of another's.
func TestAX1_API_TwoLearnersAreIsolated(t *testing.T) {
	w := newWorld(t)
	w.app.Explainer = &ai.FakeExplainer{}
	w.browser().signUp("ada@example.com")
	w.browser().signUp("bob@example.com")
	ada, bob := w.token("ada@example.com"), w.token("bob@example.com")
	adaCards := w.addCards(ada, "Analytical Engine", "Who designed the Analytical Engine?", "Charles Babbage", "What did Ada call her notes' program?", "A diagram of computation")
	bobCards := w.addCards(bob, "Zymurgy", "What is zymurgy the study of?", "Fermentation")

	// Each has reviewed one of their own cards.
	reviewOf := func(token string, id int64) int64 {
		t.Helper()
		_, out := w.api("GET", "/api/v1/due", token, "")
		cur := num(obj(t, out["current"])["id"])
		status, out := w.api("POST", "/api/v1/reviews", token, fmt.Sprintf(`{"item_id": %d, "answer": "an answer"}`, cur))
		if status != http.StatusCreated {
			t.Fatalf("review: %d %v", status, out)
		}
		return num(obj(t, out["review"])["id"])
	}
	adaReview, bobReview := reviewOf(ada, adaCards[0]), reviewOf(bob, bobCards[0])
	_, out := w.api("GET", "/api/v1/ideas", bob, "")
	bobIdea := num(obj(t, list(t, out["ideas"])[0])["id"])

	snapshot := func(email string) string {
		t.Helper()
		exp, err := w.lib(email).Export(ctx, w.now())
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(exp)
		return string(raw)
	}
	bobBefore := snapshot("bob@example.com")

	// Ada's token on Bob's things: not found, every time.
	for _, rt := range []struct{ method, path, body string }{
		{"GET", fmt.Sprintf("/api/v1/items/%d", bobCards[0]), ""},
		{"PATCH", fmt.Sprintf("/api/v1/items/%d", bobCards[0]), `{"answer": "Ada was here"}`},
		{"DELETE", fmt.Sprintf("/api/v1/items/%d", bobCards[0]), ""},
		{"POST", fmt.Sprintf("/api/v1/items/%d/restore", bobCards[0]), ""},
		{"POST", fmt.Sprintf("/api/v1/items/%d/snooze", bobCards[0]), ""},
		{"POST", fmt.Sprintf("/api/v1/items/%d/again", bobCards[0]), `{"answer": "Fermentation"}`},
		{"GET", fmt.Sprintf("/api/v1/ideas/%d", bobIdea), ""},
		{"DELETE", fmt.Sprintf("/api/v1/ideas/%d", bobIdea), ""},
		{"POST", fmt.Sprintf("/api/v1/ideas/%d/restore", bobIdea), ""},
		{"GET", fmt.Sprintf("/api/v1/items?idea=%d", bobIdea), ""},
		{"GET", fmt.Sprintf("/api/v1/due?idea=%d", bobIdea), ""},
		{"POST", "/api/v1/reviews", fmt.Sprintf(`{"item_id": %d, "answer": "Fermentation"}`, bobCards[0])},
		{"GET", fmt.Sprintf("/api/v1/reviews/%d", bobReview), ""},
		{"POST", fmt.Sprintf("/api/v1/reviews/%d/explain", bobReview), ""},
	} {
		status, out := w.api(rt.method, rt.path, ada, rt.body)
		raw, _ := json.Marshal(out)
		if status != http.StatusNotFound || strings.Contains(string(raw), "ermentation") || strings.Contains(string(raw), "ymurgy") {
			t.Errorf("Ada's token on Bob's %s %s: %d %s, want a bare 404", rt.method, rt.path, status, raw)
		}
	}
	// Nothing Ada can list, search, export or count holds anything of Bob's.
	for _, path := range []string{"/api/v1/items", "/api/v1/items?q=zymurgy", "/api/v1/items?q=fermentation", "/api/v1/ideas", "/api/v1/ideas?q=zymurgy",
		"/api/v1/due", "/api/v1/removed", "/api/v1/stats", "/api/v1/export", fmt.Sprintf("/api/v1/items/%d", adaCards[0]), fmt.Sprintf("/api/v1/reviews/%d", adaReview)} {
		status, out := w.api("GET", path, ada, "")
		raw, _ := json.Marshal(out)
		if status != 200 || strings.Contains(string(raw), "ermentation") || strings.Contains(string(raw), "ymurgy") || strings.Contains(string(raw), "bob@") {
			t.Errorf("Ada's GET %s: %d %s", path, status, raw)
		}
	}
	_, out = w.api("GET", "/api/v1/items", ada, "")
	if num(out["total"]) != 2 {
		t.Errorf("Ada lists %v cards, want her 2", out["total"])
	}
	_, out = w.api("GET", "/api/v1/stats", ada, "")
	if obj(t, out["learner"])["email"] != "ada@example.com" || num(obj(t, out["library"])["items"]) != 2 {
		t.Errorf("Ada's stats = %v", out)
	}
	// Bob's library, history and schedule are exactly as they were.
	if after := snapshot("bob@example.com"); after != bobBefore {
		t.Errorf("Bob's data changed:\nbefore %s\nafter  %s", bobBefore, after)
	}
	_, out = w.api("GET", "/api/v1/items", bob, "")
	if num(out["total"]) != 1 || questions(t, out["items"]) != "What is zymurgy the study of?" {
		t.Errorf("Bob's library = %v", out)
	}
}

// phaseOf is where a learner's open study session stands ("none" without one).
func (w *world) phaseOf(email string) string {
	w.t.Helper()
	sess, err := w.lib(email).ActiveSession(ctx)
	if err != nil {
		w.t.Fatal(err)
	}
	if sess == nil {
		return "none"
	}
	return sess.Phase().String()
}

// [AX-1] Study, "Again": an agent asks for another attempt at an exact text
// and submits it, and it is the Study screen's Again, not a second
// implementation. One learner does it in the browser and another through
// the API, step by step: the session goes through the same phases, the
// same reviews are recorded (the attempts as practice), and the schedule
// the scored answer set is never moved.
func TestAX1_API_StudyAgain_IsTheStudyScreensAgain(t *testing.T) {
	w := newWorld(t)
	const human, agent = "human@example.com", "agent@example.com"
	hb, ab := w.browser(), w.browser()
	hb.signUp(human)
	ab.signUp(agent)
	token := w.token(agent)
	const cards = `{"items": [
		{"question": "Recite the Delphic maxim", "answer": "Know thyself", "idea": "Mottos", "exact": true},
		{"question": "Recite the second maxim", "answer": "Nothing in excess", "idea": "Mottos", "exact": true}]}`
	ids := map[string][]int64{}
	for _, tok := range []struct{ email, token string }{{human, w.token(human)}, {agent, token}} {
		status, out := w.api("POST", "/api/v1/items", tok.token, cards)
		if status != http.StatusCreated {
			t.Fatalf("adding exact cards: %d %v", status, out)
		}
		for _, id := range list(t, out["ids"]) {
			ids[tok.email] = append(ids[tok.email], num(id))
		}
	}
	hLib, aLib := w.lib(human), w.lib(agent)
	h1, a1, a2 := ids[human][0], ids[agent][0], ids[agent][1]
	again := func(id int64, body string) (int, map[string]any) {
		return w.api("POST", fmt.Sprintf("/api/v1/items/%d/again", id), token, body)
	}
	samePhase := func(step, want string) {
		t.Helper()
		if h, a := w.phaseOf(human), w.phaseOf(agent); h != want || a != want {
			t.Fatalf("%s: the browser's session is %s and the API's is %s, want both %s", step, h, a, want)
		}
	}

	// Press Study: the first maxim waits, on both sides.
	hCur, ok := hb.current(hb.mustGet("/study"))
	_, due := w.api("GET", "/api/v1/due", token, "")
	if !ok || hCur.ID != h1 || num(obj(t, due["current"])["id"]) != a1 || due["again"] != nil {
		t.Fatalf("waiting: browser %d (want %d), API %v (want %d)", hCur.ID, h1, due["current"], a1)
	}
	samePhase("pressing Study", "asking")

	// Before the card is answered there is no judgment, so no Again.
	if status, out := again(a1, `{"answer": "Know thyself"}`); status != http.StatusConflict || num(obj(t, out["current"])["id"]) != a1 || out["again"] != nil {
		t.Errorf("Again before any answer: %d %v", status, out)
	}
	samePhase("Again refused before an answer", "asking")
	if c, _ := aLib.ReviewCounts(ctx, a1); c.Total != 0 || c.Practice != 0 {
		t.Fatalf("a refused Again recorded something: %+v", c)
	}

	// The scored answer, one word wrong. The judgment stays up with Again.
	page := hb.answer(hCur, "Know yourself")
	has(t, page, ">Again</button>", `data-verdict="missed"`)
	status, out := w.api("POST", "/api/v1/reviews", token, fmt.Sprintf(`{"item_id": %d, "answer": "Know yourself"}`, a1))
	if status != http.StatusCreated {
		t.Fatalf("answering the exact text: %d %v", status, out)
	}
	scored := obj(t, out["review"])
	offer := obj(t, out["again"])
	if scored["verdict"] != "incorrect" || scored["judged_by"] != "exact" || scored["practice"] != nil ||
		num(offer["item_id"]) != a1 || num(offer["review_id"]) != num(scored["id"]) || num(obj(t, out["next"])["id"]) != a2 {
		t.Fatalf("the scored answer = %v, again = %v, next = %v", scored, out["again"], out["next"])
	}
	samePhase("the scored answer", "pending-review")
	schedAfterScored := mustItem(t, aLib, a1).Sched
	if got := mustItem(t, hLib, h1).Sched; got != schedAfterScored {
		t.Fatalf("the scored answer scheduled the browser's card %+v and the API's %+v", got, schedAfterScored)
	}
	// Pressing Study leaves the judgment up while a card waits behind it,
	// and says Again is on offer.
	if _, due = w.api("GET", "/api/v1/due", token, ""); num(obj(t, due["again"])["item_id"]) != a1 || num(due["pending_review_id"]) != num(scored["id"]) {
		t.Errorf("due while the judgment is up = %v", due)
	}
	samePhase("pressing Study on a judgment", "pending-review")
	// Again is for the card whose judgment is up, not for another.
	if status, out := again(a2, `{"answer": "Nothing in excess"}`); status != http.StatusConflict || num(obj(t, out["again"])["item_id"]) != a1 {
		t.Errorf("Again on a card that was not just answered: %d %v", status, out)
	}
	samePhase("Again refused for another card", "pending-review")

	// Again, and the attempt, word for word this time. It is practice.
	_, page = hb.post("/study/next", "again", "1")
	if it, ok := hb.current(page); !ok || it.ID != h1 {
		t.Fatal("the browser's Again did not bring the card back")
	}
	if w.phaseOf(human) != "retrying-exact" {
		t.Fatalf("the browser's Again left the session %s", w.phaseOf(human))
	}
	page = hb.answer(hCur, "know thyself")
	has(t, page, "Practice attempt: the schedule did not move.", `data-verdict="right"`, ">Again</button>")
	status, out = again(a1, `{"answer": "know thyself"}`)
	if status != http.StatusCreated {
		t.Fatalf("Again through the API: %d %v", status, out)
	}
	practice := obj(t, out["review"])
	if practice["practice"] != true || practice["verdict"] != "correct" || practice["judged_by"] != "exact" || practice["answer"] != "know thyself" ||
		num(practice["item_id"]) != a1 || num(practice["id"]) == num(scored["id"]) || out["expected"] != "Know thyself" ||
		num(obj(t, out["again"])["item_id"]) != a1 || num(obj(t, out["next"])["id"]) != a2 {
		t.Fatalf("the practice attempt = %v", out)
	}
	if sched := obj(t, out["schedule"]); sched["due_at"] != schedAfterScored.Due.UTC().Format(time.RFC3339) || num(sched["reps"]) != 1 {
		t.Errorf("the practice attempt reports a moved schedule: %v", sched)
	}
	samePhase("the practice attempt", "pending-review")
	// The learner's own browser, beside the agent, shows that attempt.
	has(t, ab.mustGet("/study?on=1"), "Practice attempt: the schedule did not move.", `data-verdict="right"`, ">Again</button>")

	// Again once more (it can be repeated), wrong this time.
	hb.post("/study/next", "again", "1")
	hb.answer(hCur, "Know")
	if status, out = again(a1, `{"answer": "Know"}`); status != http.StatusCreated || obj(t, out["review"])["verdict"] != "incorrect" || obj(t, out["review"])["practice"] != true || len(list(t, out["diff"])) == 0 {
		t.Fatalf("a second Again: %d %v", status, out)
	}
	samePhase("a second practice attempt", "pending-review")

	// A body that is not {"answer": …} is refused and records nothing.
	for _, body := range []string{`{"answer": "Know thyself"} and more`, `{"answer": 7}`, `{"answer": "x", "item_id": 1}`, `nope`, ``} {
		if status, _ := again(a1, body); status != http.StatusBadRequest {
			t.Errorf("POST again %q: %d, want 400", body, status)
		}
	}
	samePhase("malformed Again", "pending-review")

	// The same history on both sides: one scored answer, two practice
	// attempts, and the schedule the scored answer set.
	hHist, _ := hLib.History(ctx, h1)
	aHist, _ := aLib.History(ctx, a1)
	if len(hHist) != 3 || len(aHist) != 3 {
		t.Fatalf("history: browser %d reviews, API %d, want 3 each", len(hHist), len(aHist))
	}
	for i := range hHist {
		h, a := hHist[i], aHist[i]
		h.ID, h.ItemID, h.SessionID, a.ID, a.ItemID, a.SessionID = 0, 0, 0, 0, 0, 0
		if h != a {
			t.Errorf("review %d differs:\n browser %+v\n API     %+v", i, h, a)
		}
	}
	if aHist[2].Practice || !aHist[1].Practice || !aHist[0].Practice {
		t.Errorf("practice flags (newest first) = %v %v %v", aHist[0].Practice, aHist[1].Practice, aHist[2].Practice)
	}
	hc, _ := hLib.ReviewCounts(ctx, h1)
	ac, _ := aLib.ReviewCounts(ctx, a1)
	if hc != ac || ac.Total != 1 || ac.Practice != 2 || ac.Missed != 1 {
		t.Errorf("review counts: browser %+v, API %+v", hc, ac)
	}
	if got := mustItem(t, aLib, a1).Sched; got != schedAfterScored || got != mustItem(t, hLib, h1).Sched {
		t.Errorf("practice moved the schedule: %+v, was %+v", got, schedAfterScored)
	}
	_, item := w.api("GET", fmt.Sprintf("/api/v1/items/%d", a1), token, "")
	if rc := obj(t, item["reviews"]); num(rc["total"]) != 1 || num(rc["practice"]) != 2 || len(list(t, item["history"])) != 3 {
		t.Errorf("the card's page after practice: %v", item["reviews"])
	}
	// No model and no allowance: an exact text is judged word for word.
	if w.model.judgeCalls() != 0 {
		t.Errorf("Again reached the model (%d calls)", w.model.judgeCalls())
	}
	if sub, _ := aLib.Subscription(ctx); sub.UsedMicros != 0 {
		t.Errorf("Again spent allowance: %d", sub.UsedMicros)
	}

	// Moving on: "Next card" in the browser, the next answer in the API.
	if it, ok := hb.current(hb.next()); !ok || it.ID != ids[human][1] {
		t.Fatal("the browser did not move on to the second maxim")
	}
	hb.answer(mustItem(t, hLib, ids[human][1]), "Nothing in excess")
	if status, out = w.api("POST", "/api/v1/reviews", token, fmt.Sprintf(`{"item_id": %d, "answer": "Nothing in excess"}`, a2)); status != http.StatusCreated || obj(t, out["review"])["verdict"] != "correct" || num(obj(t, out["again"])["item_id"]) != a2 {
		t.Fatalf("answering the second maxim: %d %v", status, out)
	}
	samePhase("the second card's answer", "pending-review")
	// Study has moved on from the first maxim: its Again is gone.
	before, _ := aLib.ReviewCounts(ctx, a1)
	if status, out = again(a1, `{"answer": "Know thyself"}`); status != http.StatusConflict || num(obj(t, out["again"])["item_id"]) != a2 {
		t.Errorf("Again after Study moved on: %d %v", status, out)
	}
	if after, _ := aLib.ReviewCounts(ctx, a1); after != before {
		t.Errorf("a refused Again recorded something: %+v -> %+v", before, after)
	}
	// The last card's judgment is up and nothing waits behind it: pressing
	// Study (the browser's "Next card") ends the session.
	hb.next()
	if _, due = w.api("GET", "/api/v1/due", token, ""); due["session"] != nil || due["again"] != nil {
		t.Errorf("due after the last card: %v", due)
	}
	samePhase("the end", "none")
	if status, _ = again(a2, `{"answer": "Nothing in excess"}`); status != http.StatusConflict {
		t.Errorf("Again with no session open: %d", status)
	}

	// Only an exact text has Again; only the owner's cards exist.
	plain := w.addCards(token, "Physics", "What is the SI unit of force?", "The newton")
	if status, out = again(plain[0], `{"answer": "The newton"}`); status != http.StatusUnprocessableEntity || !strings.Contains(out["error"].(string), "exact text") {
		t.Errorf("Again on a model-judged card: %d %v", status, out)
	}
	if status, _ = again(h1, `{"answer": "Know thyself"}`); status != http.StatusNotFound {
		t.Errorf("Again on another learner's card: %d", status)
	}
	if status, _ = again(987654, `{"answer": "x"}`); status != http.StatusNotFound {
		t.Errorf("Again on a card that is not there: %d", status)
	}
	if status, _ = w.api("POST", fmt.Sprintf("/api/v1/items/%d/again", a1), "", `{"answer": "x"}`); status != http.StatusUnauthorized {
		t.Errorf("Again without a token: %d", status)
	}
	if hc2, _ := hLib.ReviewCounts(ctx, h1); hc2 != hc {
		t.Errorf("the other learner's card changed: %+v -> %+v", hc, hc2)
	}
}

// [AX-1] A retry after a lost response on the session's last due card. The
// answer ended the session, so nothing is waiting any more; repeating the
// same POST still returns the judgment already made (200,
// "already_reviewed": true), not a 409, and judges, charges, records,
// reschedules and plans nothing.
func TestAX1_API_LostResponseRetryOnTheLastDueCard(t *testing.T) {
	w, b, token := agentWorld(t, "retry@example.com")
	lib := w.lib("retry@example.com")
	ids := w.addCards(token, "Physics",
		"What does velocity add to speed?", "Direction of travel",
		"What is the SI unit of force?", "The newton")
	answer := func(id int64, text string) (int, map[string]any) {
		raw, _ := json.Marshal(map[string]any{"item_id": id, "answer": text})
		return w.api("POST", "/api/v1/reviews", token, string(raw))
	}
	_, due := w.api("GET", "/api/v1/due", token, "")
	first := num(obj(t, due["current"])["id"])
	last := ids[0] + ids[1] - first
	w.model.mu.Lock()
	w.model.script = []ai.Judgment{{Verdict: srs.Right, Reason: "It matches."}, {Verdict: srs.Missed, Reason: "That is a different thing."}}
	w.model.mu.Unlock()
	if status, out := answer(first, "the first answer"); status != http.StatusCreated || num(obj(t, out["next"])["id"]) != last {
		t.Fatalf("first answer: %d %v", status, out)
	}
	status, made := answer(last, "a wrong answer")
	if status != http.StatusCreated || made["next"] != nil || obj(t, made["session"])["done"] != true || obj(t, made["review"])["verdict"] != "incorrect" {
		t.Fatalf("the last answer: %d %v", status, made)
	}
	// The response is lost. Meanwhile the learner adds a card, so a new
	// session could be planned.
	b.mustGet("/library")
	w.addCards(token, "Later", "A card added since?", "Yes")
	calls := w.model.judgeCalls()
	sched := mustItem(t, lib, last).Sched
	sub, _ := lib.Subscription(ctx)
	presented, _ := lib.PresentedOn(ctx, "2026-11-17")

	check := func(what string, status int, out map[string]any) {
		t.Helper()
		if status != http.StatusOK || out["already_reviewed"] != true || out["error"] != nil {
			t.Fatalf("%s: %d %v, want 200 with already_reviewed", what, status, out)
		}
		rv, was := obj(t, out["review"]), obj(t, made["review"])
		for _, k := range []string{"id", "item_id", "verdict", "reason", "answer", "at", "judged_by"} {
			if fmt.Sprint(rv[k]) != fmt.Sprint(was[k]) {
				t.Errorf("%s: review.%s = %v, the judgment made was %v", what, k, rv[k], was[k])
			}
		}
		if out["expected"] != made["expected"] || out["question"] != made["question"] || fmt.Sprint(out["schedule"]) != fmt.Sprint(made["schedule"]) {
			t.Errorf("%s: %v, the judgment made was %v", what, out, made)
		}
		if out["next"] != nil || obj(t, out["session"])["done"] != true || num(obj(t, out["session"])["id"]) != num(obj(t, made["session"])["id"]) {
			t.Errorf("%s: next %v session %v", what, out["next"], out["session"])
		}
		if w.model.judgeCalls() != calls {
			t.Errorf("%s: the retry was judged again", what)
		}
		if c, _ := lib.ReviewCounts(ctx, last); c.Total != 1 || c.Missed != 1 || c.Practice != 0 {
			t.Errorf("%s: the retry was recorded again: %+v", what, c)
		}
		if got := mustItem(t, lib, last).Sched; got != sched {
			t.Errorf("%s: the retry moved the schedule: %+v -> %+v", what, sched, got)
		}
		if now, _ := lib.Subscription(ctx); now.UsedMicros != sub.UsedMicros {
			t.Errorf("%s: the retry was charged: %d -> %d", what, sub.UsedMicros, now.UsedMicros)
		}
		if sess, _ := lib.ActiveSession(ctx); sess != nil {
			t.Errorf("%s: the retry opened session %d", what, sess.ID)
		}
		if now, _ := lib.PresentedOn(ctx, "2026-11-17"); len(now) != len(presented) {
			t.Errorf("%s: the retry presented new cards: %d -> %d", what, len(presented), len(now))
		}
	}
	status, out := answer(last, "a wrong answer")
	check("the exact retry on the last due card", status, out)
	status, out = answer(last, "a wrong answer")
	check("the retry, retried", status, out)
	// Another answer for it is not a second chance: the same judgment, and
	// the answer that was judged.
	status, out = answer(last, "Direction of travel")
	check("a different answer for the card already answered", status, out)
	// An earlier card of that session is the same.
	if status, out = answer(first, "the first answer"); status != http.StatusOK || out["already_reviewed"] != true || obj(t, out["review"])["verdict"] != "correct" {
		t.Errorf("retrying an earlier card after the session ended: %d %v", status, out)
	}
	// history holds the one judgment.
	if _, item := w.api("GET", fmt.Sprintf("/api/v1/items/%d", last), token, ""); len(list(t, item["history"])) != 1 {
		t.Errorf("history after retries = %v", item["history"])
	}

	// The same when the last due card is an exact text, whose judgment the
	// API leaves up for "Again": the retry returns it and dismisses nothing.
	// Two days on, the exact text is the only card due.
	w.advance(48 * time.Hour)
	all, _, err := lib.ListItems(ctx, store.ItemFilter{Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	for _, it := range all {
		if err := lib.SnoozeItem(ctx, it.ID, w.now().Add(30*24*time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	status, out = w.api("POST", "/api/v1/items", token, `{"items": [{"question": "Recite the Delphic maxim", "answer": "Know thyself", "idea": "Mottos", "exact": true}]}`)
	if status != http.StatusCreated {
		t.Fatalf("exact card: %d %v", status, out)
	}
	motto := num(list(t, out["ids"])[0])
	if _, due = w.api("GET", "/api/v1/due", token, ""); num(obj(t, due["current"])["id"]) != motto || num(obj(t, due["session"])["total"]) != 1 {
		t.Fatalf("the exact text should be the one card due: %v", due)
	}
	status, exactMade := answer(motto, "Know thyself, friend")
	if status != http.StatusCreated {
		t.Fatalf("the last exact answer: %d %v", status, exactMade)
	}
	if exactMade["next"] != nil || num(obj(t, exactMade["again"])["item_id"]) != motto || w.phaseOf("retry@example.com") != "pending-review" {
		t.Fatalf("the last exact answer: %v (session %s)", exactMade, w.phaseOf("retry@example.com"))
	}
	status, out = answer(motto, "Know thyself, friend")
	if status != http.StatusOK || out["already_reviewed"] != true || num(obj(t, out["review"])["id"]) != num(obj(t, exactMade["review"])["id"]) ||
		num(obj(t, out["again"])["item_id"]) != motto || len(list(t, out["diff"])) == 0 || w.phaseOf("retry@example.com") != "pending-review" {
		t.Errorf("retrying the last exact card: %d %v (session %s)", status, out, w.phaseOf("retry@example.com"))
	}
	if c, _ := lib.ReviewCounts(ctx, motto); c.Total != 1 || c.Practice != 0 {
		t.Errorf("the exact retry was recorded again: %+v", c)
	}
	// Again is still there after the retry.
	if status, out = w.api("POST", fmt.Sprintf("/api/v1/items/%d/again", motto), token, `{"answer": "Know thyself"}`); status != http.StatusCreated || obj(t, out["review"])["practice"] != true {
		t.Errorf("Again after a retry: %d %v", status, out)
	}
	// And once the session has ended, the retry still gets the scored judgment.
	if _, due = w.api("GET", "/api/v1/due", token, ""); due["session"] != nil {
		t.Fatalf("due after the last exact card: %v", due)
	}
	if status, out = answer(motto, "Know thyself, friend"); status != http.StatusOK || out["already_reviewed"] != true ||
		num(obj(t, out["review"])["id"]) != num(obj(t, exactMade["review"])["id"]) || obj(t, out["review"])["practice"] != nil || out["again"] != nil {
		t.Errorf("retrying the last exact card after the session ended: %d %v", status, out)
	}
}

// [AX-1] Malformed JSON never changes anything. A body is one JSON value;
// bytes after it (other than white space) make the request a 400 on every
// /api/v1 route that reads a body, and the card, the library and the
// session stay exactly as they were.
func TestAX1_API_BytesAfterTheJSONValueAre400AndChangeNothing(t *testing.T) {
	w, _, token := agentWorld(t, "strict@example.com")
	lib := w.lib("strict@example.com")
	ids := w.addCards(token, "Physics", "What is the SI unit of force?", "The newton")
	status, out := w.api("POST", "/api/v1/items", token, `{"items": [{"question": "Recite the Delphic maxim", "answer": "Know thyself", "idea": "Mottos", "exact": true}]}`)
	if status != http.StatusCreated {
		t.Fatalf("exact card: %d %v", status, out)
	}
	card, motto := ids[0], num(list(t, out["ids"])[0])
	before := mustItem(t, lib, card)
	history := func() int {
		n := 0
		for _, id := range []int64{card, motto} {
			h, _ := lib.History(ctx, id)
			n += len(h)
		}
		return n
	}
	tails := []string{` trailing`, `{"answer": "Changed"}`, `]`, `}`, `,`, ` 0`, ` null`, "\x00", ` "x"`, "\n// a comment"}

	// PATCH: the card is never edited.
	path := fmt.Sprintf("/api/v1/items/%d", card)
	for _, tail := range tails {
		body := `{"question": "Changed?", "exact": true}` + tail
		status, out := w.api("PATCH", path, token, body)
		if status != http.StatusBadRequest || !strings.Contains(fmt.Sprint(out["error"]), "send JSON like") {
			t.Errorf("PATCH %q: %d %v, want 400", body, status, out)
		}
		if got := mustItem(t, lib, card); got != before {
			t.Fatalf("PATCH %q changed the card:\n was %+v\n now %+v", body, before, got)
		}
	}
	// White space after the value is still JSON.
	if status, out := w.api("PATCH", path, token, "{\"question\": \"What is the SI unit of force?\"} \r\n\t\n"); status != http.StatusOK || out["saved"] != true {
		t.Errorf("PATCH with trailing white space: %d %v", status, out)
	}
	if got := mustItem(t, lib, card); got != before {
		t.Fatalf("an unchanged PATCH changed the card: %+v -> %+v", before, got)
	}

	// Adding cards (and its old alias): nothing is added.
	items, _, _ := lib.Counts(ctx, w.now())
	for _, route := range []string{"/api/v1/items", "/api/v1/suggestions"} {
		for _, tail := range tails {
			body := `{"items": [{"question": "Smuggled?", "answer": "No", "idea": "Physics"}]}` + tail
			if status, _ := w.api("POST", route, token, body); status != http.StatusBadRequest {
				t.Errorf("POST %s %q: %d, want 400", route, body, status)
			}
		}
	}
	if now, _, _ := lib.Counts(ctx, w.now()); now != items {
		t.Fatalf("a malformed add changed the library: %d -> %d cards", items, now)
	}

	// Answering: no judgment, no review, the card still waits.
	_, due := w.api("GET", "/api/v1/due", token, "")
	waiting := num(obj(t, due["current"])["id"])
	for _, tail := range tails {
		body := fmt.Sprintf(`{"item_id": %d, "answer": "The newton"}`, waiting) + tail
		if status, _ := w.api("POST", "/api/v1/reviews", token, body); status != http.StatusBadRequest {
			t.Errorf("POST reviews %q: %d, want 400", body, status)
		}
	}
	if w.model.judgeCalls() != 0 || history() != 0 {
		t.Fatalf("a malformed answer was judged or recorded: %d judge calls, %d reviews", w.model.judgeCalls(), history())
	}
	if _, due = w.api("GET", "/api/v1/due", token, ""); num(obj(t, due["current"])["id"]) != waiting {
		t.Errorf("a malformed answer moved the session: %v", due["current"])
	}

	// Again: no practice attempt, the judgment stays up.
	for num(obj(t, due["current"])["id"]) != motto {
		if status, out := w.api("POST", "/api/v1/reviews", token, fmt.Sprintf(`{"item_id": %d, "answer": "The newton"}`, num(obj(t, due["current"])["id"]))); status != http.StatusCreated {
			t.Fatalf("answer: %d %v", status, out)
		}
		_, due = w.api("GET", "/api/v1/due", token, "")
	}
	if status, out := w.api("POST", "/api/v1/reviews", token, fmt.Sprintf(`{"item_id": %d, "answer": "Know"}`, motto)); status != http.StatusCreated {
		t.Fatalf("exact answer: %d %v", status, out)
	}
	n := history()
	for _, tail := range tails {
		body := `{"answer": "Know thyself"}` + tail
		if status, _ := w.api("POST", fmt.Sprintf("/api/v1/items/%d/again", motto), token, body); status != http.StatusBadRequest {
			t.Errorf("POST again %q: %d, want 400", body, status)
		}
	}
	if history() != n || w.phaseOf("strict@example.com") != "pending-review" {
		t.Errorf("a malformed Again recorded or moved something: %d -> %d reviews, session %s", n, history(), w.phaseOf("strict@example.com"))
	}
}

func TestStory_CLEAR1_AgentCardQuality(t *testing.T) {
	w, _, token := agentWorld(t, "clear@example.com")
	const vague = `{"idea":"Logic","question":"What does this mean?","answer":"A contradiction."}`
	const valid = `{"idea":"Logic","question":"What is a contradiction?","answer":"Two incompatible claims."}`
	for _, path := range []string{"/api/v1/items", "/api/v1/suggestions"} {
		status, out := w.api("POST", path, token, `{"items":[`+valid+","+vague+`]}`)
		if status != 422 || !strings.Contains(fmt.Sprint(out["error"]), "item 2") {
			t.Fatalf("%s %d %v", path, status, out)
		}
	}
	_, list := w.api("GET", "/api/v1/items", token, "")
	if list["total"] != float64(0) {
		t.Fatalf("partial import: %v", list)
	}
	for _, exact := range []bool{false, true} {
		status, out := w.api("POST", "/api/v1/items", token, fmt.Sprintf(`{"items":[{"idea":"Logic","question":"A or B","answer":"A or B","exact":%t}]}`, exact))
		if (!exact && status != 422) || (exact && status != 201) {
			t.Fatalf("exact=%t %d %v", exact, status, out)
		}
	}
}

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
	for _, body := range []string{`{"item_id": 0, "answer": "x"}`, `{"answer": "x"}`} {
		if status, _ = w.api("POST", "/api/v1/reviews", token, body); status != http.StatusUnprocessableEntity {
			t.Errorf("POST reviews %s: %d", body, status)
		}
	}
	for _, body := range []string{`{"item_id": "7"}`, `{"item_id": 1, "answer": "x", "grade": "correct"}`, `nope`} {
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
		// A retry after a lost response is not judged or charged again: 409
		// with the judgment already made (while the session is open).
		prev := curID
		curID = 0
		if out["next"] != nil {
			curID = num(obj(t, out["next"])["id"])
			if seen[curID] {
				t.Fatalf("card %d came up twice", curID)
			}
			n := w.model.judgeCalls()
			status, again := answerFor(prev, text)
			if status != http.StatusConflict || num(obj(t, again["already_reviewed"])["id"]) != num(rv["id"]) || num(obj(t, again["current"])["id"]) != curID {
				t.Errorf("retrying an answered card: %d %v", status, again)
			}
			if w.model.judgeCalls() != n {
				t.Error("a retried answer was judged again")
			}
			if c, _ := lib.ReviewCounts(ctx, prev); c.Total != 1 {
				t.Errorf("a retried answer was recorded again: %d reviews", c.Total)
			}
			// The browser moved on with the API: no review left on screen.
			if it, ok := b.current(b.mustGet("/study?on=1")); !ok || it.ID != curID {
				t.Errorf("after the API's answer the browser waits on %d, want %d", it.ID, curID)
			}
		} else if s := obj(t, out["session"]); s["done"] != true || num(s["reviewed"]) != 4 || num(out["due_today"]) != 0 {
			t.Errorf("the last answer should end the session: %v, due %v", s, out["due_today"])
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
	if status, out = answerFor(ids[0], "again"); status != http.StatusConflict || out["current"] != nil {
		t.Errorf("answering with nothing due: %d %v", status, out)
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
		{"DELETE", fmt.Sprintf("/api/v1/items/%d", ids[0]), "", false},
		{"POST", fmt.Sprintf("/api/v1/items/%d/restore", ids[0]), "", true},
		{"GET", "/api/v1/removed", "", true},
		{"GET", "/api/v1/starter-sets", "", false},
		{"POST", "/api/v1/starter-sets/nato-alphabet", "", false},
		{"GET", "/api/v1/due", "", false},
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

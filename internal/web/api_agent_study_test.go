package web_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"scry/internal/speech"
	"scry/internal/store"
)

const (
	batchStudyPath   = "/api/v1/study/batch"
	batchReviewPath  = "/api/v1/study/reviews/batch"
	singleReviewPath = "/api/v1/study/reviews"
)

// [VOICE-1] A token can transcribe a draft without ever opening Study or
// recording a judgment. Both entrances draw from the same audio budget.
func TestVOICE1_AgentSpeechTranscribesWithoutGrading(t *testing.T) {
	const email = "voice-agent@example.com"
	w, b, token := agentWorld(t, email)
	w.app.Cfg.SpeechMonthlyMinutes = 1
	w.app.Speech = speech.Fake{Phrase: "Direction."}
	w.addCards(token, "Physics", "What does velocity add to speed?", "Direction")
	lib := w.lib(email)
	upload := func(media string, data []byte, want int) map[string]any {
		t.Helper()
		req, err := http.NewRequest(http.MethodPost, w.srv.URL+"/api/v1/study/speech", bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", media)
		req.Header.Set("Authorization", "Bearer "+token)
		resp, err := w.srv.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out map[string]any
		if err := json.NewDecoder(resp.Body).Decode(&out); err != nil || resp.StatusCode != want || resp.Header.Get("Cache-Control") != "no-store" {
			t.Fatalf("speech got %d %v (%v), want %d and no-store", resp.StatusCode, out, err, want)
		}
		if want >= 400 && (out["error"] == nil || out["text"] != nil) {
			t.Fatalf("unexpected speech failure payload %v", out)
		}
		return out
	}
	before, err := lib.Subscription(ctx)
	if err != nil {
		t.Fatal(err)
	}
	clip := wav(16000, true)
	upload("application/json", clip, 415)
	upload("audio/wav", []byte("not audio"), 415)
	upload("audio/wav", wav(16000*121, true), 413)
	upload("audio/wav", make([]byte, (6<<20)+1), 413)
	if out := upload("audio/wav", wav(16000, false), 200); out["caught"] != false || out["text"] != "" {
		t.Fatalf("silence: %v", out)
	}
	if uncharged, err := lib.Subscription(ctx); err != nil || uncharged.UsedMicros != before.UsedMicros {
		t.Fatalf("invalid or silent audio billed: %v", err)
	}
	if out := upload("audio/wav", clip, 200); out["caught"] != true || out["text"] != "Direction." || len(out) != 2 {
		t.Fatalf("transcript: %v", out)
	}
	after, err := lib.Subscription(ctx)
	if err != nil || after.UsedMicros <= before.UsedMicros {
		t.Fatalf("transcript wasn't metered: %v", err)
	}
	if session, err := lib.ActiveSession(ctx); err != nil || session != nil || w.model.judgeCalls() != 0 {
		t.Fatalf("speech opened a session or graded an answer: %v %v", session, err)
	}
	upload("audio/wav", wav(16000*60, true), 429)
	if code, _ := b.speak(wav(16000*60, true)); code != 429 {
		t.Fatalf("browser ignored shared audio budget: %d", code)
	}
	if _, err := lib.ChangeSubscription(ctx, func(s *store.Subscription) { s.UsedMicros = s.AllowanceMicros }); err != nil {
		t.Fatal(err)
	}
	upload("audio/wav", clip, 402)
}

func batchIDs(t *testing.T, out map[string]any) []int64 {
	t.Helper()
	cards := list(t, out["cards"])
	ids := make([]int64, 0, len(cards))
	for _, v := range cards {
		ids = append(ids, num(obj(t, v)["id"]))
	}
	return ids
}

func TestAgentBatch_FetchOrderingLimitsScopeAndEmpty(t *testing.T) {
	const email = "queue@example.com"
	w, _, token := agentWorld(t, email)
	_, token2 := newBatchLearner(w, "other-queue@example.com")
	otherID := w.addCards(token2, "Private", "Hidden?", "Hidden")[0]
	fresh := w.addCards(token, "Numbers", "Least prime?", "2", "First odd prime?", "3")
	reviews := w.addCards(token, "Numbers", "Base?", "Radix", "Decimal base?", "10")
	future := w.addCards(token, "Numbers", "Future?", "Later")[0]
	removed := w.addCards(token, "Numbers", "Removed?", "Trash")[0]
	if status, out := w.api(http.MethodDelete, fmt.Sprintf("/api/v1/items/%d", removed), token, ""); status != 200 {
		t.Fatalf("remove: %d %v", status, out)
	}
	for i, id := range []int64{reviews[0], reviews[1], future} {
		offset := []time.Duration{-time.Hour, -3 * time.Hour, 48 * time.Hour}[i]
		setBatchSchedule(t, w, id, w.now().Add(offset))
	}
	numbers, err := w.lib(email).Item(ctx, fresh[0])
	if err != nil {
		t.Fatal(err)
	}
	lib := w.lib(email)
	child, err := lib.CreateIdea(ctx, numbers.IdeaID, "Fractions", "Parts of a whole", "learner", w.now())
	if err != nil {
		t.Fatal(err)
	}
	childItem, err := lib.AddFromAgent(ctx, []store.Suggestion{{IdeaTitle: "Fractions", ParentTitle: "Numbers", Prompt: "Top of fraction?", Answer: "Numerator", Source: "Math primer"}}, w.now())
	if err != nil {
		t.Fatal(err)
	}
	outside := w.addCards(token, "Unrelated", "Neighbor?", "Excluded")[0]
	foreign, err := w.lib("other-queue@example.com").Item(ctx, otherID)
	if err != nil {
		t.Fatal(err)
	}
	scope := fmt.Sprintf("?idea=%d", numbers.IdeaID)
	status, out := w.api(http.MethodGet, batchStudyPath+scope+"&limit=3", token, "")
	if status != 200 || !slices.Equal(batchIDs(t, out), []int64{reviews[1], reviews[0], fresh[0]}) ||
		num(out["batch_size"]) != 3 || num(out["total_due"]) != 5 || out["has_more"] != true || out["server_time"] == "" || out["latency_ms"] == nil {
		t.Fatalf("ordered page: %d %v", status, out)
	}
	_, scoped := w.api(http.MethodGet, batchStudyPath+scope, token, "")
	card := obj(t, list(t, scoped["cards"])[4])
	if num(card["id"]) != childItem[0] || num(card["idea_id"]) != child || num(card["deck_id"]) != numbers.IdeaID ||
		card["answer"] != "Numerator" || card["idea_summary"] != "Parts of a whole" || card["source"] != "Math primer" ||
		obj(t, card["schedule"])["state"] != "new" {
		t.Fatalf("concept metadata: %v", card)
	}
	_, all := w.api(http.MethodGet, batchStudyPath, token, "")
	if !slices.Contains(batchIDs(t, all), outside) || slices.Contains(batchIDs(t, all), otherID) {
		t.Fatalf("scope leaked or omitted a deck: %v", all)
	}
	if status, _ := w.api(http.MethodGet, fmt.Sprintf("%s?idea=%d", batchStudyPath, foreign.IdeaID), token, ""); status != 404 {
		t.Fatalf("foreign scope: %d", status)
	}
	empty, err := lib.CreateIdea(ctx, 0, "Empty deck", "", "learner", w.now())
	if err != nil {
		t.Fatal(err)
	}
	status, out = w.api(http.MethodGet, fmt.Sprintf("%s?idea=%d", batchStudyPath, empty), token, "")
	if status != 200 || len(batchIDs(t, out)) != 0 || num(out["total_due"]) != 0 || out["has_more"] != false {
		t.Fatalf("empty response: %d %v", status, out)
	}
	for i := range 30 {
		id := w.addCards(token, "Numbers", fmt.Sprintf("Review %d?", i), "Answer")[0]
		setBatchSchedule(t, w, id, w.now().Add(-time.Hour))
	}
	for query, want := range map[string]int64{"": 10, "?limit=1": 1, "?limit=25": 25, "?limit=900": 25} {
		status, out := w.api(http.MethodGet, batchStudyPath+query, token, "")
		if status != 200 || num(out["batch_size"]) != want {
			t.Errorf("%s: %d %v", query, status, out)
		}
	}
	for _, query := range []string{"?limit=0", "?limit=-1", "?limit=o", "?limit=1.5", "?limit=", "?limit=2&limit=3", "?idea=-1"} {
		if status, _ := w.api(http.MethodGet, batchStudyPath+query, token, ""); status != 400 {
			t.Errorf("%s: %d", query, status)
		}
	}
	if session, err := lib.ActiveSession(ctx); err != nil || session != nil {
		t.Fatalf("prefetch opened a session: %v %v", session, err)
	}
}

func setBatchSchedule(t *testing.T, w *world, id int64, due time.Time) {
	t.Helper()
	last := due.Add(-14 * 24 * time.Hour)
	_, err := w.store.DB().Exec(`UPDATE items SET due_at = ?, last_review = ?, reps = 4, stability = 14, difficulty = 5, lapses = 1 WHERE id = ?`, due.Unix(), last.Unix(), id)
	if err != nil {
		t.Fatal(err)
	}
	_, err = w.store.DB().Exec(`INSERT INTO reviews(user_id, item_id, at, answer, verdict, reason)
		SELECT user_id, id, ?, answer, 'right', 'History' FROM items WHERE id = ?`, last.Unix(), id)
	if err != nil {
		t.Fatal(err)
	}
}

func newBatchLearner(w *world, email string) (*store.UserStore, string) {
	w.browser().signUp(email)
	return w.lib(email), w.token(email)
}

func TestAgentBatch_ReviewsAtomicIdempotentAndPrefetch(t *testing.T) {
	const email = "atomic@example.com"
	w, _, token := agentWorld(t, email)
	ids := w.addCards(token, "Geography", "First?", "Alaska", "Second?", "Texas", "Third?", "California")
	other, otherToken := newBatchLearner(w, "atomic-other@example.com")
	foreign := w.addCards(otherToken, "Geography", "Foreign?", "Hidden")[0]
	lib := w.lib(email)
	before, _ := lib.Item(ctx, ids[0])
	first := fmt.Sprintf(`{"card_id":%d,"rating":"correct","client_review_id":"first","idempotency_key":"first-alias","response_text":"Alaska","notes":"Names the largest state.","duration_ms":900}`, ids[0])
	post := func(body string, want int) map[string]any {
		t.Helper()
		status, out := w.api(http.MethodPost, batchReviewPath+"?prefetch=2", token, body)
		if status != want {
			t.Fatalf("status %d, want %d: %v", status, want, out)
		}
		return out
	}
	for _, bad := range []struct {
		id     int64
		rating string
		want   int
	}{{foreign, "correct", 404}, {999999, "correct", 404}, {ids[1], "easy", 422}, {ids[0], "correct", 409}} {
		badBody := fmt.Sprintf(`[%s,{"card_id":%d,"rating":%q}]`, first, bad.id, bad.rating)
		out := post(badBody, bad.want)
		after, err := lib.Item(ctx, ids[0])
		history, histErr := lib.History(ctx, ids[0])
		shown, shownErr := lib.PresentedOn(ctx, w.now().Format("2006-01-02"))
		if err != nil || histErr != nil || shownErr != nil || after.Sched != before.Sched || len(history) != 0 || len(shown) != 0 || num(out["review_index"]) != 1 {
			t.Fatalf("bad entry failed to roll back: %v %v %v %v %v %v", out, after, history, err, histErr, shownErr)
		}
	}
	for _, bad := range []string{`null`, `[null]`, `[{"card_id":1,"rating":null}]`, `[] []`, `[], "reviews": [{"card_id":1,"rating":3}]`, `[{"card_id":1,"rating":3,"unknown":0}]`} {
		post(bad, 400)
	}
	for _, bad := range []string{`[]`, `{}`, fmt.Sprintf(`[{"card_id":%d,"rating":4}]`, ids[0])} {
		post(bad, 422)
	}
	body := fmt.Sprintf(`[%s,{"card_id":%d,"grade":2,"idempotency_key":"second","reviewed_at":%q}]`, first, ids[1], w.now().Format(time.RFC3339))
	initial := post(body, 200)
	results := list(t, initial["reviews"])
	for i, rv := range results {
		r := obj(t, rv)
		if num(r["card_id"]) != ids[i] || r["replayed"] != false || num(obj(t, r["schedule"])["reps"]) != 1 {
			t.Fatalf("uncommitted or unordered result: %v", initial)
		}
	}
	if got := batchIDs(t, obj(t, initial["prefetch"])); !slices.Equal(got, ids[2:]) {
		t.Fatalf("prefetch: %v", got)
	}
	retry := post(body, 200)
	for i, item := range list(t, retry["reviews"]) {
		result, prior := obj(t, item), obj(t, results[i])
		prior["replayed"] = true
		if !reflect.DeepEqual(result, prior) {
			t.Fatalf("replayed result %v differs from %v", result, prior)
		}
	}
	alias := post("["+strings.ReplaceAll(first, `"client_review_id":"first","idempotency_key":"first-alias"`, `"client_review_id":"first-alias"`)+"]", 200)
	if obj(t, list(t, alias["reviews"])[0])["replayed"] != true {
		t.Fatalf("retry key alias did not replay: %v", alias)
	}
	post("["+strings.Replace(first, `"rating":"correct"`, `"rating":"incorrect"`, 1)+"]", 409)
	history, err := lib.History(ctx, ids[0])
	if err != nil || len(history) != 1 || history[0].Notes != "Names the largest state." || history[0].Answer != "Alaska" || history[0].DurationMS == nil || *history[0].DurationMS != 900 {
		t.Fatalf("review history: %v %v", history, err)
	}
	foreignBody := fmt.Sprintf(`[{"card_id":%d,"rating":3,"client_review_id":"first"}]`, foreign)
	if status, out := w.api(http.MethodPost, batchReviewPath, otherToken, foreignBody); status != 200 || obj(t, list(t, out["reviews"])[0])["replayed"] != false {
		t.Fatalf("foreign key namespace: %d %v", status, out)
	}
	if h, _ := other.History(ctx, foreign); len(h) != 1 {
		t.Fatalf("other learner history: %v", h)
	}
}

func TestAgentBatch_FSRSParityExactAndSinglePrefetch(t *testing.T) {
	const email = "parity@example.com"
	w, _, token := agentWorld(t, email)
	legacy := w.addCards(token, "Browser", "How many sides on a triangle?", "Three")[0]
	ids := w.addCards(token, "Agent", "How many sides on a triangle?", "Three", "Next?", "Next", "After next?", "After")
	lib := w.lib(email)
	for _, id := range []int64{legacy, ids[0]} {
		setBatchSchedule(t, w, id, w.now().Add(-2*time.Hour))
	}
	item, _ := lib.Item(ctx, legacy)
	legacyScope := fmt.Sprintf("?idea=%d", item.IdeaID)
	status, out := w.api(http.MethodGet, "/api/v1/due"+legacyScope, token, "")
	if status != 200 {
		t.Fatalf("legacy queue: %d %v", status, out)
	}
	status, out = w.api(http.MethodPost, "/api/v1/reviews?prefetch=1", token, fmt.Sprintf(`{"item_id":%d,"answer":"Three"}`, legacy))
	if status != 201 || !slices.Equal(batchIDs(t, obj(t, out["prefetch"])), ids[:1]) {
		t.Fatalf("legacy prefetch: %d %v", status, out)
	}
	status, out = w.api(http.MethodPost, batchReviewPath, token, fmt.Sprintf(`[{"card_id":%d,"rating":"correct","client_review_id":"parity"}]`, ids[0]))
	if status != 200 {
		t.Fatalf("batch review: %d %v", status, out)
	}
	status, out = w.api(http.MethodPost, singleReviewPath+"?include_next=true", token, fmt.Sprintf(`{"card_id":%d,"rating":"correct","client_review_id":"single"}`, ids[1]))
	if status != 201 || !slices.Equal(batchIDs(t, obj(t, out["prefetch"])), ids[2:]) {
		t.Fatalf("single prefetch: %d %v", status, out)
	}
	one, _ := lib.Item(ctx, legacy)
	two, _ := lib.Item(ctx, ids[0])
	if one.Sched != two.Sched || two.Sched.Reps != 5 || w.model.judgeCalls() != 1 {
		t.Fatalf("batch and interactive FSRS differed: %+v %+v", one.Sched, two.Sched)
	}
	status, out = w.api(http.MethodPost, "/api/v1/items", token, `{"items":[{"idea":"Quotes","question":"Recite the line","answer":"Know thyself","exact":true}]}`)
	if status != 201 {
		t.Fatalf("add exact: %d %v", status, out)
	}
	exactID := num(list(t, out["ids"])[0])
	for _, attempt := range []string{"", `,"response_text":"Know"`} {
		status, out = w.api(http.MethodPost, batchReviewPath, token, fmt.Sprintf(`[{"card_id":%d,"rating":3%s}]`, exactID, attempt))
		if status != 422 {
			t.Fatalf("incorrect exact payload: %d %v", status, out)
		}
	}
	status, out = w.api(http.MethodPost, batchReviewPath, token, fmt.Sprintf(`{"reviews":[{"card_id":%d,"rating":3,"response_text":"Know thyself"}]}`, exactID))
	history, err := lib.History(ctx, exactID)
	if status != 200 || err != nil || len(history) != 1 || history[0].Judge != "exact" || history[0].Detail == "" {
		t.Fatalf("exact grading: %d %v %v %v", status, out, history, err)
	}
}

func TestAgentBatch_ConcurrentRetryAndNewCardCap(t *testing.T) {
	const email = "cap-batch@example.com"
	w, _, token := agentWorld(t, email)
	var qa []string
	for i := range 12 {
		qa = append(qa, fmt.Sprintf("Question %d?", i), "Answer")
	}
	ids := w.addCards(token, "New", qa...)
	_, out := w.api(http.MethodGet, batchStudyPath+"?limit=25", token, "")
	if got := batchIDs(t, out); !slices.Equal(got, ids[:10]) || num(out["total_due"]) != 10 {
		t.Fatalf("cap in prefetch: %v", out)
	}
	body := fmt.Sprintf(`[{"card_id":%d,"grade":3,"idempotency_key":"racing"}]`, ids[0])
	done := make(chan map[string]any, 6)
	for range cap(done) {
		go func() {
			status, out := w.api(http.MethodPost, batchReviewPath, token, body)
			out["status"] = status
			done <- out
		}()
	}
	fresh := 0
	for range cap(done) {
		out := <-done
		if out["status"] != 200 {
			t.Fatalf("concurrent retry failed: %v", out)
		}
		if r := obj(t, list(t, out["reviews"])[0]); r["replayed"] == false {
			fresh++
		}
	}
	if fresh != 1 {
		t.Fatalf("expected one fresh write, got %d", fresh)
	}
	request := func(ids []int64) string {
		reviews := make([]map[string]any, 0, len(ids))
		for _, id := range ids {
			reviews = append(reviews, map[string]any{"card_id": id, "rating": 3})
		}
		body, _ := json.Marshal(reviews)
		return string(body)
	}
	if status, out := w.api(http.MethodPost, batchReviewPath, token, request(ids[1:11])); status != 409 || num(out["review_index"]) != 9 {
		t.Fatalf("writes across daily cap: %d %v", status, out)
	}
	if status, out := w.api(http.MethodPost, batchReviewPath+"?prefetch=10", token, request(ids[1:10])); status != 200 || len(batchIDs(t, obj(t, out["prefetch"]))) != 0 {
		t.Fatalf("writes at daily cap: %d %v", status, out)
	}
}

func TestAgentBatch_Discovery(t *testing.T) {
	w := newWorld(t)
	for _, path := range []string{"/llms.txt", "/skill.md", "/openapi.json"} {
		resp, err := w.srv.Client().Get(w.srv.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil || resp.StatusCode != 200 {
			t.Fatalf("discovery %s: %d %v", path, resp.StatusCode, err)
		}
		guide := string(raw)
		for _, want := range []string{batchStudyPath + "?limit=10", batchReviewPath, "next prefetched", "client_review_id"} {
			if want == "next prefetched" && path == "/skill.md" {
				want = "next buffered"
			}
			if !strings.Contains(guide, want) {
				t.Errorf("%s missing %q", path, want)
			}
		}
		if path == "/openapi.json" {
			var spec struct {
				Paths map[string]map[string]struct {
					RequestBody map[string]any
					Responses   map[string]any
				}
			}
			if err := json.Unmarshal(raw, &spec); err != nil {
				t.Fatal(err)
			}
			get := spec.Paths[batchStudyPath]["get"].Responses["200"]
			post := spec.Paths[batchReviewPath]["post"]
			if !strings.Contains(fmt.Sprint(get), "total_due") || !strings.Contains(fmt.Sprint(post.RequestBody), "oneOf") ||
				!strings.Contains(fmt.Sprint(post.Responses["200"]), "replayed") {
				t.Fatalf("batch schemas missing: %v %v", get, post)
			}
		}
	}
}

func TestAgentBatch_RetrySurvivesRestoreAndLaterReview(t *testing.T) {
	const email = "restore-batch@example.com"
	w, _, token := agentWorld(t, email)
	id := w.addCards(token, "Physics", "Define speed", "Distance over time")[0]
	first := fmt.Sprintf(`[{"card_id":%d,"rating":3,"client_review_id":"initial"}]`, id)
	status, out := w.api(http.MethodPost, batchReviewPath, token, first)
	if status != 200 {
		t.Fatalf("initial review: %d %v", status, out)
	}
	saved := obj(t, list(t, out["reviews"])[0])
	snapshot, err := w.store.Snapshot(ctx, t.TempDir(), w.now())
	if err != nil {
		t.Fatal(err)
	}
	w.advance(120 * time.Hour)
	second := fmt.Sprintf(`[{"card_id":%d,"rating":3,"client_review_id":"second"}]`, id)
	if status, out := w.api(http.MethodPost, batchReviewPath, token, second); status != 200 {
		t.Fatalf("later review: %d %v", status, out)
	}
	checkReplay := func() {
		t.Helper()
		status, out := w.api(http.MethodPost, batchReviewPath, token, first)
		if status != 200 {
			t.Fatalf("replay: %d %v", status, out)
		}
		result := obj(t, list(t, out["reviews"])[0])
		// Relative labels follow the current day. The stored FSRS facts stay fixed.
		gotSchedule, savedSchedule := obj(t, result["schedule"]), obj(t, saved["schedule"])
		delete(gotSchedule, "due")
		delete(savedSchedule, "due")
		if result["replayed"] != true || result["review_id"] != saved["review_id"] || !reflect.DeepEqual(gotSchedule, savedSchedule) {
			t.Fatalf("restored a different review: %v vs %v", result, saved)
		}
	}
	checkReplay()
	if _, err := w.store.RestoreUser(ctx, snapshot, email); err != nil {
		t.Fatal(err)
	}
	checkReplay()
	if history, err := w.lib(email).History(ctx, id); err != nil || len(history) != 1 {
		t.Fatalf("restored history: %v %v", history, err)
	}
}

func TestAgentBatch_ScopedBridgeAndInteractiveQueue(t *testing.T) {
	const email = "bridges-batch@example.com"
	w, _, token := agentWorld(t, email)
	ids := w.addCards(token, "Chemistry", "What is water?", "H2O", "What is salt?", "NaCl")
	lib := w.lib(email)
	parent, err := lib.Item(ctx, ids[0])
	if err != nil {
		t.Fatal(err)
	}
	bridge, err := lib.AcceptBridges(ctx, parent.ID, "test-bridges", []store.BridgeCard{
		{Prompt: "Symbol for oxygen?", Answer: "O"}, {Prompt: "Symbol for hydrogen?", Answer: "H"},
	}, w.now())
	if err != nil {
		t.Fatal(err)
	}
	scope := fmt.Sprintf("?idea=%d", parent.IdeaID)
	status, out := w.api(http.MethodGet, batchStudyPath+scope, token, "")
	if status != 200 || slices.Contains(batchIDs(t, out), parent.ID) {
		t.Fatalf("held parent appeared: %d %v", status, out)
	}
	status, out = w.api(http.MethodGet, "/api/v1/due"+scope, token, "")
	// [FIT-1] One accepted step precedes ordinary new cards in interactive
	// Study. The second stays in its usual place behind the older salt card.
	if status != 200 || num(obj(t, out["current"])["id"]) != bridge.Bridges[0] {
		t.Fatalf("interactive queue: %d %v", status, out)
	}
	queue := list(t, out["queue"])
	if len(queue) != 3 || num(obj(t, queue[1])["id"]) != ids[1] || num(obj(t, queue[2])["id"]) != bridge.Bridges[1] {
		t.Fatalf("expected one promoted bridge and no held parent: %v", queue)
	}
	body := fmt.Sprintf(`[{"card_id":%d,"rating":3},{"card_id":%d,"rating":3}]`, bridge.Bridges[0], bridge.Bridges[1])
	status, out = w.api(http.MethodPost, batchReviewPath+scope+"&prefetch=1", token, body)
	if status != 200 || !slices.Equal(batchIDs(t, obj(t, out["prefetch"])), ids[:1]) {
		t.Fatalf("bridges didn't release parent: %d %v", status, out)
	}
	session, err := lib.ActiveSession(ctx)
	if err != nil || session == nil || len(session.Entries) != 1 || session.Current().Item.ID != ids[1] {
		t.Fatalf("agent-scored entries still in interactive Study: %v %v", session, err)
	}
}

func TestAgentBatch_VoiceCursorAndPiggybackedRefill(t *testing.T) {
	const email = "voice-buffer@example.com"
	w, _, token := agentWorld(t, email)
	var qa []string
	for range 12 {
		qa = append(qa, "What does **len** return?!\n```go\nlen(items)\n```", `<b>Count</b> $n+1$.`)
	}
	ids := w.addCards(token, "Go collection sizes", qa...)
	status, out := w.api(http.MethodGet, batchStudyPath+"?limit=5", token, "")
	if status != 200 || !slices.Equal(batchIDs(t, out), ids[:5]) {
		t.Fatalf("initial buffer: %d %v", status, out)
	}
	first := obj(t, list(t, out["cards"])[0])
	if v := obj(t, first["voice"]); v["spoken_prompt"] != "What does len return? len(items)" ||
		v["spoken_answer"] != "Count n plus 1." || v["bridge_cue"] != "This card is part of Go collection sizes." ||
		!strings.Contains(first["question"].(string), "```go") {
		t.Fatalf("voice and canonical text: %v", first)
	}
	prefetch := obj(t, out["prefetch"])
	if prefetch["has_more"] != true || num(prefetch["recommended_refill_at"]) != 2 || prefetch["cursor"] == "" {
		t.Fatalf("initial prefetch: %v", prefetch)
	}
	status, out = w.api(http.MethodGet, batchStudyPath+"?limit=2&cursor="+prefetch["cursor"].(string), token, "")
	if status != 200 || !slices.Equal(batchIDs(t, out), ids[5:7]) {
		t.Fatalf("cursor page: %d %v", status, out)
	}
	cursor := obj(t, out["prefetch"])["cursor"].(string)
	status, out = w.api(http.MethodGet, fmt.Sprintf("%s?cursor=%s&exclude_ids=%d,%d", batchStudyPath, cursor, ids[7], ids[8]), token, "")
	if status != 200 || !slices.Equal(batchIDs(t, out), ids[9:10]) || obj(t, out["prefetch"])["has_more"] != false {
		t.Fatalf("cumulative cursor and exclusion respect the new-card cap: %d %v", status, out)
	}
	for _, query := range []string{"?cursor=???", "?cursor=", "?exclude_ids=1,0"} {
		if status, _ := w.api(http.MethodGet, batchStudyPath+query, token, ""); status != 400 {
			t.Errorf("%s status %d", query, status)
		}
	}

	review := fmt.Sprintf(`{"card_id":%d,"rating":3,"client_review_id":"voice-attempt","notes":"Gives the count."}`, ids[0])
	excluded := fmt.Sprintf("[%d,%d,%d,%d]", ids[1], ids[2], ids[3], ids[4])
	var reviewID any
	for i, config := range []struct{ query, option string }{
		{"?prefetch=1", `"prefetch_next":true`},
		{"", `"prefetch_limit":5`},
		{"?prefetch_limit=5", `"prefetch_next":false`},
	} {
		body := fmt.Sprintf(`{"reviews":[%s],%s,"exclude_card_ids":%s}`, review, config.option, excluded)
		status, out := w.api(http.MethodPost, batchReviewPath+config.query, token, body)
		if status != 200 {
			t.Fatalf("commit and refill: %d %v", status, out)
		}
		receipt := obj(t, list(t, out["reviews"])[0])
		if i == 0 {
			reviewID = receipt["review_id"]
			if !slices.Equal(batchIDs(t, obj(t, out["prefetch"])), ids[1:2]) {
				t.Fatalf("legacy prefetch changed: %v", out)
			}
		}
		if receipt["review_id"] != reviewID || receipt["replayed"] != (i != 0) {
			t.Fatalf("idempotency: %v", receipt)
		}
		next := obj(t, out["next_batch"])
		if !slices.Equal(batchIDs(t, next), ids[5:10]) || obj(t, next["prefetch"])["has_more"] != false ||
			obj(t, obj(t, list(t, next["cards"])[0])["voice"])["spoken_answer"] != "Count n plus 1." {
			t.Fatalf("refill: %v", next)
		}
	}
	if history, err := w.lib(email).History(ctx, ids[0]); err != nil || len(history) != 1 {
		t.Fatalf("duplicate grade: %v %v", history, err)
	}
	status, out = w.api(http.MethodPost, batchReviewPath, token, "["+review+"]")
	if _, present := out["next_batch"]; status != 200 || present {
		t.Fatalf("legacy response: %d %v", status, out)
	}
}

func TestAgentBatch_VoiceDiscovery(t *testing.T) {
	w := newWorld(t)
	for _, path := range []string{"/llms.txt", "/index.md", "/skill.md", "/openapi.json"} {
		resp, err := w.srv.Client().Get(w.srv.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		if err != nil || resp.StatusCode != 200 {
			t.Fatalf("%s: %d %v", path, resp.StatusCode, err)
		}
		for _, want := range []string{batchStudyPath + "?limit=5", batchReviewPath, "voice.spoken_prompt", "prefetch_next", "exclude_card_ids", "client_review_id", "next_batch"} {
			if !strings.Contains(string(raw), want) {
				t.Errorf("%s missing %q", path, want)
			}
		}
	}
}

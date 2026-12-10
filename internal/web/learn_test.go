package web_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"scry/internal/ai"
	"scry/internal/store"
)

var (
	learnItemRE  = regexp.MustCompile(`(?s)data-learn data-phase="([a-z]+)" data-item="(\d+)"`)
	learnStepRE  = regexp.MustCompile(`name="step" value="(\d+)"`)
	learnCountRE = regexp.MustCompile(`aria-label="Question (\d+) of (\d+)"`)
)

// learnStage reads the Learn stage's phase and card off a Study page.
func learnStage(t *testing.T, page string) (string, int64) {
	t.Helper()
	m := learnItemRE.FindStringSubmatch(page)
	if m == nil {
		t.Fatalf("no Learn stage on the page")
	}
	id, _ := strconv.ParseInt(m[2], 10, 64)
	return m[1], id
}

func learnID(id int64) string { return strconv.FormatInt(id, 10) }

// [LEARN-1] A Queued card is never asked cold. Study opens it in its Learn
// stage: a diagnostic of three questions on a brand-new topic, shown one at
// a time, with Show me; then the micro-intuition with
// its self-hosted plate; then a devil's-advocate check; then recall. The
// tutor's turns are model-judged and never touch the FSRS schedule, and no
// reference answer reaches the page before the learner replies.
func TestStory_LEARN1_QueuedCardOpensLearnStageNeverColdQuiz(t *testing.T) {
	w := newWorld(t)
	w.app.Cfg.LearnFirst = true
	b := w.browser()
	b.signUp("learn-first@example.com")
	b.addSet("mental-models")
	us := w.lib("learn-first@example.com")
	page := b.mustGet("/study")
	phase, id := learnStage(t, page)
	if phase != "diagnose" {
		t.Fatalf("a Queued card opened in %q", phase)
	}
	it, err := us.Item(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	hasNot(t, page, "data-answer-form", "data-check", it.Answer, "Why it matters.")
	if strings.Count(page, `class="learn-question"`) != 1 {
		t.Fatal("the tutor must ask exactly one question at a time")
	}
	if m := learnCountRE.FindStringSubmatch(page); m == nil || m[1] != "1" || m[2] != "3" {
		t.Fatalf("a brand-new topic opens a three-question diagnostic: %v", m)
	}
	has(t, page, "Before we start: what do you already know about", "Show me", "data-learn-stuck", `data-mastery="0"`, "Queued")

	// One diagnostic reply advances one step; a stale resubmit is ignored.
	calls := w.model.judgeCalls()
	_, page = b.post("/study/learn/answer", "item_id", learnID(id), "step", "0", "answer", "I think it means asking why")
	has(t, page, `aria-label="Question 2 of 3"`)
	_, page = b.post("/study/learn/answer", "item_id", learnID(id), "step", "1", "answer", "Build up from basic truths")
	_, again := b.post("/study/learn/answer", "item_id", learnID(id), "step", "1", "answer", "Build up from basic truths")
	if w.model.judgeCalls() != calls+2 {
		t.Fatalf("judge calls = %d, want one per reply", w.model.judgeCalls()-calls)
	}
	has(t, again, `aria-label="Question 3 of 3"`)
	// Show me: the escape hatch to the micro-intuition and its plate.
	_, page = b.post("/study/learn/move", "item_id", learnID(id), "to", "tell")
	if w.model.judgeCalls() != calls+2 {
		t.Fatal("Show me must not call the judge")
	}
	if phase, _ := learnStage(t, page); phase != "teach" {
		t.Fatalf("Show me opened %q", phase)
	}
	has(t, page, `src="/static/learn-ground-up.svg?v=`, `alt="A finished arch`, "Why it matters.", "Picture it.", "Check my understanding", "Back to recall")
	has(t, page, it.Answer)
	// The devil's-advocate check, then done.
	_, page = b.post("/study/learn/move", "item_id", learnID(id), "to", "check")
	has(t, page, "Someone claims: “First-principles thinking means ignoring everything other people already know.”")
	hasNot(t, page, "It keeps verified facts")
	step := learnStepRE.FindStringSubmatch(page)[1]
	_, page = b.post("/study/learn/answer", "item_id", learnID(id), "step", step, "answer", "No, it keeps facts and drops conventions")
	if phase, _ := learnStage(t, page); phase != "done" {
		t.Fatalf("after the checks the stage is %q", phase)
	}
	has(t, page, "Ready to recall it.", "Recall it now")
	// The schedule never moved while learning.
	if it, _ := us.Item(context.Background(), id); it.Sched.Reps != 0 {
		t.Fatal("the Learn stage changed the FSRS schedule")
	}
	// Back to recall: the same card is now asked from memory.
	_, page = b.post("/study/learn/done", "item_id", learnID(id))
	cur, ok := b.current(page)
	if !ok || cur.ID != id {
		t.Fatalf("Recall it now should ask the learned card next (got %v)", cur.ID)
	}
	hasNot(t, page, "data-learn ")
}

// [LEARN-1] Teach me sits on the front of every non-exact waiting card,
// before any reveal, with its ? key. On a card already in review it is an
// honest Reveal (the model-judged blank answer FSRS sees as a lapse), and
// the Learn stage opens over the review, skipping the diagnostic.
func TestStory_LEARN1_TeachMeOnTheCardFront(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("teach-me@example.com")
	b.addSet("nato-alphabet")
	page := b.mustGet("/study")
	it, _ := b.current(page)
	has(t, page, `formaction="/study/teach"`, "data-teach", `aria-keyshortcuts="?"`, "Teach me", "<dt>Teach me first</dt><dd><kbd>?</kbd></dd>")
	// A never-reviewed card: Teach me goes straight to the micro-intuition
	// (the learner said they don't know it) and records nothing.
	_, page = b.post("/study/teach", "item_id", learnID(it.ID))
	if phase, id := learnStage(t, page); phase != "teach" || id != it.ID {
		t.Fatalf("Teach me on a new card opened %q for %d", phase, id)
	}
	us := w.lib("teach-me@example.com")
	if h, _ := us.History(context.Background(), it.ID); len(h) != 0 {
		t.Fatal("Teach me on a new card recorded a review")
	}
	_, page = b.post("/study/learn/done", "item_id", learnID(it.ID))
	b.finish(func(it store.Item) string { return it.Answer })

	// Days later the card is due again: Teach me is an honest reveal.
	w.advance(8 * 24 * time.Hour)
	page = b.mustGet("/study")
	due, ok := b.current(page)
	if !ok {
		t.Fatal("nothing due after 8 days")
	}
	_, page = b.post("/study/teach", "item_id", learnID(due.ID))
	if phase, id := learnStage(t, page); phase != "teach" || id != due.ID {
		t.Fatalf("Teach me on a reviewed card opened %q for %d", phase, id)
	}
	h, _ := us.History(context.Background(), due.ID)
	if len(h) < 2 || strings.TrimSpace(h[0].Answer) != "" || !h[0].Reveal { // newest first
		t.Fatal("Teach me on a reviewed card must record the blank, model-judged reveal")
	}
	has(t, page, `src="/static/learn-nato.svg?v=`, "Why it matters.", due.Answer)
	hasNot(t, page, "data-copy-id", "Schedule details", "YOUR THINKING")
	// Done hands back to the next card like Next card.
	review := regexp.MustCompile(`name="review_id" value="(\d+)"`).FindStringSubmatch(page)
	if review == nil || review[1] == "0" {
		t.Fatal("the stage lost its pending review")
	}
	study := regexp.MustCompile(`name="study_id" value="(\d+)"`).FindStringSubmatch(page)[1]
	_, page = b.post("/study/learn/done", "item_id", learnID(due.ID), "review_id", review[1], "study_id", study)
	if next, ok := b.current(page); ok && next.ID == due.ID {
		t.Fatal("after a revealed lesson the session must move on")
	}
}

// [LEARN-1] The optional inline chat answers Why?, Another example and
// Compare to… in place with crisp test-mode replies, keeping the last six.
func TestStory_LEARN1_InlineFollowUpChat(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("chat@example.com")
	b.addSet("kitchen-numbers")
	it, _ := b.current(b.mustGet("/study"))
	_, page := b.post("/study/teach", "item_id", learnID(it.ID))
	has(t, page, "Ask a follow-up", `name="quick" value="Why does this matter?"`, "Another example", "Compare to…")
	_, page = b.post("/study/learn/ask", "item_id", learnID(it.ID), "quick", "Why does this matter?")
	has(t, page, `<p class="learn-asked">Why does this matter?</p>`, "The core of it:", `data-learn-chat open`)
	_, page = b.post("/study/learn/ask", "item_id", learnID(it.ID), "ask", "Compare it to metric spoons")
	has(t, page, "Against metric spoons:")
	for i := 0; i < 6; i++ {
		_, page = b.post("/study/learn/ask", "item_id", learnID(it.ID), "ask", "question "+strconv.Itoa(i))
	}
	if n := strings.Count(page, `class="learn-asked"`); n != 6 {
		t.Fatalf("chat keeps %d turns, want the last 6", n)
	}
	hasNot(t, page, "Why does this matter?</p>")
}

// [LEARN-3] With image generation configured, a concept with no plate gets
// one drawn on request through the existing Nano Banana 3 pipeline: stored,
// served from the same-origin proxy under the strict CSP, and reused.
func TestStory_LEARN3_LivePlateIsSameOriginAndReused(t *testing.T) {
	w := newWorld(t)
	w.app.ImageGenerator = ai.FakeImageGenerator{}
	b := w.browser()
	b.signUp("plate@example.com")
	b.addSet("astronomy")
	it, _ := b.current(b.mustGet("/study"))
	_, page := b.post("/study/teach", "item_id", learnID(it.ID))
	has(t, page, "data-plate-pending", "Drawing a diagram…", `aria-busy="true"`, "data-plate-frame", `class="plate-status meta" role="status"`)
	plate := func() map[string]string {
		t.Helper()
		form := "csrf=" + b.csrf + "&item_id=" + learnID(it.ID)
		req, _ := http.NewRequest(http.MethodPost, w.srv.URL+"/study/learn/plate", strings.NewReader(form))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Accept", "application/json")
		status, body := b.do(req)
		var out map[string]string
		if status != http.StatusOK || json.Unmarshal([]byte(body), &out) != nil {
			t.Fatalf("plate = %d %s", status, body)
		}
		return out
	}
	first := plate()
	if !strings.HasPrefix(first["url"], "/api/v1/visual-aids/") || first["alt"] == "" {
		t.Fatalf("plate: %v", first)
	}
	if again := plate(); again["url"] != first["url"] {
		t.Fatal("a second request drew a second plate")
	}
	req, _ := http.NewRequest(http.MethodGet, w.srv.URL+first["url"], nil)
	res, err := b.c.Do(req)
	if err != nil || res.StatusCode != 200 || res.Header.Get("Content-Type") != "image/png" {
		t.Fatalf("plate image: %v %v", res, err)
	}
	csp := res.Header.Get("Content-Security-Policy")
	res.Body.Close()
	page = b.mustGet("/study?on=1&learn=1")
	has(t, page, `src="`+first["url"]+`"`, `href="`+first["url"]+`"`, "data-plate-zoom", "data-plate-frame", "Enlarge diagram")
	hasNot(t, page, "data-plate-pending", "aria-busy")
	if csp != "" && !strings.Contains(csp, "img-src 'self' data:") {
		t.Fatalf("image CSP widened: %s", csp)
	}
	// Without image generation, no request is offered.
	w.app.ImageGenerator = nil
	if status, _ := b.post("/study/learn/plate", "item_id", learnID(it.ID)); status != http.StatusServiceUnavailable {
		t.Fatalf("plate without a generator = %d", status)
	}
}

// [LEARN-4] Pause in Study steers interleaved sessions away from a topic
// until it is resumed; Study this idea still focuses on it.
func TestStory_LEARN4_PausedTopicLeavesInterleavedStudy(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("pause@example.com")
	b.addSet("nato-alphabet")
	b.addSet("kitchen-numbers")
	us := w.lib("pause@example.com")
	outline, _ := us.Outline(context.Background())
	var nato int64
	for _, idea := range outline {
		if idea.Title == "NATO phonetic alphabet" {
			nato = idea.ID
		}
	}
	page := b.mustGet("/library/ideas/" + learnID(nato))
	has(t, page, "data-pause-topic", "Pause in Study", `aria-pressed="false"`, "Queued")
	_, page = b.post("/library/ideas/"+learnID(nato)+"/pause", "paused", "1")
	has(t, page, "Resume in Study", `aria-pressed="true"`)
	has(t, b.mustGet("/library"), "outline-paused")
	seen := 0
	b.finish(func(it store.Item) string {
		place, _ := us.IdeaPlace(context.Background(), it.IdeaID)
		if place.TopicID == nato {
			t.Errorf("paused topic card %q was studied", it.Prompt)
		}
		seen++
		return it.Answer
	})
	if seen == 0 {
		t.Fatal("nothing studied")
	}
	b.post("/library/ideas/"+learnID(nato)+"/pause", "paused", "0")
	paused, _ := us.PausedTopics(context.Background())
	if paused[nato] {
		t.Fatal("resume left the topic paused")
	}
}

// [LEARN-4] Pause in Study steers a Study session that is already open:
// with a card of topic A waiting on the Study page, pausing A in Topics and
// coming back to Study never serves A's card (or any other card of A) —
// in the recall view and in the Learn stage alike.
func TestStory_LEARN4_PauseSteersAnAlreadyOpenSession(t *testing.T) {
	for _, learnFirst := range []bool{false, true} {
		t.Run("learnFirst="+strconv.FormatBool(learnFirst), func(t *testing.T) {
			w := newWorld(t)
			w.app.Cfg.LearnFirst = learnFirst
			b := w.browser()
			email := "pause-open-" + strconv.FormatBool(learnFirst) + "@example.com"
			b.signUp(email)
			b.addSet("nato-alphabet")
			b.addSet("kitchen-numbers")
			us := w.lib(email)
			ctx := context.Background()

			// waiting reads the card the Study page serves, in either view.
			waiting := func(page string) int64 {
				t.Helper()
				if m := learnItemRE.FindStringSubmatch(page); m != nil {
					id, _ := strconv.ParseInt(m[2], 10, 64)
					return id
				}
				if it, ok := b.current(page); ok {
					return it.ID
				}
				t.Fatalf("Study served no card")
				return 0
			}
			topicOf := func(item int64) int64 {
				t.Helper()
				it, err := us.Item(ctx, item)
				if err != nil {
					t.Fatal(err)
				}
				place, err := us.IdeaPlace(ctx, it.IdeaID)
				if err != nil {
					t.Fatal(err)
				}
				return place.TopicID
			}

			// Open a session: topic A's card is pending on the page.
			first := waiting(b.mustGet("/study"))
			topicA := topicOf(first)
			before, err := us.ActiveSession(ctx)
			if err != nil || before == nil {
				t.Fatalf("no open session: %v", err)
			}
			pendingA := 0
			for _, e := range before.Entries {
				if e.Review == nil && topicOf(e.Item.ID) == topicA {
					pendingA++
				}
			}
			if pendingA == 0 {
				t.Fatal("the open session holds no pending card of topic A")
			}

			// Topics -> Pause in Study on topic A.
			b.post("/library/ideas/"+learnID(topicA)+"/pause", "paused", "1")

			// Back to Study: the open session gives way past every A card.
			page := b.mustGet("/study")
			next := waiting(page)
			if next == first || topicOf(next) == topicA {
				t.Fatalf("Study served card %d of paused topic %d", next, topicA)
			}
			firstItem, _ := us.Item(ctx, first)
			hasNot(t, page, `data-item="`+learnID(first)+`"`, firstItem.Prompt)
			after, err := us.ActiveSession(ctx)
			if err != nil || after == nil {
				t.Fatalf("no open session after pausing: %v", err)
			}
			for _, e := range after.Entries {
				if e.Review == nil && topicOf(e.Item.ID) == topicA {
					t.Fatalf("paused topic card %d is still pending in the open session", e.Item.ID)
				}
			}
			if learnFirst {
				return
			}
			// The rest of the session never comes back to A either.
			b.finish(func(it store.Item) string {
				if topicOf(it.ID) == topicA {
					t.Errorf("paused topic card %q was studied", it.Prompt)
				}
				return it.Answer
			})
		})
	}
}

// [LEARN-4] Two tabs: Study and Topics. Topics states honest totals and
// every concept's mastery up front; Create is one tap away.
func TestStory_LEARN4_TwoTabNavAndHonestTopicTotals(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("topics@example.com")
	b.addSet("kitchen-numbers")
	page := b.mustGet("/library")
	nav := between(t, page, `<nav class="nav" aria-label="Main">`, "</nav>")
	if strings.Count(nav, "<a ") != 2 || !strings.Contains(nav, `aria-label="Study"`) || !strings.Contains(nav, `aria-label="Topics"`) {
		t.Fatalf("nav: %s", nav)
	}
	has(t, page, "Topics</h1>", ">1 topic<", ">4 concepts<", ">22 cards<", "Queued 4", `href="/learn"`, "outline-level", "Queued, level 0 of 5")
}

// [LEARN-1] Teach me is one cohesive control: the bulb and its word, with
// no second glyph (the old "?" key hint) on the button. Its key stays in
// aria-keyshortcuts and the Keyboard shortcuts list.
func TestStory_LEARN1_TeachMeIsOneIconAndItsWord(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("teach-balance@example.com")
	b.addSet("nato-alphabet")
	page := b.mustGet("/study")
	start := strings.Index(page, `class="btn teach-me"`)
	if start < 0 {
		t.Fatal("no Teach me button")
	}
	button := page[start : start+strings.Index(page[start:], "</button>")]
	if n := strings.Count(button, "<svg"); n != 1 || !strings.Contains(button, "icon-bulb") {
		t.Fatalf("Teach me draws %d icons, want the one bulb: %s", n, button)
	}
	for _, bad := range []string{"<kbd", ">?<"} {
		if strings.Contains(button, bad) {
			t.Fatalf("Teach me still carries %q: %s", bad, button)
		}
	}
	has(t, page, `aria-keyshortcuts="?"`, "<dt>Teach me first</dt><dd><kbd>?</kbd></dd>")
}

// A normal five-minute session leaves room for the lesson plus its recall,
// after clearing the due cards. A second lesson cannot fit this queue.
func TestStory_LEARN5_BudgetPutsDueReviewsBeforeOneLesson(t *testing.T) {
	w, b, token := agentWorld(t, "learn-budget@example.com")
	var due []int64
	for i := range 11 {
		ids := w.addCards(token, "Familiar", fmt.Sprintf("Review %d?", i), "A familiar answer.")
		due = append(due, ids...)
	}
	// The production Study path records real review schedules, then we
	// advance the learner's clock to make them due, without sleeping.
	b.finish(func(it store.Item) string { return it.Answer })
	b.finish(func(it store.Item) string { return it.Answer }) // daily new cap: the eleventh below is seeded separately
	// Only ten new cards can be introduced that day; advance and introduce
	// the remaining one before making all schedules due together.
	w.advance(24 * time.Hour)
	b.finish(func(it store.Item) string { return it.Answer })
	w.advance(8 * 24 * time.Hour)

	newIDs := w.addCards(token, "Fresh", "What changes here?", "The new card's answer.")
	w.addCards(token, "Another new concept", "What comes after?", "A different answer.")
	w.app.Cfg.LearnFirst = true
	page := b.mustGet("/study")
	learnerSeconds := 0
	for i := range due {
		it, ok := b.current(page)
		if !ok || it.Sched.Reps == 0 || !slices.Contains(due, it.ID) {
			t.Fatalf("card %d: wanted a due review first, got %+v", i+1, it)
		}
		page = b.answerNext(it, it.Answer)
		learnerSeconds += 20
	}
	phase, id := learnStage(t, page)
	if phase != "diagnose" || id != newIDs[0] {
		t.Fatalf("expected one new Learn stage, got %s on %d", phase, id)
	}
	// Leave from the first prompt, not via a second escape hatch.
	has(t, page, "Show me", "Back to recall")
	_, page = b.post("/study/learn/done", "item_id", learnID(id))
	learnerSeconds += 60
	it, ok := b.current(page)
	if !ok || it.ID != id {
		t.Fatal("leaving Learn did not return to recall")
	}
	page = b.answerNext(it, it.Answer)
	learnerSeconds += 20
	if learnerSeconds != 300 || !strings.Contains(page, "data-session-done") {
		t.Fatalf("expected a finished 300-second session, got %d seconds at %s", learnerSeconds, b.path)
	}
}

func TestStory_LEARN6_TeachGeneratesValidatedAnimatedDiagramOnce(t *testing.T) {
	w, b, token := agentWorld(t, "learn-diagram@example.com")
	w.app.Cfg.LearnFirst = true
	ids := w.addCards(token, "Pinhole camera", "Why is the image upside down?", "Light rays cross at the pinhole.")
	var drawn atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		var req struct {
			System    string
			MaxTokens int `json:"max_tokens"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
			rw.WriteHeader(400)
			return
		}
		content := `{"what":"Light rays cross at the pinhole.","why":"The rays arrive in reverse order.","like":"It is like swap lanes at a junction.","diagnostic":[{"question":"How does light travel?","answer":"In straight lines."}]}`
		if strings.Contains(req.System, "diagram_steps_v1") {
			drawn.Add(1)
			if req.MaxTokens != ai.LearnDiagramMaxTokens {
				t.Errorf("unbounded diagram request: %d", req.MaxTokens)
			}
			content = `{"schema":"diagram_steps_v1","id":"pinhole-camera","concept":"Pinhole camera","viewBox":[560,420],"alt":"A light ray crosses the pinhole.","elements":[{"id":"hole","kind":"circle","at":[280,210],"r":12},{"id":"ray","kind":"arrow","from":[120,110],"to":[440,310],"tone":"signal","draw":true,"on":2}],"steps":[{"label":"Opening","caption":"Light heads for the opening."},{"label":"Cross","caption":"The top ray reaches the bottom of the screen."}]}`
		}
		json.NewEncoder(rw).Encode(map[string]any{"content": []map[string]string{{"type": "text", "text": content}}, "usage": map[string]int{"input_tokens": 70, "output_tokens": 110}})
	}))
	defer provider.Close()
	claude := ai.NewClaude("provider-test-key", "")
	claude.BaseURL = provider.URL
	w.app.Explainer = claude
	initial := b.mustGet("/study")
	_, id := learnStage(t, initial)
	if id != ids[0] || drawn.Load() != 0 {
		t.Fatal("a diagram was drawn before asking to see it")
	}
	hasNot(t, initial, "data-diagram-spec", "Light rays cross at the pinhole.")
	_, teach := b.post("/study/learn/move", "item_id", learnID(id), "to", "tell")
	has(t, teach, "data-learn-diagram", "data-diagram-play", "data-diagram-replay")
	checkFigure(t, figureOf(t, teach), "pinhole-camera", 2)
	again := b.mustGet("/study")
	checkFigure(t, figureOf(t, again), "pinhole-camera", 2)
	if drawn.Load() != 1 {
		t.Fatalf("model drew %d diagrams; expected the persisted plate to be reused", drawn.Load())
	}
}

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
	learnItemRE = regexp.MustCompile(`(?s)data-learn data-phase="([a-z]+)" data-item="(\d+)"`)
	learnStepRE = regexp.MustCompile(`name="step" value="(\d+)"`)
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

// [LEARN-1] Every new card offers teaching before recall. Seeing the
// prompt creates no lesson, reveals no answer and calls no provider.
func TestStory_LEARN1_QueuedCardOpensLearnStageNeverColdQuiz(t *testing.T) {
	w := newWorld(t)
	w.app.Cfg.LearnFirst = true
	b := w.browser()
	b.signUp("learn-first@example.com")
	b.addSet("mental-models")
	us := w.lib("learn-first@example.com")
	page := b.mustGet("/study")
	phase, id := learnStage(t, page)
	if phase != "preview" {
		t.Fatalf("a Queued card opened in %q", phase)
	}
	it, err := us.Item(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	has(t, page, it.Prompt, "Teach me", "Try from memory", "Card 1 of")
	hasNot(t, page, "data-answer-form", "data-learn-input", "data-learn-what", it.Answer, "Question 1 of")
	run, err := us.LearnRun(ctx, id)
	if err != nil || len(run.Body) != 0 {
		t.Fatalf("preview created a lesson: %+v %v", run, err)
	}
	calls := w.model.judgeCalls()
	_, page = b.post("/study/learn/move", "item_id", learnID(id), "to", "teach")
	if w.model.judgeCalls() != calls {
		t.Fatal("Teach me must not call the judge")
	}
	if phase, _ := learnStage(t, page); phase != "teach" {
		t.Fatalf("Teach me opened %q", phase)
	}
	has(t, page, `src="/static/learn-ground-up.svg?v=`, `alt="A finished arch`, "Why it matters", "data-learn-check", "Apply the idea", "Try from memory")
	has(t, page, it.Answer)
	// The devil's-advocate check, then done.
	_, page = b.post("/study/learn/move", "item_id", learnID(id), "to", "check")
	has(t, page, "Someone claims: “First-principles thinking means ignoring everything other people already know.”")
	hasNot(t, page, "It keeps verified facts")
	step := learnStepRE.FindStringSubmatch(page)[1]
	_, page = b.post("/study/learn/answer", "item_id", learnID(id), "step", step, "answer", "No, it keeps facts and drops conventions")
	if got := w.model.judged[calls].Question; !strings.Contains(got, "First-principles thinking means ignoring everything other people already know.") {
		t.Fatalf("the judge did not see the learner’s claim: %q", got)
	}
	if phase, _ := learnStage(t, page); phase != "done" {
		t.Fatalf("after the checks the stage is %q", phase)
	}
	has(t, page, "Try from memory")
	// A repeated check submission cannot grade or advance again.
	_, again := b.post("/study/learn/answer", "item_id", learnID(id), "step", step, "answer", "second reply")
	if w.model.judgeCalls() != calls+1 || !strings.Contains(again, "Try from memory") {
		t.Fatal("a stale submission graded the same check twice")
	}
	// The schedule never moved while learning.
	if it, _ := us.Item(context.Background(), id); it.Sched.Reps != 0 {
		t.Fatal("the Learn stage changed the FSRS schedule")
	}
	// Try from memory: the same card is now asked from memory.
	_, page = b.post("/study/learn/done", "item_id", learnID(id))
	cur, ok := b.current(page)
	if !ok || cur.ID != id {
		t.Fatalf("Try from memory should ask the learned card next (got %v)", cur.ID)
	}
	hasNot(t, page, "data-learn ")
}

func TestStory_LEARN1_PreviewHidesAnswerInPageTitle(t *testing.T) {
	w, b, token := agentWorld(t, "preview-title@example.com")
	w.app.Cfg.LearnFirst = true
	w.addCards(token, "Wellington", "Which city is New Zealand’s capital?", "Wellington")
	page := b.mustGet("/study")
	has(t, page, "Teach me", "Try from memory")
	hasNot(t, page, "Wellington")
	_, id := learnStage(t, page)
	_, recall := b.post("/study/learn/done", "item_id", learnID(id))
	has(t, recall, "data-answer-input")
	hasNot(t, recall, "Wellington")
}

// [LEARN-1] An unfinished lesson from an older release must not force
// another question, show the earlier answer, or lose the learner's work.
func TestStory_LEARN1_ResumeAndTryFromMemory(t *testing.T) {
	w := newWorld(t)
	w.app.Cfg.LearnFirst = true
	b := w.browser()
	b.signUp("resume@example.com")
	b.addSet("nato-alphabet")
	us := w.lib("resume@example.com")
	_, id := learnStage(t, b.mustGet("/study"))
	before, err := us.Item(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	old := []byte(`{"phase":"diagnose","step":1,"level":1,"turns":[{"phase":"diagnose","question":"A?","answer":"old answer"}]}`)
	if err := us.SaveLearnRun(ctx, id, 1, old, false, time.Now()); err != nil {
		t.Fatal(err)
	}
	page := b.mustGet("/study")
	has(t, page, "Teach me", "Try from memory")
	hasNot(t, page, "old answer", before.Answer, "data-learn-input")
	_, page = b.post("/study/learn/done", "item_id", learnID(id))
	it, ok := b.current(page)
	if !ok || it.ID != id || w.model.judgeCalls() != 0 {
		t.Fatal("trying recall must return the same card without grading")
	}
	hasNot(t, page, "data-learn ", "old answer", before.Answer)
	run, err := us.LearnRun(ctx, id)
	if err != nil || !strings.Contains(string(run.Body), "old answer") {
		t.Fatal("previous turns lost")
	}
	after, err := us.Item(ctx, id)
	if err != nil || before.Sched != after.Sched {
		t.Fatalf("recall moved the schedule: %+v", after.Sched)
	}
}

// [LEARN-1] [FOCUS-1] Teach me on a waiting card preserves the learner's
// draft across reloads and never grades a blank or schedules a practice reply.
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

	// Days later, help opens an assisted lesson, even across a page reload.
	w.advance(8 * 24 * time.Hour)
	page = b.mustGet("/study")
	due, ok := b.current(page)
	if !ok {
		t.Fatal("nothing due after 8 days")
	}
	before, _ := us.History(ctx, due.ID)
	calls := w.model.judgeCalls()
	draft := "I think it begins with\nthis letter"
	_, page = b.post("/study/teach", "item_id", learnID(due.ID), "answer", draft)
	if phase, id := learnStage(t, page); phase != "teach" || id != due.ID {
		t.Fatalf("Teach me on a reviewed card opened %q for %d", phase, id)
	}
	has(t, page, `src="/static/learn-nato.svg?v=`, "Why it matters", due.Answer, "Continue answer")
	hasNot(t, page, "data-copy-id", "Schedule details", "YOUR THINKING", draft)
	has(t, b.mustGet("/study"), "Continue answer")
	// A waiting tab from before help must not create a false success.
	_, page = b.post("/study/answer", "item_id", learnID(due.ID), "answer", due.Answer)
	has(t, page, "Continue answer")
	if w.model.judgeCalls() != calls {
		t.Fatal("help or a stale answer reached the judge")
	}
	study := regexp.MustCompile(`name="study_id" value="(\d+)"`).FindStringSubmatch(page)[1]
	_, page = b.post("/study/learn/move", "item_id", learnID(due.ID), "study_id", study, "to", "retry")
	has(t, page, "Practice only", draft)
	has(t, b.mustGet("/study"), "Practice only", draft)
	_, page = b.post("/study/learn/answer", "item_id", learnID(due.ID), "phase", "retry", "step", "0", "answer", due.Answer)
	has(t, page, "Next card", "Try again")
	if w.model.judgeCalls() != calls+1 {
		t.Fatal("the explicit practice reply was not judged once")
	}
	_, page = b.post("/study/learn/done", "item_id", learnID(due.ID), "study_id", study)
	if next, ok := b.current(page); !ok || next.ID == due.ID {
		t.Fatal("the assisted lesson did not move on")
	}
	after, _ := us.History(ctx, due.ID)
	if card, err := us.Item(ctx, due.ID); err != nil || card.Sched != due.Sched || len(after) != len(before) {
		t.Fatalf("assisted work changed independent review history or schedule: %+v %v", card.Sched, err)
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
	has(t, page, "Ask", "Your question", "Send")
	hasNot(t, page, "learn-quick")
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
	has(t, page, "Test image · placeholder only", "data-plate-pending", "Drawing a diagram…", `aria-busy="true"`, "data-plate-frame", `class="plate-status meta" role="status"`)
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
	index := b.mustGet("/library")
	has(t, index, "outline-paused")
	if strings.Count(index, `class="row-action" href="/library/ideas/`+learnID(nato)+`" title="Manage">`) != 3 {
		t.Fatal("each paused section should lead to its parent’s Resume control")
	}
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

// [LEARN-4] Study and Topics with persistent Create. Topics states honest totals and
// every concept's mastery up front; Create is one tap away.
func TestStory_LEARN4_NavAndHonestTopicTotals(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("topics@example.com")
	b.addSet("kitchen-numbers")
	page := b.mustGet("/library")
	nav := between(t, page, `<nav class="nav" aria-label="Main">`, "</nav>")
	if strings.Count(nav, "<a ") != 3 || !strings.Contains(nav, `aria-label="Create"`) || !strings.Contains(nav, `aria-label="Study"`) || !strings.Contains(nav, `aria-label="Topics"`) {
		t.Fatalf("nav: %s", nav)
	}
	has(t, page, "Topics</h1>", ">1 topic<", ">4 concepts<", ">22 cards<", "Queued 4", `href="/learn"`, `role="img" title="Queued, level 0 of 5" aria-label="Queued, level 0 of 5"`)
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
	if phase != "preview" || id != newIDs[0] {
		t.Fatalf("expected one new Learn stage, got %s on %d", phase, id)
	}
	// Leave from the first prompt, not via a second escape hatch.
	has(t, page, "Teach me", "Try from memory")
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
	var drawn, requests atomic.Int32
	provider := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		var req struct {
			System    string
			MaxTokens int                        `json:"max_tokens"`
			Messages  []struct{ Content string } `json:"messages"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
			rw.WriteHeader(400)
			return
		}
		content := `{"what":"Light rays cross at the pinhole.","why":"The rays arrive in reverse order.","example":"A ray from the treetop passes through the pinhole and lands at the bottom of the screen."}`
		if strings.Contains(req.System, "diagram_steps_v1") {
			drawn.Add(1)
			if len(req.Messages) != 1 || !strings.Contains(req.Messages[0].Content, "A ray from the treetop") {
				t.Error("diagram request omitted the worked example")
			}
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
	if id != ids[0] || requests.Load() != 0 {
		t.Fatal("a model ran before the learner requested help")
	}
	hasNot(t, initial, "data-diagram-spec", "Light rays cross at the pinhole.")
	_, teach := b.post("/study/learn/move", "item_id", learnID(id), "to", "teach")
	has(t, teach, "data-learn-diagram", "data-diagram-play", "data-diagram-replay", "A ray from the treetop")
	hasNot(t, teach, "data-learn-check")
	checkFigure(t, figureOf(t, teach), "pinhole-camera", 2)
	again := b.mustGet("/study")
	checkFigure(t, figureOf(t, again), "pinhole-camera", 2)
	if drawn.Load() != 1 {
		t.Fatalf("model drew %d diagrams; expected the persisted plate to be reused", drawn.Load())
	}
}

func TestStory_PHONE1_LessonSectionsAndMultilineFollowUp(t *testing.T) {
	w := newWorld(t)
	w.app.Cfg.LearnFirst = true
	b := w.browser()
	b.signUp("phone-lesson@example.com")
	b.addSet("mental-models")
	_, id := learnStage(t, b.mustGet("/study"))
	_, page := b.post("/study/learn/move", "item_id", learnID(id), "to", "teach")
	has(t, page, `<details open class="lesson-part lesson-answer">`, `<summary><h1 class="learn-title"`, `data-learn-what`, `<summary>Example`, `<summary>Diagram`, `<textarea rows="3" class="input" id="learn-ask"`, "Apply the idea")
	hasNot(t, page, "Quick check")
}

func TestStory_PHONE1_DelayedPredictionLesson(t *testing.T) {
	w, b, token := agentWorld(t, "cue-learning@example.com")
	w.app.Cfg.LearnFirst = true
	const question = "Why do delayed cue-only judgments of learning predict recall better than immediate ratings?"
	ids := w.addCards(token, "Metacognition", question, "The cue must retrieve the answer from long-term memory.")
	preview := b.mustGet("/study")
	has(t, preview, question)
	hasNot(t, preview, "river → glass")
	id := learnID(ids[0])
	_, page := b.post("/study/learn/move", "item_id", id, "to", "teach")
	has(t, page, "A judgment of learning is a prediction", "river → glass")
	checkFigure(t, figureOf(t, page), "delayed-judgment", 4)
	_, page = b.post("/study/learn/ask", "item_id", id, "ask", "Which word?\r\nWhy wait?")
	has(t, page, "Which word?\nWhy wait?")
	_, page = b.post("/study/learn/done", "item_id", id)
	has(t, page, question, "data-asking")
	hasNot(t, page, "river → glass", "data-diagram-spec")
}

// [FOCUS-1] Help without a draft can end a one-card session. The single
// card is still due for an independent attempt in the next session.
func TestStory_FOCUS1_TeachAndFinishWithoutAReview(t *testing.T) {
	w := newWorld(t)
	const email = "finish-help@example.com"
	b := w.browser()
	b.signUp(email)
	id := w.addCards(w.token(email), "Clocks", "What does the short hand show?", "The hour.")[0]
	b.finish(func(it store.Item) string { return it.Answer })
	w.advance(8 * 24 * time.Hour)
	us := w.lib(email)
	before, ok := b.current(b.mustGet("/study"))
	if !ok || before.ID != id || before.Sched.Reps == 0 {
		t.Fatal("expected one previously reviewed card")
	}
	calls := w.model.judgeCalls()
	_, page := b.post("/study/teach", "item_id", learnID(id))
	has(t, page, "Try again", "Finish session")
	hasNot(t, page, "Continue answer", "data-answer-form")
	sess, err := us.ActiveSession(ctx)
	if err != nil || sess == nil || sess.Current().HelpDraft == nil {
		t.Fatal("missing assisted session")
	}
	_, page = b.post("/study/learn/done", "item_id", learnID(id), "study_id", learnID(sess.ID))
	hasNot(t, page, "data-answer-form", "data-learn-form")
	if active, err := us.HasActiveSession(ctx); active || err != nil {
		t.Fatalf("assisted session stayed open: %v", err)
	}
	after, ok := b.current(b.mustGet("/study?on=1"))
	if !ok || after.ID != id || after.Sched != before.Sched || w.model.judgeCalls() != calls {
		t.Fatal("the next session should still have an independent recall waiting")
	}
	// Late submission from the previous session cannot retire this attempt.
	_, page = b.post("/study/teach", "item_id", learnID(id), "study_id", learnID(sess.ID))
	has(t, page, "data-answer-form")
}

type contextTeacher struct {
	ai.FakeExplainer
	packs int
	turns []ai.LearnInput
}

func (c *contextTeacher) LearnPack(_ context.Context, model string, in ai.LearnInput) (ai.LearnPack, ai.Usage, error) {
	c.packs++
	return ai.LearnPack{What: in.Expected, Example: "At noon the hour hand points up."}, ai.Usage{Model: model}, nil
}

func (c *contextTeacher) LearnReply(_ context.Context, model string, in ai.LearnInput, _ string) (string, ai.Usage, error) {
	c.turns = append(c.turns, in)
	return "It turns once in twelve hours.", ai.Usage{Model: model}, nil
}

// [FOCUS-1] The follow-up receives the example and most recent exchange.
// A draft is private until a learner actually submits it.
func TestStory_FOCUS1_AskInTheSameLesson(t *testing.T) {
	w := newWorld(t)
	teacher := &contextTeacher{}
	w.app.Explainer = teacher
	const email = "context-help@example.com"
	b := w.browser()
	b.signUp(email)
	id := w.addCards(w.token(email), "Clocks", "What does the short hand show?", "The hour.")[0]
	b.mustGet("/study")
	const draft = "Unsubmitted thought"
	_, page := b.post("/study/teach", "item_id", learnID(id), "answer", draft)
	has(t, page, "At noon the hour hand points up.", "Continue answer")
	_, page = b.post("/study/learn/ask", "item_id", learnID(id), "ask", "How often does it turn?")
	has(t, page, "It turns once in twelve hours.")
	_, page = b.post("/study/learn/ask", "item_id", learnID(id), "ask", "What about the other one?")
	has(t, page, "What about the other one?")
	if teacher.packs != 1 || len(teacher.turns) != 2 {
		t.Fatalf("expected one lesson and two replies, got %d and %d", teacher.packs, len(teacher.turns))
	}
	in := teacher.turns[1]
	if in.Example != "At noon the hour hand points up." || in.PreviousAsk != "How often does it turn?" || in.PreviousReply != "It turns once in twelve hours." || in.Attempt != "" {
		t.Fatalf("unexpected lesson context: %+v", in)
	}
	run, _ := w.lib(email).LearnRun(ctx, id)
	if strings.Contains(string(run.Body), draft) {
		t.Fatal("draft became part of learning history")
	}
	_, page = b.post("/study/learn/move", "item_id", learnID(id), "to", "retry")
	has(t, page, draft)
}

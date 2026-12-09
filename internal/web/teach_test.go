package web_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"scry/internal/ai"
	"scry/internal/srs"
	"scry/internal/store"
)

// Learn first ([LEARN-1]) and the mastery ladder's first rule ([LADDER-1]):
// "Teach me" is on the card's front, a Queued Concept is taught before it
// is quizzed, and the lesson is one judged question at a time that never
// records a review.

const (
	teachCurated = "What does it mean to reason from first principles?"
	teachPlain   = "Why do interest rates and bond prices move in opposite directions?"
)

// teachLearner signs a learner up with one concept card and opens Study on it.
func teachLearner(t *testing.T, w *world, email, question string) (*browser, store.Item, string) {
	t.Helper()
	b, token := s139Learner(t, w, email)
	body := fmt.Sprintf(`{"items":[{"question":%q,"answer":"A bond's fixed payments are worth less when new bonds pay more, so its price falls as rates rise.","idea":"Bond pricing"}]}`, question)
	if status, reply := w.api("POST", "/api/v1/items", token, body); status != http.StatusCreated {
		t.Fatalf("seed card: %d %v", status, reply)
	}
	page := b.mustGet("/study?on=1")
	card, ok := b.current(page)
	if !ok || card.Prompt != question {
		t.Fatalf("the seeded card is not waiting: %+v", card)
	}
	return b, card, page
}

// teachGet asks for a lesson fragment the way the page's script does.
func teachGet(b *browser, path string) (int, string, http.Header) {
	b.t.Helper()
	req, _ := http.NewRequest(http.MethodGet, b.w.srv.URL+path, nil)
	req.Header.Set("Accept", "text/html")
	resp, err := b.c.Do(req)
	if err != nil {
		b.t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(raw), resp.Header
}

// teachPost posts a lesson form the way the page's script does.
func teachPost(b *browser, path string, kv ...string) (int, map[string]any, http.Header) {
	b.t.Helper()
	form := url.Values{"csrf": {b.csrf}}
	for i := 0; i+1 < len(kv); i += 2 {
		form.Set(kv[i], kv[i+1])
	}
	req, _ := http.NewRequest(http.MethodPost, b.w.srv.URL+path, strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	resp, err := b.c.Do(req)
	if err != nil {
		b.t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out, resp.Header
}

func teachHTML(t *testing.T, out map[string]any) string {
	t.Helper()
	html, _ := out["html"].(string)
	if out["ok"] != true || html == "" {
		t.Fatalf("no lesson fragment: %v", out)
	}
	return html
}

func cardID(card store.Item) string { return strconv.FormatInt(card.ID, 10) }

func TestLEARN1_TeachMeIsOnTheCardFrontBeforeAnyReveal(t *testing.T) {
	w := newWorld(t)
	_, card, page := teachLearner(t, w, "front@example.com", teachPlain)
	has(t, page,
		`data-teach-open data-teach-card="`+cardID(card)+`"`,
		`href="/study?on=1&teach=`+cardID(card)+`"`,
		"Teach me<kbd", `<dt>Teach me this card</dt><dd><kbd>?</kbd></dd>`,
		`data-teach-stage`, `/static/teach.js`)
	hasNot(t, page, "data-review", "concept-tutor", "tutor.js", "Copy ID for")
	// The front never grades by self-report.
	teachNoSelfGrading(t, page)

	// An exact card is recited, not taught: it has no "Teach me".
	eb, token := s139Learner(t, w, "front-exact@example.com")
	if status, reply := w.api("POST", "/api/v1/items", token, `{"items":[{"idea":"Quotes","question":"Recite the line","answer":"Know thyself","exact":true}]}`); status != http.StatusCreated {
		t.Fatalf("seed exact card: %d %v", status, reply)
	}
	exact := eb.mustGet("/study?on=1")
	if it, ok := eb.current(exact); !ok || !it.Exact {
		t.Fatalf("the exact card is not waiting: %+v", it)
	} else if code, _, _ := teachGet(eb, "/study/teach?item_id="+cardID(it)); code != http.StatusNotFound {
		t.Errorf("an exact card has a lesson: %d", code)
	}
	hasNot(t, exact, "data-teach-open", "Teach me", "data-teach-stage", "data-teach-first")
}

func TestLADDER1_QueuedCardIsTaughtBeforeItIsQuizzed(t *testing.T) {
	w := newWorld(t)
	b, card, page := teachLearner(t, w, "queued@example.com", teachPlain)
	// The Concept is Queued: the lesson is the one primary action and the
	// answer form is in the page, closed.
	has(t, page, "data-teach-first", "New to you. Scry teaches a concept before it quizzes you on it.",
		`class="btn btn-accent teach-open"`, `href="/study?on=1&quiz=1" data-quiz-me>I know this — quiz me</a>`,
		"data-answer-form", "hidden data-quiz-closed")
	// One accent fill is on screen: the form's own Check is closed with it.
	if n := strings.Count(page[:strings.Index(page, "data-answer-form")], "btn-accent"); n != 1 || strings.Count(page, "btn-accent") != 2 {
		t.Errorf("%d accent fills showing on a Queued card, want only Teach me", n)
	}
	// "Quiz me" shows the normal answer field, with Teach me still beside it.
	quiz := b.mustGet("/study?on=1&quiz=1")
	has(t, quiz, "data-answer-form", "data-teach-entry", "data-teach-open")
	hasNot(t, quiz, "data-quiz-closed", "data-teach-first")

	// Once the card has been answered the Concept is Learning, and the
	// field is simply there. A miss is said in one line beside it.
	w.model.script = []ai.Judgment{{Verdict: srs.Missed, Reason: "This says prices rise with rates; they fall."}}
	b.answer(card, "They rise together.")
	us := w.lib("queued@example.com")
	if level, err := us.ConceptLevel(ctx, card.IdeaID); err != nil || level != 1 {
		t.Fatalf("level after a first answer = %d %v, want 1", level, err)
	}
	b.next()
	w.advance(48 * 60 * 60 * 1e9)
	again := b.mustGet("/study?on=1")
	if it, ok := b.current(again); !ok || it.ID != card.ID {
		t.Fatalf("the missed card did not come back: %+v", it)
	}
	has(t, again, "You missed this last time.", "data-teach-entry", "data-answer-form")
	hasNot(t, again, "data-quiz-closed", "data-teach-first", "New to you.")
}

var (
	teachTagRE    = regexp.MustCompile(`(?s)<[^>]*>`)
	teachLabelRE  = regexp.MustCompile(`(?s)<(?:button|a)\b[^>]*>(.*?)</(?:button|a)>`)
	teachPraiseRE = regexp.MustCompile(`(?i)\b(great|well done|nice|excellent|awesome|perfect|good job|amazing|brilliant|fantastic|wonderful|congratulations|keep it up|you got this)\b`)
	teachGradeRE  = regexp.MustCompile(`(?i)^\s*(again|hard|good|easy|knew it|missed it|i knew it|i missed it|[1-4])\s*$`)
)

// teachNoSelfGrading fails when markup offers a self-rating control.
func teachNoSelfGrading(t *testing.T, markup string) {
	t.Helper()
	for _, m := range teachLabelRE.FindAllStringSubmatch(markup, -1) {
		if label := teachTagRE.ReplaceAllString(m[1], ""); teachGradeRE.MatchString(label) {
			t.Errorf("a self-grading control is offered: %q", label)
		}
	}
}

func TestLEARN1_LessonIsOneJudgedQuestionAtATime(t *testing.T) {
	w := newWorld(t)
	b, card, _ := teachLearner(t, w, "lesson@example.com", teachCurated)
	id := cardID(card)
	us := w.lib("lesson@example.com")
	lesson, err := w.app.Teach(ctx, w.user("lesson@example.com"), card.ID)
	if err != nil || len(lesson.Steps) != 3 {
		t.Fatalf("curated lesson: %+v %v", lesson.Steps, err)
	}
	session, _ := us.ActiveSession(ctx)
	sub, _ := us.Subscription(ctx)

	// The first question arrives alone: a probe, before any explanation.
	code, first, head := teachGet(b, "/study/teach?item_id="+id+"&step=0")
	if code != http.StatusOK {
		t.Fatalf("lesson fragment: %d", code)
	}
	if csp := head.Get("Content-Security-Policy"); !strings.Contains(csp, "img-src 'self' data:;") || strings.Contains(csp, "openrouter") {
		t.Errorf("lesson CSP = %q", csp)
	}
	first = htmlText(first)
	has(t, first, lesson.Steps[0].Question, "data-teach-check", "Just tell me", ">Check</button>",
		`data-teach-level="0"`, "<span data-teach-level-words>Queued</span>", "Question 1 of 3", "Close</a>", card.IdeaTitle)
	if n := strings.Count(first, "<i"); n < 5 || strings.Count(first, `class="mastery-bar"`) != 1 {
		t.Errorf("the mastery bar is not five segments")
	}
	hasNot(t, first, lesson.Steps[1].Question, lesson.Steps[2].Question, lesson.Steps[0].Expected, lesson.Steps[1].Expected,
		lesson.Grounding.What, lesson.Grounding.Analogy, "data-teach-after", "<img", "<dialog", "overflow")
	if strings.Count(first, "<textarea") != 1 {
		t.Errorf("a waiting question shows %d fields, want one", strings.Count(first, "<textarea"))
	}

	// An empty answer is not judged.
	calls := w.model.judgeCalls()
	if _, out, _ := teachPost(b, "/study/teach/check", "item_id", id, "step", "0", "answer", "  "); out["ok"] != false || out["error"] != "Write a line first, or choose Just tell me." {
		t.Errorf("empty answer: %v", out)
	}
	// The model judges the answer and says why in one line.
	w.model.script = []ai.Judgment{{Verdict: srs.Close, Reason: "Names the second cook but not why basics allow something new."}}
	_, out, head := teachPost(b, "/study/teach/check", "item_id", id, "step", "0", "answer", "The second cook")
	after := htmlText(teachHTML(t, out))
	has(t, after, "<strong>Almost.</strong>", "Names the second cook but not why basics allow something new.", `data-verdict="close"`,
		"The second cook", "A good answer.", lesson.Steps[0].Expected,
		"What it is.", lesson.Grounding.What, "Why it matters.", lesson.Grounding.Why, "Picture it.", lesson.Grounding.Analogy,
		"Practice only. Your review schedule hasn't changed.", ">Next question</a>", `data-step="1"`, "Try again", "Ask a question")
	hasNot(t, after, lesson.Steps[1].Question, lesson.Steps[2].Question, lesson.Steps[2].Expected, "data-teach-check", "Recall the card")
	if w.model.judgeCalls() != calls+1 {
		t.Errorf("judge calls = %d, want exactly one for the checked answer", w.model.judgeCalls()-calls)
	}
	if !strings.Contains(head.Get("Content-Security-Policy"), "img-src 'self' data:;") {
		t.Errorf("check CSP = %q", head.Get("Content-Security-Policy"))
	}
	// The curated plate is a static file on Scry's own origin, with real alt text.
	plate := regexp.MustCompile(`<img src="(/static/learn-first-principles\.svg\?v=[0-9a-f]+)" alt="([^"]+)" width="960" height="720"`).FindStringSubmatch(after)
	if plate == nil || len(plate[2]) < 40 {
		t.Fatalf("no curated plate with alt text in the lesson: %v", plate)
	}
	if resp, err := b.c.Get(w.srv.URL + plate[1]); err != nil || resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "image/svg+xml" {
		t.Errorf("plate %s: %v %v", plate[1], resp, err)
	}

	// The second question is judged the same way, and the third is the
	// devil's advocate. The last one hands back to the card.
	code, second, _ := teachGet(b, "/study/teach?item_id="+id+"&step=1")
	second = htmlText(second)
	has(t, second, lesson.Steps[1].Question, "Question 2 of 3")
	hasNot(t, second, lesson.Steps[0].Question, lesson.Steps[2].Question, lesson.Steps[1].Expected)
	w.model.script = []ai.Judgment{{Verdict: srs.Right, Reason: "Builds the price from costs and value."}}
	_, out, _ = teachPost(b, "/study/teach/check", "item_id", id, "step", "1", "answer", "Work out cost and value from basics.")
	right := htmlText(teachHTML(t, out))
	has(t, right, "<strong>Correct.</strong>", "Builds the price from costs and value.", "Show the idea again", `data-step="2"`)
	hasNot(t, right, "Try again")
	w.model.script = []ai.Judgment{{Verdict: srs.Missed, Reason: "Agrees with the sceptic instead of answering them."}}
	_, out, _ = teachPost(b, "/study/teach/check", "item_id", id, "step", "2", "answer", "The sceptic is right.")
	last := htmlText(teachHTML(t, out))
	has(t, last, lesson.Steps[2].Question, "<strong>Not yet.</strong>", "Agrees with the sceptic instead of answering them.",
		`href="/study?on=1&quiz=1" data-teach-done data-teach-focus>Recall the card</a>`)
	hasNot(t, last, "Next question")
	// Opened from a review, the same last step goes back to the review.
	_, out, _ = teachPost(b, "/study/teach/check", "item_id", id, "step", "2", "tell", "1", "review", "1")
	has(t, htmlText(teachHTML(t, out)), `href="/study?on=1" data-teach-done data-teach-focus>Back to review</a>`)

	// No praise, no self-rating, no raw ID shown, anywhere in the lesson.
	for _, markup := range []string{first, after, second, right, last} {
		teachNoSelfGrading(t, markup)
		words := teachTagRE.ReplaceAllString(markup, " ")
		if m := teachPraiseRE.FindString(words); m != "" {
			t.Errorf("the lesson praises: %q", m)
		}
		if strings.Contains(words, "#"+id) || strings.Contains(words, "Copy ID") {
			t.Errorf("the lesson shows a raw ID")
		}
	}

	// Practice only: three judged answers left no review, the schedule
	// where it was, and the session still asking the same card.
	if history, err := us.History(ctx, card.ID); err != nil || len(history) != 0 {
		t.Errorf("the lesson recorded reviews: %+v %v", history, err)
	}
	if now, _ := us.Item(ctx, card.ID); now.Sched != card.Sched {
		t.Errorf("the lesson moved the schedule: %+v -> %+v", card.Sched, now.Sched)
	}
	if now, _ := us.ActiveSession(ctx); now == nil || now.ID != session.ID || len(now.Entries) != len(session.Entries) || now.Phase() != store.PhaseAsking || session.Phase() != store.PhaseAsking {
		t.Errorf("the lesson moved the session: %+v -> %+v", session, now)
	}
	if level, _ := us.ConceptLevel(ctx, card.IdeaID); level != 0 {
		t.Errorf("the lesson moved the mastery level to %d", level)
	}
	// It is metered like any judged answer.
	if now, _ := us.Subscription(ctx); now.UsedMicros <= sub.UsedMicros {
		t.Errorf("judged lesson answers were not metered: %d -> %d", sub.UsedMicros, now.UsedMicros)
	}
	// The card can then be recalled, and that is the first review.
	b.answer(card, "Break it down to what must be true and build up.")
	if history, _ := us.History(ctx, card.ID); len(history) != 1 {
		t.Errorf("recall after the lesson recorded %d reviews, want 1", len(history))
	}
}

// htmlText decodes entities so a test can look for the words a person reads.
func htmlText(s string) string {
	return strings.NewReplacer("&#39;", "'", "&#34;", `"`, "&amp;", "&", "&lt;", "<", "&gt;", ">", "&quot;", `"`).Replace(s)
}

func TestLEARN1_JustTellMeSkipsTheJudge(t *testing.T) {
	w := newWorld(t)
	b, card, _ := teachLearner(t, w, "tell@example.com", teachCurated)
	us := w.lib("tell@example.com")
	sub, _ := us.Subscription(ctx)
	calls := w.model.judgeCalls()
	_, out, _ := teachPost(b, "/study/teach/check", "item_id", cardID(card), "step", "0", "tell", "1")
	told := htmlText(teachHTML(t, out))
	has(t, told, "A good answer.", "What it is.", "Why it matters.", "Picture it.", "learn-first-principles.svg", ">Next question</a>")
	hasNot(t, told, "data-verdict", "Correct.", "Almost.", "Not yet.", "Practice only", "Try again", "data-teach-given")
	if w.model.judgeCalls() != calls {
		t.Errorf("Just tell me called the judge %d times", w.model.judgeCalls()-calls)
	}
	if now, _ := us.Subscription(ctx); now.UsedMicros != sub.UsedMicros {
		t.Errorf("Just tell me spent allowance: %d -> %d", sub.UsedMicros, now.UsedMicros)
	}
	// When the judge cannot answer, the page says so and keeps the answer.
	w.model.err = errors.New("provider down")
	if _, out, _ := teachPost(b, "/study/teach/check", "item_id", cardID(card), "step", "0", "answer", "The second cook"); out["ok"] != false ||
		out["error"] != "Couldn't check that just now. Your answer is still here; try again." {
		t.Errorf("judge down: %v", out)
	}
	if history, _ := us.History(ctx, card.ID); len(history) != 0 {
		t.Errorf("a failed check recorded a review")
	}
}

func TestLEARN1_FollowUps(t *testing.T) {
	w := newWorld(t)
	b, card, _ := teachLearner(t, w, "ask@example.com", teachCurated)
	id := cardID(card)
	us := w.lib("ask@example.com")
	lesson, _ := w.app.Teach(ctx, w.user("ask@example.com"), card.ID)
	sub, _ := us.Subscription(ctx)

	// No tutor is configured: the curated quick questions still answer,
	// from reviewed text, with no model call and no charge.
	_, out, _ := teachPost(b, "/study/teach/check", "item_id", id, "step", "0", "tell", "1")
	told := htmlText(teachHTML(t, out))
	has(t, told, `<details class="teach-chat" data-teach-chat>`, "Ask a question", ">Ask why</button>", ">Another example</button>", ">Compare to reasoning by analogy</button>")
	for kind, want := range map[string]string{ai.FollowWhy: lesson.Grounding.WhyMore, ai.FollowExample: lesson.Grounding.Example, ai.FollowCompare: lesson.Grounding.Compare} {
		if _, out, _ := teachPost(b, "/study/teach/ask", "item_id", id, "step", "0", "kind", kind, "thread", "[]"); out["ok"] != true || out["reply"] != want || out["ask"] == "" {
			t.Errorf("curated %s: %v", kind, out)
		}
	}
	if now, _ := us.Subscription(ctx); now.UsedMicros != sub.UsedMicros || w.model.judgeCalls() != 0 {
		t.Errorf("curated follow-ups spent allowance or called a model")
	}
	// A typed question needs a tutor; without one the page says so.
	if _, out, _ := teachPost(b, "/study/teach/ask", "item_id", id, "ask", "Does this apply to cooking?"); out["ok"] != false ||
		out["error"] != "Couldn't answer that just now. Try again in a moment." {
		t.Errorf("no tutor: %v", out)
	}

	// Test mode: the fake tutor's reply is fixed and labelled.
	tutor := &ai.FakeExplainer{}
	w.app.Explainer = tutor
	_, out, _ = teachPost(b, "/study/teach/ask", "item_id", id, "ask", "Does this apply to cooking?", "thread", `[{"ask":"Ask why","reply":"Because."}]`)
	reply, _ := out["reply"].(string)
	if out["ok"] != true || out["ask"] != "Does this apply to cooking?" || !strings.Contains(reply, "You asked “Does this apply to cooking?”") ||
		!strings.HasSuffix(reply, "(Test tutor: a fixed reply, not a model.)") || tutor.Calls() != 1 {
		t.Errorf("test tutor reply: %v (%d calls)", out, tutor.Calls())
	}
	if now, _ := us.Subscription(ctx); now.UsedMicros <= sub.UsedMicros {
		t.Errorf("a tutor follow-up was not metered")
	}
	if _, out, _ := teachPost(b, "/study/teach/ask", "item_id", id, "ask", " "); out["ok"] != false || out["error"] != "Type a question first." {
		t.Errorf("empty question: %v", out)
	}
	// A lesson's thread is bounded.
	var thread []map[string]string
	for i := 0; i < ai.FollowMaxTurns; i++ {
		thread = append(thread, map[string]string{"ask": "Why?", "reply": "Because."})
	}
	raw, _ := json.Marshal(thread)
	if _, out, _ := teachPost(b, "/study/teach/ask", "item_id", id, "ask", "One more?", "thread", string(raw)); out["ok"] != false ||
		out["error"] != "That's the most follow-ups for one lesson. Try the check below." || tutor.Calls() != 1 {
		t.Errorf("thread cap: %v (%d calls)", out, tutor.Calls())
	}
	// Out of allowance: said in words, with the way to carry on.
	s, _ := us.Subscription(ctx)
	s.UsedMicros = s.AllowanceMicros
	if err := us.SaveSubscription(ctx, s); err != nil {
		t.Fatal(err)
	}
	_, out, _ = teachPost(b, "/study/teach/ask", "item_id", id, "ask", "And one more?")
	if msg, _ := out["error"].(string); out["ok"] != false || !strings.Contains(msg, "allowance") || !strings.Contains(msg, "can't answer this yet") || out["href"] == "" || tutor.Calls() != 1 {
		t.Errorf("out of allowance: %v (%d calls)", out, tutor.Calls())
	}
	// The reviewed quick replies still work with nothing left to spend.
	if _, out, _ := teachPost(b, "/study/teach/ask", "item_id", id, "kind", ai.FollowWhy); out["ok"] != true || out["reply"] != lesson.Grounding.WhyMore {
		t.Errorf("curated reply out of allowance: %v", out)
	}
}

func TestLEARN1_TestTutorLessonAndCardFallback(t *testing.T) {
	w := newWorld(t)
	b, card, _ := teachLearner(t, w, "fallback@example.com", teachPlain)
	id := cardID(card)
	// No tutor: the lesson is the card's own answer, one question, no plate.
	_, bare, _ := teachGet(b, "/study/teach?item_id="+id)
	has(t, htmlText(bare), ai.FallbackCheckQuestion, "Question 1 of 1")
	_, out, _ := teachPost(b, "/study/teach/check", "item_id", id, "step", "0", "tell", "1")
	told := htmlText(teachHTML(t, out))
	has(t, told, "The core idea.", "A bond's fixed payments are worth less", "Recall the card")
	hasNot(t, told, "<img", "data-teach-drawing", "data-teach-plate-form", "Picture it.", "data-teach-chat", "What it is.")

	// Test mode's tutor writes fixed, labelled questions: three steps.
	w2 := newWorld(t)
	tutor := &ai.FakeExplainer{}
	w2.app.Explainer = tutor
	b2, card2, _ := teachLearner(t, w2, "fake@example.com", teachPlain)
	_, probe, _ := teachGet(b2, "/study/teach?item_id="+cardID(card2))
	has(t, htmlText(probe), "Before any explanation: what is your best guess at this card's answer? (Test tutor: a fixed question, not a model.)", "Question 1 of 3")
	_, devil, _ := teachGet(b2, "/study/teach?item_id="+cardID(card2)+"&step=2")
	has(t, htmlText(devil), "A sceptic says the opposite of this card's answer would do just as well.", "Question 3 of 3")
	// The lesson is prepared once and reused.
	if tutor.Calls() != 1 {
		t.Errorf("the test tutor wrote the lesson %d times, want once", tutor.Calls())
	}
	_, out, _ = teachPost(b2, "/study/teach/check", "item_id", cardID(card2), "step", "0", "tell", "1")
	fake := htmlText(teachHTML(t, out))
	has(t, fake, "What it is.", "Picture it.", "Test tutor: with a live model, a concrete everyday picture of the idea appears here.", "data-teach-chat")
	// The test image generator draws a placeholder, so no plate is offered.
	w2.app.ImageGenerator = ai.FakeImageGenerator{}
	_, out, _ = teachPost(b2, "/study/teach/check", "item_id", cardID(card2), "step", "0", "tell", "1")
	hasNot(t, teachHTML(t, out), "<img", "data-teach-drawing")
	if _, out, _ := teachPost(b2, "/study/teach/plate", "item_id", cardID(card2)); out["ok"] != false {
		t.Errorf("the placeholder generator drew a plate: %v", out)
	}
}

func TestLEARN1_LivePlateIsDrawnOnceWithinBudgetAndServedFromScry(t *testing.T) {
	w := newWorld(t)
	w.app.Explainer = &ai.FakeExplainer{}
	spy := &visualSpy{inputs: make(chan ai.ImageRequest, 4)}
	w.app.ImageGenerator = spy
	b, card, _ := teachLearner(t, w, "plate@example.com", teachPlain)
	id := cardID(card)
	_, out, _ := teachPost(b, "/study/teach/check", "item_id", id, "step", "0", "tell", "1")
	told := teachHTML(t, out)
	has(t, told, "data-teach-drawing", `action="/study/teach/plate" data-teach-plate-form hidden`, "has-plate")
	hasNot(t, told, "<img")
	if spy.calls.Load() != 0 {
		t.Fatalf("showing the lesson called the image provider")
	}
	_, out, head := teachPost(b, "/study/teach/plate", "item_id", id)
	src, _ := out["url"].(string)
	if out["ok"] != true || !strings.HasPrefix(src, "/api/v1/visual-aids/") || out["alt"] == "" || spy.calls.Load() != 1 {
		t.Fatalf("plate: %v (%d provider calls)", out, spy.calls.Load())
	}
	if req := <-spy.inputs; !strings.Contains(req.Prompt, "No text, letters") {
		t.Errorf("plate prompt = %q", req.Prompt)
	}
	if csp := head.Get("Content-Security-Policy"); !strings.Contains(csp, "img-src 'self' data:;") {
		t.Errorf("plate CSP = %q", csp)
	}
	// Asking again reuses the stored plate: no second provider call.
	if _, again, _ := teachPost(b, "/study/teach/plate", "item_id", id); again["url"] != src || spy.calls.Load() != 1 {
		t.Errorf("repeat plate: %v (%d provider calls)", again, spy.calls.Load())
	}
	_, out, _ = teachPost(b, "/study/teach/check", "item_id", id, "step", "0", "tell", "1")
	has(t, teachHTML(t, out), `<img src="`+src+`"`)
	hasNot(t, teachHTML(t, out), "data-teach-drawing")
	// The image comes from Scry's own origin, for its owner only.
	resp, err := b.c.Get(w.srv.URL + src)
	if err != nil || resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "image/png" ||
		!strings.Contains(resp.Header.Get("Content-Security-Policy"), "img-src 'self' data:;") {
		t.Errorf("plate image: %v %v", resp, err)
	}
	other := w.browser()
	other.signUp("plate-other@example.com")
	if resp, _ := other.c.Get(w.srv.URL + src); resp.StatusCode != http.StatusNotFound {
		t.Errorf("another learner can read the plate: %d", resp.StatusCode)
	}

	// Over the image budget: no plate, and the provider is never called.
	capped := newWorld(t)
	capped.app.Cfg.ImageBudgetCapCents = 3
	capped.app.Explainer = &ai.FakeExplainer{}
	cspy := &visualSpy{inputs: make(chan ai.ImageRequest, 4)}
	capped.app.ImageGenerator = cspy
	cb, ccard, _ := teachLearner(t, capped, "plate-cap@example.com", teachPlain)
	if _, out, _ := teachPost(cb, "/study/teach/plate", "item_id", cardID(ccard)); out["ok"] != false || out["url"] != nil || cspy.calls.Load() != 0 {
		t.Errorf("over budget: %v (%d provider calls)", out, cspy.calls.Load())
	}
	// A curated lesson already has its plate: nothing is generated for it.
	cb2, curated, _ := teachLearner(t, w, "plate-curated@example.com", teachCurated)
	if _, out, _ := teachPost(cb2, "/study/teach/plate", "item_id", cardID(curated)); out["ok"] != false || spy.calls.Load() != 1 {
		t.Errorf("a curated lesson generated a plate: %v", out)
	}
}

func TestLEARN1_AnotherLearnersCardIsNotFound(t *testing.T) {
	w := newWorld(t)
	_, card, _ := teachLearner(t, w, "owner@example.com", teachCurated)
	id := cardID(card)
	b := w.browser()
	b.signUp("stranger@example.com")
	b.mustGet("/settings")
	if code, _, _ := teachGet(b, "/study/teach?item_id="+id); code != http.StatusNotFound {
		t.Errorf("lesson fragment = %d", code)
	}
	for _, path := range []string{"/study/teach/check", "/study/teach/ask", "/study/teach/plate"} {
		if code, out, _ := teachPost(b, path, "item_id", id, "step", "0", "tell", "1", "kind", ai.FollowWhy); code != http.StatusNotFound {
			t.Errorf("%s = %d %v", path, code, out)
		}
	}
	if w.model.judgeCalls() != 0 {
		t.Errorf("a stranger's request reached the judge")
	}
}

func TestLEARN1_ReviewOpensTheSameLessonAndTheDrawerIsGone(t *testing.T) {
	w := newWorld(t)
	b, card, _ := teachLearner(t, w, "review@example.com", teachCurated)
	review := b.answer(card, "Break it down to what must be true and build up.")
	link := regexp.MustCompile(`<a class="studio-launch" data-learn-concept data-teach-open data-teach-review data-teach-card="` + cardID(card) + `" href="(/concepts/\d+[^"]*)">`).FindStringSubmatch(review)
	if link == nil {
		t.Fatalf("the review has no lesson link with a fallback href")
	}
	has(t, review, "data-review", `data-teach-stage`, `/static/teach.js`)
	hasNot(t, review, "concept-tutor", "tutor.js", "tutor-drawer", "<dialog id=\"concept-tutor\"")
	// Without script the link still opens the Concept's own page.
	has(t, b.mustGet(link[1]), "data-tutor-page", card.Prompt)
	// With script it asks for the same lesson, marked as opened from the review.
	code, frag, _ := teachGet(b, "/study/teach?item_id="+cardID(card)+"&review=1")
	if code != http.StatusOK {
		t.Fatalf("review lesson: %d", code)
	}
	has(t, frag, "data-review", `name="review" value="1"`, "data-teach-check")
}

func TestLEARN1_LessonWorksWithoutScript(t *testing.T) {
	w := newWorld(t)
	b, card, _ := teachLearner(t, w, "noscript@example.com", teachCurated)
	id := cardID(card)
	lesson, _ := w.app.Teach(ctx, w.user("noscript@example.com"), card.ID)
	// The "Teach me" link is a real page: the lesson is on stage and the
	// navigation keeps its place (hidden, not removed).
	page := b.mustGet("/study?on=1&teach=" + id)
	has(t, page, " teaching", lesson.Steps[0].Question, `id="teach" data-teach-stage aria-label="Lesson" tabindex="-1">`, `class="wordmark`)
	// "Just tell me" as a plain form post renders the idea on the page.
	_, told := b.post("/study/teach/check", "item_id", id, "step", "0", "tell", "1")
	has(t, told, " teaching", "What it is.", "learn-first-principles.svg", `href="/study/teach?item_id=`+id+`&step=1"`)
	// "Next question" is a link that lands on the next question.
	next := b.mustGet("/study/teach?item_id=" + id + "&step=1")
	has(t, next, " teaching", lesson.Steps[1].Question)
	hasNot(t, next, lesson.Steps[0].Question)
	// A quick question posts and shows its reply in the thread.
	_, asked := b.post("/study/teach/ask", "item_id", id, "step", "0", "kind", ai.FollowWhy, "thread", "[]")
	has(t, asked, lesson.Grounding.WhyMore, `data-teach-chat open`)
}

// diagnosticTopic builds a Topic with n Queued Concepts of two cards each.
func diagnosticTopic(t *testing.T, us *store.UserStore, w *world, title string, n int) (int64, []int64) {
	t.Helper()
	topic, err := us.CreateIdea(ctx, 0, title, "", "", w.now())
	if err != nil {
		t.Fatal(err)
	}
	var concepts []int64
	for i := 1; i <= n; i++ {
		concept, err := us.CreateIdea(ctx, topic, fmt.Sprintf("%s concept %d", title, i), "", "", w.now())
		if err != nil {
			t.Fatal(err)
		}
		concepts = append(concepts, concept)
		for j := 1; j <= 2; j++ {
			if _, err := us.AddItem(ctx, store.NewItem{IdeaID: concept, Prompt: fmt.Sprintf("%s question %d.%d?", title, i, j), Answer: fmt.Sprintf("answer %d.%d", i, j)}, w.now()); err != nil {
				t.Fatal(err)
			}
		}
	}
	return topic, concepts
}

func TestLADDER1_DiagnosticAsksOneCardFromEachQueuedConcept(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("diagnostic@example.com")
	us := w.lib("diagnostic@example.com")
	topic, concepts := diagnosticTopic(t, us, w, "Tides", 6)
	page := b.mustGet(fmt.Sprintf("/study/idea/%d?diagnostic=1", topic))
	sess, err := us.ActiveSession(ctx)
	if err != nil || !sess.Diagnostic() || sess.Scope != topic || len(sess.Entries) != 5 {
		t.Fatalf("diagnostic session: %+v %v", sess, err)
	}
	// One card each, from distinct Queued Concepts, in Library order.
	seen := map[int64]bool{}
	for i, e := range sess.Entries {
		if seen[e.Item.IdeaID] || e.Item.IdeaID != concepts[i] || e.Item.Exact {
			t.Errorf("entry %d is from concept %d, want one card from concept %d", i, e.Item.IdeaID, concepts[i])
		}
		seen[e.Item.IdeaID] = true
	}
	// The line says what this is and how long it runs. A Queued card is
	// asked directly here, with the way to be taught beside the field.
	has(t, page, "Diagnostic · question 1 of 5", "data-answer-form", "I don't know yet — teach me", "data-teach-open")
	hasNot(t, page, "data-quiz-closed", "data-teach-first", "New to you.", "Focused")
	teachNoSelfGrading(t, page)
	// One question at a time: each answer is judged and is a real first review.
	first, _ := b.current(page)
	w.model.script = []ai.Judgment{{Verdict: srs.Right, Reason: "Matches."}}
	if review := b.answer(first, "answer 1.1"); !strings.Contains(review, "data-review") || !strings.Contains(review, "Diagnostic · question 1 of 5") {
		t.Fatalf("the diagnostic answer was not reviewed")
	}
	if history, _ := us.History(ctx, first.ID); len(history) != 1 || history[0].Practice {
		t.Errorf("the diagnostic answer is not a graded review: %+v", history)
	}
	if level, _ := us.ConceptLevel(ctx, concepts[0]); level < 1 {
		t.Errorf("a right diagnostic answer left the Concept Queued")
	}
	second := b.next()
	has(t, second, "Diagnostic · question 2 of 5", "I don't know yet — teach me")
	if it, ok := b.current(second); !ok || it.IdeaID != concepts[1] {
		t.Errorf("question 2 is not from the second Concept")
	}
	// Coming back to Study goes on with the diagnostic.
	has(t, b.mustGet("/study?on=1"), "Diagnostic · question 2 of 5")

	// A Topic with too few Queued Concepts is studied as usual, taught first.
	small, _ := diagnosticTopic(t, us, w, "Knots", 2)
	usual := b.mustGet(fmt.Sprintf("/study/idea/%d?diagnostic=1", small))
	if sess, _ := us.ActiveSession(ctx); sess == nil || sess.Diagnostic() || sess.Scope != small {
		t.Fatalf("a two-Concept Topic started a diagnostic: %+v", sess)
	}
	has(t, usual, "data-teach-first", "hidden data-quiz-closed")
	hasNot(t, usual, "Diagnostic")

	// Another learner's Topic is not found.
	other := w.browser()
	other.signUp("diagnostic-other@example.com")
	if code, _ := other.get(fmt.Sprintf("/study/idea/%d?diagnostic=1", topic)); code != http.StatusNotFound {
		t.Errorf("another learner's diagnostic = %d", code)
	}
}

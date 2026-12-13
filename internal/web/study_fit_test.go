package web_test

import (
	"fmt"
	"net/http"
	"reflect"
	"regexp"
	"testing"
	"time"

	"scry/internal/ai"
	"scry/internal/srs"
	"scry/internal/store"
)

// [FIT-1] A pending review can lead to a different application of the
// same idea. The original grade, history, schedule and queue must survive.
func TestStory_FIT1_QuickCheckPreservesPendingReview(t *testing.T) {
	const email = "fit-review@example.com"
	w, b, token := agentWorld(t, email)
	us := w.lib(email)
	const question = "Why do delayed cue-only judgments of learning predict recall better than immediate ratings?"
	const expected = "The cue must retrieve the answer from long-term memory."
	const reference = "Whether the cue alone can bring back the second word."
	const reply = "Can I recall the other word from just the first?"
	const reason = "You identified the evidence the second word would hide."
	ids := w.addCards(token, "Metacognition", question, expected, "What is prediction?", "An estimate of a future outcome.")
	card := s139Item(t, us, question)
	w.model.script = []ai.Judgment{
		{Verdict: srs.Missed, Reason: "Waiting alone is only part of the test."},
		{Verdict: srs.Right, Reason: reason},
	}
	waiting := b.mustGet("/study")
	has(t, waiting, question)
	hasNot(t, waiting, "Quick check", "What is prediction?", expected, reference)
	review := b.answer(card, "Time passes.")
	before, err := us.ActiveSession(ctx)
	if err != nil || before == nil || before.PendingReviewID == 0 {
		t.Fatalf("no pending review: %+v %v", before, err)
	}
	scheduled, err := us.Item(ctx, card.ID)
	if err != nil {
		t.Fatal(err)
	}
	concept := fmt.Sprintf("/concepts/%d", card.IdeaID)
	params := fmt.Sprintf("card=%d&session=%d&review=%d", card.ID, before.ID, before.PendingReviewID)
	lesson := concept + "?from=study&" + params
	check := concept + "/check?" + params
	resume := fmt.Sprintf("/study?on=1&resume=%d&review=%d", before.ID, before.PendingReviewID)
	has(t, review, lesson)
	has(t, b.mustGet(lesson), "Quick check", check, "Right away", "Five minutes later", "Cover glass")
	asking := b.mustGet(check)
	has(t, asking, "five minutes", "Back to review", resume, `name="answer"`, "data-voice", "Practice · No grade")
	hasNot(t, asking, reference, expected, reply, "What is prediction?")
	m := regexp.MustCompile(`name="check_id" value="([^"]+)"`).FindStringSubmatch(asking)
	if m == nil {
		t.Fatal("missing check ID")
	}
	api := fmt.Sprintf("/api/v1/items/%d/check", card.ID)
	status, ask := w.api("POST", api, token, fmt.Sprintf(`{"review_id":%d}`, before.PendingReviewID))
	if status != 200 || ask["check_id"] != m[1] || ask["result"] != nil {
		t.Fatalf("agent and learner received different checks: %d %v", status, ask)
	}
	has(t, fmt.Sprint(ask["question"]), "five minutes")
	hasNot(t, fmt.Sprint(ask), reference, expected, "Time passes.")
	calls := w.model.judgeCalls()
	status, feedback := b.post(check, "check_id", m[1], "answer", reply)
	if status != 200 {
		t.Fatalf("check returned %d", status)
	}
	has(t, feedback, "Back to review", resume, reply, reason, "Key idea", reference)
	paid, err := us.Subscription(ctx)
	if err != nil {
		t.Fatal(err)
	}
	body := fmt.Sprintf(`{"review_id":%d,"check_id":%q,"answer":%q}`, before.PendingReviewID, m[1], reply)
	status, replay := w.api("POST", api, token, body)
	if status != 200 || replay["check_id"] != ask["check_id"] || replay["question"] != ask["question"] {
		t.Fatalf("agent replay: %d %v", status, replay)
	}
	result := obj(t, replay["result"])
	if result["verdict"] != string(srs.Right) || result["reason"] != reason || result["reference"] != reference {
		t.Fatalf("check feedback: %v", result)
	}
	if status, alias := w.api("POST", fmt.Sprintf("%s/cards/%d/check", agentAPI, card.ID), token, body); status != 200 || !reflect.DeepEqual(replay, alias) {
		t.Fatalf("agent check differs: %d %v", status, alias)
	}
	if after, err := us.Subscription(ctx); err != nil || paid.UsedMicros != after.UsedMicros || w.model.judgeCalls() != calls+1 {
		t.Fatalf("identical submission spent twice: %d to %d, %v", paid.UsedMicros, after.UsedMicros, err)
	}
	if status, _ := w.api("POST", fmt.Sprintf("/api/v1/items/%d/check", ids[1]), token, body); status != 404 {
		t.Fatalf("a different card accepted this review: %d", status)
	}
	has(t, b.mustGet(resume), "data-review", question, "Time passes.")
	if after, err := us.ActiveSession(ctx); err != nil || !reflect.DeepEqual(before, after) {
		t.Fatalf("review or queue changed: %+v %v", after, err)
	}
	if after, err := us.Item(ctx, card.ID); err != nil || after.Sched != scheduled.Sched {
		t.Fatalf("check changed schedule: %+v %v", after.Sched, err)
	}
	if history, err := us.History(ctx, card.ID); err != nil || len(history) != 1 || history[0].Verdict != srs.Missed {
		t.Fatalf("check changed graded history: %+v %v", history, err)
	}
}

// [FIT-1] Reading progress is private and free. At the focused cap a
// learner can work through a foundation without introducing it in Study.
func TestStory_FIT1_ProgressOffersAnAcceptedStepAtTheCap(t *testing.T) {
	const email = "fit-foundation@example.com"
	w, b, token := agentWorld(t, email)
	us := w.lib(email)
	const question = "Why can a wider aperture change the depth of field?"
	const step = "What is an aperture?"
	const key = "The opening that lets light through."
	w.addCards(token, "Camera optics", question, "A wider opening changes the cone of light.")
	parent := s139Item(t, us, question)
	for i := range 7 {
		id, err := us.AddItem(ctx, store.NewItem{IdeaID: parent.IdeaID, Prompt: fmt.Sprintf("Earlier card %d", i), Answer: "Private answer"}, w.now())
		if err != nil {
			t.Fatal(err)
		}
		_, err = us.RecordReview(ctx, store.Review{ItemID: id, At: w.now(), Verdict: srs.Close, Answer: "Private attempt", Reason: "Private judgment"},
			srs.State{Reps: 1, Difficulty: 5, Stability: 2, Last: w.now(), Due: w.now().Add(72 * time.Hour)}, false)
		if err != nil {
			t.Fatal(err)
		}
	}
	accepted, err := us.AcceptBridges(ctx, parent.ID, "fit", []store.BridgeCard{
		{Prompt: step, Answer: key}, {Prompt: "What is focus?", Answer: "The point at which rays meet."},
	}, w.now())
	if err != nil {
		t.Fatal(err)
	}
	if choices, err := w.app.StudyChoices(ctx, w.user(email), parent.IdeaID); err != nil || choices.New || !choices.Paused {
		t.Fatalf("fixture should be at the focused cap: %+v %v", choices, err)
	}
	concept := fmt.Sprintf("/concepts/%d", parent.IdeaID)
	progress := concept + "/progress"
	has(t, b.mustGet(fmt.Sprintf("/library/ideas/%d", parent.IdeaID)), "Check progress", progress)
	page := b.mustGet(progress)
	has(t, page, step, "Answered", "Seen only", "Unseen", "Why this one?", "What counts?", question)
	fit := fmt.Sprintf("/api/v1/ideas/%d/study-fit", parent.IdeaID)
	status, summary := w.api("GET", fit, token, "")
	if status != 200 || num(summary["cards"]) != 10 || num(summary["answered"]) != 7 || num(summary["unseen"]) != 3 || num(summary["held"]) != 1 {
		t.Fatalf("progress: %d %v", status, summary)
	}
	if status, alias := w.api("GET", fmt.Sprintf("%s/decks/%d/study-fit", agentAPI, parent.IdeaID), token, ""); status != 200 || !reflect.DeepEqual(summary, alias) {
		t.Fatalf("agent progress differs: %d %v", status, alias)
	}
	first := accepted.Bridges[0]
	next := obj(t, summary["next"])
	if next["kind"] != "bridge" || num(next["card_id"]) != first || num(next["parent_id"]) != parent.ID || num(next["remaining"]) != 2 {
		t.Fatalf("wrong step: %v", next)
	}
	hasNot(t, page+fmt.Sprint(summary), key, parent.Answer, "Private answer", "Private attempt", "Private judgment")
	if w.model.judgeCalls() != 0 {
		t.Fatal("reading progress asked the judge")
	}
	lesson := fmt.Sprintf("%s?from=progress&card=%d", concept, first)
	has(t, page, lesson)
	check := fmt.Sprintf("%s/check?card=%d&session=0&review=0", concept, first)
	has(t, b.mustGet(lesson), "Back to progress", progress, "Quick check", check)
	asking := b.mustGet(check)
	has(t, asking, "Back to progress", progress, step)
	hasNot(t, asking, key)
	api := fmt.Sprintf("/api/v1/items/%d/check", first)
	status, ask := w.api("POST", api, token, "{}")
	id, _ := ask["check_id"].(string)
	if status != 200 || id == "" || ask["question"] != step || ask["result"] != nil {
		t.Fatalf("check at the cap: %d %v", status, ask)
	}
	hasNot(t, fmt.Sprint(ask), key)
	w.model.script = []ai.Judgment{{Verdict: srs.Right, Reason: "You described what admits light."}}
	status, out := w.api("POST", api, token, fmt.Sprintf(`{"check_id":%q,"answer":"The opening for light."}`, id))
	if status != 200 || obj(t, out["result"])["reference"] != key {
		t.Fatalf("check at cap: %d %v", status, out)
	}
	if status, after := w.api("GET", fit, token, ""); status != 200 || !reflect.DeepEqual(after, summary) {
		t.Fatalf("check changed progress or hold: %+v", after)
	}
	if run, err := us.LearnRun(ctx, first); err != nil || len(run.Body) != 0 || run.Level != 0 {
		t.Fatalf("check started a Learn run: %+v %v", run, err)
	}
	if s, err := us.ActiveSession(ctx); err != nil || s != nil {
		t.Fatalf("check started Study: %+v %v", s, err)
	}
	if shown, err := us.PresentedPending(ctx); err != nil || len(shown) != 0 {
		t.Fatalf("check spent introductions: %+v %v", shown, err)
	}
}

func TestStory_FIT1_ForeignBlankAndStaleChecksNeverReachTheJudge(t *testing.T) {
	const email = "fit-owner@example.com"
	w, _, token := agentWorld(t, email)
	other, foreign := s139Learner(t, w, "fit-other@example.com")
	us := w.lib(email)
	const prompt = "What does an altimeter measure?"
	w.addCards(token, "Instruments", prompt, "Altitude.")
	card := s139Item(t, us, prompt)
	concept := fmt.Sprintf("/concepts/%d", card.IdeaID)
	for _, path := range []string{concept + "/progress", fmt.Sprintf("%s/check?card=%d", concept, card.ID)} {
		if status, _ := other.get(path); status != http.StatusNotFound {
			t.Errorf("foreign page %s returned %d", path, status)
		}
	}
	fit := fmt.Sprintf("/api/v1/ideas/%d/study-fit", card.IdeaID)
	if status, _ := w.api("GET", fit, foreign, ""); status != http.StatusNotFound {
		t.Fatalf("foreign progress: %d", status)
	}
	api := fmt.Sprintf("/api/v1/items/%d/check", card.ID)
	if status, _ := w.api("POST", api, foreign, "{}"); status != http.StatusNotFound {
		t.Fatalf("foreign check: %d", status)
	}
	status, ask := w.api("POST", api, token, "{}")
	id, _ := ask["check_id"].(string)
	if status != 200 || id == "" {
		t.Fatalf("opening check: %d %v", status, ask)
	}
	submit := func(token, answer string, want int) {
		t.Helper()
		status, data := w.api("POST", api, token, fmt.Sprintf(`{"check_id":%q,"answer":%q}`, id, answer))
		if status != want {
			t.Errorf("rejected submission: %d %v, want %d", status, data, want)
		}
		hasNot(t, fmt.Sprint(data), card.Answer, "New reference")
	}
	submit(foreign, "Distance", http.StatusNotFound)
	submit(token, "  ", http.StatusUnprocessableEntity)
	if _, err := us.EditItemIdea(ctx, card.ID, "What does this gauge measure?", "New reference", card.IdeaTitle, w.now()); err != nil {
		t.Fatal(err)
	}
	submit(token, "Height", http.StatusConflict)
	if w.model.judgeCalls() != 0 {
		t.Fatal("a rejected submission was judged")
	}
}

func TestStory_FIT1_HeldReviewTeachesItsOwnStep(t *testing.T) {
	w := newWorld(t)
	const email = "fit-held@example.com"
	b, card := seedEricsson(t, w, email)
	u := w.lib(email)
	w.model.script = []ai.Judgment{{Verdict: srs.Missed, Reason: "Explain what feedback changes."}, {Verdict: srs.Right, Reason: "That describes the adjustment."}}
	b.mustGet("/study")
	b.answer(card, "I would keep practising.")
	s, err := u.ActiveSession(ctx)
	if err != nil || s == nil || s.PendingReviewID == 0 {
		t.Fatalf("pending review: %v %v", s, err)
	}
	steps, err := u.AcceptBridges(ctx, card.ID, "held-review", []store.BridgeCard{{Prompt: "What can a coach point out?", Answer: "A change to your technique."}}, w.now())
	if err != nil {
		t.Fatal(err)
	}
	page := fmt.Sprintf("/concepts/%d", card.IdeaID)
	parent := fmt.Sprintf("%s?from=study&card=%d&session=%d&review=%d", page, card.ID, s.ID, s.PendingReviewID)
	link := fmt.Sprintf("%s?from=study&card=%d&session=%d&return_review=%d", page, steps.Bridges[0], s.ID, s.PendingReviewID)
	resume := fmt.Sprintf("/study?on=1&resume=%d&review=%d", s.ID, s.PendingReviewID)
	has(t, b.mustGet(parent), link, "What can a coach point out?")
	check := fmt.Sprintf("%s/check?card=%d&session=%d&review=0&return_review=%d", page, steps.Bridges[0], s.ID, s.PendingReviewID)
	lesson := b.mustGet(link)
	has(t, lesson, check, resume, "A change to your technique.")
	hasNot(t, lesson, ericssonAnswer, "I would keep practising.")
	asking := b.mustGet(check)
	has(t, asking, resume, "What can a coach point out?")
	hasNot(t, asking, "A change to your technique.")
	m := regexp.MustCompile(`name="check_id" value="([^"]+)"`).FindStringSubmatch(asking)
	if m == nil {
		t.Fatal("missing check ID")
	}
	status, result := b.post(check, "check_id", m[1], "answer", "A change in technique.")
	if status != 200 {
		t.Fatalf("check status %d", status)
	}
	has(t, result, resume, link)
	if st, err := u.BridgeState(ctx, card.ID); err != nil || st.HeldBy != 1 {
		t.Fatalf("check cleared hold: %+v %v", st, err)
	}
	has(t, b.mustGet(resume), "data-review", "I would keep practising.")
}

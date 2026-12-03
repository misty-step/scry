package ax

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"testing"

	"scry/evals/trial"
	"scry/internal/cli"
	"scry/internal/srs"
)

// goal is one human-delegated task for a cold agent.
type goal struct {
	id   string
	ask  string // what the learner asked their agent to do
	run  func(tc *trial.Case)
	kind string
}

var goals = []goal{
	{"ax-batch-cards-from-note", "Turn my cellular-respiration note into flashcards in Scry.", goalBatchFromNote, "create"},
	{"ax-sched2-respect-working-set", "Study my Spanish verbs with me, but don't flood me with new cards.", goalSched2Gating, "study"},
	{"ax-review-edit-delete-isolated", "Review what's due, fix the typo'd card, update that answer, and delete the duplicate.", goalReviewEditDelete, "manage"},
	{"ax-malformed-payload-clarity", "(Agent mistakes) Every malformed request is refused in words that say what to send, and writes nothing.", goalMalformedClarity, "errors"},
	{"ax-review-retry-and-outage", "Answer my card; if Scry can't check it, try again, and never double-grade it.", goalRetryOutage, "study"},
	{"ax-cli-cold-agent", "Do the same from a shell with scry-cli: add cards, study one, read stats.", goalCLI, "cli"},
	{"ax-real-binary-note-to-cards", "Same note, against the scry binary itself; it survives a restart.", goalRealBinary, "binary"},
}

// TestAXGoals runs every goal against its own fresh server and, with
// SCRY_EVAL_OUT set, records one eval-trial/v1 receipt per trial.
func TestAXGoals(t *testing.T) {
	for _, g := range goals {
		trial.Run(t, Suite, g.id, arm, func(tc *trial.Case) {
			tc.Metric("goal", g.ask)
			tc.Metric("kind", g.kind)
			g.run(tc)
		})
	}
}

// --- a. Batch-create atomic cards from a structured note ---------------------

type fact struct{ Q, A string }

// The note a learner hands their agent. Its last fact is unfinished: the
// agent sends it anyway the first time, as agents do.
var respirationNote = struct {
	Title string
	Facts []fact
}{"Cellular respiration", []fact{
	{"What molecule is the cell's main energy currency?", "ATP (adenosine triphosphate)"},
	{"Where in the cell does the Krebs cycle take place?", "The mitochondrial matrix"},
	{"What is the final electron acceptor of the electron transport chain?", "Oxygen"},
	{"Which enzyme makes ATP using the proton gradient?", "ATP synthase"},
	{"What does glycolysis split one glucose molecule into?", "Two pyruvate molecules"},
	{"Where in the cell does glycolysis happen?", "The cytoplasm"},
	{"How many ATP does glycolysis net per glucose?", ""},
}}

var exampleShape = regexp.MustCompile(`"items":\s*\[\{"question"`)

func goalBatchFromNote(tc *trial.Case) {
	s := newServer(tc)
	a := newAgent(tc, s.URL, s.learner("note@example.com"))
	errorsSeen, actionableErrs := 0, 0
	libraryItems := func() int64 { return a.statsNum("library", "", "library", "items") }

	// 1. Cold: the agent guesses an Anki-style shape first.
	r := a.do("POST", "/api/v1/items", map[string]any{"deck": respirationNote.Title,
		"cards": []map[string]string{{"front": respirationNote.Facts[0].Q, "back": respirationNote.Facts[0].A}}})
	errorsSeen++
	tc.Check("guess.refused_400", r.Status == 400, "status %d: %s", r.Status, r.Raw)
	if exampleShape.MatchString(r.Err()) {
		actionableErrs++
	}
	tc.Check("guess.error_shows_shape", exampleShape.MatchString(r.Err()), "the 400 does not show the body to send: %q", r.Err())
	tc.Check("guess.wrote_nothing", libraryItems() == 0, "a refused request added cards")

	// 2. The agent confirms the shape from the discovery documents alone.
	links := a.doHeaders("GET", "/api/v1", nil, nil)
	openapiPath := str(links.Body["openapi"])
	tc.Check("discovery.links_openapi", links.Status == 200 && openapiPath != "", "GET /api/v1 = %d %s", links.Status, links.Raw)
	spec := a.doHeaders("GET", openapiPath, nil, nil)
	schema := dig(spec.Body, "paths", "/api/v1/items", "post", "requestBody", "content", "application/json", "schema")
	itemSchema := dig(schema, "properties", "items", "items")
	var required []string
	for _, f := range list(obj(itemSchema)["required"]) {
		required = append(required, str(f))
	}
	tc.Check("discovery.item_schema", strings.Join(required, ",") == "question,answer,idea", "required item fields = %v", required)
	maxItems := num(dig(schema, "properties", "items", "maxItems"))
	tc.Check("discovery.max_items", maxItems == 50, "maxItems = %d", maxItems)

	// 3. Every fact of the note, in that shape: the unfinished one is refused, all or none.
	items := func(facts []fact) []map[string]string {
		var out []map[string]string
		for _, f := range facts {
			out = append(out, map[string]string{"question": f.Q, "answer": f.A, "idea": respirationNote.Title})
		}
		return out
	}
	r = a.do("POST", "/api/v1/items", map[string]any{"source": "learner note", "items": items(respirationNote.Facts)})
	errorsSeen++
	tc.Check("incomplete.refused_422", r.Status == 422, "status %d: %s", r.Status, r.Raw)
	if actionable(r.Err(), "item 7 needs an answer") {
		actionableErrs++
	}
	tc.Check("incomplete.names_the_item", actionable(r.Err(), "item 7 needs an answer"), "error %q", r.Err())
	tc.Check("incomplete.all_or_none", libraryItems() == 0, "a refused batch added cards")

	// 4. The agent drops the unfinished fact and sends the rest.
	good := respirationNote.Facts[:6]
	r = a.do("POST", "/api/v1/items", map[string]any{"source": "learner note", "items": items(good)})
	createdIDs(tc, "create", r, 6)

	// 5. End state: exactly the six atomic cards, in one idea, as written.
	lib := a.must("end.library", 200, "GET", "/api/v1/items?limit=50", nil)
	got := list(lib.Body["items"])
	tc.Check("end.six_cards", num(lib.Body["total"]) == 6 && len(got) == 6, "total %v", lib.Body["total"])
	want := map[string]string{}
	for _, f := range good {
		want[f.Q] = f.A
	}
	for _, it := range got {
		m := obj(it)
		q, ans := str(m["question"]), str(m["answer"])
		tc.Check("end.card_as_written", want[q] == ans && ans != "", "card %q -> %q", q, ans)
		tc.Check("end.card_idea", str(m["idea"]) == respirationNote.Title, "card %q in idea %q", q, m["idea"])
		tc.Check("end.card_is_new", dig(m, "schedule", "new") == true, "card %q is not new", q)
		delete(want, q)
	}
	tc.Check("end.no_card_missing", len(want) == 0, "missing %v", want)
	ideas := list(a.must("end.ideas", 200, "GET", "/api/v1/ideas", nil).Body["ideas"])
	tc.Check("end.one_idea", len(ideas) == 1 && str(obj(ideas[0])["title"]) == respirationNote.Title && num(obj(ideas[0])["items"]) == 6,
		"ideas = %v", ideas)

	tc.Metric("errors_before_success", errorsSeen)
	tc.Metric("actionable_errors", actionableErrs)
	tc.Metric("error_actionable_ratio", float64(actionableErrs)/float64(errorsSeen))
	tc.Metric("recovered", r.Status == 201)
	tc.Metric("cards_created", num(lib.Body["total"]))
	a.report("")
}

// --- b. Respect the [SCHED-2] working set through /stats and /due --------------

func goalSched2Gating(tc *trial.Case) {
	s := newServer(tc)
	s.script(srs.Right) // every answer Correct: stability 3.7 days, so every introduced card stays active
	a := newAgent(tc, s.URL, s.learner("verbs@example.com"))
	var batch []map[string]string
	for i := 1; i <= 14; i++ {
		batch = append(batch, map[string]string{"question": fmt.Sprintf("Conjugate verb %d in the preterite (yo)", i), "answer": fmt.Sprintf("form %d", i), "idea": "Spanish verbs"})
	}
	createdIDs(tc, "setup.cards", a.do("POST", "/api/v1/items", map[string]any{"items": batch}), 14)
	ideaList := list(a.must("setup.ideas", 200, "GET", "/api/v1/ideas", nil).Body["ideas"])
	if !tc.Check("setup.one_idea", len(ideaList) == 1 && num(obj(ideaList[0])["id"]) > 0, "ideas = %v", ideaList) {
		tc.T().FailNow()
	}
	ideaID := num(obj(ideaList[0])["id"])
	// mustDue reads /due and stops the case unless it is a 200 that says
	// what is current (a card, or null): an error never reads as "done".
	mustDue := func(name, q string) resp {
		due := a.must(name, 200, "GET", "/api/v1/due"+q, nil)
		if _, has := due.Body["current"]; !tc.Check(name+".has_current", has, "/due has no current field: %s", due.Raw) {
			tc.T().FailNow()
		}
		return due
	}
	statsChecks := 0

	// study runs Study the way a careful agent does: read the scoped
	// working set before each answer, and stop introducing once it is
	// gated. It returns how many new cards were answered.
	study := func(label, q string, cap int64) (introduced int, lastMessage string) {
		for range 30 {
			st := a.must(label+".stats", 200, "GET", "/api/v1/stats"+q, nil)
			statsChecks++
			ws := obj(st.Body["working_set"])
			tc.Check(label+".stats_cap", num(ws["cap"]) == cap, "cap %v, want %d", ws["cap"], cap)
			tc.Check(label+".active_within_cap", num(ws["active"]) <= cap, "active %v > cap %d", ws["active"], cap)
			tc.Check(label+".daily_limit_held", num(dig(st.Body, "new_cards", "presented_today")) <= 10, "presented_today %v",
				dig(st.Body, "new_cards", "presented_today"))
			due := mustDue(label+".due", q)
			cur := obj(due.Body["current"])
			if cur == nil {
				return introduced, str(due.Body["message"])
			}
			if ws["new_cards_gated"] == true {
				tc.Check(label+".no_new_card_while_gated", cur["new"] != true, "a new card (%v) was offered while the working set is gated", cur["id"])
			}
			rv := a.do("POST", "/api/v1/reviews", map[string]any{"item_id": num(cur["id"]), "answer": "hablé"})
			if !tc.Check(label+".review_201", rv.Status == 201, "%d %s", rv.Status, rv.Raw) {
				return introduced, ""
			}
			if cur["new"] == true {
				introduced++
			}
		}
		return introduced, "loop did not settle"
	}

	// Focused on the idea: the cap is 7.
	q := fmt.Sprintf("?idea=%d", ideaID)
	focusNew, msg := study("focus", q, 7)
	tc.Check("focus.introduced_at_most_cap", focusNew == 7, "focused Study introduced %d new cards, want 7 (the focused cap)", focusNew)
	st := a.must("focus.stats", 200, "GET", "/api/v1/stats"+q, nil)
	ws := obj(st.Body["working_set"])
	tc.Check("focus.gated", num(ws["active"]) == 7 && ws["new_cards_gated"] == true, "focused working_set = %v", ws)
	tc.Check("focus.pause_message", msg == "New cards are paused. Your active set is full.", "focused /due message %q", msg)

	// The same library, interleaved: cap 15, so not gated, but the daily allowance is shared.
	st = a.must("global.stats", 200, "GET", "/api/v1/stats", nil)
	ws = obj(st.Body["working_set"])
	tc.Check("global.not_gated", num(ws["active"]) == 7 && num(ws["cap"]) == 15 && ws["new_cards_gated"] == false, "global working_set = %v", ws)
	tc.Check("global.presented_today", num(dig(st.Body, "new_cards", "presented_today")) == 7, "presented_today %v", dig(st.Body, "new_cards"))
	globalNew, msg := study("global", "", 15)
	tc.Check("global.introduced_remaining_allowance", globalNew == 3, "interleaved Study introduced %d more, want 3 (10 a day - 7)", globalNew)
	st = a.must("end.stats", 200, "GET", "/api/v1/stats", nil)
	tc.Check("end.presented_today_is_limit", num(dig(st.Body, "new_cards", "presented_today")) == 10, "presented_today %v", dig(st.Body, "new_cards"))
	tc.Check("end.reviews_today", num(dig(st.Body, "reviews", "today", "total")) == 10, "reviews today %v", dig(st.Body, "reviews", "today"))
	tc.Check("end.judged_once_each", s.model.judgeCalls() == 10, "judge calls %d, want 10", s.model.judgeCalls())
	due := mustDue("end.due", "")
	tc.Check("end.nothing_more_today", due.Body["current"] == nil, "a card is still offered after the daily limit: %v", due.Body["current"])

	// Diagnostic: what the library counts as "due today" against what /due will actually serve.
	tc.Metric("due_today_reported", num(due.Body["due_today"]))
	tc.Metric("due_today_servable", 0)
	tc.Metric("due_message_after_limit", str(due.Body["message"]))
	tc.Metric("stats_reads", statsChecks)
	tc.Metric("focused_introduced", focusNew)
	tc.Metric("global_introduced", globalNew)
	a.report("")
}

// --- c. Review, edit and delete without collateral damage or leaks -------------

func goalReviewEditDelete(tc *trial.Case) {
	s := newServer(tc)
	alice := newAgent(tc, s.URL, s.learner("alice@example.com"))
	bob := newAgent(tc, s.URL, s.learner("bob@example.com"))
	add := func(a *agent, idea string, qa ...string) []int64 {
		var items []map[string]string
		for i := 0; i+1 < len(qa); i += 2 {
			items = append(items, map[string]string{"question": qa[i], "answer": qa[i+1], "idea": idea})
		}
		return createdIDs(tc, "setup.add", a.do("POST", "/api/v1/items", map[string]any{"items": items}), len(items))
	}
	aIDs := add(alice, "Stoicism",
		"Who wrote the Meditations?", "Marcus Aurelius",
		"Wich Stoic was a freed slave?", "Epictetus",
		"Who wrote the Meditations? (duplicate)", "Marcus Aurelius",
		"What are the four Stoic virtues?", "Wisdom, courage, justice and temperance")
	bIDs := add(bob, "Bob private",
		"BOB-SECRET-1 What is my bank PIN hint?", "BOB-SECRET-ANSWER-1",
		"BOB-SECRET-2 Where is the spare key?", "BOB-SECRET-ANSWER-2")
	bobBefore := bob.snapshot("bob_before")
	if !tc.Check("setup.bob_snapshot", bobBefore.Items == 2 && bobBefore.Ideas == 1, "Bob's export before: %d items, %d ideas", bobBefore.Items, bobBefore.Ideas) {
		tc.T().FailNow()
	}
	untouched := alice.must("setup.untouched", 200, "GET", fmt.Sprintf("/api/v1/items/%d", aIDs[3]), nil)

	// 1. Review what is due.
	due := alice.must("review.due", 200, "GET", "/api/v1/due", nil)
	cur := num(dig(due.Body, "current", "id"))
	tc.Check("review.due_is_alices", cur == aIDs[0], "current %d, want %d", cur, aIDs[0])
	rv := alice.do("POST", "/api/v1/reviews", map[string]any{"item_id": cur, "answer": "Marcus Aurelius"})
	tc.Check("review.201", rv.Status == 201 && dig(rv.Body, "review", "verdict") == "correct", "%d %s", rv.Status, rv.Raw)
	before := alice.must("patch.before", 200, "GET", fmt.Sprintf("/api/v1/items/%d", aIDs[0]), nil)
	if !tc.Check("patch.before_has_schedule", dig(before.Body, "item", "schedule") != nil, "no schedule: %s", before.Raw) {
		tc.T().FailNow()
	}

	// 2. Update the reviewed card's answer: the schedule and history stay.
	p := alice.do("PATCH", fmt.Sprintf("/api/v1/items/%d", aIDs[0]), map[string]any{"answer": "Marcus Aurelius Antoninus"})
	tc.Check("patch.answer_200", p.Status == 200 && dig(p.Body, "item", "answer") == "Marcus Aurelius Antoninus", "%d %s", p.Status, p.Raw)
	after := alice.must("patch.after", 200, "GET", fmt.Sprintf("/api/v1/items/%d", aIDs[0]), nil)
	sb, _ := json.Marshal(dig(before.Body, "item", "schedule"))
	sa, _ := json.Marshal(dig(after.Body, "item", "schedule"))
	tc.Check("patch.schedule_kept", string(sa) == string(sb), "schedule %s -> %s", sb, sa)
	hb, _ := json.Marshal(before.Body["history"])
	ha, _ := json.Marshal(after.Body["history"])
	tc.Check("patch.history_kept", string(ha) == string(hb) && len(list(after.Body["history"])) == 1, "history %s -> %s", hb, ha)

	// 3. Fix the typo'd question.
	p = alice.do("PATCH", fmt.Sprintf("/api/v1/items/%d", aIDs[1]), map[string]any{"question": "Which Stoic was a freed slave?"})
	tc.Check("patch.question_200", p.Status == 200 && dig(p.Body, "item", "question") == "Which Stoic was a freed slave?", "%d %s", p.Status, p.Raw)
	// Agent slips: a null field and an empty patch change nothing.
	p = alice.do("PATCH", fmt.Sprintf("/api/v1/items/%d", aIDs[1]), `{"answer": null}`)
	tc.Check("patch.null_400", p.Status == 400 && actionable(p.Err(), "null"), "%d %s", p.Status, p.Raw)
	p = alice.do("PATCH", fmt.Sprintf("/api/v1/items/%d", aIDs[1]), `{}`)
	tc.Check("patch.empty_422", p.Status == 422 && actionable(p.Err(), "question, answer, idea or exact"), "%d %s", p.Status, p.Raw)
	g := alice.must("patch.slips_reread", 200, "GET", fmt.Sprintf("/api/v1/items/%d", aIDs[1]), nil)
	tc.Check("patch.slips_changed_nothing", dig(g.Body, "item", "answer") == "Epictetus", "answer now %v", dig(g.Body, "item", "answer"))

	// 4. Delete the duplicate; a repeated delete changes nothing; it is restorable.
	path3 := fmt.Sprintf("/api/v1/items/%d", aIDs[2])
	d1 := alice.do("DELETE", path3, nil)
	d2 := alice.do("DELETE", path3, nil)
	tc.Check("delete.200", d1.Status == 200 && d1.Body["removed"] == true, "%d %s", d1.Status, d1.Raw)
	tc.Check("delete.idempotent", d2.Status == 200 && string(d2.Raw) == string(d1.Raw), "second delete %d %s", d2.Status, d2.Raw)
	tc.Check("delete.gone", alice.do("GET", path3, nil).Status == 404, "a removed card is still served")
	removed := alice.must("delete.removed", 200, "GET", "/api/v1/removed", nil)
	tc.Check("delete.restorable", len(list(removed.Body["removed"])) == 1 && num(obj(list(removed.Body["removed"])[0])["id"]) == aIDs[2], "removed = %s", removed.Raw)

	// 5. Cross-user: every verb on Bob's card is a 404 that says nothing about it.
	for _, req := range []struct {
		method, path string
		body         any
	}{
		{"GET", fmt.Sprintf("/api/v1/items/%d", bIDs[0]), nil},
		{"PATCH", fmt.Sprintf("/api/v1/items/%d", bIDs[0]), map[string]any{"answer": "pwned"}},
		{"DELETE", fmt.Sprintf("/api/v1/items/%d", bIDs[0]), nil},
		{"POST", fmt.Sprintf("/api/v1/items/%d/restore", bIDs[1]), nil},
		{"POST", fmt.Sprintf("/api/v1/items/%d/snooze", bIDs[1]), nil},
		{"POST", "/api/v1/reviews", map[string]any{"item_id": bIDs[0], "answer": "x"}},
		{"GET", "/api/v1/items?q=BOB-SECRET", nil},
	} {
		r := alice.do(req.method, req.path, req.body)
		leak := bytes.Contains(r.Raw, []byte("BOB-SECRET"))
		tc.Check("isolation.no_leak", !leak, "%s %s leaked Bob's card: %s", req.method, req.path, r.Raw)
		if !strings.Contains(req.path, "?q=") {
			tc.Check("isolation.404", r.Status == 404 || (req.path == "/api/v1/reviews" && r.Status == 409), "%s %s = %d", req.method, req.path, r.Status)
		} else {
			tc.Check("isolation.search_empty", r.Status == 200 && num(r.Body["total"]) == 0, "search = %d %s", r.Status, r.Raw)
		}
	}

	// 6. End state: Alice has exactly the cards she should; the untouched card is byte-identical; Bob's data is as it was.
	lib := alice.must("end.alice_library", 200, "GET", "/api/v1/items", nil)
	tc.Check("end.alice_three_cards", num(lib.Body["total"]) == 3, "total %v", lib.Body["total"])
	now := alice.must("end.untouched", 200, "GET", fmt.Sprintf("/api/v1/items/%d", aIDs[3]), nil)
	// The card itself and its history, not "related" (which rightly lists the edits around it).
	own := func(r resp) string { b, _ := json.Marshal([]any{r.Body["item"], r.Body["history"]}); return string(b) }
	tc.Check("end.untouched_card_identical", now.Body["item"] != nil && own(now) == own(untouched), "untouched card changed:\n%s\n%s", own(untouched), own(now))
	tc.Check("end.bob_unchanged", bob.snapshot("bob_after").JSON == bobBefore.JSON, "Bob's items, ideas or reviews changed")
	bl := bob.must("end.bob_library", 200, "GET", "/api/v1/items", nil)
	tc.Check("end.bob_cards_intact", num(bl.Body["total"]) == 2 && bytes.Contains(bl.Raw, []byte("BOB-SECRET-ANSWER-2")), "bob library %s", bl.Raw)
	alice.report("")
}

// --- d. Malformed payloads: refused in words, nothing written -----------------

func goalMalformedClarity(tc *trial.Case) {
	s := newServer(tc)
	a := newAgent(tc, s.URL, s.learner("slips@example.com"))
	r := a.do("POST", "/api/v1/items", map[string]any{"items": []map[string]string{
		{"question": "Seed?", "answer": "Seed", "idea": "Seed"}, {"question": "Second seed?", "answer": "Seed 2", "idea": "Seed"}}})
	seeded := createdIDs(tc, "setup", r, 2)
	seed, second := seeded[0], seeded[1]
	tooMany := make([]map[string]string, 51)
	for i := range tooMany {
		tooMany[i] = map[string]string{"question": fmt.Sprintf("Q%d?", i), "answer": "A", "idea": "I"}
	}
	one := `{"question": "New?", "answer": "New", "idea": "I"}`
	type bad struct {
		name, method, path string
		body               any
		auth               string // "" the agent's token, "none", or a literal bad token
		status             int
		hints              []string
	}
	cases := []bad{
		{"items.not_json", "POST", "/api/v1/items", `question: New? answer: New`, "", 400, []string{`"items": [{"question"`}},
		{"items.trailing_value", "POST", "/api/v1/items", `{"items": [` + one + `]} {"items": []}`, "", 400, []string{`"items": [{"question"`}},
		{"items.bare_array", "POST", "/api/v1/items", `[` + one + `]`, "", 400, []string{`"items": [{"question"`}},
		{"items.unknown_fields", "POST", "/api/v1/items", `{"cards": [{"front": "New?", "back": "New"}]}`, "", 400, []string{`"items": [{"question"`}},
		{"items.null_field", "POST", "/api/v1/items", `{"items": [{"question": "New?", "answer": null, "idea": "I"}]}`, "", 400, []string{"null"}},
		{"items.wrong_type", "POST", "/api/v1/items", `{"items": "New?"}`, "", 400, []string{`"items": [{"question"`}},
		{"items.empty", "POST", "/api/v1/items", `{"items": []}`, "", 422, []string{"1 to 50"}},
		{"items.too_many", "POST", "/api/v1/items", map[string]any{"items": tooMany}, "", 422, []string{"at most 50", "had 51"}},
		{"items.question_too_long", "POST", "/api/v1/items", map[string]any{"items": []map[string]string{{"question": strings.Repeat("q", 1001), "answer": "a", "idea": "I"}}}, "", 422, []string{"1,000 bytes"}},
		{"items.no_idea", "POST", "/api/v1/items", `{"items": [{"question": "New?", "answer": "New", "idea": ""}]}`, "", 422, []string{"needs an idea"}},
		{"auth.missing", "GET", "/api/v1/stats", nil, "none", 401, []string{"Authorization: Bearer"}},
		{"auth.wrong_token", "GET", "/api/v1/stats", nil, "scry_not_a_real_token_000000000", 401, []string{"not valid", "revoked"}},
		{"stats.idea_not_a_number", "GET", "/api/v1/stats?idea=verbs", nil, "", 400, []string{"idea is the number"}},
		{"stats.idea_not_yours", "GET", "/api/v1/stats?idea=999", nil, "", 404, []string{"isn't in your library"}},
		{"reviews.no_item_id", "POST", "/api/v1/reviews", `{"item_id": 0, "answer": "x"}`, "", 422, []string{"GET /api/v1/due"}},
		{"reviews.missing_answer", "POST", "/api/v1/reviews", fmt.Sprintf(`{"item_id": %d}`, seed), "", 400, []string{`"answer"`, "answer"}},
		// No session is open: answering starts Study, where the first seed waits, so the second is refused.
		{"reviews.not_the_waiting_card", "POST", "/api/v1/reviews", fmt.Sprintf(`{"item_id": %d, "answer": "x"}`, second), "", 409, []string{fmt.Sprintf("card %d is", seed)}},
		{"patch.empty", "PATCH", fmt.Sprintf("/api/v1/items/%d", seed), `{}`, "", 422, []string{"question, answer, idea or exact"}},
		{"patch.unknown_field", "PATCH", fmt.Sprintf("/api/v1/items/%d", seed), `{"front": "x"}`, "", 400, []string{`"question"`}},
		{"patch.not_found", "PATCH", "/api/v1/items/999999", `{"answer": "x"}`, "", 404, []string{"isn't in your library"}},
		{"delete.not_a_number", "DELETE", "/api/v1/items/abc", nil, "", 404, []string{"isn't in your library"}},
	}
	before := a.snapshot("before")
	if !tc.Check("setup.snapshot", before.Items == 2 && before.Ideas == 1 && before.Reviews == 0, "export before: %+v", before) {
		tc.T().FailNow()
	}
	clear := 0
	for _, c := range cases {
		hdr := map[string]string{"Authorization": "Bearer " + a.token}
		switch c.auth {
		case "none":
			hdr = nil
		case "":
		default:
			hdr["Authorization"] = "Bearer " + c.auth
		}
		r := a.doHeaders(c.method, c.path, c.body, hdr)
		tc.Check(c.name+".status", r.Status == c.status, "got %d, want %d: %s", r.Status, c.status, r.Raw)
		tc.Check(c.name+".json_error", r.Body != nil && r.Err() != "", "body is not {\"error\": ...}: %s", r.Raw)
		ok := actionable(r.Err(), c.hints...)
		tc.Check(c.name+".actionable", ok, "error %q names none of %q", r.Err(), c.hints)
		if ok {
			clear++
		}
	}
	after := a.snapshot("after")
	tc.Check("end.nothing_written", after.JSON == before.JSON, "a refused request changed the library")
	tc.Check("end.no_judgment", s.model.judgeCalls() == 0, "a malformed request reached the judge (%d calls)", s.model.judgeCalls())
	tc.Metric("malformed_requests", len(cases))
	tc.Metric("actionable_errors", clear)
	tc.Metric("error_actionable_ratio", float64(clear)/float64(len(cases)))
	a.report("")
}

// --- e. Retry after a lost response, and a judge outage ------------------------

func goalRetryOutage(tc *trial.Case) {
	s := newServer(tc)
	a := newAgent(tc, s.URL, s.learner("retry@example.com"))
	r := a.do("POST", "/api/v1/items", map[string]any{"items": []map[string]string{
		{"question": "Who wrote the Meditations?", "answer": "Marcus Aurelius", "idea": "Stoicism"},
		{"question": "Who taught Marcus Aurelius Stoicism through Epictetus' Discourses?", "answer": "Junius Rusticus", "idea": "Stoicism"}}})
	createdIDs(tc, "setup", r, 2)
	cur := num(dig(a.must("setup.due", 200, "GET", "/api/v1/due", nil).Body, "current", "id"))
	if !tc.Check("setup.card_waits", cur > 0, "no card is current") {
		tc.T().FailNow()
	}
	body := map[string]any{"item_id": cur, "answer": "Marcus Aurelius"}
	reviewsTotal := func() int64 { return a.statsNum("reviews", "", "reviews", "all", "total") }

	// The judge is down: 503, nothing recorded, the same card still waits.
	s.model.Fake.Err = errors.New("provider unreachable")
	down := a.do("POST", "/api/v1/reviews", body)
	tc.Check("outage.503", down.Status == 503, "%d %s", down.Status, down.Raw)
	tc.Check("outage.says_retry", actionable(down.Err(), "send the same answer again"), "error %q", down.Err())
	tc.Check("outage.nothing_recorded", reviewsTotal() == 0, "a failed judgment was recorded")
	it := a.must("outage.item", 200, "GET", fmt.Sprintf("/api/v1/items/%d", cur), nil)
	tc.Check("outage.schedule_untouched", dig(it.Body, "item", "schedule", "new") == true, "schedule moved: %v", dig(it.Body, "item", "schedule"))
	tc.Check("outage.same_card_waits", num(dig(a.must("outage.due", 200, "GET", "/api/v1/due", nil).Body, "current", "id")) == cur, "the card no longer waits")

	// The judge is back: the same answer is judged once.
	s.model.Fake.Err = nil
	ok := a.do("POST", "/api/v1/reviews", body)
	tc.Check("retry.201", ok.Status == 201, "%d %s", ok.Status, ok.Raw)
	calls := s.model.judgeCalls()

	// The response was lost; the agent sends it again.
	again := a.do("POST", "/api/v1/reviews", body)
	tc.Check("duplicate.200_already_reviewed", again.Status == 200 && again.Body["already_reviewed"] == true, "%d %s", again.Status, again.Raw)
	tc.Check("duplicate.same_review", num(dig(again.Body, "review", "id")) == num(dig(ok.Body, "review", "id")) && num(dig(ok.Body, "review", "id")) != 0,
		"review %v vs %v", dig(again.Body, "review", "id"), dig(ok.Body, "review", "id"))
	tc.Check("duplicate.not_judged_again", s.model.judgeCalls() == calls, "judge calls %d -> %d", calls, s.model.judgeCalls())
	tc.Check("end.one_review", reviewsTotal() == 1, "reviews total %d", reviewsTotal())
	tc.Metric("judge_calls", s.model.judgeCalls())
	tc.Metric("recovered_after_outage", ok.Status == 201)
	a.report("")
}

// --- f. The same goals through scry-cli ---------------------------------------

func goalCLI(tc *trial.Case) {
	s := newServer(tc)
	token := s.learner("shell@example.com")
	exits := map[string]int{}
	run := func(name, stdin string, env map[string]string, args ...string) (int, string, string) {
		var out, errb bytes.Buffer
		getenv := func(k string) string {
			if v, ok := env[k]; ok {
				return v
			}
			switch k {
			case "SCRY_URL":
				return s.URL
			case "SCRY_API_TOKEN":
				return token
			}
			return ""
		}
		code := cli.Run(cli.Env{Args: args, Getenv: getenv, Stdin: strings.NewReader(stdin), Stdout: &out, Stderr: &errb})
		exits[name] = code
		tc.Check(name+".token_never_printed", !strings.Contains(out.String()+errb.String(), token), "the token was printed")
		return code, out.String(), errb.String()
	}
	parse := func(name, out string) map[string]any {
		var m map[string]any
		tc.Check(name+".stdout_is_one_json_object", json.Unmarshal([]byte(out), &m) == nil, "stdout %q", out)
		return m
	}

	code, _, _ := run("health", "", nil, "health")
	tc.Check("health.exit0", code == cli.ExitOK, "exit %d", code)
	payload := `{"source": "shell", "items": [
		{"question": "What is the capital of Australia?", "answer": "Canberra", "idea": "Capitals"},
		{"question": "What is the capital of Canada?", "answer": "Ottawa", "idea": "Capitals"},
		{"question": "What is the capital of Brazil?", "answer": "Brasília", "idea": "Capitals"}]}`
	code, out, errOut := run("add", payload, nil, "--json", "items", "add", "--file", "-")
	m := parse("add", out)
	tc.Check("add.exit0", code == cli.ExitOK && num(m["added"]) == 3, "exit %d, out %q, err %q", code, out, errOut)

	code, out, _ = run("due", "", nil, "--json", "due")
	cur := num(dig(parse("due", out), "current", "id"))
	tc.Check("due.exit0", code == cli.ExitOK && cur != 0, "exit %d, out %q", code, out)
	code, out, _ = run("review", "", nil, "--json", "review", fmt.Sprint(cur), "--answer", "Canberra")
	tc.Check("review.exit0", code == cli.ExitOK && dig(parse("review", out), "review", "verdict") == "correct", "exit %d, out %q", code, out)

	code, out, errOut = run("review_retry", "", nil, "--json", "review", fmt.Sprint(cur), "--answer", "Sydney")
	tc.Check("review_retry.safe", code == cli.ExitOK && strings.Contains(out, `"already_reviewed":true`), "exit %d, out %q, err %q", code, out, errOut)
	code, out, errOut = run("get_missing", "", nil, "--json", "items", "get", "999999")
	tc.Check("get_missing.exit4", code == cli.ExitNotFound && out == "", "exit %d, out %q", code, out)
	tc.Check("get_missing.stderr_json", json.Valid([]byte(strings.TrimSpace(errOut))) && strings.Contains(errOut, "error"), "stderr %q", errOut)
	code, _, _ = run("bad_token", "", map[string]string{"SCRY_API_TOKEN": "scry_not_a_real_token_000000000"}, "--json", "stats")
	tc.Check("bad_token.exit3", code == cli.ExitAuth, "exit %d", code)
	code, _, _ = run("bad_payload", `{"items": []}`, nil, "--json", "items", "add", "--file", "-")
	tc.Check("bad_payload.exit5", code == cli.ExitRefused, "exit %d", code)
	code, out, _ = run("stats", "", nil, "--json", "stats")
	st := parse("stats", out)
	tc.Check("stats.exit0", code == cli.ExitOK, "exit %d", code)
	tc.Check("stats.state", num(dig(st, "library", "items")) == 3 && num(dig(st, "reviews", "all", "total")) == 1 &&
		num(dig(st, "working_set", "active")) == 1, "stats %v", st)
	tc.Metric("cli_commands", len(exits))
	tc.Metric("cli_exit_codes", exits)
}

// TestGoalsAreDistinct keeps the goal table honest.
func TestGoalsAreDistinct(t *testing.T) {
	seen := map[string]bool{}
	for _, g := range goals {
		if seen[g.id] || g.ask == "" || g.run == nil {
			t.Errorf("goal %q is duplicated or incomplete", g.id)
		}
		seen[g.id] = true
	}
	if len(goals) < 5 {
		t.Errorf("only %d goals", len(goals))
	}
}

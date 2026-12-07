package web_test

import (
	"fmt"
	"os"
	"os/exec"
	"reflect"
	"strconv"
	"testing"

	"scry/internal/srs"
	"scry/internal/store"
)

func TestHeadedTopologyAndReinforcement(t *testing.T) {
	if os.Getenv("SCRY_TOPOLOGY_BROWSER") != "1" {
		t.Skip("set SCRY_TOPOLOGY_BROWSER=1 with Chrome and scripts/npm ci")
	}
	w := newWorld(t)
	args := []string{"../../scripts/topology-smoke.cjs", w.srv.URL}
	for _, width := range []int{1440, 390} {
		email := fmt.Sprintf("topology-%d@example.com", width)
		b := w.browser()
		b.signUp(email)
		u := w.lib(email)
		ctx := t.Context()
		concept := func(title string) int64 {
			id, err := u.CreateIdea(ctx, 0, title, "", "", w.now())
			if err != nil {
				t.Fatal(err)
			}
			return id
		}
		foundation, advanced, dependent := concept("Event intake"), concept("Delivery decisions"), concept("Interruptions")
		for _, edge := range [][2]int64{{foundation, advanced}, {advanced, dependent}} {
			if err := u.SetConceptEdge(ctx, edge[0], edge[1], store.Prerequisite, 1); err != nil {
				t.Fatal(err)
			}
		}
		add := func(id int64, prompt string) int64 {
			item, err := u.AddItem(ctx, store.NewItem{IdeaID: id, Prompt: prompt, Answer: "subscription", Exact: true}, w.now())
			if err != nil {
				t.Fatal(err)
			}
			return item
		}
		primary := add(advanced, "Name the event matching rule.")
		peer := add(advanced, "Which rule subscribes to an event?")
		if _, err := u.GroupVariants(ctx, advanced, primary, peer); err != nil {
			t.Fatal(err)
		}
		for _, item := range []int64{add(foundation, "What starts the work?"), peer} {
			if _, err := u.RecordReview(ctx, store.Review{ItemID: item, At: w.now(), Verdict: srs.Right}, srs.Next(srs.State{}, srs.Right, w.now()), false); err != nil {
				t.Fatal(err)
			}
		}
		args = append(args, strconv.FormatInt(advanced, 10))
	}
	out, err := exec.Command("node", args...).CombinedOutput()
	t.Log(string(out))
	if err != nil {
		t.Fatal(err)
	}
}

func TestAgentReviewReturnsCommittedImplicitCreditsOnRetry(t *testing.T) {
	w := newWorld(t)
	const email = "review-credit@example.com"
	u, token := newBatchLearner(w, email)
	source := w.addCards(token, "Escalation", "What does routing select?", "Effort")[0]
	foundation := w.addCards(token, "Outcomes", "What do we measure?", "Results")[0]
	src, err := u.Item(ctx, source)
	if err != nil {
		t.Fatal(err)
	}
	target, err := u.Item(ctx, foundation)
	if err != nil {
		t.Fatal(err)
	}
	if err = u.SetConceptEdge(ctx, target.IdeaID, src.IdeaID, store.Prerequisite, 1); err != nil {
		t.Fatal(err)
	}
	if _, err = u.RecordReview(ctx, store.Review{ItemID: foundation, At: w.now(), Verdict: srs.Right}, srs.Next(target.Sched, srs.Right, w.now()), false); err != nil {
		t.Fatal(err)
	}
	body := fmt.Sprintf(`{"card_id":%d,"rating":"correct","client_review_id":"repeat-credit"}`, source)
	var original any
	for _, want := range []int{201, 200} {
		code, response := w.api("POST", "/api/v1/study/reviews", token, body)
		if code != want {
			t.Fatal(code, response)
		}
		credits := response["review"].(map[string]any)["implicitCredits"].([]any)
		if len(credits) != 1 {
			t.Fatal(credits)
		}
		credit := credits[0].(map[string]any)
		if num(credit["conceptId"]) != target.IdeaID || credit["title"] != "Outcomes" || credit["relation"] != "prerequisite" || credit["deltaDays"].(float64) <= 0 {
			t.Fatal(credit)
		}
		if original != nil && !reflect.DeepEqual(original, credits) {
			t.Fatal("retry changed feedback")
		}
		original = credits
	}
}

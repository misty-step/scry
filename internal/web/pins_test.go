package web_test

import (
	"net/http"
	"testing"
	"time"

	"scry/internal/srs"
	"scry/internal/store"
)

// [PIN-1] Priorities survive changes of mastery stage and never reopen a
// session or discard the current card when the learner changes their mind.
func TestStory_PIN1_TopicsAndStudySharePrivatePriorities(t *testing.T) {
	const email = "priorities@example.test"
	w, b, token := agentWorld(t, email)
	w.app.Cfg.LearnFirst = true
	w.addCards(token, "Gravity", "What falls?", "An apple")
	us := w.lib(email)
	it := mustItem(t, us, w.addCards(token, "Optics", "What bends?", "Light")[0])
	id := learnID(it.IdeaID)
	detail, api := "/library/ideas/"+id, "/api/v1/ideas/"+id
	index := "/library?find=Optics&state=queued"
	has(t, b.mustGet(index), `action="`+detail+`/pin"`, `name="index" value="`+index+`"`, `href="/library?find=Optics&pinned=1&state=queued"`)
	for range 2 {
		_, page := b.post(detail+"/pin", "pinned", "1", "index", index)
		has(t, page, "Unpin", "Matching “Optics”", `data-filter="queued" aria-current="page"`)
	}
	page := b.mustGet("/library?pinned=1")
	has(t, page, "Optics", "Queued 2", `href="/library?pinned=1&state=learning"`)
	hasNot(t, page, "Gravity")
	has(t, b.mustGet(detail), "Unpin from Study")
	other := w.browser()
	other.signUp("other@example.test")
	if status, _ := other.post(detail+"/pin", "pinned", "0"); status != http.StatusNotFound {
		t.Fatalf("cross-account mutation returned %d", status)
	}
	if status, out := w.api("GET", api, token, ""); status != http.StatusOK || obj(t, out["idea"])["pinned"] != true {
		t.Fatalf("API pin: %d %v", status, out)
	}
	_, current := learnStage(t, b.mustGet("/study"))
	if current != it.ID {
		t.Fatalf("Study started with %d instead of pinned %d", current, it.ID)
	}
	b.post("/study/learn/move", "item_id", learnID(current), "to", "teach")
	has(t, b.mustGet("/library?pinned=1&state=learning"), "Optics", "Learning 1", "Unpin")
	before, err := us.ActiveSession(ctx)
	if err != nil || before == nil {
		t.Fatalf("missing session: %v", err)
	}
	if status, out := w.api("PATCH", api, token, `{"pinned":false}`); status != http.StatusOK || obj(t, out["idea"])["pinned"] != false {
		t.Fatalf("API unpin: %d %v", status, out)
	}
	has(t, b.mustGet("/library?pinned=1"), "No pinned concepts here.")
	has(t, b.mustGet(detail), "Pin for Study")
	after, err := us.ActiveSession(ctx)
	if err != nil || after == nil || after.ID != before.ID || after.Current().Item.ID != it.ID || after.Current().Item.Sched != it.Sched {
		t.Fatalf("unpin changed the current card: %+v %v", after, err)
	}
	has(t, b.mustGet("/library?state=learning"), "Optics")
}

func TestStory_PIN1_ProtectsUrgentReviewSlotsAndOrdersPractice(t *testing.T) {
	const email = "mixed@example.test"
	w, b, token := agentWorld(t, email)
	us := w.lib(email)
	now := w.now()
	seed := func(title string, stability float64) store.Item {
		it := mustItem(t, us, w.addCards(token, title, title+"?", "Answer")[0])
		at := now.AddDate(0, 0, -12)
		if _, err := us.RecordReview(ctx, store.Review{ItemID: it.ID, At: at, Verdict: srs.Right}, srs.State{
			Reps: 1, Last: at, Due: now.Add(-time.Hour), Stability: stability, Difficulty: 5,
		}, false); err != nil {
			t.Fatal(err)
		}
		return mustItem(t, us, it.ID)
	}
	urgent := seed("Early", 1)
	priority := seed("Priority", 4)
	w.addCards(token, "Priority", "New card?", "New answer")
	_, page := b.post("/library/ideas/"+learnID(priority.IdeaID)+"/pin", "pinned", "1")
	has(t, page, "Unpin from Study")
	plan := func(budget time.Duration, want ...int64) {
		t.Helper()
		w.app.Cfg.SessionBudget = budget
		s, err := w.app.Study(ctx, w.user(email))
		if err != nil || s == nil || len(s.Entries) != len(want) {
			t.Fatalf("session: %+v, err %v", s, err)
		}
		for i, id := range want {
			if got := s.Entries[i].Item.ID; got != id {
				t.Fatalf("position %d: got %d, want %d", i, got, id)
			}
		}
		if err := us.EndSession(ctx, s.ID, now); err != nil {
			t.Fatal(err)
		}
	}
	plan(20*time.Second, urgent.ID)
	plan(40*time.Second, priority.ID, urgent.ID)
	active, err := us.ActivePractice(ctx, 0)
	if err != nil || len(active) != 2 || active[0].ID != priority.ID {
		t.Fatalf("practice order: %+v %v", active, err)
	}
	b.post("/library/ideas/"+learnID(priority.IdeaID)+"/pin", "pinned", "0")
	plan(40*time.Second, urgent.ID, priority.ID)
	if mustItem(t, us, priority.ID).Sched != priority.Sched {
		t.Fatal("pinning changed a schedule")
	}
}

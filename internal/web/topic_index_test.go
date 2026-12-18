package web_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"scry/internal/srs"
	"scry/internal/store"
)

func TestStory_TOPICS1_ManageAcrossPagesWithoutScript(t *testing.T) {
	const email = "topics@example.test"
	w, b, token := agentWorld(t, email)
	us := w.lib(email)
	const home = "/library?view=by-topic"
	for n := range 25 {
		_, err := us.CreateIdea(ctx, 0, fmt.Sprintf("Ocean %02d", n), "", "", w.now())
		if err != nil {
			t.Fatal(err)
		}
	}
	has(t, b.mustGet("/library"), `href="`+home+`"`, "By topic")
	card := mustItem(t, us, w.addCards(token, "Ocean 25", "What is a neap tide?", "One with a small range")[0])
	id := learnID(card.IdeaID)
	page := b.mustGet(home + "&find=Ocean")
	has(t, page, "Ocean 25", "Ocean 02", `href="/library?find=Ocean&page=2&view=by-topic"`)
	hasNot(t, page, "Ocean 00", "Ocean 01")
	other := w.browser()
	other.signUp("elsewhere@example.test")
	hasNot(t, other.mustGet(home), "Ocean 25")
	action := "/library/topics/" + id + "/priority"
	if status, _ := other.post(action, "preference", "focus"); status != http.StatusNotFound {
		t.Fatalf("cross-account action: %d", status)
	}
	if status, _ := b.post(action, "preference", "unexpected"); status != http.StatusBadRequest {
		t.Fatalf("unknown action: %d", status)
	}
	params := "?find=Ocean&page=2&sort=name&view=by-topic"
	page = b.mustGet("/library" + params)
	has(t, page, "Ocean 25", "Ocean 24", `action="`+action+params+`"`)
	if strings.Index(page, "Ocean 24") > strings.Index(page, "Ocean 25") {
		t.Fatal("wrong title order")
	}
	_, page = b.post(action+params, "preference", "focus")
	has(t, page, "Remove focus from Ocean 25", `href="/library?find=Ocean&sort=name&view=by-topic"`, "Ocean 24")
	hasNot(t, page, "Ocean 00")
	focus := home + "&group=focus"
	has(t, b.mustGet(focus), "Ocean 25")
	_, page = b.post(action+"?group=focus&view=by-topic", "preference", "pause")
	hasNot(t, page, "Ocean 25")
	has(t, b.mustGet(home+"&group=paused"), "Resume Ocean 25")
	b.post(action, "preference", "resume")
	has(t, b.mustGet(focus), "Ocean 25")
	b.post(action, "preference", "unfocus")
	hasNot(t, b.mustGet(focus), "Ocean 25")
}

func TestStory_TOPICS2_PriorityProtectsUrgencyPinsAndOpenSessions(t *testing.T) {
	const email = "mixed-priority@example.test"
	w, b, token := agentWorld(t, email)
	us := w.lib(email)
	now := w.now()
	review := func(title string, stability float64) store.Item {
		it := mustItem(t, us, w.addCards(token, title, title+"?", "A")[0])
		at := now.AddDate(0, 0, -12)
		_, err := us.RecordReview(ctx, store.Review{ItemID: it.ID, At: at, Verdict: srs.Right}, srs.State{Reps: 1, Stability: stability, Difficulty: 5, Last: at, Due: now}, false)
		if err != nil {
			t.Fatal(err)
		}
		return mustItem(t, us, it.ID)
	}
	urgent := review("Tides", 1)
	focused := review("Rain", 3)
	pinned := review("Fog", 5)
	w.addCards(token, "Rain", "What is drizzle?", "Small droplets")
	w.app.Cfg.SessionBudget = 20 * time.Second
	plan := func(want ...int64) int64 {
		t.Helper()
		s, err := w.app.Study(ctx, w.user(email))
		if err != nil || s == nil || len(s.Entries) != len(want) {
			t.Fatalf("bad plan: %v, %v", s, err)
		}
		for i, id := range want {
			if s.Entries[i].Item.ID != id {
				t.Fatalf("card %d is %d, want %d", i, s.Entries[i].Item.ID, id)
			}
		}
		return s.ID
	}
	sid := plan(urgent.ID)
	b.post("/library/topics/"+learnID(focused.IdeaID)+"/priority", "preference", "focus")
	b.post("/library/ideas/"+learnID(pinned.IdeaID)+"/pin", "pinned", "1")
	if plan(urgent.ID) != sid {
		t.Fatal("changed active session")
	}
	if err := us.EndSession(ctx, sid, now); err != nil {
		t.Fatal(err)
	}
	sid = plan(urgent.ID)
	if err := us.EndSession(ctx, sid, now); err != nil {
		t.Fatal(err)
	}
	w.app.Cfg.SessionBudget = time.Minute
	plan(pinned.ID, focused.ID, urgent.ID)
	practice, err := us.ActivePractice(ctx, 0)
	if err != nil || len(practice) != 3 || practice[0].ID != pinned.ID || practice[1].ID != focused.ID {
		t.Fatalf("practice did not honor pin then focus: %v", err)
	}
	for _, it := range []store.Item{urgent, focused, pinned} {
		if mustItem(t, us, it.ID).Sched != it.Sched {
			t.Fatal("changed schedule")
		}
	}
}

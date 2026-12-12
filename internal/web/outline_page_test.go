package web_test

import (
	"fmt"
	"strings"
	"testing"
)

// Large libraries keep honest, global counts and the exact same numbered
// positions while sending only the current branch and page to the browser.
func TestStory_CONCEPTS1_LargeOutlineAndCardPaging(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	const email = "outline@example.com"
	b.signUp(email)
	ctx := t.Context()
	u := w.user(email)
	us := w.lib(email)
	parent, err := us.CreateIdea(ctx, 0, "Everyone's oceans", "", "", w.app.Now())
	if err != nil {
		t.Fatal(err)
	}
	db := w.store.DB()
	if _, err = db.Exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<120)
		INSERT INTO ideas(user_id,parent_id,title,position,created_at)
		SELECT ?1,?2,printf('Ocean %03d',i),i,1 FROM n;
		WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<30)
		INSERT INTO ideas(user_id,title,position,created_at)
		SELECT ?1,printf('Topic %03d',i),100+i,1 FROM n;
		INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at,reps,stability)
		SELECT ?1,id,printf('Question %03d',position),'A',1,0,position=31,60*(position=31)
		FROM ideas WHERE user_id=?1 AND parent_id=?2 ORDER BY position`, u.ID, parent); err != nil {
		t.Fatal(err)
	}
	if err := us.SetTopicPaused(ctx, parent, true, w.app.Now()); err != nil {
		t.Fatal(err)
	}
	var selected int64
	if err := db.QueryRow("SELECT id FROM ideas WHERE user_id=? AND parent_id=? AND position=31", u.ID, parent).Scan(&selected); err != nil {
		t.Fatal(err)
	}
	root := b.mustGet("/library?view=topics")
	has(t, root, "31 topics", "120 concepts", "120 cards", "Queued 119", "Mastering 1", "Find concepts", "Topic 023", "Choose a topic")
	hasNot(t, root, "Topic 024", "Ocean 001", "Question 001")
	has(t, b.mustGet("/library?view=topics&page=999"), "Topic 024", "Topic 030")
	concept := b.mustGet(fmt.Sprintf("/library/ideas/%d", selected))
	has(t, concept, "1.31", "Ocean 031", "Question 031", "Mastery level 5 of 5, Mastering", "outline-paused", "1.25", "1.48", "Find concepts")
	hasNot(t, concept, "Ocean 001", "Ocean 049", "Topic 023")
	if n := strings.Count(concept, `class="outline-row`); n != 50 {
		t.Fatalf("%d outline rows across both pickers, want 2 x 25", n)
	}
	has(t, b.mustGet(fmt.Sprintf("/library?view=topics&topic=%d&page=3", parent)), "Ocean 049", "Ocean 072")
	path := fmt.Sprintf("/library/ideas/%d", parent)
	first := b.mustGet(path)
	has(t, first, "Resume in Study", "Mastery level 0 of 5, Learning", "120 cards · On this page", "Question 001", "Question 048", path+"?cards=2")
	hasNot(t, first, "Question 049")
	last := b.mustGet(path + "?cards=999")
	has(t, last, "Question 097", "Question 120", path+"?cards=2")
	hasNot(t, last, "Question 096")
}

func TestStory_CONCEPTS1_SingleLargeConceptPagesCardsAndBoundsSearch(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	const email = "large-deck@example.com"
	b.signUp(email)
	us := w.lib(email)
	topic, err := us.CreateIdea(t.Context(), 0, "Cities", "", "", w.app.Now())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.store.DB().Exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1001)
		INSERT INTO items(user_id,idea_id,prompt,answer,created_at,due_at)
		SELECT ?1,?2,printf('City %04d',i),'A',1,0 FROM n`, w.user(email).ID, topic); err != nil {
		t.Fatal(err)
	}
	path := fmt.Sprintf("/library/ideas/%d", topic)
	first := b.mustGet(path)
	has(t, b.mustGet("/library"), ">1,001 cards<")
	has(t, first, "1,001 cards · On this page", "City 0001", "City 0048", path+"?cards=2")
	hasNot(t, first, "City 0049", "City 1001")
	last := b.mustGet(path + "?cards=21")
	has(t, last, "City 0961", "City 1001", path+"?cards=20")
	hasNot(t, last, "City 0960")
	search := b.mustGet("/library?q=City")
	has(t, search, "<mark>City</mark> 0001", "<mark>City</mark> 0100")
	hasNot(t, search, "<mark>City</mark> 0101", "<mark>City</mark> 1001")
	if got := strings.Count(search, `class="row item-row"`); got != 100 {
		t.Errorf("got %d search rows, want 100", got)
	}
}

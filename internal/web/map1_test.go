package web_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"scry/internal/store"
)

func TestStory_MAP1_MaterialsBeforeRecallAndLearnerIsolation(t *testing.T) {
	w := newWorld(t)
	alice, aliceToken := s139Learner(t, w, "map-alice@example.com")
	bob, bobToken := s139Learner(t, w, "map-bob@example.com")
	api := func(token, method, path, body string, want int) map[string]any {
		t.Helper()
		status, res := w.api(method, path, token, body)
		if status != want {
			t.Fatalf("%s %s: got %d, want %d (%v)", method, path, status, want, res)
		}
		return res
	}
	concept := func(token, title string) (int, int) {
		t.Helper()
		data := api(token, "POST", "/api/v1/ideas", fmt.Sprintf(`{"title":%q,"ideaResources":[{"kind":"article","title":"Source reading","url":"https://reading.example/notes"}]}`, title), 201)
		if len(data["items"].([]any)) != 0 {
			t.Fatal("exposure requires no placeholder card")
		}
		return int(data["idea"].(map[string]any)["id"].(float64)), int(data["resources"].([]any)[0].(map[string]any)["id"].(float64))
	}

	root, source := concept(aliceToken, "Opportunity cost")
	other, unrelated := concept(aliceToken, "Trade-offs")
	foreign, foreignSource := concept(bobToken, "Bob's private idea")
	page := fmt.Sprintf("/library/ideas/%d", root)
	as := fmt.Sprintf("/api/v1/ideas/%d", root)
	api("", "PATCH", as, `{}`, 401)
	api(bobToken, "PATCH", as, `{"ideaResources":[{"kind":"link","title":"Forbidden","body":"not mine"}]}`, 404)
	api(aliceToken, "PATCH", as, fmt.Sprintf(`{"ideaResources":[{"kind":"article","title":"Not persisted","body":"roll back"}],"linkIdeas":[%d,%d]}`, other, foreign), 404)
	api(aliceToken, "PATCH", as, fmt.Sprintf(`{"unlinkIdeas":[%d]}`, foreign), 404)
	api(aliceToken, "PATCH", as, fmt.Sprintf(`{"ideaResources":[{"id":%d,"kind":"link","title":"Forbidden","body":"not on target"}]}`, unrelated), 404)
	api(aliceToken, "PATCH", as, fmt.Sprintf(`{"ideaResources":[{"id":%d,"kind":"link","title":"Forbidden","body":"not mine"}]}`, foreignSource), 404)
	api(aliceToken, "PATCH", as, `{"ideaResources":[null]}`, 400)
	api(aliceToken, "PATCH", as, `{"ideaResources":[{"title":"X","kind":"link","bogus":1}]}`, 400)
	api(aliceToken, "PATCH", as, `{"ideaResources":[{"title":"X","kind":"link","url":"javascript:alert(1)"}]}`, 422)
	api(aliceToken, "PATCH", as, fmt.Sprintf(`{"linkIdeas":[%d]}`, root), 422)
	fresh := api(aliceToken, "GET", as, "", 200)
	if len(fresh["resources"].([]any)) != 1 || len(fresh["related_ideas"].([]any)) != 0 {
		t.Fatalf("a refused patch changed the concept: %v", fresh)
	}

	patch := fmt.Sprintf(`{"ideaResources":[{"id":%d,"kind":"article","title":"The next best alternative","url":"https://reading.example/notes","body":"The value you give up."}],"linkIdeas":[%d]}`, source, other)
	patched := api(aliceToken, "PATCH", as, patch, 200)
	if len(patched["related_ideas"].([]any)) != 1 || patched["resources"].([]any)[0].(map[string]any)["id"] != float64(source) {
		t.Fatalf("patch should link ideas and preserve material id: %v", patched)
	}
	api(aliceToken, "PATCH", as, `{"ideaResources":[{"kind":"article","title":"The next best alternative","url":"https://reading.example/notes","body":"The value you give up."}]}`, 200)
	duplicate := api(aliceToken, "GET", as, "", 200)
	if len(duplicate["resources"].([]any)) != 1 {
		t.Fatal("retry added a duplicate material")
	}

	from := func(idea string, material int) string {
		return fmt.Sprintf(`{"items":[{"idea":%q,"question":"What is forgone?","answer":"The best alternative.","sourceMaterialId":%d}]}`, idea, material)
	}
	api(bobToken, "POST", "/api/v1/items", from("Opportunity cost", source), 404)
	api(aliceToken, "POST", "/api/v1/items", from("Opportunity cost", unrelated), 404)
	api(aliceToken, "POST", "/api/v1/items", from("Opportunity cost", foreignSource), 404)
	api(aliceToken, "POST", "/api/v1/items", fmt.Sprintf(`{"items":[{"idea":"Opportunity cost","question":"Do not save this","answer":"Roll back"},{"idea":"Opportunity cost","question":"Q","answer":"A","sourceMaterialId":%d}]}`, foreignSource), 404)
	if out := api(aliceToken, "GET", as, "", 200); len(out["items"].([]any)) != 0 {
		t.Fatal("a refused source reference left a card behind")
	}
	added := api(aliceToken, "POST", "/api/v1/items", from("Opportunity cost", source), 201)
	item := fmt.Sprintf("/api/v1/items/%d", int(added["ids"].([]any)[0].(float64)))
	read := api(aliceToken, "GET", item, "", 200)["item"].(map[string]any)
	if read["source_material_id"] != float64(source) {
		t.Fatalf("card lost its provenance: %v", read)
	}

	// Provenance is not serialized on the waiting Study card, where it could reveal the answer.
	waiting := alice.mustGet("/study")
	hasNot(t, waiting, "The next best alternative", "Derived from", "source_material_id")

	idea := alice.mustGet(page)
	materials := between(t, idea, `class="idea-materials"`, `<h3 class="section-label meta">Questions`)
	has(t, materials, "The next best alternative", "Add study material")
	has(t, idea, fmt.Sprintf(`href="%s#material-%d"`, page, source), "Derived from", "What is forgone?")
	hasNot(t, materials, "What is forgone?")
	card := alice.mustGet(strings.Replace(item, "/api/v1", "/library", 1))
	has(t, card, fmt.Sprintf(`href="%s#material-%d"`, page, source), "The next best alternative")
	if status, _ := bob.post(page+"/materials", "title", "Forbidden", "kind", "article", "body", "Not mine"); status != 404 {
		t.Fatalf("foreign browser write = %d", status)
	}
	if status, _ := alice.post(page+"/materials", "title", "Rejected", "kind", "article", "body", "Draft", "csrf", "invalid"); status != http.StatusForbidden {
		t.Fatalf("invalid CSRF = %d", status)
	}
	status, rejected := alice.post(page+"/materials", "title", "Draft title", "kind", "article")
	if status != 422 {
		t.Fatalf("material without URL/body = %d", status)
	}
	has(t, rejected, "Draft title", `class="material-add" open`, "needs a url or a body")
	status, saved := alice.post(page+"/materials", "title", "Worked example", "kind", "explainer", "body", "One note.")
	if status != 200 {
		t.Fatalf("save material browser form = %d", status)
	}
	has(t, saved, "Study material added.", "Worked example")

	// Owner ruling 2026-12-08: the whole-library map page is retired. The
	// concept's own page shows its one-hop neighborhood instead.
	mapPage := alice.mustGet("/library?view=map")
	has(t, mapPage, "<h1 class=\"display page-title\">", "Topics")
	hasNot(t, mapPage, "data-map-graph", "Bob's private idea")
	has(t, between(t, alice.mustGet(page), `aria-label="How this idea connects"`, "</section>"), fmt.Sprintf(`href="/library/ideas/%d"`, other))
	// Moving a card does not change the source it was derived from.
	api(aliceToken, "PATCH", item, `{"idea":"Trade-offs"}`, 200)
	moved := api(aliceToken, "GET", item, "", 200)["item"].(map[string]any)
	if moved["idea_id"] != float64(other) || moved["source_idea_id"] != float64(root) {
		t.Fatalf("moving the card should preserve its original source: %v", moved)
	}
	has(t, alice.mustGet(strings.Replace(item, "/api/v1", "/library", 1)), fmt.Sprintf(`href="%s#material-%d"`, page, source))
	api(aliceToken, "PATCH", item, `{"idea":"Opportunity cost"}`, 200)
	api(aliceToken, "PATCH", as, fmt.Sprintf(`{"unlinkIdeas":[%d]}`, other), 200)
	hasNot(t, alice.mustGet(page), `aria-label="How this idea connects"`)
	api(aliceToken, "DELETE", as, "", 200)
	api(aliceToken, "PATCH", as, patch, 404)
	hasNot(t, alice.mustGet("/library"), "Opportunity cost")
	api(aliceToken, "POST", as+"/restore", "", 200)
	has(t, alice.mustGet(page), "Worked example", "The next best alternative", "Derived from")
}

func TestStory_MAP1_StarterCardsStayNewUntilGraded(t *testing.T) {
	b := newWorld(t).browser()
	b.signUp("new-topic@example.com")
	b.addSet("nato-alphabet")
	card, ok := b.current(b.mustGet("/study"))
	if !ok {
		t.Fatal("expected a starter card")
	}
	// First presentation spends introduction capacity. Only a scored answer
	// gives the card a review schedule.
	has(t, browseTopics(t, b), "26 cards · 26 new · 0 reviews due today")
	b.answerNext(card, card.Answer)
	has(t, browseTopics(t, b), "26 cards · 25 new · 0 reviews due today")
}

func TestStory_MAP1_TopicsSeparateNewCardsFromScheduledReviews(t *testing.T) {
	w, b, token := agentWorld(t, "topic-counts@example.com")
	ids := w.addCards(token, "Recall", "Fresh?", "A", "Overdue?", "B", "Snoozed?", "C", "Later?", "D")
	setBatchSchedule(t, w, ids[1], w.now().Add(-time.Hour))
	setBatchSchedule(t, w, ids[3], w.now().Add(48*time.Hour))
	if status, body := w.api("POST", fmt.Sprintf("/api/v1/items/%d/snooze", ids[2]), token, ""); status != http.StatusOK {
		t.Fatalf("snooze: %d %v", status, body)
	}

	// Only the overdue card has a scheduled review today. The fresh card
	// can be introduced as capacity allows. The other two keep their dates.
	page := browseTopics(t, b)
	has(t, page, "4 cards · 1 new · 1 review due today")
	for prompt, label := range map[string]string{
		"Fresh?": "new", "Overdue?": "due today", "Snoozed?": "due tomorrow", "Later?": "in 2 days",
	} {
		has(t, between(t, page, prompt, "</li>"), ">"+label+"</span>")
	}
}

func TestStory_MAP1_ConnectedMapHTMLAndJSONShareLivePrivateTopology(t *testing.T) {
	w := newWorld(t)
	alice, token := s139Learner(t, w, "map-graph@example.com")
	_, otherToken := s139Learner(t, w, "map-outsider@example.com")
	us := w.lib("map-graph@example.com")
	now := w.now()
	create := func(parent int64, title string) int64 {
		t.Helper()
		id, err := us.CreateIdea(ctx, parent, title, "", "", now)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	folder := create(0, "Reasoning and decisions")
	foundation := create(folder, "Foundations")
	advanced := create(folder, "Decision trees")
	item, err := us.AddItem(ctx, store.NewItem{IdeaID: advanced, Prompt: "Where does each branch lead?", Answer: "private canonical answer"}, now)
	if err != nil {
		t.Fatal(err)
	}
	accepted, err := us.AcceptBridges(ctx, item, "connected-map", []store.BridgeCard{
		{Prompt: "What is a branch?", Answer: "private bridge answer"},
	}, now)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := us.EditItemIdea(ctx, accepted.Bridges[0], "What is a branch?", "private bridge answer", "Foundations", now); err != nil {
		t.Fatal(err)
	}
	if err := us.ChangeIdeaConnections(ctx, foundation, store.IdeaConnections{Link: []int64{advanced}}, now); err != nil {
		t.Fatal(err)
	}

	// The browser map page is retired (owner ruling 2026-12-08); the agent
	// topology JSON below is unchanged. A concept page shows one hop.
	page := alice.mustGet("/library?view=map")
	has(t, page, "data-browse-topics")
	hasNot(t, page, "data-map-graph", "private canonical answer", "private bridge answer")
	page = alice.mustGet("/library?view=topics")
	has(t, page, "2 cards · 1 new · 0 reviews due today", "2 in sub-concepts")
	hasNot(t, page, "data-map-graph", "private canonical answer", "private bridge answer")
	concept := alice.mustGet(fmt.Sprintf("/library/ideas/%d", foundation))
	has(t, concept, "1 card · 1 new · 0 reviews due today", ">new</span>")
	hasNot(t, concept, "in sub-concepts")
	held := alice.mustGet(fmt.Sprintf("/library/ideas/%d", advanced))
	has(t, held, "1 card · 0 new · 0 reviews due today", ">held</span>")
	hasNot(t, held, ">new</span>")
	has(t, between(t, concept, `aria-label="How this idea connects"`, "</section>"), fmt.Sprintf(`href="/library/ideas/%d"`, advanced))
	hasNot(t, concept, "private canonical answer")

	if status, _ := w.api("GET", "/api/v1/ideas/map", "", ""); status != http.StatusUnauthorized {
		t.Fatalf("anonymous map = %d", status)
	}
	if status, body := w.api("GET", "/api/v1/ideas/map", otherToken, ""); status != http.StatusOK ||
		len(list(t, body["nodes"])) != 0 || len(list(t, body["edges"])) != 0 || len(list(t, body["bridges"])) != 0 {
		t.Fatalf("other learner map: %d %v", status, body)
	}
	status, body := w.api("GET", "/api/v1/ideas/map", token, "")
	if status != http.StatusOK || len(list(t, body["nodes"])) != 3 || len(list(t, body["edges"])) != 4 ||
		len(list(t, body["bridges"])) != 1 {
		t.Fatalf("map: %d %v", status, body)
	}
	root := obj(t, list(t, body["nodes"])[0])
	if root["id"] != float64(folder) || root["cards"] != float64(2) || root["due"] != float64(1) ||
		root["descendant_cards"] != float64(2) || root["mastery"] != "unseen" {
		t.Fatalf("root JSON rollup = %+v", root)
	}
	if all := fmt.Sprint(body); strings.Contains(all, "private canonical answer") || strings.Contains(all, "private bridge answer") {
		t.Fatal("map serialized a card answer")
	}
	if got := alice.mustGet("/openapi.json"); !strings.Contains(got, `"/api/v1/ideas/map"`) {
		t.Fatal("map endpoint missing from discovery")
	}
}

func TestStory_MAP1_DiscoveryDescribesMaterialsAndProvenance(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	has(t, b.mustGet("/llms.txt"), "POST /api/v1/ideas —", "PATCH /api/v1/ideas/{id} —")
	has(t, b.mustGet("/openapi.json"), `"ideaResources":`, `"linkIdeas":`, `"unlinkIdeas":`, `"sourceMaterialId":`)
	has(t, b.mustGet("/skill.md"), "Exposure → Atomic Recall", "sourceMaterialId")
}

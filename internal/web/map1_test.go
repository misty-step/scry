package web_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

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
	materials := between(t, idea, `class="idea-materials"`, `id="cards-title"`)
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

	// The Knowledge Map is retired: its address opens Topics, which lists
	// the learner's own Topics, and the Concept's page shows the link.
	topics := alice.mustGet("/library?view=map")
	if alice.path != "/library" {
		t.Fatalf("the retired map opened %s, want Topics at /library", alice.path)
	}
	has(t, topics, "Opportunity cost", "Trade-offs")
	hasNot(t, topics, "Bob's private idea", "Knowledge Map", "data-map-")
	hood := between(t, alice.mustGet(page), `data-neighbourhood`, `</section>`)
	has(t, hood, `data-hood="related"`, fmt.Sprintf(`href="/library/ideas/%d"`, other), "Trade-offs")
	hasNot(t, hood, "Bob's private idea")
	// Moving a card does not change the source it was derived from.
	api(aliceToken, "PATCH", item, `{"idea":"Trade-offs"}`, 200)
	moved := api(aliceToken, "GET", item, "", 200)["item"].(map[string]any)
	if moved["idea_id"] != float64(other) || moved["source_idea_id"] != float64(root) {
		t.Fatalf("moving the card should preserve its original source: %v", moved)
	}
	has(t, alice.mustGet(strings.Replace(item, "/api/v1", "/library", 1)), fmt.Sprintf(`href="%s#material-%d"`, page, source))
	api(aliceToken, "PATCH", item, `{"idea":"Opportunity cost"}`, 200)
	api(aliceToken, "PATCH", as, fmt.Sprintf(`{"unlinkIdeas":[%d]}`, other), 200)
	hasNot(t, alice.mustGet(page), "data-neighbourhood")
	api(aliceToken, "DELETE", as, "", 200)
	api(aliceToken, "PATCH", as, patch, 404)
	hasNot(t, alice.mustGet("/library"), "Opportunity cost")
	api(aliceToken, "POST", as+"/restore", "", 200)
	has(t, alice.mustGet(page), "Worked example", "The next best alternative", "Derived from")
}

// The Knowledge Map page is retired. A Concept's page shows its one-hop
// neighbourhood from the same live, private topology the graph JSON
// (GET /api/v1/ideas/map) serves.
func TestStory_MAP1_NeighbourhoodHTMLAndGraphJSONShareLivePrivateTopology(t *testing.T) {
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

	// The bridge card's Concept (Foundations) leads to the card it
	// scaffolds (in Decision trees). The two are also linked as related;
	// each is listed once, under the directed heading.
	page := alice.mustGet(fmt.Sprintf("/library/ideas/%d", advanced))
	hood := between(t, page, `data-neighbourhood`, `</section>`)
	has(t, hood, `data-hood="builds-on"`, "Builds on", fmt.Sprintf(`href="/library/ideas/%d"`, foundation), "Foundations")
	hasNot(t, hood, `data-hood="related"`, `data-hood="leads-to"`)
	has(t, page, fmt.Sprintf(`href="/study/idea/%d"`, advanced), "Where does each branch lead?")
	hasNot(t, page, "private canonical answer", "private bridge answer", "Knowledge Map")
	back := between(t, alice.mustGet(fmt.Sprintf("/library/ideas/%d", foundation)), `data-neighbourhood`, `</section>`)
	has(t, back, `data-hood="leads-to"`, "Leads to", fmt.Sprintf(`href="/library/ideas/%d"`, advanced), "Decision trees")
	// The folder is a Topic of two Concepts and two cards.
	has(t, alice.mustGet(fmt.Sprintf("/library/ideas/%d", folder)), "2 concepts · 2 cards", "Foundations", "Decision trees")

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

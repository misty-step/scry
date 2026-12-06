package references

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"scry/internal/studio"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestNATOAlphabetLetterURejectsWrestlingAndRequiresDiverseTeachingMedia(t *testing.T) {
	topic := studio.Topic{Parent: "NATO phonetic alphabet", Title: "Letters S to Z", Prompt: "NATO alphabet letter U", Answer: "Uniform"}
	finder := New("test", "")
	finder.client.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		var payload struct{ Query string }
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			return nil, err
		}
		if !strings.Contains(payload.Query, topic.Query()) {
			t.Errorf("incomplete search context %q", payload.Query)
		}
		results := []Reference{
			{Title: "List of former WWE personnel (S–Z)", Summary: "NATO phonetic alphabet", URL: "https://en.wikipedia.org/wiki/WWE"},
			{Title: "List of former TNA personnel (S–Z)", URL: "https://en.wikipedia.org/wiki/TNA"},
			{Title: "Caron (diacritical mark)", URL: "https://en.wikipedia.org/wiki/Caron"},
			{Title: "Letters S to Z", URL: "https://example.org/letters"},
			{Title: "NATO phonetic alphabet (disambiguation)", URL: "https://en.wikipedia.org/wiki/NATO_(disambiguation)"},
			{Title: "NATO phonetic alphabet", URL: "https://en.wikipedia.org/wiki/NATO_phonetic_alphabet"},
			{Title: "NATO phonetic alphabet variants", URL: "https://en.wikipedia.org/wiki/Variants"},
		}
		for _, ref := range Editorial(topic) {
			ref.Title = "NATO phonetic alphabet " + ref.Title
			results = append(results, ref)
		}
		var rows []map[string]any
		for _, r := range results {
			rows = append(rows, map[string]any{"title": r.Title, "url": r.URL, "highlights": []string{r.Summary}})
		}
		raw, _ := json.Marshal(map[string]any{"results": rows})
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(raw)))}, nil
	})
	refs, err := finder.Find(context.Background(), topic)
	if err != nil || len(refs) != 4 {
		t.Fatalf("references = %+v, %v", refs, err)
	}
	for i, kind := range []string{"guide", "video", "visual", "wiki"} {
		if mediumOf(refs[i]) != kind || !strings.Contains(refs[i].Title, "NATO phonetic alphabet") || strings.Contains(refs[i].Title, "disambiguation") {
			t.Fatalf("unexpected %s: %+v", kind, refs[i])
		}
	}
}
func TestProviderFallbackAndLinkSafety(t *testing.T) {
	topic := studio.Topic{Title: "Opportunity cost"}
	finder := New("exa", "brave")
	finder.client.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		status, body := 503, "offline"
		switch r.URL.Host {
		case "api.exa.ai":
			if r.Header.Get("x-api-key") != "exa" {
				t.Error("missing Exa key")
			}
		case "api.search.brave.com":
			if r.Header.Get("X-Subscription-Token") != "brave" || !strings.Contains(r.URL.Query().Get("q"), topic.Title) {
				t.Error("invalid Brave search")
			}
			status, body = 200, `{"web":{"results":[{"title":"Opportunity cost guide","url":"https://example.org/guide?utm_source=query","description":"An <b>example</b>."},{"title":"Opportunity cost","url":"javascript:alert(1)"},{"title":"Opportunity cost","url":"https://name:pass@example.org/"}]}}`
		case "en.wikipedia.org":
			status, body = 200, `{"pages":[{"key":"Opportunity_cost","title":"Opportunity cost"},{"key":"Other","title":"Cost accounting"}]}`
		default:
			t.Errorf("unexpected request %s", r.URL)
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	refs, err := finder.Find(context.Background(), topic)
	if err != nil || len(refs) != 2 || refs[0].URL != "https://example.org/guide" || refs[0].Summary != "An example." || refs[1].Title != "Opportunity cost" {
		t.Fatalf("fallback %+v %v", refs, err)
	}
}

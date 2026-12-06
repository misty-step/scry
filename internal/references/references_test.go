package references

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestConceptStudioReferencesFallbackAndSafety(t *testing.T) {
	for _, tt := range []struct {
		name, exa, brave string
		exaStatus        int
		hosts            []string
	}{
		{"Exa then Brave then Wikipedia", "exa-fixture", "brave-fixture", 503, []string{"api.exa.ai", "api.search.brave.com", "en.wikipedia.org"}},
		{"without keys uses Wikipedia", "", "", 0, []string{"en.wikipedia.org"}},
		{"successful Exa skips fallback", "exa-fixture", "brave-fixture", 200, []string{"api.exa.ai"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			finder := New(tt.exa, tt.brave)
			var hosts []string
			finder.client.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
				hosts = append(hosts, r.URL.Host)
				status, body := 200, ""
				switch r.URL.Host {
				case "api.exa.ai":
					var query map[string]any
					if err := json.NewDecoder(r.Body).Decode(&query); err != nil {
						t.Fatal(err)
					}
					if r.Method != "POST" || r.URL.Path != "/search" || r.Header.Get("x-api-key") != tt.exa ||
						!strings.Contains(query["query"].(string), "Opportunity cost") {
						t.Fatal("invalid Exa request")
					}
					status = tt.exaStatus
					body = `{"results":[{"title":"One","url":"https://example.org/1"},{"title":"Two","url":"https://example.org/2"},{"title":"Three","url":"https://example.org/3"},{"title":"Four","url":"https://example.org/4"},{"title":"Five","url":"https://example.org/5"},{"title":"Six","url":"https://example.org/6"}]}`
					if status != 200 {
						body = "unavailable"
					}
				case "api.search.brave.com":
					if r.Method != "GET" || r.URL.Path != "/res/v1/web/search" || r.Header.Get("X-Subscription-Token") != tt.brave ||
						r.Header.Get("x-api-key") != "" || !strings.Contains(r.URL.Query().Get("q"), "Opportunity cost") {
						t.Fatal("invalid Brave request")
					}
					body = `{"web":{"results":[{"title":"A guide","url":"https://example.org/guide?utm_source=query","description":"An <b>example</b>."},{"title":"Repeat","url":"https://www.example.org/guide#topic"},{"title":"Unsafe","url":"javascript:alert(1)"},{"title":"Credential URL","url":"https://name:pass@example.org/"}]}}`
				case "en.wikipedia.org":
					if r.Method != "GET" || r.URL.Path != "/w/rest.php/v1/search/page" || r.URL.Query().Get("q") != "Opportunity cost" ||
						r.Header.Get("x-api-key") != "" || r.Header.Get("X-Subscription-Token") != "" {
						t.Fatal("invalid Wikipedia request")
					}
					body = `{"pages":[{"key":"Opportunity_cost","title":"Opportunity cost","description":"Best alternative"},{"key":"Scarcity","title":"Scarcity","excerpt":"How scarcity leads to <span>opportunity</span> <span>cost</span>"},{"key":"Trade-off","title":"Trade-off","description":"An economic choice with opportunity cost"},{"key":"Cost_accounting_software","title":"Cost accounting software","description":"Tools for recording cost"}]}`
				default:
					t.Fatalf("unexpected host %s", r.URL.Host)
				}
				return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body))}, nil
			})
			refs, err := finder.Find(context.Background(), "Opportunity cost")
			if err != nil || len(refs) < 3 || len(refs) > 5 || !reflect.DeepEqual(hosts, tt.hosts) {
				t.Fatalf("find = %+v, %v, hosts %v", refs, err, hosts)
			}
			for _, ref := range refs {
				if ref.Title == "Cost accounting software" {
					t.Fatal("Wikipedia result matched only one word of a two-word concept")
				}
			}
			if len(hosts) == 3 && (len(refs) != 4 || refs[0].URL != "https://example.org/guide" || refs[0].Summary != "An example." || refs[1].Source != "Wikipedia") {
				t.Fatalf("unexpected fallback references %+v", refs)
			}
		})
	}
}

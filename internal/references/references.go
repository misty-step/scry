// Package references discovers public reading material without fetching result URLs.
package references

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

type Reference struct {
	Title, URL, Source, Summary string
}

type Finder interface {
	Find(context.Context, string) ([]Reference, error)
}

type Search struct {
	exaKey, braveKey string
	client           *http.Client
}

func New(exaKey, braveKey string) *Search {
	return &Search{
		exaKey: strings.TrimSpace(exaKey), braveKey: strings.TrimSpace(braveKey),
		client: &http.Client{Timeout: 2 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}},
	}
}

func (s *Search) Find(ctx context.Context, title string) ([]Reference, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var found []Reference
	var failures error
	for _, provider := range []struct {
		enabled bool
		search  func(context.Context, string) ([]Reference, error)
	}{
		{s.exaKey != "", s.exa},
		{s.braveKey != "", s.brave},
		{true, s.wikipedia},
	} {
		if !provider.enabled {
			continue
		}
		results, err := provider.search(ctx, title)
		failures = errors.Join(failures, err)
		found = Clean(append(found, results...))
		if len(found) >= 3 {
			return found, nil
		}
	}
	return found, failures
}

var markup = regexp.MustCompile(`<[^>]*>`)

func plain(value string, limit int) string {
	value = strings.Join(strings.Fields(html.UnescapeString(markup.ReplaceAllString(value, ""))), " ")
	if utf8.RuneCountInString(value) > limit {
		value = strings.TrimSpace(string([]rune(value)[:limit-1])) + "…"
	}
	return value
}

// Clean preserves provider ranking and keeps at most five distinct HTTP(S) links.
func Clean(input []Reference) []Reference {
	var output []Reference
	seen := map[string]bool{}
	for _, ref := range input {
		link, err := url.Parse(strings.TrimSpace(ref.URL))
		if err != nil || len(ref.URL) > 2048 || link.Hostname() == "" || link.User != nil ||
			(link.Scheme != "https" && link.Scheme != "http") {
			continue
		}
		key := strings.TrimPrefix(strings.ToLower(link.Host), "www.") + strings.TrimRight(link.EscapedPath(), "/")
		query := link.Query()
		for param := range query {
			if strings.HasPrefix(strings.ToLower(param), "utm_") || param == "gclid" || param == "fbclid" {
				query.Del(param)
			}
		}
		link.RawQuery = query.Encode()
		key += "?" + link.RawQuery
		ref.Title, ref.Summary = plain(ref.Title, 160), plain(ref.Summary, 180)
		if seen[key] || ref.Title == "" {
			continue
		}
		seen[key] = true
		ref.URL, ref.Source = link.String(), plain(ref.Source, 80)
		if ref.Source == "" {
			ref.Source = link.Hostname()
		}
		output = append(output, ref)
		if len(output) == 5 {
			break
		}
	}
	return output
}

func (s *Search) exa(ctx context.Context, title string) ([]Reference, error) {
	body, _ := json.Marshal(map[string]any{
		"query": title + " explanation, primary research or educational examples",
		"type":  "auto", "numResults": 8,
		"contents": map[string]bool{"highlights": true},
	})
	var out struct {
		Results []struct {
			Title, URL string
			Highlights []string
		}
	}
	err := s.request(ctx, "Exa", http.MethodPost, "https://api.exa.ai/search", "x-api-key", s.exaKey, body, &out)
	var refs []Reference
	for _, row := range out.Results {
		refs = append(refs, Reference{Title: row.Title, URL: row.URL, Summary: strings.Join(row.Highlights, " ")})
	}
	return refs, err
}

func (s *Search) brave(ctx context.Context, title string) ([]Reference, error) {
	params := url.Values{"q": {title + " explanation research examples"}, "count": {"8"}, "result_filter": {"web"}}
	var out struct {
		Web struct {
			Results []struct{ Title, URL, Description string }
		}
	}
	err := s.request(ctx, "Brave", http.MethodGet, "https://api.search.brave.com/res/v1/web/search?"+params.Encode(),
		"X-Subscription-Token", s.braveKey, nil, &out)
	var refs []Reference
	for _, row := range out.Web.Results {
		refs = append(refs, Reference{Title: row.Title, URL: row.URL, Summary: row.Description})
	}
	return refs, err
}

func (s *Search) wikipedia(ctx context.Context, title string) ([]Reference, error) {
	params := url.Values{"q": {title}, "limit": {"8"}}
	var out struct {
		Pages []struct{ Key, Title, Description, Excerpt string }
	}
	err := s.request(ctx, "Wikipedia", http.MethodGet, "https://en.wikipedia.org/w/rest.php/v1/search/page?"+params.Encode(),
		"", "", nil, &out)
	var refs []Reference
	for _, row := range out.Pages {
		if row.Key == "" || strings.EqualFold(row.Description, "Topics referred to by the same term") ||
			!wikiRelevant(title, row.Title+" "+row.Description+" "+row.Excerpt) {
			continue
		}
		summary := row.Description
		if summary == "" {
			summary = row.Excerpt
		}
		refs = append(refs, Reference{Title: row.Title, URL: "https://en.wikipedia.org/wiki/" + url.PathEscape(row.Key),
			Source: "Wikipedia", Summary: summary})
	}
	return refs, err
}

// Wikipedia matches individual words in multi-word searches. Require the
// defining terms to occur together in the result's visible metadata.
func wikiRelevant(title, result string) bool {
	terms := func(value string) []string {
		return strings.FieldsFunc(strings.ToLower(value), func(r rune) bool {
			return !unicode.IsLetter(r) && !unicode.IsNumber(r)
		})
	}
	wanted := map[string]bool{}
	for _, term := range terms(title) {
		switch term {
		case "a", "an", "and", "in", "of", "the", "to", "or":
		default:
			wanted[term] = true
		}
	}
	if len(wanted) < 2 {
		return true // Keep Wikipedia's ranking for single-word concepts.
	}
	initial := len(wanted)
	for _, term := range terms(html.UnescapeString(markup.ReplaceAllString(result, ""))) {
		delete(wanted, term)
	}
	return len(wanted)*3 <= initial
}

func (s *Search) request(ctx context.Context, provider, method, endpoint, keyHeader, key string, body []byte, out any) error {
	req, err := http.NewRequestWithContext(ctx, method, endpoint, bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("%s reference request invalid", provider)
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "Scry/1.0 (https://github.com/misty-step/scry)")
	if keyHeader != "" {
		req.Header.Set(keyHeader, key)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := s.client.Do(req)
	if err != nil {
		return fmt.Errorf("%s reference search unavailable", provider)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("%s reference search returned %d", provider, res.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(out); err != nil {
		return fmt.Errorf("%s reference search returned unreadable data", provider)
	}
	return nil
}

// Curated tops up a sparse search with hand-selected material when available.
func Curated(title string) []Reference {
	if !strings.EqualFold(title, "Elaborative Interrogation") {
		return nil
	}
	return []Reference{
		{"Improving Students’ Learning With Effective Learning Techniques", "https://doi.org/10.1177/1529100612453266", "Psychological Science in the Public Interest", "A research review with a section on elaborative interrogation."},
		{"Strengthening the Student Toolbox", "https://www.aft.org/sites/default/files/media/2014/dunlosky.pdf#page=8", "American Educator", "How to use elaborative interrogation and when it helps."},
		{"Study Strategies: Elaboration", "https://www.youtube.com/watch?v=gQRzW24KrDc", "The Learning Scientists", "A short video that shows how to ask why and connect ideas."},
		{"Elaborative interrogation", "https://en.wikipedia.org/wiki/Elaborative_interrogation", "Wikipedia", "A quick overview of the technique and its research."},
	}
}

// Fixture supplies representative offline search results in test mode.
type Fixture struct{}

func (Fixture) Find(_ context.Context, title string) ([]Reference, error) {
	if refs := Curated(title); len(refs) != 0 {
		return refs, nil
	}
	query := url.QueryEscape(title)
	return []Reference{
		{"Encyclopedia search for " + title, "https://en.wikipedia.org/w/index.php?search=" + query, "Wikipedia", ""},
		{"Research search for " + title, "https://scholar.google.com/scholar?q=" + query, "Google Scholar", ""},
		{"Educational videos about " + title, "https://www.youtube.com/results?search_query=" + query, "YouTube", ""},
	}, nil
}

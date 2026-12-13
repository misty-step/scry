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

	"scry/internal/studio"
)

type Reference struct {
	Title, URL, Source, Summary string
}

type Finder interface {
	Find(context.Context, studio.Topic) ([]Reference, error)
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

// CanSearchMedia reports whether a provider can search beyond the encyclopedia.
func (s *Search) CanSearchMedia() bool { return s.exaKey != "" || s.braveKey != "" }

func (s *Search) Find(ctx context.Context, topic studio.Topic) ([]Reference, error) {
	ctx, cancel := context.WithTimeout(ctx, 7*time.Second)
	defer cancel()
	if studio.IsOutlineChunk(topic.Title) && topic.Parent == "" && topic.Prompt == "" && topic.Answer == "" {
		return nil, nil
	}
	var found []Reference
	var failures error
	for _, provider := range []struct {
		enabled bool
		search  func(context.Context, string) ([]Reference, error)
	}{{s.exaKey != "", s.exa}, {s.braveKey != "", s.brave}} {
		if !provider.enabled {
			continue
		}
		type batch struct {
			refs []Reference
			err  error
		}
		var searches []chan batch
		for _, medium := range []string{"educational guide", "site:youtube.com/watch explainer", "reference chart or illustrated diagram"} {
			done := make(chan batch, 1)
			searches = append(searches, done)
			go func() {
				refs, err := provider.search(ctx, topic.Query()+" "+medium)
				done <- batch{refs, err}
			}()
		}
		for _, done := range searches {
			b := <-done
			found = append(found, b.refs...)
			failures = errors.Join(failures, b.err)
		}
		refs := Select(topic, found)
		if HasLearningMedia(refs) {
			return refs, nil
		}
	}
	wiki, err := s.wikipedia(ctx, topic.Query())
	refs := Select(topic, append(found, wiki...))
	if len(refs) > 0 {
		return refs, nil
	}
	return nil, errors.Join(failures, err)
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
	return cleanDistinct(input, 5)
}

func cleanDistinct(input []Reference, limit int) []Reference {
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
		if len(output) == limit {
			break
		}
	}
	return output
}

func (s *Search) exa(ctx context.Context, title string) ([]Reference, error) {
	body, _ := json.Marshal(map[string]any{
		"query": title,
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
	params := url.Values{"q": {title}, "count": {"8"}, "result_filter": {"web"}}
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
		if row.Key == "" || strings.EqualFold(row.Description, "Topics referred to by the same term") {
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
func termsMatch(title, result string) bool {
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
	if len(wanted) == 0 {
		return false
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

// Fixture supplies representative offline search results in test mode.
type Fixture struct{}

func (Fixture) Find(_ context.Context, topic studio.Topic) ([]Reference, error) {
	return Select(topic, Editorial(topic)), nil
}

const (
	DeliberatePractice = "Anders Ericsson’s deliberate practice"
	SpacingEffect      = "The spacing effect"
)

// TutorCardTopic keeps the reviewed card independent of its library grouping.
func TutorCardTopic(prompt, answer, concept string) studio.Topic {
	topic := studio.Topic{Prompt: prompt, Answer: answer}
	front := strings.ToLower(prompt)
	back := strings.ToLower(answer)
	switch {
	case strings.HasPrefix(front, "nato alphabet:"):
		topic.Title = "NATO phonetic alphabet"
	case (strings.Contains(front, "spacing effect") || strings.Contains(front, "distributed practice")) &&
		(strings.Contains(front, "cramming") || strings.Contains(front, "massed practice")) &&
		strings.Contains(back, "forget") && strings.Contains(back, "retriev"):
		topic.Title = SpacingEffect
	case strings.Contains(front, "deliberate practice"),
		strings.Contains(back, "deliberate practice"):
		topic.Title = DeliberatePractice
	case concept != "" && (strings.Contains(front, strings.ToLower(concept)) || strings.Contains(back, strings.ToLower(concept))):
		topic.Title = concept
	}
	return topic
}

func TutorEditorial(topic studio.Topic) []Reference {
	if topic.Title == SpacingEffect {
		return []Reference{
			{"Study Strategies: Spaced Practice", "https://www.youtube.com/watch?v=3WJYp98eys8", "The Learning Scientists", "See how to spread a week of study across shorter sessions."},
			{"Optimizing Distributed Practice", "https://pubmed.ncbi.nlm.nih.gov/19439395/", "Cepeda and colleagues", "How long should the gap be? Two experiments compare different schedules."},
		}
	}
	if topic.Title == DeliberatePractice {
		return []Reference{
			{"The Role of Deliberate Practice in the Acquisition of Expert Performance", "https://doi.org/10.1037/0033-295X.100.3.363", "Ericsson, Krampe and Tesch-Römer", "The original study describes deliberate practice in the training of musicians."},
			{"Why the Original Definition of Deliberate Practice Matters", "https://doi.org/10.3389/fpsyg.2019.02396", "Ericsson and Harwell", "How expert guidance, focused tasks and feedback distinguish deliberate practice."},
			{"Revisiting Ericsson, Krampe and Tesch-Römer’s Deliberate Practice Study", "https://pmc.ncbi.nlm.nih.gov/articles/PMC6731745/", "Royal Society Open Science", "A later study tests how different definitions of practice affect the results."},
		}
	}
	return Editorial(topic)
}

// SelectTutor checks discovery results against the card rather than its deck.
// When no named topic is available, require distinct card terms in the title.
func SelectTutor(topic studio.Topic, input []Reference) []Reference {
	editorial := map[string]bool{}
	for _, ref := range TutorEditorial(topic) {
		editorial[ref.URL] = true
	}
	cardTerms := TutorTerms(topic.Prompt + " " + topic.Answer)
	var selected []Reference
	for _, ref := range cleanDistinct(input, 0) {
		if mediumOf(ref) == "" {
			continue
		}
		title := strings.ToLower(ref.Title)
		switch {
		case editorial[ref.URL]:
		case topic.Title == DeliberatePractice:
			if !strings.Contains(title, "deliberate practice") {
				continue
			}
		case topic.Title != "":
			if !termsMatch(topic.Title, title) {
				continue
			}
		default:
			titleTerms := TutorTerms(title)
			matches := 0
			for term := range titleTerms {
				if cardTerms[term] {
					matches++
				}
			}
			if matches < 2 || matches*2 < len(titleTerms) {
				continue
			}
		}
		selected = append(selected, ref)
	}
	return cleanDistinct(selected, 3)
}

// TutorTerms supplies search terms for retrieving related readings and attempts.
func TutorTerms(text string) map[string]bool {
	terms := map[string]bool{}
	for _, word := range strings.FieldsFunc(strings.ToLower(text), func(r rune) bool { return !unicode.IsLetter(r) }) {
		switch word {
		case "about", "does", "explain", "from", "have", "that", "their", "this", "what", "when", "where", "which", "with", "would":
			continue
		}
		if len(word) >= 4 {
			terms[word] = true
		}
	}
	return terms
}

func (s *Search) FindTutor(ctx context.Context, topic studio.Topic) ([]Reference, error) {
	query := topic.Query() + " educational guide worked example"
	if s.exaKey != "" {
		refs, err := s.exa(ctx, query)
		if len(SelectTutor(topic, refs)) >= 2 || s.braveKey == "" {
			return refs, err
		}
		more, braveErr := s.brave(ctx, query)
		if len(refs)+len(more) != 0 {
			return append(refs, more...), nil
		}
		return nil, errors.Join(err, braveErr)
	}
	if s.braveKey != "" {
		return s.brave(ctx, query)
	}
	return nil, nil
}

func (s *Search) CanFindTutor() bool { return s.CanSearchMedia() }

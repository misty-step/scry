// Package atlas builds a bounded visual index of the learner's topics.
// Browsing has no side effects. Study owns priorities and the scheduler owns recall.
package atlas

import (
	"cmp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

type Concept struct {
	ID, Added    int64
	Name         string
	Stage, Cards int
}
type Topic struct {
	ID            int64
	Name          string
	Focus, Paused bool
	Concepts      []Concept `json:",omitempty"`
	Mix           [3]int
	Cards         int
	Field         string
}

type Query struct {
	Search, Group               string
	Priority, Currents, Literal bool
	Without                     bool
	TracePage                   int
	Stage, Page, Days           int
	Topic, Concept, Card        int64
	// Only read by the public example.
	Size  int
	Moves map[int64]int
}

type Group struct {
	Plate string
	Name  string
	Count int
	Mix   [3]int
}

// Neighbor is one existing cross-topic link, never a dependency.
type Neighbor struct {
	Topic          int64
	From, To, Name string
}
type Result struct {
	Neighbor                  *Neighbor `json:",omitempty"`
	Groups                    []Group
	Rows                      []Topic
	Mix                       [3]int
	Count, Cards, Page, Pages int
	Selected                  *Topic
	History                   *History
}

const PageSize = 24

// A local, inspectable set of related words for common subjects. Repeated
// terms in this person's library supply labels outside the vocabulary.
var fields = []struct{ name, words string }{
	{"Mind & memory", "mind memory memories memorization remembering remember forgetting forget recall retrieval spaced spacing rehearsal learning cognition cognitive psychology mental brain bjork sleep neuroscience attention reasoning bias judgment thinking"},
	{"Sky & navigation", "astronomy sky moon solar lunar star stars sun constellation celestial navigation navigating compass bearings orbit planets planet galaxy space cosmology polaris latitude longitude maps wayfinding sextant telescope parallax"},
	{"Earth & life", "earth nature life biology cells cell plants plant garden botany genetics dna ecology animal birds evolution species sea ocean wave tides climate weather water geology rocks forests fungi coral anatomy trees flower flowers"},
	{"Language & arts", "language alphabet languages writing rhetoric poetry poems verse literature grammar prose reading music harmony rhythm composition art color painting drawing design typography architecture latin spanish french japanese german words verbs metaphor"},
	{"History & society", "history faction powers ancient medieval world rome roman greece greek war politics political society government empires empire philosophy ethics religion creeds stoicism economics law culture civilizations democracy revolution dates"},
	{"Science & math", "science mathematics math algebra calculus geometry statistics probability physics electricity light energy mechanics quantum optics chemistry atoms molecules forces relativity equations inference bayesian logic models circuits"},
	{"Computing", "computing data structures algorithms programming computer software code python rust sql databases web systems network tcp networking distributed compilers typescript engineering computers machine ai neural linux"},
	{"Everyday skills", "everyday cooking kitchen recipes food baking bread coffee finance money investing business leadership habits fitness productivity photography chess travel"},
}
var vocabulary = func() map[string]string {
	m := map[string]string{}
	for _, f := range fields {
		for _, w := range strings.Fields(f.words) {
			m[w] = f.name
		}
	}
	return m
}()

func words(s string) []string {
	return strings.FieldsFunc(strings.ToLower(s), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
}
func label(t *Topic, freq map[string]int) string {
	score := map[string]int{}
	for _, w := range words(t.Name) {
		if k := vocabulary[w]; k != "" {
			score[k] += 4
		}
	}
	for _, c := range t.Concepts {
		if c.ID != t.ID {
			for _, w := range words(c.Name) {
				if k := vocabulary[w]; k != "" {
					score[k]++
				}
			}
		}
	}
	best := ""
	for _, f := range fields {
		if score[f.name] > score[best] {
			best = f.name
		}
	}
	if best != "" {
		return best
	}
	// Pick a word shared by other titles. Never invent a subject for a singleton.
	n := 1
	for _, w := range words(t.Name) {
		if freq[w] > n {
			best = w
			n = freq[w]
		}
	}
	if best == "" {
		return "Other topics"
	}
	first, n := utf8.DecodeRuneInString(best)
	return string(unicode.ToUpper(first)) + best[n:]
}

var fixedPlates = map[string]string{
	"Mind & memory": "brain", "Sky & navigation": "armillary", "Earth & life": "kingfisher",
	"Language & arts": "poet", "History & society": "temple", "Science & math": "microscope",
	"Computing": "computer", "Everyday skills": "mortar", "Other topics": "books",
}

// The vocabulary and repeated-title cap bound the subject grid at 24.
// Allocate the prints before filtering so a subject keeps its
// illustration during a search. Reserve recognizable motifs first.
func assignPlates(subjects map[string]string) {
	motifs := []string{"clockwork", "target", "balance", "pulley", "pomegranate", "icosahedron", "oak", "capital", "horse", "lighthouse", "waves", "crystal", "shell", "telescope", "rose"}
	suggested := map[string]string{"Agent": "clockwork", "Intent": "target", "Decision": "balance", "Harness": "pulley", "Core": "pomegranate", "Proof": "icosahedron", "Observatory": "telescope", "Habitat": "oak"}
	used := map[string]bool{}
	var remaining []string
	for name := range subjects {
		if p := fixedPlates[name]; p != "" {
			subjects[name] = p
			continue
		}
		if p := suggested[name]; p != "" {
			subjects[name] = p
			used[p] = true
			continue
		}
		remaining = append(remaining, name)
	}
	slices.Sort(remaining)
	for _, name := range remaining {
		for len(motifs) > 0 && used[motifs[0]] {
			motifs = motifs[1:]
		}
		subjects[name] = motifs[0]
		motifs = motifs[1:]
	}
}

func priority(t Topic) string {
	if t.Paused {
		return "Paused"
	}
	if t.Focus {
		return "In focus"
	}
	return "Active"
}

// Search neighborhoods are narrower than the visual groups. Art can sit
// beside music without a query for piano returning every painting.
var neighborhoods = func() map[string]int {
	sets := []string{
		"psychology psychological cognition cognitive mind mental thinking bias reasoning attention perception judgment",
		"learning study studying learn remember memory memories remembering memorization forgetting forget recall retrieval spacing rehearsal consolidation retention",
		"navigation navigating wayfinding bearings longitude latitude compass maps sextant celestial polaris",
		"astronomy sky planets planetary planet galaxy galaxies space cosmology lunar moon stars solar star parallax constellation celestial sun polaris",
		"ocean tides sea marine wave water tidal",
		"biology plant plants life cells botany genetics cell dna organisms ecology evolution",
		"earth weather geology climate cloud rocks",
		"music rhythm piano instrument instruments harmony sound harmonics melody",
		"literature language languages grammar prose poetry writing words metaphor verse rhetoric reading alphabet",
		"art painting drawing design architecture photography color typography",
		"government politics political civics liberty democracy republic constitutions constitution legislative powers faction law rights",
		"belief faith religious religion religions creeds creed theology christianity church bible islam judaism buddhism",
		"history ancient empire rome roman empires medieval greek revolution",
		"philosophy ethics stoicism aristotle socrates epistemology",
		"math mathematics probability statistics calculus algebra geometry numbers inference",
		"light physics energy optics electricity mechanics relativity quantum forces",
		"programming software code coding computing computer algorithms data sql python rust",
		"networks network networking protocol protocols tcp udp ip dns packet internet http ethernet",
		"cooking food culinary cook kitchen recipes baking baker bread temperature dough sourdough sauce",
		"business economics money investing finance financial savings banking markets",
	}
	m := map[string]int{}
	for i, set := range sets {
		for _, term := range strings.Fields(set) {
			m[term] |= 1 << i
		}
	}
	return m
}()

func matching(q Query, terms []string, t *Topic, c Concept) bool {
	if q.Concept != 0 && c.ID != q.Concept || q.Stage != 0 && c.Stage != q.Stage {
		return false
	}
	if strings.TrimSpace(q.Search) == "" {
		return true
	}
	text := strings.ToLower(t.Name + " " + c.Name)
	if q.Literal || len(terms) == 0 {
		return strings.Contains(text, strings.ToLower(strings.TrimSpace(q.Search)))
	}
	tokens := words(text)
	for _, w := range terms {
		if strings.Contains(text, w) || slices.Contains(words(t.Field), w) {
			continue
		}
		found := false
		if group := neighborhoods[w]; group != 0 {
			for _, token := range tokens {
				if neighborhoods[token]&group != 0 {
					found = true
					break
				}
			}
		}
		if !found {
			return false
		}
	}
	return true
}

// Index sends just one page of names and the distribution of every group.
// The ID set is used only when the reader requests curves.
func Index(all []Topic, q Query, created, now int64) (Result, []int64) {
	var out Result
	var ids []int64
	if q.Currents {
		ids = []int64{}
		out.History = newHistory(q.Days, created, now)
		out.History.TracePage = max(1, q.TracePage)
	}
	terms := words(q.Search)
	freq := map[string]int{}
	for _, t := range all {
		seen := map[string]bool{}
		for _, w := range words(t.Name) {
			if len(w) >= 4 && !strings.Contains(" from with into about what where which when your this that introduction basics guide learning ", " "+w+" ") && !seen[w] {
				freq[w]++
				seen[w] = true
			}
		}
	}
	// Bound the overview even if the library has thousands of repeated words.
	var common []string
	for w, n := range freq {
		if n > 1 {
			common = append(common, w)
		}
	}
	slices.SortFunc(common, func(a, b string) int { return cmp.Or(cmp.Compare(freq[b], freq[a]), cmp.Compare(a, b)) })
	for _, w := range common[min(len(common), 15):] {
		delete(freq, w)
	}
	subjects := map[string]string{}
	for i := range all {
		t := &all[i]
		t.Field = label(t, freq)
		subjects[t.Field] = ""
	}
	assignPlates(subjects)
	groups := map[string]*Group{}
	var rows []Topic
	for i := range all {
		t := &all[i]
		if q.Topic != 0 && q.Topic != t.ID {
			continue
		}
		key := t.Field
		if q.Priority {
			key = priority(*t)
		}
		row := *t
		row.Concepts = nil
		for _, c := range t.Concepts {
			if !matching(q, terms, t, c) {
				continue
			}
			row.Cards += c.Cards
			row.Mix[c.Stage-1]++
			if q.Topic != 0 {
				row.Concepts = append(row.Concepts, c)
			}
			if q.Group != "" && q.Group != key {
				continue
			}
			if ids != nil {
				ids = append(ids, c.ID)
				out.History.addArrival(c.Added, c.Name)
			}
		}
		if row.Mix == [3]int{} {
			continue
		}
		g := groups[key]
		if g == nil {
			g = &Group{Name: key, Plate: subjects[key]}
			groups[key] = g
		}
		g.Count++
		for i, n := range row.Mix {
			g.Mix[i] += n
		}
		if q.Group != "" && q.Group != key {
			continue
		}
		out.Count++
		out.Cards += row.Cards
		for i, n := range row.Mix {
			out.Mix[i] += n
		}
		if q.Topic != 0 {
			out.Selected = &row
		} else {
			rows = append(rows, row)
		}
	}
	for _, g := range groups {
		out.Groups = append(out.Groups, *g)
	}
	rank := func(name string) int {
		if !q.Priority {
			if name == "Other topics" {
				return 1
			}
			return 0
		}
		return slices.Index([]string{"In focus", "Active", "Paused"}, name)
	}
	slices.SortFunc(out.Groups, func(a, b Group) int {
		return cmp.Or(cmp.Compare(rank(a.Name), rank(b.Name)), cmp.Compare(b.Count, a.Count), cmp.Compare(a.Name, b.Name))
	})
	order := map[string]int{}
	for i, g := range out.Groups {
		order[g.Name] = i
	}
	slices.SortFunc(rows, func(a, b Topic) int {
		x, y := a.Field, b.Field
		if q.Priority {
			x, y = priority(a), priority(b)
		}
		return cmp.Or(cmp.Compare(order[x], order[y]), cmp.Compare(a.Name, b.Name), cmp.Compare(a.ID, b.ID))
	})
	n := len(rows)
	if out.Selected != nil {
		n = len(out.Selected.Concepts)
	}
	out.Pages = max(1, (n+PageSize-1)/PageSize)
	out.Page = min(max(1, q.Page), out.Pages)
	a := (out.Page - 1) * PageSize
	b := min(n, a+PageSize)
	if out.Selected != nil {
		out.Selected.Concepts = out.Selected.Concepts[a:b]
	} else {
		out.Rows = rows[a:b]
	}
	return out, ids
}

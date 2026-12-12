package references

import (
	"net/url"
	"regexp"
	"strings"

	"scry/internal/studio"
)

func Editorial(t studio.Topic) []Reference {
	if strings.EqualFold(t.Title, "NATO phonetic alphabet") || (studio.IsOutlineChunk(t.Title) && strings.EqualFold(t.Parent, "NATO phonetic alphabet")) {
		return []Reference{
			{"The ICAO spelling alphabet", "https://www.icao.int/sites/default/files/postalhistory/annex_10_aeronautical_telecommunications.htm", "ICAO", "How the NATO phonetic alphabet acquired its standard code words, including Uniform."},
			{"Learn the NATO Phonetic Alphabet", "https://www.youtube.com/watch?v=HfM4CMSr0TM", "SurvivalTech EU · YouTube", "Listen to the code words used to spell messages over radio."},
			{"NATO phonetic alphabet, codes and signals", "https://www.nato.int/content/dam/nato/webready/news/2010-2019/2017/12/21/20180111_nato-alphabet-sign-signal.pdf", "NATO", "A printable chart pairs each letter with its code word and pronunciation."},
		}
	}
	return Curated(t.Title)
}

var noise = regexp.MustCompile(`(?i)\b(wwe|tna|wrestling|sports?|football|basketball|entertainment|diacritic(?:al|s)?|caron|list of former)\b`)
var videoID = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)

// Format is a learner-facing label for a validated source.
func (r Reference) Format() string {
	switch mediumOf(r) {
	case "video":
		return "Video"
	case "visual":
		return "Visual"
	case "wiki":
		return "Reference"
	}
	if u, err := url.Parse(r.URL); err == nil && strings.HasSuffix(strings.ToLower(u.Path), ".pdf") {
		return "PDF"
	}
	return "Article"
}

func mediumOf(r Reference) string {
	u, err := url.Parse(r.URL)
	if err != nil {
		return ""
	}
	host := strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
	switch host {
	case "youtube.com", "m.youtube.com", "youtu.be":
		if (host == "youtu.be" && videoID.MatchString(strings.TrimPrefix(u.Path, "/"))) || (u.Path == "/watch" && videoID.MatchString(u.Query().Get("v"))) {
			return "video"
		}
		return ""
	}
	if host == "wikipedia.org" || strings.HasSuffix(host, ".wikipedia.org") {
		if strings.HasPrefix(u.Path, "/wiki/") {
			return "wiki"
		}
		return ""
	}
	if u.Query().Has("q") && strings.Contains(u.Path, "search") {
		return ""
	}
	for _, word := range []string{"diagram", "chart", "poster", "illustrated", "infographic"} {
		if strings.Contains(strings.ToLower(r.Title+" "+r.Summary), word) {
			return "visual"
		}
	}
	return "guide"
}

func HasLearningMedia(refs []Reference) bool {
	kinds := map[string]bool{}
	for _, r := range refs {
		kinds[mediumOf(r)] = true
	}
	return kinds["guide"] && kinds["video"] && kinds["visual"]
}

// Select applies the same deterministic gate to every provider before blending
// media. A reviewed editorial URL can use different terminology from its topic.
func Select(topic studio.Topic, input []Reference) []Reference {
	editorial := map[string]bool{}
	for _, r := range Editorial(topic) {
		editorial[r.URL] = true
	}
	context := strings.ToLower(topic.Query())
	groups := map[string][]Reference{}
	publishers := map[string]bool{}
	for _, r := range cleanDistinct(input, 0) {
		kind := mediumOf(r)
		metadata := strings.ToLower(r.Title + " " + r.Summary)
		screen := strings.ReplaceAll(metadata+" "+strings.ToLower(r.Source+" "+r.URL), "_", " ")
		if kind == "" || strings.Contains(screen, "disambiguation") || strings.Contains(screen, "topics referred to by the same term") {
			continue
		}
		mismatch := false
		for _, term := range noise.FindAllString(screen, -1) {
			if !strings.Contains(context, term) {
				mismatch = true
				break
			}
		}
		if mismatch {
			continue
		}
		if !editorial[r.URL] {
			anchor := topic.Title
			if studio.IsOutlineChunk(topic.Title) {
				anchor = topic.Parent
				if anchor == "" {
					anchor = topic.Prompt
				}
			}
			if strings.EqualFold(anchor, "NATO phonetic alphabet") && !strings.Contains(metadata, "nato") && !strings.Contains(metadata, "icao") && !strings.Contains(metadata, "radiotelephony") {
				continue
			}
			if studio.IsOutlineChunk(anchor) || !termsMatch(anchor, metadata) {
				continue
			}
		}
		u, _ := url.Parse(r.URL)
		publisher := kind + "/" + strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
		if !editorial[r.URL] && publishers[publisher] {
			continue
		}
		publishers[publisher] = true
		groups[kind] = append(groups[kind], r)
	}
	var out []Reference
	for i := 0; len(out) < 5; i++ {
		before := len(out)
		for _, k := range []string{"guide", "video", "visual", "wiki"} {
			if i < len(groups[k]) && (k != "wiki" || i == 0) && len(out) < 5 {
				out = append(out, groups[k][i])
			}
		}
		if before == len(out) {
			break
		}
	}
	return out
}

// VideoEmbed returns an external player link only for recognized YouTube IDs.
func VideoEmbed(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") {
		return ""
	}
	id := ""
	switch strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.") {
	case "youtube.com", "m.youtube.com":
		if u.Path == "/watch" {
			id = u.Query().Get("v")
		} else {
			id = strings.TrimPrefix(u.Path, "/embed/")
		}
	case "youtu.be":
		id = strings.TrimPrefix(u.Path, "/")
	}
	if !videoID.MatchString(id) {
		return ""
	}
	return "https://www.youtube-nocookie.com/embed/" + id
}

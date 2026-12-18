package atlas

import (
	"fmt"
	"strings"
)

// Each row names one topic and its five concepts. Large examples repeat
// the collection in numbered volumes and use weighted groups of cards.
var examples = []string{
	"Learning science|Delayed judgments of learning|Working memory|Retrieval practice|Spacing effect|Storage strength",
	"Sleep & memory|Sleep spindles|Consolidation|REM cycles|Circadian rhythm|Slow waves",
	"Psychology of attention|Inattentional blindness|Stroop effect|Priming|Selective attention|Dual tasks",
	"Mental models|Base rates|Map and territory|Inversion|Anchoring|Survivorship bias",
	"Celestial navigation|Polaris|Latitude|Sextant|Local noon|Dead reckoning",
	"Lunar cycles|Waxing crescent|Eclipse seasons|Earthshine|Synchronous rotation|Spring tides",
	"Solar system|Orbital periods|Gas giants|Asteroid belt|Axial tilt|Retrograde motion",
	"Stars & galaxies|Parallax|Redshift|Spectral classes|Supernovae|Spiral arms",
	"Ocean tides|Tidal range|Neap tides|Estuaries|Slack water|Amphidromic points",
	"Plant biology|Xylem|Phloem|Stomata|Pollination|Germination",
	"Weather systems|Cold fronts|Cloud layers|Pressure gradients|Dew point|Trade winds",
	"Earth history|Plate tectonics|Fossil record|Ice cores|Sedimentary rock|Volcanic arcs",
	"Ancient Rome|The Republic|The Senate|Punic wars|The Principate|Aqueducts",
	"Greek philosophy|Socratic method|Aristotle|Stoicism|Forms|Epicureanism",
	"Economic history|Guilds|Enclosure|Trade routes|Coinage|Industrialization",
	"Political theory|Social contract|Separation of powers|Federalism|Constitution|Rule of law",
	"Poetry & meter|Iamb|Caesura|Enjambment|Anaphora|Blank verse",
	"Music theory|Intervals|Triads|Cadences|Counterpoint|Modes",
	"The art of writing|Metaphor|Parallelism|Point of view|Active voice|Subtext",
	"Japanese grammar|Particles|Verb stems|Counters|Adjectives|Polite forms",
	"Probability|Bayes’ rule|Random variables|Independence|Expectation|Variance",
	"Light & optics|Refraction|Diffraction|Polarization|Interference|Total internal reflection",
	"Geometry|Similar triangles|Area|Tangents|Congruence|The unit circle",
	"Physics of sound|Harmonics|Standing waves|Frequency|Resonance|Doppler effect",
}

func Example(q Query, now int64) Result {
	n, weight := 24, 1
	switch q.Size {
	case 1:
		n = 1
	case 10000:
		n = 2000
	case 1000000:
		n = 2000
		weight = 100
	}
	topics := make([]Topic, n)
	for i := range topics {
		a := strings.Split(examples[i%len(examples)], "|")
		t := &topics[i]
		t.ID = int64(i + 1)
		t.Name = a[0]
		if n > 24 {
			t.Name += fmt.Sprintf(" · %02d", i/24+1)
		}
		t.Focus = i%13 == 0 && n > 1
		t.Paused = i%17 == 6
		if state, ok := q.Moves[t.ID]; ok {
			t.Focus = state&1 != 0
			t.Paused = state&2 != 0
		}
		for k, name := range a[1:] {
			id := int64(i*5 + k + 1)
			stage := 1 + (i*7+k*5+i*k)%3
			if i%4 == 2 || i%11 == 7 {
				stage = 1
			}
			if id == 1 {
				stage = 2
			}
			age := int64(3 + (id*43+id*id)%113)
			if stage == 1 {
				age = 1 + (id*17)%27
			}
			if id == 1 {
				age = 26
			}
			t.Concepts = append(t.Concepts, Concept{ID: id, Name: name, Added: now - age*day, Stage: stage, Cards: weight})
			if n == 1 {
				break
			}
		}
	}
	out, ids := Index(topics, q, now-120*day, now)
	if len(ids) == 0 {
		return out
	}
	selected := make(map[int64]bool, len(ids))
	for _, id := range ids {
		selected[id] = true
	}
	for _, t := range topics {
		for _, c := range t.Concepts {
			if !selected[c.ID] || q.Card != 0 && q.Card != c.ID {
				continue
			}
			line := Trace{ID: c.ID, Topic: t.ID, Concept: c.ID, Name: c.Name}
			if q.Without || c.Stage == 1 {
				if q.Without && c.Stage == 1 {
					line.Unreviewed = true
					out.History.WithoutEstimate(line)
				}
				continue
			}
			age := (now - c.Added) / day
			at := c.Added + day/2
			for j := int64(0); j < 4; j++ {
				stability := .45 + float64((c.ID*7+j*13)%13)/5
				v := "right"
				if j == 1 && c.ID%3 == 1 {
					v = "missed"
					stability = .65
				}
				if j == 3 && c.Stage == 3 {
					stability += 12
				}
				line.Events = append(line.Events, Review{at, stability, v})
				at += max(1, (age-1-c.ID%min(age-1, 13))/3) * day
				if at > now {
					break
				}
			}
			if q.Card != 0 {
				out.Cards = 1
				out.History.Add(line, 1)
			} else {
				out.History.Add(line, weight)
			}
		}
	}
	return out
}

package studio

import (
	"bytes"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"regexp"
	"sort"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"
)

// DiagramSchema names the step-diagram format: a hand-drawn plate (Rough.js
// in the browser) and 2–8 steps a learner moves through one at a time.
const DiagramSchema = "diagram_steps_v1"

// Limits Validate enforces. Captions are one short line: the diagram shows
// the idea and the words back it up, never a wall of prose.
const (
	DiagramMaxSteps    = 8
	DiagramMinSteps    = 2
	DiagramMaxElements = 90
	DiagramMaxLabel    = 12
	DiagramMaxCaption  = 110
	DiagramMaxText     = 32
	DiagramMaxAlt      = 300
	DiagramMaxBytes    = 32 << 10
)

// Diagram is one step diagram. It carries no colors, markup or script:
// tones name Quiet Focus tokens and every string reaches the page as text.
type Diagram struct {
	Schema   string           `json:"schema"`
	ID       string           `json:"id"`
	Concept  string           `json:"concept"`
	ViewBox  [2]float64       `json:"viewBox"`
	Alt      string           `json:"alt"`
	Elements []DiagramElement `json:"elements"`
	Steps    []DiagramStep    `json:"steps"`
}

// DiagramElement is one drawn thing. Which fields apply depends on Kind;
// Validate rejects a field its kind does not use.
type DiagramElement struct {
	ID   string `json:"id"`
	Kind string `json:"kind"`

	At     *Point    `json:"at,omitempty"`
	From   *Point    `json:"from,omitempty"`
	To     *Point    `json:"to,omitempty"`
	Along  *[2]Point `json:"along,omitempty"`
	W      float64   `json:"w,omitempty"`
	H      float64   `json:"h,omitempty"`
	R      float64   `json:"r,omitempty"`
	D      string    `json:"d,omitempty"`
	Bend   float64   `json:"bend,omitempty"`
	Offset float64   `json:"offset,omitempty"`
	Side   int       `json:"side,omitempty"`
	Text   string    `json:"text,omitempty"`
	Face   string    `json:"face,omitempty"`
	Size   float64   `json:"size,omitempty"`
	Weight int       `json:"weight,omitempty"`
	Anchor string    `json:"anchor,omitempty"`
	Tone   string    `json:"tone,omitempty"`
	Fill   string    `json:"fill,omitempty"`
	Paper  *bool     `json:"paper,omitempty"`
	Line   *bool     `json:"outline,omitempty"`
	Dash   bool      `json:"dash,omitempty"`
	Draw   bool      `json:"draw,omitempty"`
	Hot    bool      `json:"hot,omitempty"`
	Recede bool      `json:"recede,omitempty"`
	On     int       `json:"on,omitempty"`
	Off    int       `json:"off,omitempty"`
	Delay  int       `json:"delay,omitempty"`
	Dur    int       `json:"dur,omitempty"`
}

// DiagramStep is one stop: a short label for the timeline, one caption
// line, and what changes on the plate.
type DiagramStep struct {
	Label   string             `json:"label"`
	Caption string             `json:"caption"`
	Tone    map[string]string  `json:"tone,omitempty"`
	Move    map[string]Point   `json:"move,omitempty"`
	Ring    map[string]float64 `json:"ring,omitempty"`
	Travel  []DiagramTravel    `json:"travel,omitempty"`
}

// DiagramTravel flies a packet from one point to another once, on entry.
type DiagramTravel struct {
	ID    string `json:"id"`
	From  Point  `json:"from"`
	To    Point  `json:"to"`
	Delay int    `json:"delay,omitempty"`
	Dur   int    `json:"dur,omitempty"`
}

// Point is an [x, y] coordinate inside the diagram's viewBox.
type Point [2]float64

var (
	diagramIDPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,47}$`)
	elementIDPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9-]{0,31}$`)
	// SVG path data only: commands, numbers, separators. No url(), no
	// entities, nothing a browser could read as anything but geometry.
	pathPattern = regexp.MustCompile(`^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\- ]{1,800}$`)

	diagramKinds = map[string]bool{"box": true, "key": true, "text": true, "line": true, "arrow": true,
		"circle": true, "ring": true, "cross": true, "packet": true, "path": true}
	diagramFaces   = map[string]bool{"hand": true, "mono": true, "sans": true}
	diagramTones   = map[string]bool{"ink": true, "body": true, "muted": true, "faint": true, "signal": true, "right": true, "missed": true}
	diagramAnchors = map[string]bool{"start": true, "middle": true, "end": true}
)

// ParseDiagram decodes one spec strictly (no unknown fields, no trailing
// data, at most DiagramMaxBytes) and validates it.
func ParseDiagram(raw []byte) (*Diagram, error) {
	if len(raw) > DiagramMaxBytes {
		return nil, &DiagramError{Field: "diagram", Msg: fmt.Sprintf("A diagram is at most %d KB of JSON.", DiagramMaxBytes>>10)}
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	var d Diagram
	if err := dec.Decode(&d); err != nil {
		return nil, &DiagramError{Field: "diagram", Msg: "Send one diagram_steps_v1 JSON object with only its documented fields."}
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return nil, &DiagramError{Field: "diagram", Msg: "Send one diagram_steps_v1 JSON object with only its documented fields."}
	}
	if err := d.Validate(); err != nil {
		return nil, err
	}
	return &d, nil
}

// DiagramError names the field a spec got wrong, as a JSON path.
type DiagramError struct{ Field, Msg string }

func (e *DiagramError) Error() string { return e.Field + ": " + e.Msg }

func bad(field, format string, args ...any) error {
	return &DiagramError{Field: field, Msg: fmt.Sprintf(format, args...)}
}

// plain reports whether s is short, printable, single-line text: no control
// or format characters (bidi overrides included) and at most max runes.
func plain(s string, max int) bool {
	if !utf8.ValidString(s) || utf8.RuneCountInString(s) > max {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) || r == ' ' || r == ' ' {
			return false
		}
	}
	return true
}

func finite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }

// Validate checks every rule the renderer relies on, so a spec that passes
// always draws: unique ids, resolvable references, coordinates inside the
// 4:3 viewBox, known kinds, faces and tones, and short plain text.
func (d *Diagram) Validate() error {
	if d.Schema != DiagramSchema {
		return bad("schema", "Use %q.", DiagramSchema)
	}
	if !diagramIDPattern.MatchString(d.ID) {
		return bad("id", "Use 1–48 lowercase letters, digits and hyphens.")
	}
	if strings.TrimSpace(d.Concept) == "" || !plain(d.Concept, 120) {
		return bad("concept", "Name the concept in 1–120 characters of plain text.")
	}
	w, h := d.ViewBox[0], d.ViewBox[1]
	if !finite(w) || !finite(h) || w < 320 || w > 1200 || math.Abs(w*3-h*4) > 0.5 {
		return bad("viewBox", "Use a 4:3 [width, height] between 320 and 1200 wide, such as [560, 420].")
	}
	if strings.TrimSpace(d.Alt) == "" || !plain(d.Alt, DiagramMaxAlt) {
		return bad("alt", "Describe the whole diagram in 1–%d characters of plain text.", DiagramMaxAlt)
	}
	n := len(d.Steps)
	if n < DiagramMinSteps || n > DiagramMaxSteps {
		return bad("steps", "Use %d–%d steps.", DiagramMinSteps, DiagramMaxSteps)
	}
	if len(d.Elements) == 0 || len(d.Elements) > DiagramMaxElements {
		return bad("elements", "Use 1–%d elements.", DiagramMaxElements)
	}
	inside := func(p Point) bool {
		return finite(p[0]) && finite(p[1]) && p[0] >= 0 && p[1] >= 0 && p[0] <= w && p[1] <= h
	}
	kinds := map[string]string{}
	for i, e := range d.Elements {
		f := fmt.Sprintf("elements[%d]", i)
		if !elementIDPattern.MatchString(e.ID) {
			return bad(f+".id", "Use 1–32 letters, digits and hyphens.")
		}
		if _, dup := kinds[e.ID]; dup {
			return bad(f+".id", "%q is used twice.", e.ID)
		}
		if !diagramKinds[e.Kind] {
			return bad(f+".kind", "Use one of box, key, text, line, arrow, circle, ring, cross, packet or path.")
		}
		kinds[e.ID] = e.Kind
		if err := e.validate(f, n, inside); err != nil {
			return err
		}
	}
	for i, s := range d.Steps {
		f := fmt.Sprintf("steps[%d]", i)
		if strings.TrimSpace(s.Label) == "" || !plain(s.Label, DiagramMaxLabel) {
			return bad(f+".label", "Label the step in 1–%d characters.", DiagramMaxLabel)
		}
		if strings.TrimSpace(s.Caption) == "" || !plain(s.Caption, DiagramMaxCaption) {
			return bad(f+".caption", "Say the step in one line of 1–%d characters.", DiagramMaxCaption)
		}
		for _, id := range sortedKeys(s.Tone) {
			if _, ok := kinds[id]; !ok {
				return bad(f+".tone."+id, "No element has this id.")
			}
			if !diagramTones[s.Tone[id]] {
				return bad(f+".tone."+id, "Use ink, body, muted, faint, signal, right or missed.")
			}
		}
		for _, id := range sortedKeys(s.Move) {
			k, ok := kinds[id]
			if !ok || k == "packet" {
				return bad(f+".move."+id, "Move an element that exists and is not a packet.")
			}
			if !inside(s.Move[id]) {
				return bad(f+".move."+id, "Keep the point inside the viewBox.")
			}
		}
		for _, id := range sortedKeys(s.Ring) {
			if kinds[id] != "ring" {
				return bad(f+".ring."+id, "Fill only an element of kind ring.")
			}
			if v := s.Ring[id]; !finite(v) || v < 0 || v > 1 {
				return bad(f+".ring."+id, "Use a fill between 0 and 1.")
			}
		}
		if len(s.Travel) > 12 {
			return bad(f+".travel", "Fly at most 12 packets in one step.")
		}
		for j, t := range s.Travel {
			tf := fmt.Sprintf("%s.travel[%d]", f, j)
			if kinds[t.ID] != "packet" {
				return bad(tf+".id", "Fly only an element of kind packet.")
			}
			if !inside(t.From) || !inside(t.To) {
				return bad(tf, "Keep both points inside the viewBox.")
			}
			if t.Delay < 0 || t.Delay > 3000 || t.Dur < 0 || t.Dur > 3000 {
				return bad(tf, "Keep delay and dur between 0 and 3000 ms.")
			}
		}
	}
	return nil
}

func (e DiagramElement) validate(f string, steps int, inside func(Point) bool) error {
	needs := func(field string, ok bool) error {
		if !ok {
			return bad(f+"."+field, "A %s needs %s.", e.Kind, field)
		}
		return nil
	}
	unused := func(field string, set bool) error {
		if set {
			return bad(f+"."+field, "A %s does not use %s.", e.Kind, field)
		}
		return nil
	}
	size := func(v, lo, hi float64, field string) error {
		if !finite(v) || v < lo || v > hi {
			return bad(f+"."+field, "Use %s between %g and %g.", field, lo, hi)
		}
		return nil
	}
	point := func(field string, p *Point) error {
		if p != nil && !inside(*p) {
			return bad(f+"."+field, "Keep the point inside the viewBox.")
		}
		return nil
	}
	for _, c := range []struct {
		field string
		p     *Point
	}{{"at", e.At}, {"from", e.From}, {"to", e.To}} {
		if err := point(c.field, c.p); err != nil {
			return err
		}
	}
	if e.Along != nil {
		if !inside(e.Along[0]) || !inside(e.Along[1]) || e.Along[0] == e.Along[1] {
			return bad(f+".along", "Use two distinct points inside the viewBox.")
		}
	}
	if e.Text != "" && !plain(e.Text, DiagramMaxText) {
		return bad(f+".text", "Use at most %d characters of plain text.", DiagramMaxText)
	}
	if e.Face != "" && !diagramFaces[e.Face] {
		return bad(f+".face", "Use hand, mono or sans.")
	}
	if e.Tone != "" && !diagramTones[e.Tone] {
		return bad(f+".tone", "Use ink, body, muted, faint, signal, right or missed.")
	}
	if e.Anchor != "" && !diagramAnchors[e.Anchor] {
		return bad(f+".anchor", "Use start, middle or end.")
	}
	if e.Weight != 0 && e.Weight != 400 && e.Weight != 500 && e.Weight != 700 {
		return bad(f+".weight", "Use 400, 500 or 700.")
	}
	if e.Fill != "" && (e.Fill != "hatch" || (e.Kind != "box" && e.Kind != "key" && e.Kind != "circle")) {
		return bad(f+".fill", "Only a box, key or circle takes fill, and only \"hatch\".")
	}
	if e.Side != 0 && e.Side != -1 && e.Side != 1 {
		return bad(f+".side", "Use -1 (above) or 1 (below).")
	}
	if e.On < 0 || e.On > steps {
		return bad(f+".on", "Use a step between 1 and %d.", steps)
	}
	if e.Off != 0 && (e.Off <= max(e.On, 1) || e.Off > steps) {
		return bad(f+".off", "Leave on a later step, at most %d.", steps)
	}
	if e.Delay < 0 || e.Delay > 3000 || e.Dur < 0 || e.Dur > 3000 {
		return bad(f, "Keep delay and dur between 0 and 3000 ms.")
	}
	if e.Size != 0 {
		if err := size(e.Size, 8, 48, "size"); err != nil {
			return err
		}
	}
	if !finite(e.Bend) || math.Abs(e.Bend) > 400 || !finite(e.Offset) || math.Abs(e.Offset) > 200 {
		return bad(f, "Keep bend within ±400 and offset within ±200.")
	}
	switch e.Kind {
	case "box", "key":
		if err := needs("at", e.At != nil); err != nil {
			return err
		}
		if err := size(e.W, 4, 1200, "w"); err != nil {
			return err
		}
		if err := size(e.H, 4, 1200, "h"); err != nil {
			return err
		}
	case "circle":
		if err := needs("at", e.At != nil); err != nil {
			return err
		}
		if err := size(e.R, 2, 600, "r"); err != nil {
			return err
		}
	case "ring":
		if err := needs("at", e.At != nil); err != nil {
			return err
		}
		if err := size(e.R, 2, 600, "r"); err != nil {
			return err
		}
	case "cross":
		if err := needs("at", e.At != nil); err != nil {
			return err
		}
		if err := needs("size", e.Size != 0); err != nil {
			return err
		}
	case "text":
		if err := needs("at", e.At != nil); err != nil {
			return err
		}
		if err := needs("text", strings.TrimSpace(e.Text) != ""); err != nil {
			return err
		}
	case "line", "arrow":
		if err := needs("from", e.From != nil); err != nil {
			return err
		}
		if err := needs("to", e.To != nil); err != nil {
			return err
		}
		if *e.From == *e.To {
			return bad(f+".to", "Draw between two distinct points.")
		}
	case "path":
		if err := needs("d", pathPattern.MatchString(e.D)); err != nil {
			return err
		}
	case "packet":
		if err := size(e.W, 4, 200, "w"); err != nil {
			return err
		}
		if e.Text != "" {
			if err := size(e.H, 4, 200, "h"); err != nil {
				return err
			}
		}
	}
	if e.Kind != "path" {
		if err := unused("d", e.D != ""); err != nil {
			return err
		}
	}
	if e.Kind != "line" && e.Kind != "arrow" {
		if err := unused("from", e.From != nil); err != nil {
			return err
		}
		if err := unused("to", e.To != nil); err != nil {
			return err
		}
	}
	if e.Kind != "arrow" {
		if err := unused("bend", e.Bend != 0); err != nil {
			return err
		}
	}
	if e.Kind != "text" {
		if err := unused("along", e.Along != nil); err != nil {
			return err
		}
	}
	return nil
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

//go:embed diagrams/*.json
var diagramFiles embed.FS

type curatedDiagrams struct {
	list    []*Diagram
	byID    map[string]*Diagram
	byTitle map[string]*Diagram
}

// curated parses the reviewed, built-in diagrams once. A spec that fails
// validation is left out (and fails go test; see diagram_test.go).
var curated = sync.OnceValue(func() curatedDiagrams {
	c := curatedDiagrams{byID: map[string]*Diagram{}, byTitle: map[string]*Diagram{}}
	names, _ := fs.Glob(diagramFiles, "diagrams/*.json")
	sort.Strings(names)
	for _, name := range names {
		raw, err := diagramFiles.ReadFile(name)
		if err != nil {
			continue
		}
		d, err := ParseDiagram(raw)
		if err != nil {
			continue
		}
		c.list = append(c.list, d)
		c.byID[d.ID] = d
		c.byTitle[strings.ToLower(strings.TrimSpace(d.Concept))] = d
	}
	return c
})

// CuratedDiagrams lists the built-in diagrams in file order.
func CuratedDiagrams() []*Diagram { return append([]*Diagram(nil), curated().list...) }

// CuratedDiagramByID finds a built-in diagram by its id.
func CuratedDiagramByID(id string) (*Diagram, bool) {
	d, ok := curated().byID[id]
	return d, ok
}

// CuratedDiagram finds a built-in diagram by concept title, then by the
// concept's top-level topic title, case-insensitively, as CuratedLearn.
func CuratedDiagram(concept, topic string) (*Diagram, bool) {
	for _, key := range []string{concept, topic} {
		if d, ok := curated().byTitle[strings.ToLower(strings.TrimSpace(key))]; ok {
			return d, true
		}
	}
	return nil, false
}

// HasVisualSteps is the extra quality floor for a generated Learn plate:
// show actual geometry at entry and change more than just labels or tone.
func (d *Diagram) HasVisualSteps() bool {
	visible, changes := false, false
	geometry := make(map[string]bool, len(d.Elements))
	for _, e := range d.Elements {
		if e.Kind == "text" {
			continue
		}
		geometry[e.ID] = true
		visible = visible || e.On <= 1
		changes = changes || e.On > 1 || e.Off > 1
	}
	for i, step := range d.Steps {
		if i == 0 {
			continue
		}
		for id := range step.Move {
			changes = changes || geometry[id]
		}
		changes = changes || len(step.Ring) != 0 || len(step.Travel) != 0
	}
	return visible && changes
}

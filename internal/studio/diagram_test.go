package studio

import (
	"encoding/json"
	"errors"
	"io/fs"
	"strings"
	"testing"
)

// Every built-in step diagram parses strictly, validates, and is found by
// its concept title; a broken spec fails here, never at runtime.
func TestDiagram_CuratedSpecsAreValidAndFindable(t *testing.T) {
	names, err := fs.Glob(diagramFiles, "diagrams/*.json")
	if err != nil || len(names) < 3 {
		t.Fatalf("embedded diagrams = %v, %v", names, err)
	}
	for _, name := range names {
		raw, _ := diagramFiles.ReadFile(name)
		d, err := ParseDiagram(raw)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if !strings.HasSuffix(name, "/"+d.ID+".json") {
			t.Errorf("%s: id %q does not match its file name", name, d.ID)
		}
		if got, ok := CuratedDiagram(strings.ToUpper(d.Concept), ""); !ok || got.ID != d.ID {
			t.Errorf("%s is not found by its concept title", d.ID)
		}
		for i, s := range d.Steps {
			if strings.Count(s.Caption, ". ") > 1 {
				t.Errorf("%s step %d: a caption is one short line, not prose: %q", d.ID, i+1, s.Caption)
			}
		}
	}
	if len(CuratedDiagrams()) != len(names) {
		t.Fatalf("CuratedDiagrams = %d, want %d", len(CuratedDiagrams()), len(names))
	}
	for _, id := range []string{"tcp-three-way-handshake", "b-tree-node-split", "raft-leader-election"} {
		if _, ok := CuratedDiagramByID(id); !ok {
			t.Errorf("missing built-in diagram %s", id)
		}
	}
	if _, ok := CuratedDiagram("Raft leader election", ""); !ok {
		t.Error("lookup by title failed")
	}
	if d, ok := CuratedDiagram("Some concept", "TCP three-way handshake"); !ok || d.ID != "tcp-three-way-handshake" {
		t.Error("lookup falls back to the topic title")
	}
	if _, ok := CuratedDiagram("Spoons and cups", "Kitchen numbers"); ok {
		t.Error("a concept without a diagram must find none")
	}
}

func validSpec() map[string]any {
	return map[string]any{
		"schema": DiagramSchema, "id": "two-boxes", "concept": "Two boxes", "viewBox": []any{560, 420},
		"alt": "Box A points at box B.",
		"elements": []any{
			map[string]any{"id": "a", "kind": "box", "at": []any{120, 200}, "w": 120, "h": 50, "text": "A", "face": "hand"},
			map[string]any{"id": "b", "kind": "box", "at": []any{440, 200}, "w": 120, "h": 50, "text": "B", "on": 2},
			map[string]any{"id": "ab", "kind": "arrow", "from": []any{180, 200}, "to": []any{380, 200}, "on": 2, "draw": true},
			map[string]any{"id": "pk", "kind": "packet", "w": 12},
		},
		"steps": []any{
			map[string]any{"label": "A", "caption": "Box A stands alone."},
			map[string]any{"label": "B", "caption": "A points at B.", "tone": map[string]any{"ab": "signal"},
				"travel": []any{map[string]any{"id": "pk", "from": []any{180, 200}, "to": []any{380, 200}}}},
		},
	}
}

func specBytes(t *testing.T, m map[string]any) []byte {
	t.Helper()
	b, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// The validator refuses anything the renderer could not draw or that could
// carry markup: unknown fields, bad references, points off the plate, long
// or multi-line text, control characters, and non-geometry path data.
func TestDiagram_ValidateRejectsUnsafeOrBrokenSpecs(t *testing.T) {
	if _, err := ParseDiagram(specBytes(t, validSpec())); err != nil {
		t.Fatalf("valid spec refused: %v", err)
	}
	cases := []struct {
		name, field string
		edit        func(m map[string]any)
	}{
		{"unknown schema", "schema", func(m map[string]any) { m["schema"] = "v2" }},
		{"bad id", "id", func(m map[string]any) { m["id"] = "Bad ID" }},
		{"not 4:3", "viewBox", func(m map[string]any) { m["viewBox"] = []any{560, 560} }},
		{"one step", "steps", func(m map[string]any) { m["steps"] = m["steps"].([]any)[:1] }},
		{"long caption", "steps[0].caption", func(m map[string]any) {
			m["steps"].([]any)[0].(map[string]any)["caption"] = strings.Repeat("word ", 30)
		}},
		{"multi-line caption", "steps[0].caption", func(m map[string]any) {
			m["steps"].([]any)[0].(map[string]any)["caption"] = "one\ntwo"
		}},
		{"bidi override", "steps[0].label", func(m map[string]any) {
			m["steps"].([]any)[0].(map[string]any)["label"] = "A‮B"
		}},
		{"dangling tone", "steps[1].tone.nope", func(m map[string]any) {
			m["steps"].([]any)[1].(map[string]any)["tone"] = map[string]any{"nope": "signal"}
		}},
		{"unknown tone", "steps[1].tone.ab", func(m map[string]any) {
			m["steps"].([]any)[1].(map[string]any)["tone"] = map[string]any{"ab": "#ff0000"}
		}},
		{"travel a box", "steps[1].travel[0].id", func(m map[string]any) {
			m["steps"].([]any)[1].(map[string]any)["travel"].([]any)[0].(map[string]any)["id"] = "a"
		}},
		{"duplicate id", "elements[1].id", func(m map[string]any) { m["elements"].([]any)[1].(map[string]any)["id"] = "a" }},
		{"unknown kind", "elements[0].kind", func(m map[string]any) { m["elements"].([]any)[0].(map[string]any)["kind"] = "foreignObject" }},
		{"off the plate", "elements[0].at", func(m map[string]any) { m["elements"].([]any)[0].(map[string]any)["at"] = []any{900, 10} }},
		{"script path", "elements[4].d", func(m map[string]any) {
			m["elements"] = append(m["elements"].([]any), map[string]any{"id": "p", "kind": "path", "d": "M0 0 url(javascript:alert(1))"})
		}},
		{"markup text", "elements[0].text", func(m map[string]any) {
			m["elements"].([]any)[0].(map[string]any)["text"] = "</script><script>alert(1)</script>"
		}},
		{"on past the end", "elements[1].on", func(m map[string]any) { m["elements"].([]any)[1].(map[string]any)["on"] = 3 }},
		{"field its kind does not use", "elements[0].from", func(m map[string]any) {
			m["elements"].([]any)[0].(map[string]any)["from"] = []any{1, 1}
		}},
	}
	for _, c := range cases {
		m := validSpec()
		c.edit(m)
		_, err := ParseDiagram(specBytes(t, m))
		var de *DiagramError
		if !errors.As(err, &de) {
			t.Errorf("%s: accepted (err %v)", c.name, err)
			continue
		}
		if de.Field != c.field {
			t.Errorf("%s: field %q, want %q (%s)", c.name, de.Field, c.field, de.Msg)
		}
	}
	// Strict decoding: unknown fields, trailing data and oversize bodies.
	for name, raw := range map[string]string{
		"unknown field":  strings.Replace(string(specBytes(t, validSpec())), `"alt"`, `"onload":"x","alt"`, 1),
		"trailing value": string(specBytes(t, validSpec())) + `{}`,
		"inspect field":  strings.Replace(string(specBytes(t, validSpec())), `"kind":"box"`, `"kind":"box","inspect":true`, 1),
		"oversize":       `{"alt":"` + strings.Repeat("x", DiagramMaxBytes) + `"}`,
	} {
		if _, err := ParseDiagram([]byte(raw)); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

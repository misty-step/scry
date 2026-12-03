// Package product is Ring 1 of Scry's colocated evals: product, domain and
// in-app AI invariants, driven by the fixture corpus cases.jsonl.
//
// Every case names the failure or rule it comes from (origin) and runs
// against Scry's own packages: the FSRS state machine (internal/srs), the
// [SCHED-2] working set and its session override on a real SQLite store
// (internal/app, internal/store), card creation and Markdown card blocks
// (internal/app, internal/deck), the compact review lead (internal/web),
// and the grading contract: the Decisions acceptance gates, word-for-word
// exact texts, the shown why and the grading path through app.Answer
// (internal/ai, internal/exact).
//
// Offline (the default) needs no key and no network. Cases of kind
// grade_live run only with SCRY_EVAL_LIVE=1 and OPENROUTER_API_KEY set,
// against the production Jev judge; they spend money and are skipped
// otherwise.
package product

import (
	"bufio"
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
)

//go:embed cases.jsonl
var casesJSONL []byte

// Suite is the receipt suite name of Ring 1.
const Suite = "product"

// Case is one line of cases.jsonl.
type Case struct {
	ID     string          `json:"id"`
	Kind   string          `json:"kind"`
	Origin string          `json:"origin"` // the failure or rule this case comes from
	Input  json.RawMessage `json:"input"`
	Expect json.RawMessage `json:"expect"`
}

// Kinds are the case kinds the runner knows.
var Kinds = []string{
	"fsrs_transition", "sched2_working_set", "override_bounds", "review_lead", "clamp_explanation",
	"markdown_blocks", "markdown_roundtrip", "agent_items", "judge_gate", "exact_diff", "shown_why",
	"grade_path", "grade_live",
}

// Load reads the corpus: one JSON object per non-blank line, no unknown
// fields, unique ids, a known kind and an origin on every case.
func Load() ([]Case, error) {
	var out []Case
	seen := map[string]bool{}
	sc := bufio.NewScanner(bytes.NewReader(casesJSONL))
	sc.Buffer(make([]byte, 1<<20), 1<<20)
	n := 0
	for sc.Scan() {
		n++
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var c Case
		dec := json.NewDecoder(strings.NewReader(line))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&c); err != nil {
			return nil, fmt.Errorf("cases.jsonl line %d: %w", n, err)
		}
		switch {
		case c.ID == "" || c.Origin == "" || len(c.Input) == 0 || len(c.Expect) == 0:
			return nil, fmt.Errorf("cases.jsonl line %d: id, origin, input and expect are required", n)
		case seen[c.ID]:
			return nil, fmt.Errorf("cases.jsonl line %d: duplicate id %q", n, c.ID)
		case !knownKind(c.Kind):
			return nil, fmt.Errorf("cases.jsonl line %d: unknown kind %q", n, c.Kind)
		}
		seen[c.ID] = true
		out = append(out, c)
	}
	return out, sc.Err()
}

func knownKind(k string) bool {
	for _, v := range Kinds {
		if v == k {
			return true
		}
	}
	return false
}

// Decode reads raw strictly into v (no unknown fields).
func Decode(raw json.RawMessage, v any) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	return dec.Decode(v)
}

// Text is a fixture string: Text, then Repeat repeated Times, then Tail.
// It lets the corpus describe long inputs without pasting them.
type Text struct {
	Text   string `json:"text"`
	Repeat string `json:"repeat"`
	Times  int    `json:"times"`
	Tail   string `json:"tail"`
}

// String builds the fixture string.
func (t Text) String() string {
	return t.Text + strings.Repeat(t.Repeat, max(t.Times, 0)) + t.Tail
}

// UnmarshalJSON accepts a plain JSON string or the object form.
func (t *Text) UnmarshalJSON(b []byte) error {
	if len(b) > 0 && b[0] == '"' {
		return json.Unmarshal(b, &t.Text)
	}
	type plain Text
	var p plain
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&p); err != nil {
		return err
	}
	*t = Text(p)
	return nil
}

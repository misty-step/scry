package web

import (
	"errors"
	"testing"
)

// [AX-1] Pass 5. decodeJSON takes exactly one JSON object with no null in
// it, at any depth; anything else decodes into nothing.
func TestAX1_DecodeJSON_RefusesNullAndNonObjects(t *testing.T) {
	type review struct {
		ItemID *int64  `json:"item_id"`
		Answer *string `json:"answer"`
	}
	type item struct {
		Question string   `json:"question"`
		Tags     []string `json:"tags"`
	}
	type batch struct {
		Items []item `json:"items"`
	}
	refused := []struct {
		body string
		v    any
		null bool
	}{
		{`null`, &review{}, true},
		{"  null\n", &review{}, true},
		{`{"item_id": 1, "answer": null}`, &review{}, true},
		{`{"answer": null, "item_id": 1}`, &review{}, true},
		{`{"item_id": null, "answer": "x"}`, &review{}, true},
		{`{"items": null}`, &batch{}, true},
		{`{"items": [null]}`, &batch{}, true},
		{`{"items": [{"question": null}]}`, &batch{}, true},
		{`{"items": [{"question": "Q", "tags": ["a", null]}]}`, &batch{}, true},
		{`[]`, &review{}, false},
		{`"x"`, &review{}, false},
		{`7`, &review{}, false},
		{`true`, &review{}, false},
		{``, &review{}, false},
		{`{"item_id": 1, "answer": "x"} trailing`, &review{}, false},
		{`{"item_id": 1, "answer": "x"}{"answer": "y"}`, &review{}, false},
		{`{"item_id": 1, "answer": "x", "grade": "correct"}`, &review{}, false},
		{`{"item_id": "1", "answer": "x"}`, &review{}, false},
		{`{"item_id": 1, "answer": "x"`, &review{}, false},
	}
	for _, c := range refused {
		err := decodeJSON([]byte(c.body), c.v)
		if err == nil {
			t.Errorf("decodeJSON(%q) = nil, want an error", c.body)
			continue
		}
		if errors.Is(err, errNull) != c.null {
			t.Errorf("decodeJSON(%q) = %v; errNull = %v, want %v", c.body, err, errors.Is(err, errNull), c.null)
		}
	}
	// A string that reads "null" is a string, and a blank answer is an answer.
	for _, body := range []string{`{"item_id": 1, "answer": ""}`, `{"item_id": 1, "answer": "null"}`, "{\"item_id\": 1, \"answer\": \"x\"}\n  "} {
		var r review
		if err := decodeJSON([]byte(body), &r); err != nil || r.ItemID == nil || *r.ItemID != 1 || r.Answer == nil {
			t.Errorf("decodeJSON(%q) = %v, %+v", body, err, r)
		}
	}
	var b batch
	if err := decodeJSON([]byte(`{"items": [{"question": "Q", "tags": []}, {"question": "R"}]}`), &b); err != nil || len(b.Items) != 2 {
		t.Errorf("a nested batch without nulls: %v %+v", err, b)
	}
}

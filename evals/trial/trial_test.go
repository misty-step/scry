package trial

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func goodRow() map[string]any {
	return map[string]any{
		"schema": Schema, "ts": "2026-12-02T10:00:00Z", "repo": Repo, "suite": "product", "case_id": "c1",
		"commit": "abc123", "arm": "offline", "model": "none", "reasoning": "none", "trial": 1, "k": 1,
		"ok": true, "duration_ms": 1.5, "metrics": map[string]any{"checks": 2}, "failing_checks": []string{},
	}
}

func line(t *testing.T, m map[string]any) []byte {
	t.Helper()
	b, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestValidateLine_AcceptsTheSchemaAndRefusesEveryDeviation(t *testing.T) {
	if err := ValidateLine(line(t, goodRow())); err != nil {
		t.Fatalf("good row refused: %v", err)
	}
	for name, mutate := range map[string]func(m map[string]any){
		"missing key":            func(m map[string]any) { delete(m, "commit") },
		"unknown key":            func(m map[string]any) { m["extra"] = 1 },
		"wrong schema":           func(m map[string]any) { m["schema"] = "eval-trial/v2" },
		"wrong repo":             func(m map[string]any) { m["repo"] = "someone/else" },
		"empty suite":            func(m map[string]any) { m["suite"] = "" },
		"trial beyond k":         func(m map[string]any) { m["trial"] = 2 },
		"ok with failing check":  func(m map[string]any) { m["failing_checks"] = []string{"x"} },
		"failing without checks": func(m map[string]any) { m["ok"] = false },
		"null metrics":           func(m map[string]any) { m["metrics"] = nil },
		"string trial":           func(m map[string]any) { m["trial"] = "1" },
		"bad ts":                 func(m map[string]any) { m["ts"] = "yesterday" },
		"scry token in metrics":  func(m map[string]any) { m["metrics"] = map[string]any{"t": "scry_abcdefghijklmnopqrstuvwx"} },
		"provider key":           func(m map[string]any) { m["metrics"] = map[string]any{"t": "sk-or-v1-0123456789abcdef"} },
	} {
		m := goodRow()
		mutate(m)
		if err := ValidateLine(line(t, m)); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestScrubRemovesSecretShapes(t *testing.T) {
	in := `token scry_0123456789abcdefghijABCD and Authorization: Bearer abcdefghijkl and "password": "hunter22"`
	out := Scrub(in)
	for _, s := range []string{"scry_0123456789", "abcdefghijkl", "hunter22"} {
		if strings.Contains(out, s) {
			t.Errorf("Scrub left %q in %q", s, out)
		}
	}
}

func TestRunEmitsOneValidRowPerTrial(t *testing.T) {
	out := filepath.Join(t.TempDir(), "r.jsonl")
	t.Setenv("SCRY_EVAL_OUT", out)
	t.Setenv("SCRY_EVAL_K", "2")
	t.Setenv("SCRY_EVAL_COMMIT", "deadbeef")
	Run(t, "selftest", "passing-case", Offline, func(c *Case) {
		c.Check("one is one", 1 == 1, "")
		c.Metric("roundtrips", 3)
		c.Metric("leak", "Bearer scry_0123456789abcdefghijklmn")
	})
	s, err := ValidateFile(out)
	if err != nil {
		t.Fatal(err)
	}
	if s.Rows != 2 || s.Suites["selftest"].OK != 2 {
		t.Fatalf("summary = %+v", s.Suites["selftest"])
	}
	data, _ := os.ReadFile(out)
	if strings.Contains(string(data), "scry_0123456789") {
		t.Fatalf("receipt leaked a token: %s", data)
	}
	for i, l := range strings.Split(strings.TrimSpace(string(data)), "\n") {
		var r Receipt
		if err := json.Unmarshal([]byte(l), &r); err != nil {
			t.Fatal(err)
		}
		if r.Trial != i+1 || r.K != 2 || r.Metrics["roundtrips"] != float64(3) || r.Metrics["checks"] != float64(1) {
			t.Errorf("row %d = %+v", i, r)
		}
	}
}

func TestEmitIsSilentWithoutSCRY_EVAL_OUT(t *testing.T) {
	t.Setenv("SCRY_EVAL_OUT", "")
	rec := Receipt{Schema: "broken"}
	if err := Emit(rec); err != nil {
		t.Fatalf("Emit without SCRY_EVAL_OUT = %v, want nil", err)
	}
}

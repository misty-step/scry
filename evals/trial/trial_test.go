package trial

import (
	"encoding/json"
	"os"
	"os/exec"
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
		"null duration_ms":       func(m map[string]any) { m["duration_ms"] = nil },
		"null ok":                func(m map[string]any) { m["ok"] = nil },
		"null trial":             func(m map[string]any) { m["trial"] = nil },
		"null ts":                func(m map[string]any) { m["ts"] = nil },
		"null failing_checks":    func(m map[string]any) { m["failing_checks"] = nil },
		"negative duration":      func(m map[string]any) { m["duration_ms"] = -1 },
		"fractional trial":       func(m map[string]any) { m["trial"] = 1.5 },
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

// The raw rows below are what a hand-edited or hostile receipts file can
// carry that json.Marshal never writes.
const rawGood = `{"schema":"eval-trial/v1","ts":"2026-12-02T10:00:00Z","repo":"misty-step/scry","suite":"product","case_id":"c1","commit":"abc123","arm":"offline","model":"none","reasoning":"none","trial":1,"k":1,"ok":true,"duration_ms":1.5,"metrics":{"checks":2},"failing_checks":[]}`

func TestValidateLine_RefusesNullsDuplicateKeysAndEscapedSecrets(t *testing.T) {
	if err := ValidateLine([]byte(rawGood)); err != nil {
		t.Fatalf("good raw row refused: %v", err)
	}
	for name, row := range map[string]string{
		"duration_ms null":         strings.Replace(rawGood, `"duration_ms":1.5`, `"duration_ms":null`, 1),
		"ok null":                  strings.Replace(rawGood, `"ok":true`, `"ok":null`, 1),
		"k null":                   strings.Replace(rawGood, `"k":1`, `"k":null`, 1),
		"duplicate ok (last wins)": strings.Replace(rawGood, `"ok":true`, `"ok":false,"ok":true`, 1),
		"duplicate duration_ms":    strings.Replace(rawGood, `"duration_ms":1.5`, `"duration_ms":-5,"duration_ms":1.5`, 1),
		"duplicate metric key":     strings.Replace(rawGood, `{"checks":2}`, `{"checks":2,"checks":3}`, 1),
		"duplicate key, deep":      strings.Replace(rawGood, `{"checks":2}`, `{"a":[{"x":1,"x":2}]}`, 1),
		"case-variant key":         strings.Replace(rawGood, `"ok":true`, `"ok":true,"OK":true`, 1),
		"escaped scry token":       strings.Replace(rawGood, `{"checks":2}`, `{"t":"scry\u005fabcdefghijklmnopqrstuvwx"}`, 1),
		"escaped provider key":     strings.Replace(rawGood, `{"checks":2}`, `{"t":"sk\u002dor-v1-0123456789abcdef"}`, 1),
		"fully escaped token":      strings.Replace(rawGood, `{"checks":2}`, `{"t":"\u0073\u0063\u0072\u0079\u005f\u0061bcdefghijklmnopqrstuvwx"}`, 1),
		"escaped bearer":           strings.Replace(rawGood, `{"checks":2}`, `{"h":"Bearer\u0020abcdefghijkl"}`, 1),
		"escaped password key":     strings.Replace(rawGood, `{"checks":2}`, `{"pass\u0077ord":"hunter22"}`, 1),
		"secret as a metric key":   strings.Replace(rawGood, `{"checks":2}`, `{"scry_abcdefghijklmnopqrstuvwx":1}`, 1),
		"escaped commit":           strings.Replace(rawGood, `"commit":"abc123"`, `"commit":"sk\u002d0123456789abcdef"`, 1),
		"trailing second object":   rawGood + `{}`,
		"top-level null":           `null`,
		"top-level array":          `[` + rawGood + `]`,
	} {
		if err := ValidateLine([]byte(row)); err == nil {
			t.Errorf("%s: accepted %s", name, row)
		}
	}
}

func TestCheckRedactsTheTestLogAsWellAsTheReceipt(t *testing.T) {
	const token = "scry_0123456789abcdefghijABCD"
	out := Probe(t, func(c *Case) {
		c.Check("echo "+token, false, "server answered 401: {\"error\":\"token %s is not valid\", \"auth\":\"Bearer %s\"}", token, token)
		c.Fatal("fatal", errFor(token))
	})
	if !out.Failed || !out.Stopped || len(out.Failing) != 2 || len(out.Log) != 2 {
		t.Fatalf("outcome = %+v", out)
	}
	for _, s := range append(out.Failing, out.Log...) {
		if strings.Contains(s, "0123456789abcdefghij") {
			t.Errorf("leaked: %q", s)
		}
		if !strings.Contains(s, "[redacted]") {
			t.Errorf("not redacted: %q", s)
		}
	}
}

type errFor string

func (e errFor) Error() string { return "dial with " + string(e) }

// TestRunNeverPrintsATokenToGoTestOutput runs real `go test` children (this
// test binary, re-executed) whose case fails a check and panics with a
// token in the message, and reads exactly what Go test printed.
func TestRunNeverPrintsATokenToGoTestOutput(t *testing.T) {
	const token = "scry_LEAKCANARY0123456789abcdef"
	if mode := os.Getenv("SCRY_TRIAL_CHILD"); mode != "" {
		t.Setenv("SCRY_EVAL_OUT", os.Getenv("SCRY_TRIAL_CHILD_OUT"))
		Run(t, "selftest", "leaky-"+mode, Offline, func(c *Case) {
			switch mode {
			case "check":
				c.Check("auth.rejected", false, "body %s", `{"error":"token `+token+` revoked"}`)
			case "panic":
				panic("handler blew up holding " + token)
			}
		})
		return
	}
	for _, mode := range []string{"check", "panic"} {
		receipts := filepath.Join(t.TempDir(), "r.jsonl")
		cmd := exec.Command(os.Args[0], "-test.run=^TestRunNeverPrintsATokenToGoTestOutput$", "-test.v")
		cmd.Env = append(os.Environ(), "SCRY_TRIAL_CHILD="+mode, "SCRY_TRIAL_CHILD_OUT="+receipts)
		out, err := cmd.CombinedOutput()
		if err == nil {
			t.Errorf("%s: the child passed; it must fail:\n%s", mode, out)
		}
		if strings.Contains(string(out), "LEAKCANARY") {
			t.Errorf("%s: Go test output leaked the token:\n%s", mode, out)
		}
		if !strings.Contains(string(out), "[redacted]") {
			t.Errorf("%s: Go test output does not show the redaction:\n%s", mode, out)
		}
		data, rerr := os.ReadFile(receipts)
		if rerr != nil || strings.Contains(string(data), "LEAKCANARY") || !strings.Contains(string(data), `"ok":false`) {
			t.Errorf("%s: receipt %q (err %v)", mode, data, rerr)
		}
		if _, verr := ValidateFile(receipts); verr != nil {
			t.Errorf("%s: receipt invalid: %v", mode, verr)
		}
	}
}

package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const okRow = `{"schema":"eval-trial/v1","ts":"2026-12-02T10:00:00Z","repo":"misty-step/scry","suite":"ax","case_id":"g1","commit":"abc","arm":"offline","model":"test-judge","reasoning":"none","trial":1,"k":1,"ok":true,"duration_ms":2,"metrics":{},"failing_checks":[]}`
const badRow = `{"schema":"eval-trial/v1","ts":"2026-12-02T10:00:00Z","repo":"misty-step/scry","suite":"product","case_id":"c1","commit":"abc","arm":"offline","model":"none","reasoning":"none","trial":1,"k":1,"ok":false,"duration_ms":2,"metrics":{},"failing_checks":["lead: got x"]}`

func write(t *testing.T, s string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "r.jsonl")
	if err := os.WriteFile(p, []byte(s), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestValidateSummarizesAndSetsExitCodes(t *testing.T) {
	var out bytes.Buffer
	if err := run([]string{"--validate", write(t, okRow+"\n")}, &out, &out); err != nil {
		t.Fatalf("valid passing file: %v\n%s", err, out.String())
	}
	if !strings.Contains(out.String(), "1 valid eval-trial/v1 rows") {
		t.Errorf("summary = %s", out.String())
	}
	out.Reset()
	err := run([]string{"--validate", write(t, okRow+"\n"+badRow+"\n")}, &out, &out)
	var e exitErr
	if !errors.As(err, &e) || e.code != 1 || !strings.Contains(out.String(), "FAIL product/c1/trial-1") {
		t.Errorf("failing row: err %v, out %s", err, out.String())
	}
	err = run([]string{"--validate", write(t, `{"schema":"eval-trial/v1"}`+"\n")}, &out, &out)
	if !errors.As(err, &e) || e.code != 2 {
		t.Errorf("invalid row: err %v", err)
	}
	if err := run([]string{"--suites", "nope"}, &out, &out); !errors.As(err, &e) || e.code != 2 {
		t.Errorf("unknown suite: err %v", err)
	}
}

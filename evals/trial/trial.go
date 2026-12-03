// Package trial records colocated eval cases as eval-trial/v1 receipts.
//
// A suite (evals/product, evals/ax) runs each case as an ordinary Go
// subtest through Run. Every case collects hard checks (any failure fails
// the test and the receipt) and diagnostic metrics (never fail anything).
// When SCRY_EVAL_OUT names a file, one JSON line per case trial is appended
// to it; when it is unset, nothing is written and the cases are plain
// regression tests under `go test ./...`.
//
// Environment:
//
//	SCRY_EVAL_OUT     append eval-trial/v1 JSONL rows to this file
//	SCRY_EVAL_K       trials per case (default 1)
//	SCRY_EVAL_COMMIT  commit to record (default: git rev-parse HEAD)
//
// Receipts are secret-free by construction: they carry ids, booleans,
// counts, durations and check names written by the suites; every string a
// suite records is also passed through Scrub, which removes anything shaped
// like a Scry API token or provider key, and Validate refuses a row that
// still has one.
package trial

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"runtime/debug"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// Schema is the receipt schema every row carries.
const Schema = "eval-trial/v1"

// Repo is the repository every row names.
const Repo = "misty-step/scry"

// Receipt is one eval-trial/v1 row: one trial of one case.
type Receipt struct {
	Schema        string         `json:"schema"`
	TS            string         `json:"ts"`
	Repo          string         `json:"repo"`
	Suite         string         `json:"suite"`
	CaseID        string         `json:"case_id"`
	Commit        string         `json:"commit"`
	Arm           string         `json:"arm"`
	Model         string         `json:"model"`
	Reasoning     string         `json:"reasoning"`
	Trial         int            `json:"trial"`
	K             int            `json:"k"`
	OK            bool           `json:"ok"`
	DurationMS    float64        `json:"duration_ms"`
	Metrics       map[string]any `json:"metrics"`
	FailingChecks []string       `json:"failing_checks"`
}

// Arm says what a suite ran against. Offline arms use Scry's own test-mode
// adapters and need no key or network.
type Arm struct {
	Name      string // e.g. "offline", "live"
	Model     string // the model that judged, or "none"
	Reasoning string // reasoning setting, or "none"
}

// Offline is the default arm: deterministic, no model provider.
var Offline = Arm{Name: "offline", Model: "none", Reasoning: "none"}

// Case is one trial of one eval case in progress.
type Case struct {
	t       testing.TB
	mu      sync.Mutex
	metrics map[string]any
	failing []string
	checks  int
}

// Check records one hard check. A false check fails the test and lands in
// the receipt's failing_checks as "name: detail". The name and detail are
// scrubbed once, and that same scrubbed text is what both the receipt and
// the Go test output (t.Errorf) carry: a response body or log tail that
// echoes a token cannot leak it through either.
func (c *Case) Check(name string, ok bool, format string, args ...any) bool {
	c.t.Helper()
	c.mu.Lock()
	c.checks++
	c.mu.Unlock()
	if ok {
		return true
	}
	safeName, detail := Scrub(name), Scrub(fmt.Sprintf(format, args...))
	msg := safeName
	if detail != "" {
		msg += ": " + detail
	}
	c.mu.Lock()
	c.failing = append(c.failing, msg)
	c.mu.Unlock()
	c.t.Errorf("check %s failed: %s", safeName, detail)
	return false
}

// Metric records one diagnostic metric. Metrics never fail a case.
// Strings are scrubbed; numbers must be finite.
func (c *Case) Metric(name string, v any) {
	switch x := v.(type) {
	case string:
		v = Scrub(x)
	case float64:
		if math.IsNaN(x) || math.IsInf(x, 0) {
			v = nil
		}
	}
	c.mu.Lock()
	c.metrics[name] = v
	c.mu.Unlock()
}

// Add increments an integer metric.
func (c *Case) Add(name string, n int) {
	c.mu.Lock()
	cur, _ := c.metrics[name].(int)
	c.metrics[name] = cur + n
	c.mu.Unlock()
}

// Fatal records a failing check and stops the case.
func (c *Case) Fatal(name string, err error) {
	c.t.Helper()
	c.Check(name, false, "%v", err)
	c.t.FailNow()
}

// T is the test the case runs in.
func (c *Case) T() testing.TB { return c.t }

// K is how many trials each case runs (SCRY_EVAL_K, default 1, at most 20).
func K() int {
	k, err := strconv.Atoi(strings.TrimSpace(os.Getenv("SCRY_EVAL_K")))
	if err != nil || k < 1 {
		return 1
	}
	return min(k, 20)
}

// Run runs one case K() times as subtests named trial-N and records a
// receipt for each trial. The case's own failures fail the test; a panic
// or FailNow inside fn is still recorded as a failing trial (a panic fails
// the trial with its scrubbed message rather than crashing the binary).
func Run(t *testing.T, suite, caseID string, arm Arm, fn func(c *Case)) {
	t.Helper()
	k := K()
	for i := 1; i <= k; i++ {
		name := caseID
		if k > 1 {
			name = fmt.Sprintf("%s/trial-%d", caseID, i)
		}
		t.Run(name, func(t *testing.T) {
			c := &Case{t: t, metrics: map[string]any{}}
			start := time.Now()
			completed := false
			defer func() {
				r := recover()
				if r != nil {
					// A panic is not re-raised: Go would print the original
					// value (and a token it quotes) even after a scrubbed
					// re-panic. It fails this trial instead, with the
					// scrubbed value and stack in the test log.
					msg := "panic: " + Scrub(fmt.Sprintf("%v", r))
					c.failing = append(c.failing, msg)
					t.Errorf("%s\n%s", msg, Scrub(string(debug.Stack())))
				} else if !completed && len(c.failing) == 0 {
					c.failing = append(c.failing, "aborted: the case stopped before finishing")
				}
				c.metrics["checks"] = c.checks
				rec := Receipt{
					Schema: Schema, TS: time.Now().UTC().Format(time.RFC3339Nano), Repo: Repo,
					Suite: suite, CaseID: caseID, Commit: Commit(), Arm: arm.Name, Model: arm.Model,
					Reasoning: arm.Reasoning, Trial: i, K: k, OK: len(c.failing) == 0 && !t.Failed(),
					DurationMS: float64(time.Since(start).Microseconds()) / 1000, Metrics: c.metrics,
					FailingChecks: c.failing,
				}
				if rec.FailingChecks == nil {
					rec.FailingChecks = []string{}
				}
				if !rec.OK && len(rec.FailingChecks) == 0 {
					rec.FailingChecks = []string{"test failed outside a named check"}
				}
				if err := Emit(rec); err != nil {
					t.Errorf("eval receipt: %v", err)
				}
			}()
			fn(c)
			completed = true
		})
	}
}

var (
	commitOnce sync.Once
	commit     string
)

// Commit is the commit receipts record: SCRY_EVAL_COMMIT, else the module's
// git HEAD, else "unknown".
func Commit() string {
	commitOnce.Do(func() {
		if v := strings.TrimSpace(os.Getenv("SCRY_EVAL_COMMIT")); v != "" {
			commit = Scrub(v)
			return
		}
		out, err := exec.Command("git", "rev-parse", "HEAD").Output()
		if v := strings.TrimSpace(string(out)); err == nil && v != "" {
			commit = v
			return
		}
		commit = "unknown"
	})
	return commit
}

var emitMu sync.Mutex

// Emit validates rec and appends it as one line to SCRY_EVAL_OUT. It does
// nothing when SCRY_EVAL_OUT is unset. Each row is a single O_APPEND write,
// so test binaries of several packages can share one file.
func Emit(rec Receipt) error {
	path := strings.TrimSpace(os.Getenv("SCRY_EVAL_OUT"))
	if path == "" {
		return nil
	}
	line, err := json.Marshal(rec)
	if err != nil {
		return err
	}
	if err := ValidateLine(line); err != nil {
		return fmt.Errorf("refusing to write an invalid receipt: %w", err)
	}
	emitMu.Lock()
	defer emitMu.Unlock()
	if dir := filepath.Dir(path); dir != "" {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return err
		}
	}
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0o644)
	if err != nil {
		return err
	}
	if _, err := f.Write(append(line, '\n')); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}

// secretShapes are things that must never appear in a receipt: Scry API
// tokens, provider keys, bearer headers and passwords.
var secretShapes = regexp.MustCompile(`scry_[A-Za-z0-9_\-]{16,}|sk-[A-Za-z0-9_\-]{12,}|(?i)bearer\s+[A-Za-z0-9_\-\.]{8,}|(?i)password["':=\s]+[^\s"',}]{4,}`)

// Scrub removes anything shaped like a secret from s.
func Scrub(s string) string {
	return secretShapes.ReplaceAllString(s, "[redacted]")
}

// required are the top-level keys of a row, in schema order.
var required = []string{"schema", "ts", "repo", "suite", "case_id", "commit", "arm", "model", "reasoning",
	"trial", "k", "ok", "duration_ms", "metrics", "failing_checks"}

// ValidateLine checks one JSONL row against eval-trial/v1 strictly: exactly
// the schema's keys with the right types (none of them null), no key
// repeated in any object, trial within 1..k, a failing row with at least
// one failing check and a passing row with none, and no secret-shaped
// string anywhere: not in the raw bytes, not in any decoded key or value
// (so a JSON escape such as "scry\u005f..." cannot hide one), and not in
// the row re-encoded without escapes.
func ValidateLine(line []byte) error {
	if err := noDuplicateKeys(line); err != nil {
		return err
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(line, &raw); err != nil {
		return fmt.Errorf("not a JSON object: %w", err)
	}
	if raw == nil {
		return errors.New("not a JSON object: null")
	}
	for _, k := range required {
		v, ok := raw[k]
		if !ok {
			return fmt.Errorf("missing key %q", k)
		}
		if string(bytes.TrimSpace(v)) == "null" {
			return fmt.Errorf("%s is null", k)
		}
	}
	if len(raw) != len(required) {
		var extra []string
		for k := range raw {
			if !contains(required, k) {
				extra = append(extra, k)
			}
		}
		sort.Strings(extra)
		return fmt.Errorf("unknown keys %v", extra)
	}
	var r Receipt
	dec := json.NewDecoder(strings.NewReader(string(line)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&r); err != nil {
		return fmt.Errorf("wrong type: %w", err)
	}
	if string(raw["metrics"]) == "null" || string(raw["failing_checks"]) == "null" {
		return errors.New("metrics and failing_checks must be an object and an array, not null")
	}
	switch {
	case r.Schema != Schema:
		return fmt.Errorf("schema %q, want %q", r.Schema, Schema)
	case r.Repo != Repo:
		return fmt.Errorf("repo %q, want %q", r.Repo, Repo)
	case r.Suite == "" || r.CaseID == "" || r.Commit == "" || r.Arm == "" || r.Model == "" || r.Reasoning == "":
		return errors.New("suite, case_id, commit, arm, model and reasoning must be non-empty")
	case r.K < 1 || r.Trial < 1 || r.Trial > r.K:
		return fmt.Errorf("trial %d of k %d", r.Trial, r.K)
	case r.DurationMS < 0 || math.IsNaN(r.DurationMS):
		return fmt.Errorf("duration_ms %v", r.DurationMS)
	case r.OK && len(r.FailingChecks) > 0:
		return errors.New("ok row lists failing checks")
	case !r.OK && len(r.FailingChecks) == 0:
		return errors.New("failing row lists no failing check")
	}
	if _, err := time.Parse(time.RFC3339Nano, r.TS); err != nil {
		return fmt.Errorf("ts: %w", err)
	}
	if secretShapes.Match(line) {
		return errors.New("row contains a secret-shaped string")
	}
	var decoded any
	dec = json.NewDecoder(bytes.NewReader(line))
	dec.UseNumber()
	if err := dec.Decode(&decoded); err != nil {
		return fmt.Errorf("not a JSON object: %w", err)
	}
	if secretIn(decoded) {
		return errors.New("row contains a secret-shaped string (JSON-escaped)")
	}
	var plain bytes.Buffer
	enc := json.NewEncoder(&plain)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(decoded); err != nil || secretShapes.Match(plain.Bytes()) {
		return errors.New("row contains a secret-shaped string (JSON-escaped)")
	}
	return nil
}

// secretIn reports whether any decoded key or string value is secret-shaped.
func secretIn(v any) bool {
	switch x := v.(type) {
	case string:
		return secretShapes.MatchString(x)
	case map[string]any:
		for k, e := range x {
			if secretShapes.MatchString(k) || secretIn(e) {
				return true
			}
		}
	case []any:
		for _, e := range x {
			if secretIn(e) {
				return true
			}
		}
	}
	return false
}

// noDuplicateKeys walks the JSON tokens of line and refuses an object that
// names a key twice (encoding/json would silently keep the last one, so
// `"ok":false,...,"ok":true` would read as a passing row).
func noDuplicateKeys(line []byte) error {
	dec := json.NewDecoder(bytes.NewReader(line))
	dec.UseNumber()
	var walk func(path string) error
	walk = func(path string) error {
		tok, err := dec.Token()
		if err != nil {
			return fmt.Errorf("not a JSON object: %w", err)
		}
		switch tok {
		case json.Delim('{'):
			seen := map[string]bool{}
			for dec.More() {
				kt, err := dec.Token()
				if err != nil {
					return fmt.Errorf("not a JSON object: %w", err)
				}
				k, _ := kt.(string)
				if seen[k] {
					return fmt.Errorf("duplicate key %q in %s", k, path)
				}
				seen[k] = true
				if err := walk(path + "." + k); err != nil {
					return err
				}
			}
			_, err = dec.Token() // '}'
		case json.Delim('['):
			for i := 0; dec.More(); i++ {
				if err := walk(fmt.Sprintf("%s[%d]", path, i)); err != nil {
					return err
				}
			}
			_, err = dec.Token() // ']'
		}
		if err != nil {
			return fmt.Errorf("not a JSON object: %w", err)
		}
		return nil
	}
	if err := walk("row"); err != nil {
		return err
	}
	if _, err := dec.Token(); err != io.EOF {
		return errors.New("not a JSON object: trailing data after the row")
	}
	return nil
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

// Summary counts the rows of a receipts file by suite.
type Summary struct {
	Rows   int
	Suites map[string]*SuiteSummary
}

// SuiteSummary is one suite's rows.
type SuiteSummary struct {
	Rows, OK int
	Cases    map[string]bool
	Failing  []string // case_id/trial-N of each failing row
}

// ValidateFile validates every row of a JSONL receipts file and summarizes
// it. Blank lines are not allowed: every line is a row.
func ValidateFile(path string) (Summary, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return Summary{}, err
	}
	s := Summary{Suites: map[string]*SuiteSummary{}}
	lines := strings.Split(strings.TrimSuffix(string(data), "\n"), "\n")
	if len(data) == 0 {
		return s, errors.New("no rows")
	}
	for i, l := range lines {
		if err := ValidateLine([]byte(l)); err != nil {
			return s, fmt.Errorf("line %d: %w", i+1, err)
		}
		var r Receipt
		_ = json.Unmarshal([]byte(l), &r)
		ss := s.Suites[r.Suite]
		if ss == nil {
			ss = &SuiteSummary{Cases: map[string]bool{}}
			s.Suites[r.Suite] = ss
		}
		s.Rows++
		ss.Rows++
		ss.Cases[r.CaseID] = true
		if r.OK {
			ss.OK++
		} else {
			ss.Failing = append(ss.Failing, fmt.Sprintf("%s/trial-%d", r.CaseID, r.Trial))
		}
	}
	return s, nil
}

// Outcome is what a probed case did: whether it failed, the failing checks
// its receipt would carry, and every message it wrote to the test log.
type Outcome struct {
	Failed  bool
	Stopped bool // FailNow (or Fatal) ended the case early
	Failing []string
	Log     []string
}

// probeTB is the testing.TB a probed case runs on: failures are recorded
// instead of failing the real test; everything else (TempDir, Cleanup,
// Name) is the real test's.
type probeTB struct {
	testing.TB
	mu      sync.Mutex
	failed  bool
	stopped bool
	log     []string
}

func (p *probeTB) Helper() {}
func (p *probeTB) Fail() {
	p.mu.Lock()
	p.failed = true
	p.mu.Unlock()
}
func (p *probeTB) Failed() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.failed
}
func (p *probeTB) record(s string) {
	p.mu.Lock()
	p.log = append(p.log, s)
	p.mu.Unlock()
}
func (p *probeTB) Logf(format string, args ...any)   { p.record(fmt.Sprintf(format, args...)) }
func (p *probeTB) Log(args ...any)                   { p.record(fmt.Sprintln(args...)) }
func (p *probeTB) Errorf(format string, args ...any) { p.Logf(format, args...); p.Fail() }
func (p *probeTB) Error(args ...any)                 { p.Log(args...); p.Fail() }
func (p *probeTB) Fatalf(format string, args ...any) { p.Errorf(format, args...); p.FailNow() }
func (p *probeTB) Fatal(args ...any)                 { p.Error(args...); p.FailNow() }
func (p *probeTB) FailNow() {
	p.Fail()
	p.mu.Lock()
	p.stopped = true
	p.mu.Unlock()
	runtime.Goexit()
}
func (p *probeTB) SkipNow()                         { runtime.Goexit() }
func (p *probeTB) Skip(args ...any)                 { runtime.Goexit() }
func (p *probeTB) Skipf(format string, args ...any) { runtime.Goexit() }

// Probe runs fn as a case without failing t and reports what it did. It
// exists for tests that prove a check fails closed: that a 503 or a
// missing field fails the case (and how), rather than passing it.
func Probe(t testing.TB, fn func(c *Case)) Outcome {
	p := &probeTB{TB: t}
	c := &Case{t: p, metrics: map[string]any{}}
	done := make(chan struct{})
	go func() {
		defer close(done)
		fn(c)
	}()
	<-done
	p.mu.Lock()
	defer p.mu.Unlock()
	c.mu.Lock()
	defer c.mu.Unlock()
	return Outcome{Failed: p.failed, Stopped: p.stopped, Failing: append([]string(nil), c.failing...), Log: append([]string(nil), p.log...)}
}

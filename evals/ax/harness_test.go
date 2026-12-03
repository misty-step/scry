package ax

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"math"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"

	"scry/evals/trial"
	"scry/internal/ai"
	"scry/internal/alert"
	"scry/internal/app"
	"scry/internal/auth"
	"scry/internal/billing"
	"scry/internal/speech"
	"scry/internal/srs"
	"scry/internal/store"
	"scry/internal/web"
)

// arm is what every AX goal runs against: Scry's own test-mode grading
// chain, deterministic and offline.
var arm = trial.Arm{Name: "offline", Model: ai.FakeJudgeModel, Reasoning: "none"}

// countingModel is Scry's test-mode model, counting judge calls so a goal
// can prove an answer was judged (and charged) exactly once.
type countingModel struct {
	*ai.Fake
	mu    sync.Mutex
	calls int
}

func (m *countingModel) Judge(ctx context.Context, in ai.JudgeInput) (ai.Judgment, ai.Usage, error) {
	m.mu.Lock()
	m.calls++
	m.mu.Unlock()
	return m.Fake.Judge(ctx, in)
}

func (m *countingModel) judgeCalls() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.calls
}

// server is one real Scry: the production HTTP handler on a loopback TCP
// listener, over its own temporary SQLite database, with a clock the goal
// controls (so a "tomorrow" can be reached without waiting).
type server struct {
	tc    *trial.Case
	URL   string
	app   *app.App
	st    *store.Store
	model *countingModel
	mu    sync.Mutex
	clock time.Time
}

func newServer(tc *trial.Case) *server {
	t := tc.T()
	dbPath := filepath.Join(t.TempDir(), "scry.db")
	st, err := store.Open(dbPath)
	if err != nil {
		tc.Fatal("server.open", err)
	}
	log := slog.New(slog.NewJSONHandler(io.Discard, nil))
	s := &server{tc: tc, st: st, model: &countingModel{Fake: &ai.Fake{Log: log}}, clock: time.Date(2026, 11, 17, 9, 0, 0, 0, time.UTC)}
	cfg := app.DefaultConfig()
	cfg.TestMode = true
	s.app = &app.App{
		Store: st, Auth: &auth.Local{DB: st.DB(), Cost: bcrypt.MinCost}, Pay: billing.Fake{}, Model: s.model,
		Explainer: &ai.FakeExplainer{}, Bridger: &ai.FakeBridger{}, Speech: speech.Fake{}, Alert: &alert.Recorder{},
		Log: log, Now: s.now, Cfg: cfg,
	}
	srv := httptest.NewServer(withFault(web.New(s.app, log)))
	s.URL = srv.URL
	if ip := net.ParseIP(strings.Split(strings.TrimPrefix(srv.URL, "http://"), ":")[0]); !tc.Check("server.loopback", ip != nil && ip.IsLoopback(), "the eval server listens on %s, not loopback", srv.URL) {
		srv.Close()
		t.FailNow()
	}
	t.Cleanup(func() {
		srv.Close()
		s.app.WaitDrafts()
		st.Close()
	})
	tc.Metric("server", "web.New on "+strings.TrimPrefix(srv.URL, "http://")+", temp SQLite")
	return s
}

func (s *server) now() time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.clock
}

func (s *server) advance(d time.Duration) {
	s.mu.Lock()
	s.clock = s.clock.Add(d)
	s.mu.Unlock()
}

// script makes the test-mode judge hand out these verdicts in turn,
// whatever the answer says (as SCRY_TEST_JUDGMENTS does for `make run`).
func (s *server) script(vs ...srs.Verdict) { s.model.Fake.Verdicts = vs }

// learner signs a learner up (which opens their no-card trial, a live
// plan) and hands back an API token, as Settings → API Tokens would. The
// token stays in memory: it is never logged or put in a receipt.
func (s *server) learner(email string) string {
	ctx := context.Background()
	u, err := s.app.SignUp(ctx, email, "correct horse battery staple", "UTC")
	if err != nil {
		s.tc.Fatal("server.signup", err)
	}
	tok, err := s.app.CreateAgentToken(ctx, u.ID, "cold agent")
	if err != nil {
		s.tc.Fatal("server.token", err)
	}
	return tok
}

// call is one HTTP round trip an agent made.
type call struct {
	Method, Path string
	Status       int
	Latency      time.Duration
}

// agent is a cold agent's HTTP client: the base URL and a token, nothing
// else. It records every round trip for the AX metrics.
type agent struct {
	tc    *trial.Case
	base  string
	token string
	c     *http.Client
	mu    sync.Mutex
	calls []call
}

func newAgent(tc *trial.Case, base, token string) *agent {
	return &agent{tc: tc, base: base, token: token, c: &http.Client{Timeout: 30 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

// resp is one answer, decoded.
type resp struct {
	Status int
	Raw    []byte
	Body   map[string]any // nil unless the body is a JSON object
}

// Err is the {"error": "..."} sentence of an error body.
func (r resp) Err() string {
	s, _ := r.Body["error"].(string)
	return s
}

func (a *agent) do(method, path string, body any) resp {
	return a.doHeaders(method, path, body, map[string]string{"Authorization": "Bearer " + a.token})
}

// doHeaders sends one request. body may be nil, a string (sent as is) or
// any value (sent as JSON).
func (a *agent) doHeaders(method, path string, body any, headers map[string]string) resp {
	var rd io.Reader
	switch b := body.(type) {
	case nil:
	case string:
		rd = strings.NewReader(b)
	case []byte:
		rd = bytes.NewReader(b)
	default:
		raw, err := json.Marshal(b)
		if err != nil {
			a.tc.Fatal("agent.encode", err)
		}
		rd = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, a.base+path, rd)
	if err != nil {
		a.tc.Fatal("agent.request", err)
	}
	if rd != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		if v != "" {
			req.Header.Set(k, v)
		}
	}
	start := time.Now()
	res, err := a.c.Do(req)
	if err != nil {
		a.tc.Fatal("agent.http", err)
	}
	raw, _ := io.ReadAll(res.Body)
	res.Body.Close()
	lat := time.Since(start)
	a.mu.Lock()
	a.calls = append(a.calls, call{Method: method, Path: path, Status: res.StatusCode, Latency: lat})
	a.mu.Unlock()
	r := resp{Status: res.StatusCode, Raw: raw}
	_ = json.Unmarshal(raw, &r.Body)
	return r
}

// report records the agent's round-trip metrics on the case.
func (a *agent) report(prefix string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	var lats []float64
	errs4, errs5 := 0, 0
	total := 0.0
	for _, c := range a.calls {
		ms := float64(c.Latency.Microseconds()) / 1000
		lats = append(lats, ms)
		total += ms
		switch {
		case c.Status >= 500:
			errs5++
		case c.Status >= 400:
			errs4++
		}
	}
	sort.Float64s(lats)
	pct := func(p float64) float64 {
		if len(lats) == 0 {
			return 0
		}
		return lats[min(len(lats)-1, int(p*float64(len(lats))))]
	}
	a.tc.Metric(prefix+"http_roundtrips", len(a.calls))
	a.tc.Metric(prefix+"http_4xx", errs4)
	a.tc.Metric(prefix+"http_5xx", errs5)
	a.tc.Metric(prefix+"latency_ms_total", math.Round(total*1000)/1000)
	a.tc.Metric(prefix+"latency_ms_p50", pct(0.5))
	a.tc.Metric(prefix+"latency_ms_p95", pct(0.95))
	if len(lats) > 0 {
		a.tc.Metric(prefix+"latency_ms_max", lats[len(lats)-1])
	}
}

func (a *agent) roundtrips() int {
	a.mu.Lock()
	defer a.mu.Unlock()
	return len(a.calls)
}

// JSON helpers for the loosely typed bodies a cold agent reads.

func obj(v any) map[string]any { m, _ := v.(map[string]any); return m }
func list(v any) []any         { l, _ := v.([]any); return l }
func num(v any) int64          { f, _ := v.(float64); return int64(f) }
func str(v any) string         { s, _ := v.(string); return s }

// dig walks nested objects by key.
func dig(v any, keys ...string) any {
	for _, k := range keys {
		v = obj(v)[k]
	}
	return v
}

// actionable reports whether an error sentence tells an agent what to do:
// it is a sentence (not empty, not a bare code) and names at least one of
// the hints (a field, an example shape, a limit, the route to call).
func actionable(msg string, hints ...string) bool {
	if len(strings.TrimSpace(msg)) < 12 {
		return false
	}
	if len(hints) == 0 {
		return true
	}
	for _, h := range hints {
		if strings.Contains(msg, h) {
			return true
		}
	}
	return false
}

// Fail-closed reads. A goal that compares a before and an after state, or
// acts on the ids a create returned, must never treat an error answer or a
// missing field as "nothing changed": these helpers fail the case at once.

// must sends one request and stops the case unless it answered want with a
// JSON object body.
func (a *agent) must(name string, want int, method, path string, body any) resp {
	a.tc.T().Helper()
	r := a.do(method, path, body)
	if !a.tc.Check(name+".status", r.Status == want, "%s %s answered %d, want %d: %s", method, path, r.Status, want, tail(string(r.Raw), 300)) ||
		!a.tc.Check(name+".json_object", r.Body != nil, "%s %s did not answer a JSON object: %s", method, path, tail(string(r.Raw), 300)) {
		a.tc.T().FailNow()
	}
	return r
}

// snapshot is a learner's items, ideas and reviews as one canonical JSON
// string, read from GET /api/v1/export. Anything but a 200 whose tables
// object holds all three as arrays stops the case: a 503 can never pass
// as an unchanged library.
type snapshot struct {
	JSON                  string
	Items, Ideas, Reviews int
}

func (a *agent) snapshot(name string) snapshot {
	a.tc.T().Helper()
	r := a.must(name+".export", 200, "GET", "/api/v1/export?format=json", nil)
	tables, ok := r.Body["tables"].(map[string]any)
	if !a.tc.Check(name+".export_tables", ok, "export has no tables object: %s", tail(string(r.Raw), 300)) {
		a.tc.T().FailNow()
	}
	pick := map[string]any{}
	n := map[string]int{}
	for _, k := range []string{"items", "ideas", "reviews"} {
		rows, isList := tables[k].([]any)
		if !a.tc.Check(name+".export_"+k, isList, "export tables.%s is %T, not an array", k, tables[k]) {
			a.tc.T().FailNow()
		}
		pick[k], n[k] = rows, len(rows)
	}
	raw, err := json.Marshal(pick)
	if err != nil {
		a.tc.Fatal(name+".export_encode", err)
	}
	return snapshot{JSON: string(raw), Items: n["items"], Ideas: n["ideas"], Reviews: n["reviews"]}
}

// statsNum reads one number from GET /api/v1/stats and stops the case
// unless the answer is a 200 carrying that number.
func (a *agent) statsNum(name, query string, keys ...string) int64 {
	a.tc.T().Helper()
	r := a.must(name+".stats", 200, "GET", "/api/v1/stats"+query, nil)
	v, ok := dig(r.Body, keys...).(float64)
	if !a.tc.Check(name+".stats_field", ok, "stats has no number at %s: %s", strings.Join(keys, "."), tail(string(r.Raw), 300)) {
		a.tc.T().FailNow()
	}
	return int64(v)
}

// createdIDs checks a POST /api/v1/items answer: 201, added == want, and
// exactly want ids, each a distinct positive integer. Anything else stops
// the case; a goal can never "succeed" by skipping the steps that needed
// the ids.
func createdIDs(tc *trial.Case, name string, r resp, want int) []int64 {
	tc.T().Helper()
	raw := list(r.Body["ids"])
	ok := tc.Check(name+".201", r.Status == 201, "status %d: %s", r.Status, tail(string(r.Raw), 300))
	ok = tc.Check(name+".added", num(r.Body["added"]) == int64(want), "added %v, want %d: %s", r.Body["added"], want, tail(string(r.Raw), 300)) && ok
	ok = tc.Check(name+".ids", want > 0 && len(raw) == want, "%d ids, want exactly %d: %s", len(raw), want, tail(string(r.Raw), 300)) && ok
	seen := map[int64]bool{}
	var ids []int64
	for _, v := range raw {
		f, isNum := v.(float64)
		id := int64(f)
		ok = tc.Check(name+".id_valid", isNum && f == float64(id) && id > 0 && !seen[id], "id %v is not a new positive integer", v) && ok
		seen[id] = true
		ids = append(ids, id)
	}
	if !ok {
		tc.T().FailNow()
	}
	return ids
}

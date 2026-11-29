package cli_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"

	"scry/internal/ai"
	"scry/internal/alert"
	"scry/internal/app"
	"scry/internal/auth"
	"scry/internal/billing"
	"scry/internal/cli"
	"scry/internal/speech"
	"scry/internal/srs"
	"scry/internal/store"
	"scry/internal/web"
)

// [AX-2] scry-cli: an agent operates Scry end to end from a shell, against
// a real Scry server (the same web.Server production runs, with the
// test-mode adapters), with --json on every command, a named exit code
// for every kind of failure, and a token that is never printed.

var ctx = context.Background()

// world is a running Scry and a clock.
type world struct {
	t     *testing.T
	app   *app.App
	store *store.Store
	srv   *httptest.Server
	model *ai.Fake
	logs  *lockedBuffer
	mu    sync.Mutex
	clock time.Time
	hits  atomic.Int64 // requests the server has seen ([AX-3]: a refused tool call sends none)
}

type lockedBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *lockedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

func newWorld(t *testing.T) *world {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "scry.db"))
	if err != nil {
		t.Fatal(err)
	}
	w := &world{t: t, store: st, logs: &lockedBuffer{}, clock: time.Date(2026, 11, 17, 9, 0, 0, 0, time.UTC)}
	cfg := app.DefaultConfig()
	cfg.TestMode = true
	log := slog.New(slog.NewJSONHandler(w.logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	w.model = &ai.Fake{Log: log}
	w.app = &app.App{Store: st, Auth: &auth.Local{DB: st.DB(), Cost: bcrypt.MinCost}, Pay: billing.Fake{}, Model: w.model,
		Explainer: &ai.FakeExplainer{}, Speech: speech.Fake{}, Alert: &alert.Recorder{}, Log: log, Now: w.now, Cfg: cfg}
	h := web.New(w.app, log)
	w.srv = httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		w.hits.Add(1)
		h.ServeHTTP(rw, r)
	}))
	t.Cleanup(func() {
		w.srv.Close()
		w.app.WaitDrafts()
		st.Close()
	})
	return w
}

func (w *world) now() time.Time {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.clock
}

func (w *world) advance(d time.Duration) {
	w.mu.Lock()
	w.clock = w.clock.Add(d)
	w.mu.Unlock()
}

// learner signs someone up and returns an API token of theirs.
func (w *world) learner(email string) string {
	w.t.Helper()
	u, err := w.app.SignUp(ctx, email, "correct horse", "UTC")
	if err != nil {
		w.t.Fatal(err)
	}
	token, err := w.app.CreateAgentToken(ctx, u.ID, "agent")
	if err != nil {
		w.t.Fatal(err)
	}
	return token
}

// result is what one scry-cli run left behind.
type result struct {
	code     int
	out, err string
}

// cli runs scry-cli against the world's server with a token.
func (w *world) cli(token string, args ...string) result { return w.cliIn(token, "", args...) }

func (w *world) cliIn(token, stdin string, args ...string) result {
	return runCLI(map[string]string{"SCRY_URL": w.srv.URL, "SCRY_API_TOKEN": token}, stdin, args...)
}

func runCLI(env map[string]string, stdin string, args ...string) result {
	var out, errb bytes.Buffer
	code := cli.Run(cli.Env{Args: args, Getenv: func(k string) string { return env[k] }, Stdin: strings.NewReader(stdin), Stdout: &out, Stderr: &errb})
	return result{code, out.String(), errb.String()}
}

// object parses a --json success: exactly one JSON object on stdout, one
// line, and nothing on stderr.
func object(t *testing.T, r result) map[string]any {
	t.Helper()
	if r.code != 0 || r.err != "" {
		t.Fatalf("exit %d, stderr %q, stdout %q", r.code, r.err, r.out)
	}
	if strings.Count(r.out, "\n") != 1 || !strings.HasSuffix(r.out, "\n") {
		t.Fatalf("--json must print exactly one line, got %q", r.out)
	}
	var m map[string]any
	if err := json.Unmarshal([]byte(r.out), &m); err != nil {
		t.Fatalf("--json output is not one JSON object: %v\n%s", err, r.out)
	}
	return m
}

// failure parses a --json failure: nothing on stdout, one JSON object on
// stderr carrying the error, the exit code and (when there is one) the
// HTTP status.
func failure(t *testing.T, r result, code int) map[string]any {
	t.Helper()
	if r.code != code {
		t.Fatalf("exit %d, want %d (stderr %q)", r.code, code, r.err)
	}
	if r.out != "" {
		t.Fatalf("a failure must print nothing on stdout, got %q", r.out)
	}
	var m map[string]any
	if err := json.Unmarshal([]byte(r.err), &m); err != nil {
		t.Fatalf("--json failure is not one JSON object on stderr: %v\n%s", err, r.err)
	}
	if m["error"] == "" || int(m["exit"].(float64)) != code {
		t.Fatalf("failure body = %v", m)
	}
	return m
}

func sub(t *testing.T, m map[string]any, key string) map[string]any {
	t.Helper()
	v, ok := m[key].(map[string]any)
	if !ok {
		t.Fatalf("%q is not an object in %v", key, m)
	}
	return v
}

func arr(t *testing.T, m map[string]any, key string) []any {
	t.Helper()
	v, ok := m[key].([]any)
	if !ok {
		t.Fatalf("%q is not a list in %v", key, m)
	}
	return v
}

func num(v any) int64 {
	switch n := v.(type) {
	case int64:
		return n
	case int:
		return int64(n)
	}
	f, _ := v.(float64)
	return int64(f)
}

func idStr(v any) string { return fmt.Sprint(num(v)) }

// The whole loop an agent runs, in --json: look, add, find, study, be
// graded, ask why, edit, remove and restore.
func TestAX2_CLI_OperatesScryEndToEndInJSON(t *testing.T) {
	w := newWorld(t)
	token := w.learner("agent@example.com")
	w.model.Verdicts = []srs.Verdict{srs.Close, srs.Right}

	// health needs no token at all.
	h := object(t, runCLI(map[string]string{"SCRY_URL": w.srv.URL}, "", "health", "--json"))
	if h["status"] != "ok" || h["database"] != "ok" {
		t.Fatalf("health = %v", h)
	}

	// Add: one card by flags, several from stdin.
	added := object(t, w.cli(token, "--json", "items", "add", "--question", "What does velocity add to speed?", "--answer", "Direction",
		"--idea", "Physics", "--summary", "Motion.", "--source", "cli test", "--tag", "mechanics"))
	if num(added["added"]) != 1 || len(arr(t, added, "ids")) != 1 {
		t.Fatalf("items add = %v", added)
	}
	first := idStr(arr(t, added, "ids")[0])
	batch := `[{"question": "What is the SI unit of force?", "answer": "The newton", "idea": "Physics"},
	           {"question": "Who wrote the Meditations?", "answer": "Marcus Aurelius", "idea": "Stoicism"}]`
	if m := object(t, w.cliIn(token, batch, "items", "add", "--file", "-", "--json")); num(m["added"]) != 2 {
		t.Fatalf("items add --file - = %v", m)
	}

	// List, page, search, get.
	l := object(t, w.cli(token, "items", "list", "--json"))
	if num(l["total"]) != 3 || len(arr(t, l, "items")) != 3 {
		t.Fatalf("items list = %v", l)
	}
	if m := object(t, w.cli(token, "items", "list", "--limit", "1", "--offset", "2", "--json")); len(arr(t, m, "items")) != 1 || num(m["total"]) != 3 {
		t.Errorf("items list page = %v", m)
	}
	s := object(t, w.cli(token, "--json", "items", "search", "unit", "force"))
	if num(s["total"]) != 1 || sub(t, map[string]any{"i": arr(t, s, "items")[0]}, "i")["answer"] != "The newton" {
		t.Fatalf("items search = %v", s)
	}
	g := object(t, w.cli(token, "items", "get", first, "--json"))
	if sub(t, g, "item")["question"] != "What does velocity add to speed?" || sub(t, sub(t, g, "item"), "schedule")["new"] != true {
		t.Fatalf("items get = %v", g)
	}
	ideas := object(t, w.cli(token, "ideas", "--json"))
	if len(arr(t, ideas, "ideas")) != 2 {
		t.Fatalf("ideas = %v", ideas)
	}
	physics := idStr(sub(t, map[string]any{"i": arr(t, ideas, "ideas")[0]}, "i")["id"])
	if m := object(t, w.cli(token, "ideas", "get", physics, "--json")); len(arr(t, m, "items")) != 2 {
		t.Errorf("ideas get = %v", m)
	}

	// Study: due names the waiting card and never an answer.
	due := object(t, w.cli(token, "due", "--json"))
	cur := sub(t, due, "current")
	if num(sub(t, due, "session")["total"]) != 3 || cur["question"] == "" {
		t.Fatalf("due = %v", due)
	}
	raw, _ := json.Marshal(due)
	for _, secret := range []string{`"answer"`, "Direction", "The newton", "Marcus Aurelius"} {
		if strings.Contains(string(raw), secret) {
			t.Errorf("due gives away %s: %s", secret, raw)
		}
	}
	queue := arr(t, due, "queue")
	second := idStr(sub(t, map[string]any{"c": queue[1]}, "c")["id"])

	// Answering out of turn is refused (exit 5) and says which card waits.
	f := failure(t, w.cli(token, "review", second, "--answer", "x", "--json"), cli.ExitRefused)
	if num(f["status"]) != 409 || idStr(sub(t, f, "current")["id"]) != idStr(cur["id"]) {
		t.Fatalf("out of turn = %v", f)
	}

	// The graded answer: verdict, reason, the correct answer, what is next.
	rv := object(t, w.cli(token, "review", idStr(cur["id"]), "--answer", "my best attempt", "--json"))
	review := sub(t, rv, "review")
	if review["verdict"] != "almost" || review["reason"] == "" || rv["expected"] == "" || review["explainable"] != true ||
		idStr(sub(t, rv, "next")["id"]) != second || num(sub(t, rv, "schedule")["reps"]) != 1 {
		t.Fatalf("review = %v", rv)
	}
	// A retry after a lost response: exit 0 with the judgment already made.
	retry := object(t, w.cli(token, "review", idStr(cur["id"]), "--answer", "my best attempt", "--json"))
	if retry["already_reviewed"] != true || num(sub(t, retry, "review")["id"]) != num(review["id"]) || sub(t, retry, "review")["verdict"] != "almost" ||
		idStr(sub(t, retry, "next")["id"]) != second {
		t.Fatalf("review, retried = %v", retry)
	}
	// Ask Why?, by review id and by card id.
	ex := object(t, w.cli(token, "explain", idStr(review["id"]), "--json"))
	if ex["text"] == "" || ex["fallback"] != false {
		t.Fatalf("explain = %v", ex)
	}
	if again := object(t, w.cli(token, "--json", "explain", "--item", idStr(cur["id"]))); again["text"] != ex["text"] {
		t.Errorf("explain --item = %v, want %v", again, ex)
	}
	// An answer from stdin, with line breaks kept.
	rv = object(t, w.cliIn(token, "first line\nsecond line\n", "review", second, "--answer-file", "-", "--json"))
	if sub(t, rv, "review")["verdict"] != "correct" || sub(t, rv, "review")["answer"] != "first line\nsecond line" {
		t.Fatalf("review from stdin = %v", rv)
	}
	third := idStr(sub(t, rv, "next")["id"])

	// Edit, snooze, remove, restore.
	e := object(t, w.cli(token, "items", "edit", third, "--answer", "A better answer", "--idea", "Reworked", "--json"))
	if e["saved"] != true || sub(t, e, "item")["answer"] != "A better answer" || sub(t, e, "item")["idea"] != "Reworked" {
		t.Fatalf("items edit = %v", e)
	}
	if m := object(t, w.cli(token, "items", "snooze", third, "--json")); sub(t, sub(t, m, "item"), "schedule")["due"] != "due tomorrow" {
		t.Errorf("items snooze = %v", m)
	}
	if m := object(t, w.cli(token, "due", "--json")); m["session"] != nil || m["message"] == "" {
		t.Errorf("due after the last card was snoozed = %v", m)
	}
	if m := object(t, w.cli(token, "items", "delete", third, "--json")); m["removed"] != true {
		t.Fatalf("items delete = %v", m)
	}
	failure(t, w.cli(token, "items", "get", third, "--json"), cli.ExitNotFound)
	if m := object(t, w.cli(token, "removed", "--json")); len(arr(t, m, "removed")) != 1 {
		t.Errorf("removed = %v", m)
	}
	if m := object(t, w.cli(token, "items", "restore", third, "--json")); m["restored"] != true {
		t.Fatalf("items restore = %v", m)
	}
	object(t, w.cli(token, "items", "get", third, "--json"))

	// Again: an exact text, the last card due. Its answer is scored; the
	// retry of that answer is not judged twice; again is practice and can be
	// repeated; the schedule stays where the scored answer put it.
	w.advance(48 * time.Hour)
	for _, id := range []string{first, second, third} {
		object(t, w.cli(token, "items", "snooze", id, "--json"))
	}
	motto := idStr(arr(t, object(t, w.cli(token, "--json", "items", "add", "--question", "Recite the Delphic maxim", "--answer", "Know thyself", "--idea", "Mottos", "--exact")), "ids")[0])
	if m := object(t, w.cli(token, "due", "--json")); idStr(sub(t, m, "current")["id"]) != motto || m["again"] != nil {
		t.Fatalf("due before the exact text = %v", m)
	}
	f = failure(t, w.cli(token, "again", motto, "--answer", "Know thyself", "--json"), cli.ExitRefused)
	if num(f["status"]) != 409 || idStr(sub(t, f, "current")["id"]) != motto {
		t.Fatalf("again before an answer = %v", f)
	}
	scored := object(t, w.cli(token, "review", motto, "--answer", "Know yourself", "--json"))
	if sub(t, scored, "review")["verdict"] != "incorrect" || sub(t, scored, "review")["judged_by"] != "exact" || idStr(sub(t, scored, "again")["item_id"]) != motto ||
		scored["next"] != nil || len(arr(t, scored, "diff")) == 0 {
		t.Fatalf("review of the exact text = %v", scored)
	}
	dueAt := sub(t, scored, "schedule")["due_at"]
	retry = object(t, w.cli(token, "review", motto, "--answer", "Know yourself", "--json"))
	if retry["already_reviewed"] != true || num(sub(t, retry, "review")["id"]) != num(sub(t, scored, "review")["id"]) || idStr(sub(t, retry, "again")["item_id"]) != motto {
		t.Fatalf("review of the last due card, retried = %v", retry)
	}
	practice := object(t, w.cli(token, "again", motto, "--answer", "know thyself", "--json"))
	if pr := sub(t, practice, "review"); pr["practice"] != true || pr["verdict"] != "correct" || num(pr["id"]) == num(sub(t, scored, "review")["id"]) ||
		sub(t, practice, "schedule")["due_at"] != dueAt || idStr(sub(t, practice, "again")["item_id"]) != motto {
		t.Fatalf("again = %v", practice)
	}
	practice = object(t, w.cliIn(token, "Know\n", "again", motto, "--answer-file", "-", "--json"))
	if pr := sub(t, practice, "review"); pr["practice"] != true || pr["verdict"] != "incorrect" || pr["answer"] != "Know" {
		t.Fatalf("again from stdin = %v", practice)
	}
	g = object(t, w.cli(token, "items", "get", motto, "--json"))
	if rc := sub(t, g, "reviews"); num(rc["total"]) != 1 || num(rc["practice"]) != 2 || len(arr(t, g, "history")) != 3 || sub(t, sub(t, g, "item"), "schedule")["due_at"] != dueAt {
		t.Fatalf("the exact card after two practice attempts = %v", g)
	}
	// Not an exact text: 422. No --answer: usage.
	if f = failure(t, w.cli(token, "again", first, "--answer", "x", "--json"), cli.ExitRefused); num(f["status"]) != 422 {
		t.Errorf("again on a model-judged card = %v", f)
	}
	failure(t, w.cli(token, "again", motto, "--json"), cli.ExitUsage)
	// Pressing Study moves on from the last judgment: the session ends, and
	// with it the offer. The scored judgment is still there for a retry.
	if m := object(t, w.cli(token, "due", "--json")); m["session"] != nil {
		t.Errorf("due after the last exact card = %v", m)
	}
	if f = failure(t, w.cli(token, "again", motto, "--answer", "Know thyself", "--json"), cli.ExitRefused); num(f["status"]) != 409 {
		t.Errorf("again after Study moved on = %v", f)
	}
	retry = object(t, w.cli(token, "review", motto, "--answer", "Know yourself", "--json"))
	if retry["already_reviewed"] != true || num(sub(t, retry, "review")["id"]) != num(sub(t, scored, "review")["id"]) || sub(t, retry, "session")["done"] != true || retry["again"] != nil {
		t.Fatalf("review of the last due card, retried after the session ended = %v", retry)
	}

	// Stats, the shelf and the export.
	st := object(t, w.cli(token, "stats", "--json"))
	if sub(t, st, "learner")["email"] != "agent@example.com" || num(sub(t, st, "library")["items"]) != 4 || num(sub(t, sub(t, st, "reviews"), "all")["total"]) != 3 || num(sub(t, sub(t, st, "reviews"), "all")["practice"]) != 2 {
		t.Fatalf("stats = %v", st)
	}
	shelf := object(t, w.cli(token, "shelf", "--json"))
	slug := sub(t, map[string]any{"s": arr(t, shelf, "sets")[0]}, "s")["slug"].(string)
	if m := object(t, w.cli(token, "shelf", "add", slug, "--json")); m["added"] != true {
		t.Errorf("shelf add = %v", m)
	}
	if m := object(t, w.cli(token, "export", "--json")); len(m) == 0 {
		t.Errorf("export = %v", m)
	}
	if r := w.cli(token, "export", "--format", "csv"); r.code != 0 || !strings.Contains(r.out, "Marcus Aurelius") {
		t.Errorf("export csv: exit %d\n%.200s", r.code, r.out)
	}
	if m := object(t, w.cli(token, "ideas", "delete", physics, "--json")); m["removed"] != true {
		t.Errorf("ideas delete = %v", m)
	}
	if m := object(t, w.cli(token, "ideas", "restore", physics, "--json")); m["restored"] != true {
		t.Errorf("ideas restore = %v", m)
	}
}

// Every kind of failure has its exit code, says why on stderr and prints
// nothing on stdout.
func TestAX2_CLI_ExitCodesNameTheFailure(t *testing.T) {
	w := newWorld(t)
	token := w.learner("codes@example.com")
	object(t, w.cli(token, "--json", "items", "add", "--question", "Q?", "--answer", "A", "--idea", "I"))
	down := httptest.NewServer(http.NotFoundHandler())
	down.Close()
	notScry := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) { fmt.Fprint(rw, "<html>hello</html>") }))
	defer notScry.Close()
	unhealthy := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		rw.WriteHeader(http.StatusServiceUnavailable)
		fmt.Fprint(rw, `{"status":"unhealthy","database":"failing"}`)
	}))
	defer unhealthy.Close()

	for name, c := range map[string]struct {
		env  map[string]string
		args []string
		code int
	}{
		"no command":                {map[string]string{}, nil, cli.ExitUsage},
		"unknown command":           {map[string]string{}, []string{"frobnicate"}, cli.ExitUsage},
		"no SCRY_URL":               {map[string]string{"SCRY_API_TOKEN": token}, []string{"stats"}, cli.ExitUsage},
		"no SCRY_API_TOKEN":         {map[string]string{"SCRY_URL": w.srv.URL}, []string{"stats"}, cli.ExitUsage},
		"SCRY_URL is not a URL":     {map[string]string{"SCRY_URL": "scry.example.com", "SCRY_API_TOKEN": token}, []string{"stats"}, cli.ExitUsage},
		"credentials in SCRY_URL":   {map[string]string{"SCRY_URL": "https://me:" + token + "@scry.example.com", "SCRY_API_TOKEN": token}, []string{"stats"}, cli.ExitUsage},
		"token over plain http":     {map[string]string{"SCRY_URL": "http://scry.example.com", "SCRY_API_TOKEN": token}, []string{"stats"}, cli.ExitUsage},
		"unknown flag":              {nil, []string{"items", "list", "--colour", "red"}, cli.ExitUsage},
		"id is not a number":        {nil, []string{"items", "get", "twelve"}, cli.ExitUsage},
		"review without an answer":  {nil, []string{"review", "1"}, cli.ExitUsage},
		"edit with nothing to edit": {nil, []string{"items", "edit", "1"}, cli.ExitUsage},
		"add without an idea":       {nil, []string{"items", "add", "--question", "Q", "--answer", "A"}, cli.ExitUsage},
		"wrong token":               {map[string]string{"SCRY_URL": w.srv.URL, "SCRY_API_TOKEN": "scry_not_a_real_token_at_all_0000"}, []string{"stats"}, cli.ExitAuth},
		"card not found":            {nil, []string{"items", "get", "987654"}, cli.ExitNotFound},
		"review not found":          {nil, []string{"explain", "987654"}, cli.ExitNotFound},
		"empty question refused":    {nil, []string{"items", "edit", "1", "--question", " "}, cli.ExitRefused},
		"bad cards file":            {nil, []string{"items", "add", "--file", "-"}, cli.ExitRefused},
		"server down":               {map[string]string{"SCRY_URL": down.URL, "SCRY_API_TOKEN": token}, []string{"stats"}, cli.ExitUnavailable},
		"health: server down":       {map[string]string{"SCRY_URL": down.URL}, []string{"health"}, cli.ExitUnavailable},
		"health: unhealthy":         {map[string]string{"SCRY_URL": unhealthy.URL}, []string{"health"}, cli.ExitUnavailable},
		"health: not a Scry server": {map[string]string{"SCRY_URL": notScry.URL}, []string{"health"}, cli.ExitUnavailable},
	} {
		env := c.env
		if env == nil {
			env = map[string]string{"SCRY_URL": w.srv.URL, "SCRY_API_TOKEN": token}
		}
		for _, mode := range []string{"text", "json"} {
			args := c.args
			if mode == "json" {
				args = append([]string{"--json"}, c.args...)
			}
			r := runCLI(env, "{not json", args...)
			if r.code != c.code {
				t.Errorf("%s (%s): exit %d, want %d; stderr %q", name, mode, r.code, c.code, r.err)
			}
			if r.out != "" || strings.TrimSpace(r.err) == "" {
				t.Errorf("%s (%s): a failure prints nothing on stdout and a reason on stderr; got stdout %q stderr %q", name, mode, r.out, r.err)
			}
			if strings.Contains(r.out+r.err, token) {
				t.Errorf("%s (%s): the token was printed: %q", name, mode, r.out+r.err)
			}
			if mode == "json" {
				failure(t, r, c.code)
			}
		}
	}

	// --json never prints something that is not JSON.
	failure(t, w.cli(token, "--json", "export", "--format", "csv"), cli.ExitUsage)

	// The judge is down: exit 7, nothing recorded, the same answer works after.
	due := object(t, w.cli(token, "due", "--json"))
	cur := idStr(sub(t, due, "current")["id"])
	w.model.Err = fmt.Errorf("provider down")
	f := failure(t, w.cli(token, "review", cur, "--answer", "A", "--json"), cli.ExitUnavailable)
	if num(f["status"]) != 503 || !strings.Contains(f["error"].(string), "Nothing was recorded") {
		t.Errorf("judge down = %v", f)
	}
	w.model.Err = nil
	if m := object(t, w.cli(token, "review", cur, "--answer", "A", "--json")); sub(t, m, "review")["verdict"] != "correct" || m["next"] != nil {
		t.Errorf("review after the judge came back = %v", m)
	}
	// The trial ends: exit 6; stats still answers and says so.
	w.advance(8 * 24 * time.Hour)
	if f := failure(t, w.cli(token, "due", "--json"), cli.ExitPlan); num(f["status"]) != 402 {
		t.Errorf("ended plan = %v", f)
	}
	if m := object(t, w.cli(token, "stats", "--json")); sub(t, m, "plan")["access"] != false {
		t.Errorf("stats on an ended plan = %v", m)
	}
}

// The token is never printed, whatever happens: not in any command's
// output, not when the server is rude enough to echo it back, and not in
// the server's own logs.
func TestAX2_CLI_NeverPrintsOrLogsTheToken(t *testing.T) {
	w := newWorld(t)
	token := w.learner("secret@example.com")
	var all strings.Builder
	for _, args := range [][]string{
		{"health"}, {"stats"}, {"ideas"}, {"items", "list"}, {"items", "add", "--question", "Q?", "--answer", "A", "--idea", "I"},
		{"items", "get", "1"}, {"items", "get", "999"}, {"due"}, {"review", "1", "--answer", "A"}, {"explain", "1"}, {"removed"}, {"shelf"},
		{"export"}, {"items", "edit", "1", "--question", ""}, {"version"}, {"--help"}, {"items", "--help"}, {"nonsense"},
	} {
		for _, mode := range [][]string{nil, {"--json"}} {
			r := w.cli(token, append(mode, args...)...)
			all.WriteString(r.out + r.err)
		}
	}
	if all.Len() < 500 {
		t.Fatalf("the commands printed almost nothing (%d bytes): the check below would prove little", all.Len())
	}
	if strings.Contains(all.String(), token) {
		t.Error("a command printed the API token")
	}
	if strings.Contains(w.logs.String(), token) {
		t.Error("the server logged the API token")
	}

	// A server (or a proxy in front of it) that echoes the Authorization
	// header in an error: the client redacts it.
	echo := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		rw.Header().Set("Content-Type", "application/json")
		rw.WriteHeader(http.StatusForbidden)
		raw, _ := json.Marshal(map[string]string{"error": "bad credentials: " + r.Header.Get("Authorization"), "seen": r.Header.Get("Authorization")})
		_, _ = rw.Write(raw)
	}))
	defer echo.Close()
	for _, mode := range [][]string{nil, {"--json"}} {
		r := runCLI(map[string]string{"SCRY_URL": echo.URL, "SCRY_API_TOKEN": token}, "", append(mode, "stats")...)
		if r.code != cli.ExitAuth || strings.Contains(r.out+r.err, token) || !strings.Contains(r.err, "[token]") {
			t.Errorf("echoed token (%v): exit %d, output %q", mode, r.code, r.out+r.err)
		}
	}

	// The token is sent only as a bearer header, never in the URL, and not
	// at all to a server reached over plain http on another machine.
	var seenURL, seenAuth string
	spy := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		seenURL, seenAuth = r.URL.String(), r.Header.Get("Authorization")
		_, _ = io.WriteString(rw, `{"ideas":[]}`)
	}))
	defer spy.Close()
	if r := runCLI(map[string]string{"SCRY_URL": spy.URL, "SCRY_API_TOKEN": token}, "", "ideas", "--q", "x"); r.code != 0 {
		t.Fatalf("ideas: %d %s", r.code, r.err)
	}
	if seenAuth != "Bearer "+token || strings.Contains(seenURL, token) {
		t.Errorf("the token travels as %q in the header and the URL is %q", seenAuth, seenURL)
	}
	// health sends no token even when one is set.
	seenAuth = "unset"
	hs := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		seenAuth = r.Header.Get("Authorization")
		_, _ = io.WriteString(rw, `{"status":"ok","database":"ok"}`)
	}))
	defer hs.Close()
	if r := runCLI(map[string]string{"SCRY_URL": hs.URL, "SCRY_API_TOKEN": token}, "", "health"); r.code != 0 || seenAuth != "" {
		t.Errorf("health: exit %d, Authorization %q (want none)", r.code, seenAuth)
	}
}

// Two learners, two tokens: each sees and changes only their own library.
func TestAX2_CLI_TwoLearnersAreIsolated(t *testing.T) {
	w := newWorld(t)
	ada, bob := w.learner("ada@example.com"), w.learner("bob@example.com")
	a := object(t, w.cli(ada, "--json", "items", "add", "--question", "Who designed the Analytical Engine?", "--answer", "Charles Babbage", "--idea", "Engines"))
	b := object(t, w.cli(bob, "--json", "items", "add", "--question", "What is zymurgy the study of?", "--answer", "Fermentation", "--idea", "Zymurgy"))
	adaCard, bobCard := idStr(arr(t, a, "ids")[0]), idStr(arr(t, b, "ids")[0])
	bobIdea := idStr(sub(t, map[string]any{"i": arr(t, object(t, w.cli(bob, "ideas", "--json")), "ideas")[0]}, "i")["id"])

	for _, args := range [][]string{
		{"items", "get", bobCard}, {"items", "edit", bobCard, "--answer", "Ada was here"}, {"items", "delete", bobCard},
		{"items", "restore", bobCard}, {"items", "snooze", bobCard}, {"review", bobCard, "--answer", "Fermentation"},
		{"explain", "--item", bobCard}, {"ideas", "get", bobIdea}, {"ideas", "delete", bobIdea}, {"due", "--idea", bobIdea},
		{"items", "list", "--idea", bobIdea},
	} {
		f := failure(t, w.cli(ada, append([]string{"--json"}, args...)...), cli.ExitNotFound)
		raw, _ := json.Marshal(f)
		if strings.Contains(string(raw), "ermentation") || strings.Contains(string(raw), "ymurgy") {
			t.Errorf("%v leaked Bob's card: %s", args, raw)
		}
	}
	for _, args := range [][]string{{"items", "list"}, {"items", "search", "zymurgy"}, {"ideas"}, {"due"}, {"stats"}, {"export"}, {"removed"}} {
		r := w.cli(ada, append([]string{"--json"}, args...)...)
		if r.code != 0 || strings.Contains(r.out, "ermentation") || strings.Contains(r.out, "ymurgy") || strings.Contains(r.out, "bob@") {
			t.Errorf("Ada's %v: exit %d, %s", args, r.code, r.out)
		}
	}
	if m := object(t, w.cli(ada, "items", "list", "--json")); num(m["total"]) != 1 {
		t.Errorf("Ada sees %v cards", m["total"])
	}
	// Bob's card is as he left it, and his own token still reads it.
	g := object(t, w.cli(bob, "items", "get", bobCard, "--json"))
	if sub(t, g, "item")["answer"] != "Fermentation" || len(arr(t, g, "history")) != 0 {
		t.Errorf("Bob's card after Ada's attempts = %v", g)
	}
	failure(t, w.cli(bob, "items", "get", adaCard, "--json"), cli.ExitNotFound)
}

// Without --json the output is a few plain lines for a person, and help
// is short and exits 0.
func TestAX2_CLI_TextOutputAndHelp(t *testing.T) {
	w := newWorld(t)
	token := w.learner("text@example.com")
	w.model.Verdicts = []srs.Verdict{srs.Missed}
	if r := w.cli(token, "items", "add", "--question", "What does velocity add to speed?", "--answer", "Direction", "--idea", "Physics"); r.code != 0 || !strings.HasPrefix(r.out, "Added 1 card to the library: ") {
		t.Fatalf("items add: %d %q %q", r.code, r.out, r.err)
	}
	r := w.cli(token, "due")
	if r.code != 0 || !strings.Contains(r.out, "Waiting: card 1") || !strings.Contains(r.out, "What does velocity add to speed?") ||
		!strings.Contains(r.out, `scry-cli review 1 --answer`) || strings.Contains(r.out, "Direction") {
		t.Fatalf("due:\n%s", r.out)
	}
	// An answer that looks like a flag is still an answer.
	r = w.cli(token, "review", "1", "--answer", "--json")
	if r.code != 0 || !strings.HasPrefix(r.out, "Incorrect. ") || !strings.Contains(r.out, "you wrote: --json") ||
		!strings.Contains(r.out, "correct:   Direction") || !strings.Contains(r.out, "ask why: scry-cli explain 1") || !strings.Contains(r.out, "Done. 1 reviewed") {
		t.Fatalf("review:\n%s%s", r.out, r.err)
	}
	if r = w.cli(token, "explain", "1"); r.code != 0 || strings.TrimSpace(r.out) == "" {
		t.Errorf("explain: %d %q", r.code, r.out)
	}
	// A retry after a lost response, on the session's last card: the same
	// judgment, said to be the one already made.
	r = w.cli(token, "review", "1", "--answer", "--json")
	if r.code != 0 || r.err != "" || !strings.HasPrefix(r.out, "Already answered (review 1); not judged again.\nIncorrect. ") || !strings.Contains(r.out, "you wrote: --json") {
		t.Fatalf("review, retried: exit %d\n%s%s", r.code, r.out, r.err)
	}
	// An exact text: the review offers Again, and again is practice.
	if r := w.cli(token, "items", "add", "--question", "Recite the Delphic maxim", "--answer", "Know thyself", "--idea", "Mottos", "--exact"); r.code != 0 {
		t.Fatalf("items add --exact: %d %q", r.code, r.err)
	}
	r = w.cli(token, "review", "2", "--answer", "Know yourself")
	if r.code != 0 || !strings.HasPrefix(r.out, "Incorrect. ") || !strings.Contains(r.out, `try it again (practice): scry-cli again 2 --answer`) {
		t.Fatalf("review of an exact text:\n%s%s", r.out, r.err)
	}
	r = w.cli(token, "again", "2", "--answer", "know thyself")
	if r.code != 0 || r.err != "" || !strings.HasPrefix(r.out, "Practice: the schedule did not move.\nCorrect. ") || !strings.Contains(r.out, "you wrote: know thyself") ||
		!strings.Contains(r.out, "correct:   Know thyself") || !strings.Contains(r.out, `scry-cli again 2 --answer`) {
		t.Fatalf("again:\n%s%s", r.out, r.err)
	}
	for _, args := range [][]string{{"stats"}, {"ideas"}, {"items", "list"}, {"items", "get", "1"}, {"removed"}, {"shelf"}, {"health"}, {"version"}} {
		if r := w.cli(token, args...); r.code != 0 || strings.TrimSpace(r.out) == "" || r.err != "" || strings.HasPrefix(strings.TrimSpace(r.out), "{") {
			t.Errorf("%v: exit %d, stdout %q, stderr %q", args, r.code, r.out, r.err)
		}
	}
	// Help: the whole of it fits a screen and a half; each command has its own.
	r = runCLI(map[string]string{}, "", "--help")
	if r.code != 0 || !strings.Contains(r.out, "SCRY_API_TOKEN") || !strings.Contains(r.out, "Exit codes:") || strings.Count(r.out, "\n") > 60 {
		t.Errorf("--help: exit %d, %d lines", r.code, strings.Count(r.out, "\n"))
	}
	for _, cmd := range []string{"health", "stats", "ideas", "items", "removed", "shelf", "due", "review", "again", "explain", "export"} {
		if !strings.Contains(r.out, "\n  "+cmd) {
			t.Errorf("--help does not list %s", cmd)
		}
		if h := runCLI(map[string]string{}, "", cmd, "--help"); h.code != 0 || !strings.HasPrefix(h.out, "scry-cli "+cmd) {
			t.Errorf("%s --help: exit %d, %q", cmd, h.code, h.out)
		}
	}
}

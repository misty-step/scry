package ax

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	neturl "net/url"
	"os"
	"strings"
	"sync/atomic"
	"testing"

	"scry/evals/trial"
)

// A fault rewrites what the real server answers, so a test can prove a goal
// fails closed when the API misbehaves. Only these tests set one; with none
// set every request reaches the server untouched.
type fault func(w http.ResponseWriter, r *http.Request, next http.Handler)

var activeFault atomic.Pointer[fault]

func withFault(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if f := activeFault.Load(); f != nil {
			(*f)(w, r, h)
			return
		}
		h.ServeHTTP(w, r)
	})
}

// viaFault is url itself, unless a fault is set: then it is a loopback
// reverse proxy to url that applies the fault (how the real binary's
// answers are rewritten).
func viaFault(tc *trial.Case, url string) string {
	if activeFault.Load() == nil {
		return url
	}
	target, err := neturl.Parse(url)
	if err != nil {
		tc.Fatal("fault.proxy", err)
	}
	proxy := httptest.NewServer(withFault(httputil.NewSingleHostReverseProxy(target)))
	tc.T().Cleanup(proxy.Close)
	return proxy.URL
}

func setFault(t *testing.T, f fault) {
	activeFault.Store(&f)
	t.Cleanup(func() { activeFault.Store(nil) })
}

// unavailable answers 503 to method+path, as an overloaded or restarting
// server would.
func unavailable(method, path string) fault {
	return func(w http.ResponseWriter, r *http.Request, next http.Handler) {
		if r.Method == method && r.URL.Path == path {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte(`{"error":"Scry is busy. Try again in a moment."}`))
			return
		}
		next.ServeHTTP(w, r)
	}
}

// dropIDs lets POST /api/v1/items through but strips "ids" from a 201.
func dropIDs(w http.ResponseWriter, r *http.Request, next http.Handler) {
	if r.Method != "POST" || r.URL.Path != "/api/v1/items" {
		next.ServeHTTP(w, r)
		return
	}
	rec := httptest.NewRecorder()
	next.ServeHTTP(rec, r)
	body := rec.Body.Bytes()
	var m map[string]any
	if rec.Code == 201 && json.Unmarshal(body, &m) == nil {
		delete(m, "ids")
		body, _ = json.Marshal(m)
	}
	for k, v := range rec.Header() {
		if k != "Content-Length" {
			w.Header()[k] = v
		}
	}
	w.WriteHeader(rec.Code)
	_, _ = w.Write(body)
}

func hasFailing(out trial.Outcome, prefix string) bool {
	for _, f := range out.Failing {
		if strings.HasPrefix(f, prefix) {
			return true
		}
	}
	return false
}

// TestGoalsFailClosed runs real goals against a real Scry with one fault
// injected and requires each to fail, stopped at the named check, instead
// of comparing an error to an error or skipping work it had no ids for.
func TestGoalsFailClosed(t *testing.T) {
	for _, c := range []struct {
		name  string
		goal  func(*trial.Case)
		fault fault
		check string // the failing check the goal must stop at
	}{
		{"malformed: export 503 before", goalMalformedClarity, unavailable("GET", "/api/v1/export"), "before.export.status: GET /api/v1/export?format=json answered 503, want 200"},
		{"isolation: export 503 for Bob", goalReviewEditDelete, unavailable("GET", "/api/v1/export"), "bob_before.export.status: GET /api/v1/export?format=json answered 503, want 200"},
		{"note: stats 503", goalBatchFromNote, unavailable("GET", "/api/v1/stats"), "library.stats.status: GET /api/v1/stats answered 503"},
		{"retry: stats 503 during outage", goalRetryOutage, unavailable("GET", "/api/v1/stats"), "reviews.stats.status: GET /api/v1/stats answered 503"},
		{"sched2: due 503", goalSched2Gating, unavailable("GET", "/api/v1/due"), "focus.due.status: GET /api/v1/due?idea="},
		{"note: ids missing", goalBatchFromNote, dropIDs, "create.ids: 0 ids, want exactly 6"},
		{"isolation: ids missing", goalReviewEditDelete, dropIDs, "setup.add.ids: 0 ids, want exactly 4"},
		{"malformed: ids missing", goalMalformedClarity, dropIDs, "setup.ids: 0 ids, want exactly 2"},
		{"binary: ids missing", goalRealBinary, dropIDs, "create.ids: 0 ids, want exactly 6"},
		{"binary: stats 503", goalRealBinary, unavailable("GET", "/api/v1/stats"), "stats.status: GET /api/v1/stats answered 503"},
	} {
		t.Run(c.name, func(t *testing.T) {
			if testing.Short() && strings.HasPrefix(c.name, "binary") {
				t.Skip("builds and runs the binary")
			}
			setFault(t, c.fault)
			out := trial.Probe(t, c.goal)
			if !out.Failed || !out.Stopped || !hasFailing(out, c.check) {
				t.Fatalf("goal did not fail closed at %q:\nfailed %v stopped %v\nfailing %q", c.check, out.Failed, out.Stopped, out.Failing)
			}
			t.Logf("failed closed: %s", out.Failing[0])
		})
	}
}

func TestCreatedIDsRequiresExactlyTheIDs(t *testing.T) {
	body := func(s string) resp {
		r := resp{Status: 201, Raw: []byte(s)}
		_ = json.Unmarshal(r.Raw, &r.Body)
		return r
	}
	ok := trial.Probe(t, func(tc *trial.Case) {
		if ids := createdIDs(tc, "c", body(`{"added":2,"ids":[7,8]}`), 2); len(ids) != 2 || ids[0] != 7 || ids[1] != 8 {
			tc.Check("ids", false, "%v", ids)
		}
	})
	if ok.Failed {
		t.Fatalf("a good answer failed: %q", ok.Failing)
	}
	for name, r := range map[string]resp{
		"no ids":        body(`{"added":2}`),
		"null ids":      body(`{"added":2,"ids":null}`),
		"too few ids":   body(`{"added":2,"ids":[7]}`),
		"too many ids":  body(`{"added":2,"ids":[7,8,9]}`),
		"duplicate ids": body(`{"added":2,"ids":[7,7]}`),
		"zero id":       body(`{"added":2,"ids":[0,8]}`),
		"string ids":    body(`{"added":2,"ids":["7","8"]}`),
		"added missing": body(`{"ids":[7,8]}`),
		"not 201":       {Status: 200, Raw: []byte(`{"added":2,"ids":[7,8]}`), Body: map[string]any{"added": 2.0, "ids": []any{7.0, 8.0}}},
		"503":           body(`{"error":"busy"}`),
	} {
		if name == "503" {
			r.Status = 503
		}
		reached := false
		out := trial.Probe(t, func(tc *trial.Case) {
			createdIDs(tc, "c", r, 2)
			reached = true
		})
		if !out.Failed || !out.Stopped || reached {
			t.Errorf("%s: createdIDs did not stop the case: %+v", name, out)
		}
	}
}

func TestSnapshotRefusesAnythingButAFullExport(t *testing.T) {
	for name, c := range map[string]struct {
		status int
		body   string
	}{
		"503":            {503, `{"error":"busy"}`},
		"500 empty":      {500, ``},
		"200 not json":   {200, `<html>maintenance</html>`},
		"200 no tables":  {200, `{"email":"a@example.com"}`},
		"200 null items": {200, `{"tables":{"items":null,"ideas":[],"reviews":[]}}`},
		"200 no reviews": {200, `{"tables":{"items":[],"ideas":[]}}`},
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(c.status)
			_, _ = w.Write([]byte(c.body))
		}))
		reached := false
		out := trial.Probe(t, func(tc *trial.Case) {
			newAgent(tc, srv.URL, "t").snapshot("s")
			reached = true
		})
		srv.Close()
		if !out.Failed || !out.Stopped || reached {
			t.Errorf("%s: snapshot did not stop the case: %+v", name, out)
		}
	}
}

func TestLoopbackParsing(t *testing.T) {
	for in, want := range map[string]string{
		"0100007F:1F90":                         "127.0.0.1:8080",
		"00000000:1F90":                         "0.0.0.0:8080",
		"00000000000000000000000000000000:4E21": "[::]:20001",
		"00000000000000000000000001000000:4E21": "[::1]:20001",
	} {
		if got, err := procAddr(in); err != nil || got != want {
			t.Errorf("procAddr(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	if err := loopbackOnly("127.0.0.1:20001", []string{"127.0.0.1:20001"}); err != nil {
		t.Errorf("loopback refused: %v", err)
	}
	for _, socks := range [][]string{
		{":20001"}, {"0.0.0.0:20001"}, {"[::]:20001"}, {"10.0.0.5:20001"}, {},
		{"127.0.0.1:20001", "[::]:20001"}, {"127.0.0.1:20002"},
	} {
		if loopbackOnly("127.0.0.1:20001", socks) == nil {
			t.Errorf("accepted %v", socks)
		}
	}
	logs := `{"time":"x","level":"INFO","msg":"scry is listening","addr":"127.0.0.1:20001","test_mode":true}` + "\n"
	if got, err := loggedListenAddr("noise\n" + logs); err != nil || got != "127.0.0.1:20001" {
		t.Errorf("loggedListenAddr = %q, %v", got, err)
	}
	if _, err := loggedListenAddr("nothing here"); err == nil {
		t.Error("a log with no listening line passed")
	}
}

// TestLoopbackCheckCatchesAWildcardBinary starts the real binary the old
// way (no SCRY_HOST, so ":PORT", every interface) and requires
// verifyLoopback to stop the case: the check is not vacuous.
func TestLoopbackCheckCatchesAWildcardBinary(t *testing.T) {
	if testing.Short() {
		t.Skip("builds and runs the binary")
	}
	out := trial.Probe(t, func(tc *trial.Case) {
		b := buildBinary(tc)
		b.host = ""
		b.start()
	})
	if !out.Failed || !out.Stopped || !hasFailing(out, "listen.logged_loopback") {
		t.Fatalf("a wildcard binary passed the loopback check: %+v", out)
	}
	if _, err := os.Stat("/proc/self/net/tcp"); err == nil && !hasFailing(out, "listen.kernel_loopback_only") {
		t.Errorf("the kernel check missed the wildcard listener: %q", out.Failing)
	}
	if len(nonLoopbackIPs()) > 0 && !hasFailing(out, "listen.unreachable_off_loopback") {
		t.Errorf("the off-loopback probe missed the wildcard listener: %q", out.Failing)
	}
	for _, f := range out.Failing {
		t.Logf("wildcard binary refused: %s", f)
	}
}

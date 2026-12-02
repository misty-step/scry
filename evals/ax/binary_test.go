package ax

import (
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"net/http/cookiejar"
	neturl "net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"time"

	"scry/evals/trial"
)

// binary is the production cmd/scry binary, built from this checkout and
// run as its own process in test mode over a temporary SQLite file.
type binary struct {
	tc     *trial.Case
	bin    string
	db     string
	port   string
	cmd    *exec.Cmd
	exited chan struct{}
	logs   *syncBuilder
	boots  int
}

// syncBuilder collects the process's output from two pipes.
type syncBuilder struct {
	mu sync.Mutex
	b  strings.Builder
}

func (s *syncBuilder) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuilder) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

var (
	csrfField  = regexp.MustCompile(`name="csrf" value="([^"]+)"`)
	shownToken = regexp.MustCompile(`scry_[A-Za-z0-9_-]{20,}`)
)

// signUpForToken does what a learner does before handing a token to an
// agent: sign up in a browser (cookies, CSRF and all) and create an API
// token in Settings, which shows it once.
func signUpForToken(tc *trial.Case, url, email string) string {
	jar, _ := cookiejar.New(nil)
	c := &http.Client{Jar: jar, Timeout: 30 * time.Second}
	page := func(method, path string, form neturl.Values) (int, string) {
		var res *http.Response
		var err error
		if method == "GET" {
			res, err = c.Get(url + path)
		} else {
			res, err = c.PostForm(url+path, form)
		}
		if err != nil {
			tc.Fatal("browser."+path, err)
		}
		defer res.Body.Close()
		raw, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(raw)
	}
	csrf := func(body string) string {
		m := csrfField.FindStringSubmatch(body)
		if m == nil {
			tc.Fatal("browser.csrf", errors.New("no CSRF field on the page"))
		}
		return m[1]
	}
	page("GET", "/signup", nil) // the sign-up form (pre-auth: no CSRF field)
	status, body := page("POST", "/signup", neturl.Values{"email": {email}, "password": {"correct horse battery staple"}})
	tc.Check("browser.signup", status == 200, "sign-up answered %d: %s", status, tail(body, 300))
	_, body = page("GET", "/settings", nil)
	status, body = page("POST", "/settings/tokens", neturl.Values{"csrf": {csrf(body)}, "name": {"cold agent"}})
	token := shownToken.FindString(body)
	if !tc.Check("browser.token_shown_once", status == 200 && token != "", "Settings answered %d with no token", status) {
		tc.T().FailNow()
	}
	return token
}

func buildBinary(tc *trial.Case) *binary {
	t := tc.T()
	out, err := exec.Command("go", "env", "GOMOD").Output()
	if err != nil {
		tc.Fatal("binary.gomod", err)
	}
	root := filepath.Dir(strings.TrimSpace(string(out)))
	dir := t.TempDir()
	b := &binary{tc: tc, bin: filepath.Join(dir, "scry"), db: filepath.Join(dir, "scry.db")}
	start := time.Now()
	build := exec.Command("go", "build", "-o", b.bin, "./cmd/scry")
	build.Dir = root
	if msg, err := build.CombinedOutput(); err != nil {
		tc.Fatal("binary.build", fmt.Errorf("%v: %s", err, msg))
	}
	tc.Metric("binary_build_ms", float64(time.Since(start).Milliseconds()))
	t.Cleanup(b.stop)
	return b
}

// candidatePort picks a port below the kernel's ephemeral range
// (32768–60999 on Linux), so it can never be the port another test package
// was just handed by listening on :0; it checks the port is free now.
func candidatePort(rng *rand.Rand) (string, error) {
	for range 50 {
		p := 20000 + rng.IntN(12000)
		l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p))
		if err != nil {
			continue
		}
		l.Close()
		return fmt.Sprint(p), nil
	}
	return "", errors.New("no free port in 20000-31999")
}

// start runs the binary with only what test mode needs in its
// environment: no provider, billing or auth credential from this machine
// can reach it, so every adapter is Scry's own keyless fake. It returns
// once /healthz answers 200 and the process that answered is still this
// one (a port taken by someone else makes ours exit with "address in use";
// it is then started again on another port).
func (b *binary) start() string {
	rng := rand.New(rand.NewPCG(uint64(time.Now().UnixNano()), uint64(os.Getpid())))
	for attempt := 1; attempt <= 5; attempt++ {
		if url, ok := b.try(rng); ok {
			return url
		}
	}
	b.tc.Fatal("binary.start", fmt.Errorf("not healthy after 5 attempts; log tail: %s", tail(b.logs.String(), 600)))
	return ""
}

func (b *binary) try(rng *rand.Rand) (string, bool) {
	port, err := candidatePort(rng)
	if err != nil {
		b.tc.Fatal("binary.port", err)
	}
	b.port = port
	b.logs = &syncBuilder{}
	b.cmd = exec.Command(b.bin)
	b.cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + b.tc.T().TempDir(), "TMPDIR=" + os.TempDir(),
		"SCRY_MODE=test", "SCRY_DB=" + b.db, "PORT=" + port}
	b.cmd.Stdout, b.cmd.Stderr = b.logs, b.logs
	if err := b.cmd.Start(); err != nil {
		b.tc.Fatal("binary.start", err)
	}
	b.exited = make(chan struct{})
	go func(cmd *exec.Cmd, done chan struct{}) { _ = cmd.Wait(); close(done) }(b.cmd, b.exited)
	url := "http://127.0.0.1:" + port
	b.boots++
	booted := time.Now()
	deadline := time.Now().Add(60 * time.Second)
	for time.Now().Before(deadline) {
		select {
		case <-b.exited:
			b.cmd = nil
			return "", false // it could not start (port taken): try another
		default:
		}
		res, err := http.Get(url + "/healthz")
		if err == nil {
			res.Body.Close()
			if res.StatusCode == 200 {
				// Ours if it is still running a moment later: a bind failure exits at once.
				select {
				case <-b.exited:
					b.cmd = nil
					return "", false
				case <-time.After(300 * time.Millisecond):
				}
				b.tc.Metric(fmt.Sprintf("boot%d_to_healthy_ms", b.boots), float64(time.Since(booted).Milliseconds()))
				return url, true
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	b.stop()
	return "", false
}

// stop sends SIGTERM (a graceful shutdown) and waits.
func (b *binary) stop() {
	if b.cmd == nil || b.cmd.Process == nil {
		return
	}
	_ = b.cmd.Process.Signal(syscall.SIGTERM)
	stopping := time.Now()
	select {
	case <-b.exited:
	case <-time.After(25 * time.Second):
		_ = b.cmd.Process.Kill()
		<-b.exited
	}
	b.tc.Metric(fmt.Sprintf("shutdown%d_ms", b.boots), float64(time.Since(stopping).Milliseconds()))
	b.cmd = nil
}

func tail(s string, n int) string {
	if len(s) > n {
		return s[len(s)-n:]
	}
	return s
}

// goalRealBinary repeats the note-to-cards goal against the production
// binary, edits and removes through it, restarts it on the same database
// and checks nothing was lost.
func goalRealBinary(tc *trial.Case) {
	b := buildBinary(tc)
	url := b.start()
	token := signUpForToken(tc, url, "binary@example.com")
	a := newAgent(tc, url, token)

	health := a.doHeaders("GET", "/healthz", nil, nil)
	tc.Check("healthz.200", health.Status == 200, "%d %s", health.Status, health.Raw)
	before := a.do("GET", "/api/v1/stats", nil)
	tc.Check("stats.200", before.Status == 200, "%d %s", before.Status, before.Raw)
	baseItems := num(dig(before.Body, "library", "items"))
	tc.Check("stats.new_library_empty", baseItems == 0, "a new learner's library has %d cards", baseItems)
	tc.Check("stats.working_set_shape", dig(before.Body, "working_set", "cap") != nil && dig(before.Body, "working_set", "new_cards_gated") != nil,
		"working_set = %v", before.Body["working_set"])

	bad := a.do("POST", "/api/v1/items", map[string]any{"cards": []map[string]string{{"front": "q", "back": "a"}}})
	tc.Check("malformed.400_with_shape", bad.Status == 400 && exampleShape.MatchString(bad.Err()), "%d %s", bad.Status, bad.Raw)
	var items []map[string]string
	for _, f := range respirationNote.Facts[:6] {
		items = append(items, map[string]string{"question": f.Q, "answer": f.A, "idea": "Eval: " + respirationNote.Title})
	}
	add := a.do("POST", "/api/v1/items", map[string]any{"source": "colocated eval", "items": items})
	tc.Check("create.201", add.Status == 201 && num(add.Body["added"]) == 6, "%d %s", add.Status, add.Raw)
	ids := list(add.Body["ids"])
	if len(ids) != 6 {
		return
	}
	edit := a.do("PATCH", fmt.Sprintf("/api/v1/items/%d", num(ids[0])), map[string]any{"answer": "ATP"})
	tc.Check("patch.200", edit.Status == 200 && dig(edit.Body, "item", "answer") == "ATP", "%d %s", edit.Status, edit.Raw)
	del := a.do("DELETE", fmt.Sprintf("/api/v1/items/%d", num(ids[5])), nil)
	tc.Check("delete.200", del.Status == 200, "%d %s", del.Status, del.Raw)
	after := a.do("GET", "/api/v1/stats", nil)
	tc.Check("stats.after", num(dig(after.Body, "library", "items")) == baseItems+5, "items %v, want %d", dig(after.Body, "library", "items"), baseItems+5)
	a.report("run1_")

	// Restart on the same database: everything the agent did is still there.
	b.stop()
	url = b.start()
	a2 := newAgent(tc, url, token)
	again := a2.do("GET", "/api/v1/stats", nil)
	tc.Check("restart.items_persisted", num(dig(again.Body, "library", "items")) == baseItems+5, "items after restart %v, want %d", dig(again.Body, "library", "items"), baseItems+5)
	got := a2.do("GET", fmt.Sprintf("/api/v1/items/%d", num(ids[0])), nil)
	tc.Check("restart.edit_persisted", dig(got.Body, "item", "answer") == "ATP", "answer after restart %v", dig(got.Body, "item", "answer"))
	gone := a2.do("GET", fmt.Sprintf("/api/v1/items/%d", num(ids[5])), nil)
	tc.Check("restart.delete_persisted", gone.Status == 404, "removed card after restart: %d", gone.Status)
	removed := a2.do("GET", "/api/v1/removed", nil)
	tc.Check("restart.still_restorable", strings.Contains(string(removed.Raw), fmt.Sprintf(`"id":%d`, num(ids[5]))), "removed = %s", removed.Raw)
	a2.report("run2_")
	b.stop()
	if _, err := os.Stat(b.db); errors.Is(err, os.ErrNotExist) {
		tc.Check("db.file", false, "the SQLite file is missing")
	}
}

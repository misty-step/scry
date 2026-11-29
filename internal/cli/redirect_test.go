package cli_test

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"scry/internal/cli"
)

// [AX-2] Pass 3. The transport policy for the token holds on every
// redirect hop, not only for SCRY_URL: an https server that redirects to
// plain http (here, a listener on this machine, which SCRY_URL itself
// could name) never gets the bearer sent there in the clear, and neither
// does another origin. Real listeners, the real client.

// spyServer records every request it gets and the Authorization header.
type spyServer struct {
	mu   sync.Mutex
	hits []string
}

func (s *spyServer) record(r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.hits = append(s.hits, r.Method+" "+r.URL.Path+" auth="+r.Header.Get("Authorization"))
}

func (s *spyServer) seen() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.hits...)
}

func runWith(client *http.Client, env map[string]string, args ...string) result {
	var out, errb bytes.Buffer
	code := cli.Run(cli.Env{Args: args, Getenv: func(k string) string { return env[k] }, Stdin: strings.NewReader(""), Stdout: &out, Stderr: &errb, HTTP: client})
	return result{code, out.String(), errb.String()}
}

func TestAX2_CLI_RedirectsNeverCarryTheTokenOffPolicy(t *testing.T) {
	const token = "scry_redirect_test_token_0123456789"
	ideas := func(spy *spyServer) http.HandlerFunc {
		return func(rw http.ResponseWriter, r *http.Request) {
			spy.record(r)
			rw.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(rw, `{"ideas":[]}`)
		}
	}
	// The plain-http listener a redirect points at.
	plainSpy := &spyServer{}
	plain := httptest.NewServer(ideas(plainSpy))
	defer plain.Close()
	// Another https origin (another port on this machine).
	otherSpy := &spyServer{}
	other := httptest.NewTLSServer(ideas(otherSpy))
	defer other.Close()

	// The https server SCRY_URL names. /down redirects to plain http,
	// /away to another origin, /moved to itself, /chain to itself and then
	// to plain http.
	tlsSpy := &spyServer{}
	var secure *httptest.Server
	secure = httptest.NewTLSServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		tlsSpy.record(r)
		switch {
		case strings.HasPrefix(r.URL.Path, "/down/"):
			http.Redirect(rw, r, plain.URL+strings.TrimPrefix(r.URL.Path, "/down"), http.StatusFound)
		case strings.HasPrefix(r.URL.Path, "/away/"):
			http.Redirect(rw, r, other.URL+strings.TrimPrefix(r.URL.Path, "/away"), http.StatusFound)
		case strings.HasPrefix(r.URL.Path, "/moved/"):
			http.Redirect(rw, r, strings.TrimPrefix(r.URL.Path, "/moved"), http.StatusFound)
		case strings.HasPrefix(r.URL.Path, "/chain/"):
			http.Redirect(rw, r, "/down"+strings.TrimPrefix(r.URL.Path, "/chain"), http.StatusFound)
		default:
			ideas(&spyServer{})(rw, r)
		}
	}))
	defer secure.Close()
	// One client that trusts both test certificates.
	client := secure.Client()
	pool := client.Transport.(*http.Transport).TLSClientConfig.RootCAs
	pool.AddCert(other.Certificate())

	for _, tc := range []struct{ name, base string }{
		{"https to plain http (302)", secure.URL + "/down"},
		{"https to http after a same-origin hop", secure.URL + "/chain"},
		{"https to another origin", secure.URL + "/away"},
	} {
		for _, allow := range []string{"", "1"} {
			env := map[string]string{"SCRY_URL": tc.base, "SCRY_API_TOKEN": token, "SCRY_ALLOW_HTTP": allow}
			r := runWith(client, env, "--json", "ideas")
			if r.code != cli.ExitUsage || r.out != "" || !strings.Contains(r.err, "refusing to follow a redirect") || strings.Contains(r.out+r.err, token) {
				t.Errorf("%s (SCRY_ALLOW_HTTP=%q): exit %d, stdout %q, stderr %q", tc.name, allow, r.code, r.out, r.err)
			}
		}
	}
	if hits := plainSpy.seen(); len(hits) != 0 {
		t.Fatalf("the plain-http listener was sent %d requests (the bearer in the clear): %v", len(hits), hits)
	}
	if hits := otherSpy.seen(); len(hits) != 0 {
		t.Fatalf("another origin was sent %d requests: %v", len(hits), hits)
	}
	// The https server itself did get the token, over TLS, on each hop.
	for _, h := range tlsSpy.seen() {
		if !strings.HasSuffix(h, "auth=Bearer "+token) {
			t.Errorf("the https server saw %q", h)
		}
	}

	// A redirect that stays on SCRY_URL's origin is followed, token and all.
	if r := runWith(client, map[string]string{"SCRY_URL": secure.URL + "/moved", "SCRY_API_TOKEN": token}, "--json", "ideas"); r.code != 0 {
		t.Errorf("a same-origin redirect: exit %d, %s", r.code, r.err)
	}

	// Plain http on this machine upgraded to https on the same host is
	// followed; a hop back down to http after that is not.
	upSpy := &spyServer{}
	up := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		upSpy.record(r)
		target := secure.URL + "/moved" + r.URL.Path
		if strings.HasPrefix(r.URL.Path, "/back/") {
			target = secure.URL + "/down" + strings.TrimPrefix(r.URL.Path, "/back")
		}
		if strings.HasPrefix(r.URL.Path, "/hop/") {
			// Up to https, then on to another https port of this host.
			target = secure.URL + "/away" + strings.TrimPrefix(r.URL.Path, "/hop")
		}
		http.Redirect(rw, r, target, http.StatusFound)
	}))
	defer up.Close()
	if r := runWith(client, map[string]string{"SCRY_URL": up.URL, "SCRY_API_TOKEN": token}, "--json", "ideas"); r.code != 0 {
		t.Errorf("http upgraded to https on the same host: exit %d, %s", r.code, r.err)
	}
	if r := runWith(client, map[string]string{"SCRY_URL": up.URL + "/back", "SCRY_API_TOKEN": token}, "--json", "ideas"); r.code != cli.ExitUsage {
		t.Errorf("http to https and back to http: exit %d, %s", r.code, r.err)
	}
	if hits := plainSpy.seen(); len(hits) != 0 {
		t.Fatalf("the plain-http listener was sent the token after an upgrade: %v", hits)
	}

	// [AX-2] Pass 4. The upgrade is judged hop by hop, against the request
	// just before it, not against SCRY_URL: http, up to https on port A of
	// the same host, then to https on port B of that host. The upgrade is
	// allowed; the move to port B is another origin and is refused, with
	// or without SCRY_ALLOW_HTTP, before anything reaches B.
	for _, allow := range []string{"", "1"} {
		before := len(upSpy.seen())
		env := map[string]string{"SCRY_URL": up.URL + "/hop", "SCRY_API_TOKEN": token, "SCRY_ALLOW_HTTP": allow}
		r := runWith(client, env, "--json", "ideas")
		if r.code != cli.ExitUsage || r.out != "" || !strings.Contains(r.err, "refusing to follow a redirect") ||
			!strings.Contains(r.err, other.Listener.Addr().String()) || strings.Contains(r.out+r.err, token) {
			t.Errorf("http to https port A to https port B (SCRY_ALLOW_HTTP=%q): exit %d, stdout %q, stderr %q", allow, r.code, r.out, r.err)
		}
		if len(upSpy.seen()) != before+1 {
			t.Errorf("the http listener saw %d requests for one command", len(upSpy.seen())-before)
		}
	}
	if hits := otherSpy.seen(); len(hits) != 0 {
		t.Fatalf("https port B was sent %d requests after the upgrade (the bearer to another origin): %v", len(hits), hits)
	}
}

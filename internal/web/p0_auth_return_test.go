package web_test

import (
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"regexp"
	"strings"
	"testing"

	"scry/internal/auth"
)

// ---- P0 2026-12-09: a lapsed session never turns a click into "Not here" --
//
// scry-prod, verbatim: a learner read a Learn question for 81 s, pressed
// Show me, and Clerk's 60 s session token had lapsed meanwhile.
//
//	POST /study/learn/move 303 user=0  -> /signin?next=/study/learn/move
//	GET  /signin           303 user=1  -> /study/learn/move
//	GET  /study/learn/move 404 user=1  "Not here"
//
// The fix (landing.go): a signed-out POST returns to its page, sign-in
// refuses an action URL as next, and a GET of an action answers 303 to its
// page. These tests replay that sequence on every Study action.

// raw makes one request with exactly these cookies and follows nothing.
func raw(t *testing.T, w *world, method, path string, form url.Values, cookies map[string]string, header ...string) rawResp {
	t.Helper()
	var body io.Reader
	if form != nil {
		body = strings.NewReader(form.Encode())
	}
	req, _ := http.NewRequest(method, w.srv.URL+path, body)
	if form != nil {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	for k, v := range cookies {
		req.AddCookie(&http.Cookie{Name: k, Value: v})
	}
	for i := 0; i+1 < len(header); i += 2 {
		req.Header.Set(header[i], header[i+1])
	}
	c := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return rawResp{resp.StatusCode, resp.Header.Get("Location"), string(b), resp.Cookies()}
}

// studyActions is every POST-only Study action a Study page can send.
var studyActions = []string{
	"/study/learn/move", "/study/learn/answer", "/study/learn/ask", "/study/learn/done", "/study/learn/plate",
	"/study/teach", "/study/answer", "/study/next", "/study/speech", "/study/explain", "/study/edit",
	"/study/snooze", "/study/delete", "/study/restore",
}

func TestP0_ExpiredClerkSessionOnAStudyActionReturnsToStudyNever404(t *testing.T) {
	w := clerkWorld(t)
	expired := map[string]string{"__session": "expired.jwt", "__client_uat": marker}
	valid := map[string]string{"__session": auth.StandinPrefix + "thinker@example.com", "__client_uat": marker}
	// Sign in once, so the account exists with its trial.
	if r := open(t, w, "/study", valid); r.status != http.StatusOK {
		t.Fatalf("signed-in /study = %d", r.status)
	}
	form := url.Values{"csrf": {"stale"}, "item_id": {"1"}, "to": {"tell"}, "answer": {"thinking"}}
	for _, action := range studyActions {
		// 1. The click reaches Scry with the lapsed token (a fetch and a
		// plain form post alike).
		for _, dest := range []string{"empty", "document"} {
			r := raw(t, w, http.MethodPost, action, form, expired, "Sec-Fetch-Dest", dest, "Sec-Fetch-Mode", "navigate")
			if r.status != http.StatusSeeOther || r.location != "/signin?next=%2Fstudy" {
				t.Fatalf("expired POST %s (%s) = %d %q, want 303 to /signin?next=%%2Fstudy", action, dest, r.status, r.location)
			}
		}
		// 2. Clerk refreshes the session; sign-in sends the learner on.
		r := open(t, w, "/signin?next=%2Fstudy", valid)
		if r.status != http.StatusSeeOther || r.location != "/study" {
			t.Fatalf("after %s, /signin = %d %q, want 303 to /study", action, r.status, r.location)
		}
		// 3. A link minted before the fix (next = the action) is repaired.
		r = open(t, w, "/signin?next="+url.QueryEscape(action), valid)
		if r.status != http.StatusSeeOther || r.location != "/study" {
			t.Fatalf("/signin?next=%s = %d %q, want 303 to /study", action, r.status, r.location)
		}
		// 4. Even reached directly, the action's URL is never "Not here".
		r = open(t, w, action, valid)
		if r.status != http.StatusSeeOther || r.location != "/study" {
			t.Fatalf("signed-in GET %s = %d %q, want 303 to /study", action, r.status, r.location)
		}
	}
	// The resolving screen (marker, lapsed token, a page load) is sent on to
	// the action's page too.
	r := open(t, w, "/signin?next=%2Fstudy%2Flearn%2Fmove", expired)
	if !strings.Contains(r.body, `data-final="/study"`) || strings.Contains(r.body, "learn/move") || strings.Contains(r.body, "learn%2Fmove") {
		t.Fatalf("resolving /signin?next=/study/learn/move must resolve to /study:\n%s", r.body)
	}
	if r := open(t, w, "/study", valid); r.status != http.StatusOK {
		t.Fatalf("the landing /study = %d, want 200", r.status)
	}
}

// Every other action returns to its own page, and a GET of it goes there:
// the concept's Studio, the item, the idea, Settings, Billing.
func TestP0_EveryActionReturnsToItsOwnPage(t *testing.T) {
	w := clerkWorld(t)
	expired := map[string]string{"__session": "expired.jwt", "__client_uat": marker}
	valid := map[string]string{"__session": auth.StandinPrefix + "pages@example.com", "__client_uat": marker}
	open(t, w, "/study", valid)
	for action, page := range map[string]string{
		"/concepts/12/practice":               "/concepts/12/studio",
		"/library/items/7/remove":             "/library/items/7",
		"/library/items/7/bridges/draft":      "/library/items/7",
		"/library/ideas/3/pause":              "/library/ideas/3",
		"/library/ideas/3/materials":          "/library/ideas/3",
		"/learn/9/approve-all":                "/learn/9",
		"/shelf/add":                          "/shelf",
		"/settings/theme":                     "/settings",
		"/settings/tokens/4/revoke":           "/settings",
		"/billing/topup":                      "/billing",
		"/suggestions/2/approve":              "/library",
		"/study/learn/move?to=tell&item_id=1": "/study",
	} {
		r := raw(t, w, http.MethodPost, action, url.Values{"csrf": {"x"}}, expired)
		if r.status != http.StatusSeeOther || r.location != "/signin?next="+url.QueryEscape(page) {
			t.Fatalf("expired POST %s = %d %q, want sign-in returning to %s", action, r.status, r.location, page)
		}
		path, _, _ := strings.Cut(action, "?")
		if r := open(t, w, path, valid); r.status != http.StatusSeeOther || r.location != page {
			t.Fatalf("GET %s = %d %q, want 303 to %s", path, r.status, r.location, page)
		}
	}
	// A page that is itself GET-able keeps its own URL and query.
	r := raw(t, w, http.MethodGet, "/library?q=forces", nil, nil)
	if r.status != http.StatusSeeOther || r.location != "/signin?next=%2Flibrary%3Fq%3Dforces" {
		t.Fatalf("signed-out GET /library?q= = %d %q", r.status, r.location)
	}
	// An action outside the learner's pages falls back to a same-origin
	// Referer page, never a cross-origin one, then Study.
	r = raw(t, w, http.MethodPost, "/signout", url.Values{}, expired, "Referer", w.srv.URL+"/library?q=x")
	if r.location != "/signin?next=%2Flibrary%3Fq%3Dx" {
		t.Fatalf("signed-out /signout with a same-origin Referer = %q", r.location)
	}
	r = raw(t, w, http.MethodPost, "/signout", url.Values{}, expired, "Referer", "https://evil.example/library")
	if r.location != "/signin?next=%2Fstudy" {
		t.Fatalf("signed-out /signout with a foreign Referer = %q", r.location)
	}
	// Honest 404s stay: an unknown Study path and non-page endpoints.
	for _, path := range []string{"/study/nope", "/webhooks/stripe", "/nope"} {
		if r := open(t, w, path, valid); r.status == http.StatusSeeOther {
			t.Fatalf("GET %s redirected to %q; only actions redirect", path, r.location)
		}
	}
}

var formRE = regexp.MustCompile(`(?s)<form method="post" action="(/study/[^"]+)"[^>]*>(.*?)</form>`)
var hiddenRE = regexp.MustCompile(`<input type="hidden" name="([^"]+)" value="([^"]*)">`)

// The same replay in local test mode, end to end through a cookie jar: a
// learner mid-Learn whose session has ended presses Show me, signs in
// again and lands on Study with the stage, 200, never 404.
func TestP0_LapsedLocalSessionJustTellMeLandsOnStudy(t *testing.T) {
	w := newWorld(t)
	w.app.Cfg.LearnFirst = true
	b := w.browser()
	b.signUp("lapsed@example.com")
	b.addSet("mental-models")
	page := b.mustGet("/study")
	_, id := learnStage(t, page)
	for _, action := range []string{"/study/learn/move", "/study/learn/answer", "/study/teach"} {
		// The session ends while the learner thinks.
		jar, _ := cookiejar.New(nil)
		b.c.Jar = jar
		status, body := b.post(action, "item_id", learnID(id), "to", "tell", "step", "0", "answer", "a thought")
		if status != http.StatusOK || b.path != "/signin" || !strings.Contains(body, `name="next" value="/study"`) {
			t.Fatalf("lapsed POST %s ended %d at %s; want the sign-in page returning to /study", action, status, b.path)
		}
		status, body = b.post("/signin", "email", "lapsed@example.com", "password", "correct horse", "next", "/study")
		if status != http.StatusOK || b.path != "/study" || !strings.Contains(body, "data-learn") {
			t.Fatalf("after signing in again from %s: %d at %s", action, status, b.path)
		}
		// Signed in, a stray GET of the action lands on Study too.
		status, _ = b.get(action)
		if status != http.StatusOK || b.path != "/study" {
			t.Fatalf("GET %s = %d at %s, want Study 200", action, status, b.path)
		}
	}
}

// Every Study form on every Learn step answers 200 on Study: Answer, Show me, Check my understanding, Back to recall and the
// follow-up chat, each pressed as the page draws it.
func TestP0_EveryLearnCTAAnswersOnStudy(t *testing.T) {
	w := newWorld(t)
	w.app.Cfg.LearnFirst = true
	b := w.browser()
	b.signUp("every-cta@example.com")
	b.addSet("mental-models")
	pressed := map[string]bool{}
	// press submits the page's form for action (with its hidden fields and
	// the given extra values) and checks it lands on Study.
	press := func(page, action, to string, extra ...string) string {
		t.Helper()
		for _, m := range formRE.FindAllStringSubmatch(page, -1) {
			actionMatch := m[1] == action || strings.Contains(m[2], `formaction="`+action+`"`)
			if !actionMatch || (to != "" && !strings.Contains(m[2], `name="to" value="`+to+`"`)) {
				continue
			}
			var kv []string
			for _, h := range hiddenRE.FindAllStringSubmatch(m[2], -1) {
				kv = append(kv, h[1], h[2])
			}
			if to != "" {
				kv = append(kv, "to", to)
			}
			kv = append(kv, extra...)
			status, body := b.post(action, kv...)
			if status != http.StatusOK || !strings.HasPrefix(b.path, "/study") {
				t.Fatalf("%s %s = %d at %s", action, to, status, b.path)
			}
			pressed[action+" "+to] = true
			return body
		}
		t.Fatalf("no %s %s form on the page", action, to)
		return ""
	}
	page := b.mustGet("/study")
	has(t, page, "Show me", "data-learn-stuck", `aria-label="Question 1 of 3"`)
	page = press(page, "/study/learn/answer", "", "answer", "I am not sure")
	has(t, page, `aria-label="Question 2 of 3"`)
	page = press(page, "/study/learn/answer", "", "answer", "Build up from basic truths")
	has(t, page, `aria-label="Question 3 of 3"`)
	page = press(page, "/study/learn/move", "tell")
	if phase, _ := learnStage(t, page); phase != "teach" {
		t.Fatalf("Show me opened %q", phase)
	}
	page = press(page, "/study/learn/ask", "", "quick", "Why does this matter?")
	page = press(page, "/study/learn/move", "check")
	has(t, page, `aria-label="Question 1 of`)
	has(t, page, `name="skip" value="1" formnovalidate data-learn-stuck`)
	page = press(page, "/study/learn/answer", "", "skip", "1")
	page = press(page, "/study/learn/done", "")
	page = b.mustGet("/study")
	if _, ok := b.current(page); !ok && !strings.Contains(page, "data-learn") {
		t.Fatal("Back to recall left Study without a card")
	}
	for _, want := range []string{"/study/learn/answer ", "/study/learn/move tell", "/study/learn/move check", "/study/learn/ask ", "/study/learn/done "} {
		if !pressed[want] {
			t.Fatalf("CTA %q was never pressed", want)
		}
	}
}

// Cold-verifier edge cases: a GET of /signout, /learn/import and an escaped
// action path. Each GET of an action is an explicit route outside the
// session, so it never signs anyone out, never asks to sign in for itself
// and never matches a decoded path the router did not match.
func TestP0_ActionGETsAreExplicitRoutesOutsideTheSession(t *testing.T) {
	w := clerkWorld(t)
	expired := map[string]string{"__session": "expired.jwt", "__client_uat": marker}
	valid := map[string]string{"__session": auth.StandinPrefix + "edges@example.com", "__client_uat": marker}
	open(t, w, "/study", valid)
	for who, cookies := range map[string]map[string]string{"signed out": nil, "lapsed": expired, "signed in": valid} {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			for path, page := range map[string]string{"/signout": "/", "/learn/import": "/library", "/settings/theme": "/settings"} {
				r := raw(t, w, method, path, nil, cookies)
				if r.status != http.StatusSeeOther || r.location != page || len(r.cookies) != 0 {
					t.Fatalf("%s %s %s = %d %q cookies %v, want 303 to %s touching no session", who, method, path, r.status, r.location, r.cookies, page)
				}
			}
			// An escaped slash is one segment, not an action: "Not here".
			for _, path := range []string{"/settings%2Ftheme", "/study%2Flearn%2Fmove", "/learn%2Fimport", "/signout%2F"} {
				if r := raw(t, w, method, path, nil, cookies); r.status != http.StatusNotFound {
					t.Fatalf("%s %s %s = %d %q, want 404", who, method, path, r.status, r.location)
				}
			}
		}
	}
	// The GET of /signout left the session signed in.
	if r := open(t, w, "/study", valid); r.status != http.StatusOK {
		t.Fatalf("after GET /signout, /study = %d %q, want 200", r.status, r.location)
	}
	// /learn/import is never captured as a /learn/{id}, and a signed-out
	// POST of it never returns to it.
	r := raw(t, w, http.MethodPost, "/learn/import", url.Values{"csrf": {"x"}}, expired)
	if r.status != http.StatusSeeOther || strings.Contains(r.location, "import") || !strings.HasPrefix(r.location, "/signin?next=%2F") {
		t.Fatalf("lapsed POST /learn/import = %d %q, want sign-in returning to a page", r.status, r.location)
	}
	r = raw(t, w, http.MethodPost, "/learn/import", url.Values{}, nil)
	if r.status != http.StatusSeeOther || strings.Contains(r.location, "import") {
		t.Fatalf("signed-out POST /learn/import = %d %q", r.status, r.location)
	}
	// Sign-in and the resolving screen never return to an action.
	for next, page := range map[string]string{"/learn/import": "/library", "/signout": "/", "/settings/theme": "/settings", "/learn/9/approve-all": "/learn/9", "/learn/x/approve-all": "/study"} {
		r := open(t, w, "/signin?next="+url.QueryEscape(next), valid)
		if r.status != http.StatusSeeOther || r.location != page {
			t.Fatalf("signed-in /signin?next=%s = %d %q, want 303 to %s", next, r.status, r.location, page)
		}
		r = open(t, w, "/signin?next="+url.QueryEscape(next), expired)
		if !strings.Contains(r.body, `data-final="`+page+`"`) {
			t.Fatalf("resolving /signin?next=%s must resolve to %s:\n%s", next, page, r.body)
		}
	}
	// A real draft is still /learn/{id}.
	if r := open(t, w, "/learn/abc", valid); r.status == http.StatusSeeOther {
		t.Fatalf("GET /learn/abc redirected to %q", r.location)
	}
}

// The same in local test mode through a cookie jar: GET /signout keeps the
// learner signed in, GET /learn/import lands on Library, and a signed-in POST
// of /learn/import without a file is Create's refusal, never "Not here".
func TestP0_LocalSignoutAndImportGETsKeepTheSession(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("import-edges@example.com")
	// first is the first answer to a GET, with the browser's cookies.
	first := func(path string) (int, string) {
		req, _ := http.NewRequest(http.MethodGet, w.srv.URL+path, nil)
		c := &http.Client{Jar: b.c.Jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		resp, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode, resp.Header.Get("Location")
	}
	for path, want := range map[string]string{"/signout": "/", "/learn/import": "/library"} {
		if status, to := first(path); status != http.StatusSeeOther || to != want {
			t.Fatalf("signed-in GET %s = %d %q, want 303 to %s", path, status, to, want)
		}
	}
	if status, _ := b.get("/settings"); status != http.StatusOK || b.path != "/settings" {
		t.Fatalf("after GET /signout, /settings = %d at %s; the session ended", status, b.path)
	}
	status, body := b.post("/learn/import", "idea", "Forces")
	if status != http.StatusOK || strings.Contains(body, "Not here") || !strings.Contains(body, "data-import-form") {
		t.Fatalf("signed-in POST /learn/import with no file = %d at %s", status, b.path)
	}
	// Signed out, GET /learn/import goes to Library, then sign-in for it.
	jar, _ := cookiejar.New(nil)
	b.c.Jar = jar
	if status, to := first("/learn/import"); status != http.StatusSeeOther || to != "/library" {
		t.Fatalf("signed-out GET /learn/import = %d %q, want 303 to /library", status, to)
	}
	if status, to := first("/library"); status != http.StatusSeeOther || to != "/signin?next=%2Flibrary" {
		t.Fatalf("signed-out GET /library = %d %q", status, to)
	}
}

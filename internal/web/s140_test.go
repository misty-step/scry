package web_test

import (
	"encoding/base64"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"testing"

	"scry/internal/auth"
)

// ---- [S140-2] No sign-in flash when I am already signed in ---------------

// clerkWorld is a world signed in through Clerk, with the offline stand-in
// verifying session tokens: "standin-ok.<email>" is a valid session and
// anything else is missing, invalid or expired.
func clerkWorld(t *testing.T) *world {
	w := newWorld(t)
	pk := "pk_test_" + base64.RawStdEncoding.EncodeToString([]byte("clerk.scry-standin.test$"))
	w.app.Auth = &auth.Clerk{PublishableKey: pk, SecretKey: "sk_test_standin", Resolve: auth.StandinResolve}
	return w
}

type rawResp struct {
	status   int
	location string
	body     string
	cookies  []*http.Cookie
}

// open makes one request with exactly these cookies and follows nothing.
func open(t *testing.T, w *world, path string, cookies map[string]string, header ...string) rawResp {
	t.Helper()
	req, _ := http.NewRequest(http.MethodGet, w.srv.URL+path, nil)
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
	raw, _ := io.ReadAll(resp.Body)
	return rawResp{resp.StatusCode, resp.Header.Get("Location"), string(raw), resp.Cookies()}
}

func cleared(r rawResp, name string) bool {
	for _, c := range r.cookies {
		if c.Name == name && c.MaxAge < 0 {
			return true
		}
	}
	return false
}

var templateRE = regexp.MustCompile(`(?s)<template.*?</template>`)

// visible is the page without its inert <template> content.
func visible(body string) string { return templateRE.ReplaceAllString(body, "") }

const marker = "1764000000"

func TestStory_S140_2_SignedOutKeepsTodays303AndLandingPage(t *testing.T) {
	w := clerkWorld(t)
	for _, cookies := range []map[string]string{nil, {"__client_uat": "0"}, {"__client_uat": ""}, {"__client_uat": "junk"}} {
		r := open(t, w, "/study", cookies)
		if r.status != http.StatusSeeOther || r.location != "/signin?next=%2Fstudy" {
			t.Fatalf("%v: /study = %d %q, want 303 to /signin?next=%%2Fstudy", cookies, r.status, r.location)
		}
		r = open(t, w, "/", cookies)
		if r.status != http.StatusOK || !strings.Contains(tagless(r.body), "Remember everything.") || strings.Contains(r.body, "data-resolving") {
			t.Fatalf("%v: / is not the landing page (%d)", cookies, r.status)
		}
		r = open(t, w, "/signin", cookies)
		if r.status != http.StatusOK || !strings.Contains(r.body, `id="auth-heading"`) || strings.Contains(r.body, "data-resolving") {
			t.Fatalf("%v: /signin is not the sign-in screen (%d)", cookies, r.status)
		}
	}
}

func TestStory_S140_2_AMarkerWithoutAValidSessionNeverGetsTheSignInScreenFirst(t *testing.T) {
	w := clerkWorld(t)
	sessions := map[string]map[string]string{
		"missing": {"__client_uat": marker},
		"invalid": {"__client_uat": marker, "__session": "not-a-token"},
		"expired": {"__client_uat": marker, "__session": "eyJhbGciOiJSUzI1NiIsImtpZCI6Imluc18xIn0.eyJleHAiOjF9.c2ln"},
	}
	finals := map[string]string{
		"/":                                  "/study",
		"/study":                             "/study",
		"/library":                           "/library",
		"/library?q=atoms":                   "/library?q=atoms",
		"/settings":                          "/settings",
		"/learn?from=home":                   "/learn?from=home",
		"/signin":                            "/study",
		"/signin?next=%2Flibrary":            "/library",
		"/signin?next=https%3A%2F%2Fevil.io": "/study",
		"/signin?next=%2F%5Cevil.io":         "/study",
	}
	for name, cookies := range sessions {
		for path, final := range finals {
			r := open(t, w, path, cookies, "Sec-Fetch-Dest", "document")
			if r.status != http.StatusOK || r.location != "" {
				t.Fatalf("%s session, %s: %d %q, want the resolving screen at the requested URL with no redirect", name, path, r.status, r.location)
			}
			v := visible(r.body)
			if !strings.Contains(v, `data-final="`+strings.ReplaceAll(final, "&", "&amp;")+`"`) {
				t.Fatalf("%s session, %s: final URL is not %q", name, path, final)
			}
			for _, banned := range []string{`id="auth-heading"`, `id="clerk-auth"`, "<form", "Sign in", "<nav", "<h1", "<footer"} {
				if strings.Contains(v, banned) {
					t.Fatalf("%s session, %s: the resolving screen carries %q", name, path, banned)
				}
			}
			if !strings.Contains(r.body, `<script src="/static/resolve.js" defer></script>`) || !strings.Contains(r.body, "clerk.browser.js") {
				t.Fatalf("%s session, %s: the resolver or Clerk's script is missing", name, path)
			}
			if !strings.Contains(v, `class="top frame top-app top-resolving"`) || !strings.Contains(v, `<span class="wordmark-text">scry</span>`) {
				t.Fatalf("%s session, %s: the header's mark and wordmark are not drawn as on every page", name, path)
			}
			// The recovery copy waits in a template, linking Sign in with the
			// final URL as the return target.
			if !strings.Contains(r.body, `href="/signin?next=`+url.QueryEscape(final)+`"`) || !strings.Contains(r.body, "Still opening.") {
				t.Fatalf("%s session, %s: recovery's Sign in does not return to %q", name, path, final)
			}
		}
	}
	// A fetch keeps the ordinary 303; so does a POST.
	if r := open(t, w, "/study", sessions["missing"], "Sec-Fetch-Dest", "empty"); r.status != http.StatusSeeOther {
		t.Fatalf("a fetch with a marker got %d, want 303", r.status)
	}
}

func TestStory_S140_2_SignedInFinalURLs(t *testing.T) {
	w := clerkWorld(t)
	valid := map[string]string{"__session": auth.StandinPrefix + "final@example.com", "__client_uat": marker}
	for path, want := range map[string]string{
		"/":                                  "/study",
		"/signin":                            "/study",
		"/signin?next=%2Flibrary":            "/library",
		"/signin?next=%2Flibrary%3Fq%3Dx":    "/library?q=x",
		"/signin?next=https%3A%2F%2Fevil.io": "/study",
		"/signin?next=%2F%2Fevil.io":         "/study",
		"/signin?next=%2F%5Cevil.io":         "/study",
	} {
		r := open(t, w, path, valid)
		if r.status != http.StatusSeeOther || r.location != want {
			t.Fatalf("signed in, %s = %d %q, want 303 to %q", path, r.status, r.location, want)
		}
	}
	for _, path := range []string{"/study", "/settings?x=1", "/billing"} {
		r := open(t, w, path, valid)
		if r.status != http.StatusOK || strings.Contains(r.body, "data-resolving") || strings.Contains(r.body, `id="auth-heading"`) {
			t.Fatalf("signed in, %s = %d, want the page itself", path, r.status)
		}
	}
}

func TestStory_S140_2_ARejectedArrivalShowsRecoveryAtOnce(t *testing.T) {
	w := clerkWorld(t)
	r := open(t, w, "/library", map[string]string{"__client_uat": marker, "scry_arrival": "1"})
	if r.status != http.StatusOK || !strings.Contains(r.body, "data-recover") || !cleared(r, "scry_arrival") {
		t.Fatalf("rejected arrival: %d, recover=%v, cleared=%v", r.status, strings.Contains(r.body, "data-recover"), cleared(r, "scry_arrival"))
	}
	// An ordinary resolving load does not open on recovery.
	if r := open(t, w, "/library", map[string]string{"__client_uat": marker}); strings.Contains(r.body, "data-recover") {
		t.Fatal("a first resolving load opened on recovery")
	}
	// The arrival the server accepts clears the cookie and is the page.
	r = open(t, w, "/library", map[string]string{"__client_uat": marker, "scry_arrival": "1", "__session": auth.StandinPrefix + "arrive@example.com"})
	if strings.Contains(r.body, "data-resolving") || !cleared(r, "scry_arrival") {
		t.Fatal("an accepted arrival still resolved, or kept its cookie")
	}
}

func TestStory_S140_2_RecoverySignInSkipsTheResolverForThatVisitOnly(t *testing.T) {
	w := clerkWorld(t)
	r := open(t, w, "/signin?next=%2Flibrary", map[string]string{"__client_uat": marker, "scry_signin_direct": "1"})
	if r.status != http.StatusOK || !strings.Contains(r.body, `id="auth-heading"`) || !strings.Contains(r.body, `id="clerk-auth"`) || strings.Contains(r.body, "data-resolving") {
		t.Fatalf("direct sign-in: %d, want the sign-in screen", r.status)
	}
	if !cleared(r, "scry_signin_direct") {
		t.Fatal("the one-visit cookie was not cleared")
	}
	if r := open(t, w, "/signin?next=%2Flibrary", map[string]string{"__client_uat": marker}); !strings.Contains(r.body, "data-resolving") {
		t.Fatal("the next visit with a stale marker did not resolve")
	}
}

func TestStory_S140_2_LocalSignInIsUnchanged(t *testing.T) {
	w := newWorld(t)
	r := open(t, w, "/study", map[string]string{"__client_uat": marker})
	if r.status != http.StatusSeeOther || r.location != "/signin?next=%2Fstudy" {
		t.Fatalf("local auth with a Clerk marker: %d %q, want today's 303", r.status, r.location)
	}
	if r := open(t, w, "/signin", map[string]string{"__client_uat": marker}); strings.Contains(r.body, "data-resolving") || !strings.Contains(r.body, `action="/signin"`) {
		t.Fatal("local sign-in resolved instead of showing its form")
	}
}

func TestStory_S140_2_TheResolvingScreenIsDrawnInTheLearnersMode(t *testing.T) {
	w := clerkWorld(t)
	valid := map[string]string{"__session": auth.StandinPrefix + "dark@example.com", "__client_uat": marker}
	open(t, w, "/study", valid)
	if _, err := w.lib("dark@example.com").SetUserTheme(t.Context(), "dark", "", 0); err != nil {
		t.Fatal(err)
	}
	r := open(t, w, "/settings", valid)
	var theme string
	for _, c := range r.cookies {
		if c.Name == "scry_theme" {
			theme = c.Value
		}
	}
	if theme != "dark" {
		t.Fatalf("scry_theme = %q after a dark page", theme)
	}
	r = open(t, w, "/study", map[string]string{"__client_uat": marker, "scry_theme": "dark"})
	if !strings.Contains(r.body, `<html lang="en" data-theme="dark">`) || strings.Count(r.body, `name="theme-color"`) != 1 || !strings.Contains(r.body, `<meta name="theme-color" content="#0E1115" data-theme-color>`) {
		t.Fatal("the resolving screen is not drawn dark with one dark theme-color")
	}
}

// The resolver script follows Clerk as intent/overview.md says, and the sign-in
// screen's script returns to next.
func TestStory_S140_2_ResolverScriptFollowsClerk(t *testing.T) {
	js := readStatic(t, "resolve.js")
	for _, want := range []string{
		"OPENING_AFTER = 400, RECOVER_AFTER = 4000",
		`cookie("scry_arrival", "1", 30);` + "\n    location.replace(finalURL);",
		`cookie("__client_uat", "0", 31536000);`,
		"location.replace(location.href);",
		`cookie("scry_signin_direct", "1", 60);`,
		`root.hasAttribute("data-recover")`,
		`aria-live`,
	} {
		if !strings.Contains(js+readTemplate(t, "resolving.html"), want) {
			t.Errorf("resolver is missing %q", want)
		}
	}
	if strings.Contains(js, "location.href =") || strings.Contains(js, "location.assign") {
		t.Error("the resolver must only navigate with location.replace")
	}
	cj := readStatic(t, "clerk.js")
	if !strings.Contains(cj, `document.querySelectorAll("[data-resolving]").length) return;`) ||
		!strings.Contains(cj, `var returnTo = target.dataset.next || "/study";`) ||
		!strings.Contains(cj, "location.replace(returnTo);") || !strings.Contains(cj, "forceRedirectUrl:returnTo,") {
		t.Error("clerk.js must leave the resolving screen alone and return to the server's next target")
	}
}

// The sign-in screen's return target is the one the server validated with
// safeNext, written into data-next; clerk.js uses it for both
// location.replace and forceRedirectUrl and never reads ?next= itself.
// Browsers strip tab, CR and LF from URLs, so "/\t/evil.example" would
// open //evil.example: such a next is off-origin and returns to Study.
func TestStory_S140_2_SignInReturnsOnlyToTheServersValidatedNext(t *testing.T) {
	w := clerkWorld(t)
	for path, want := range map[string]string{
		"/signin":                            "/study",
		"/signin?next=%2Flibrary":            "/library",
		"/signin?next=%2Flibrary%3Fq%3Dx":    "/library?q=x",
		"/signin?next=https%3A%2F%2Fevil.io": "/study",
		"/signin?next=%2F%2Fevil.io":         "/study",
		"/signin?next=%2F%5Cevil.io":         "/study",
		"/signin?next=%2F%09%2Fevil.example": "/study",
		"/signin?next=%2F%0A%2Fevil.example": "/study",
		"/signin?next=%2F%0D%2Fevil.example": "/study",
		"/signin?next=%2F%09%5Cevil.example": "/study",
		"/signin?next=%09%2F%2Fevil.example": "/study",
		"/signin?next=%2F%2F%09evil.example": "/study",
		"/signup":                            "/study",
		"/signup?next=https%3A%2F%2Fevil.io": "/study",
	} {
		r := open(t, w, path, nil)
		if r.status != http.StatusOK || !strings.Contains(r.body, `id="clerk-auth"`) {
			t.Fatalf("%s: %d, want the Clerk screen", path, r.status)
		}
		if got := regexp.MustCompile(`data-next="([^"]*)"`).FindStringSubmatch(r.body); got == nil || strings.ReplaceAll(got[1], "&amp;", "&") != want {
			t.Fatalf("%s: data-next = %v, want %q", path, got, want)
		}
	}
	// Signed in, the server sends the same control-whitespace next to Study.
	valid := map[string]string{"__session": auth.StandinPrefix + "next@example.com", "__client_uat": marker}
	for _, next := range []string{"%2F%09%2Fevil.example", "%2F%0A%2Fevil.example", "%2F%0D%2Fevil.example"} {
		if r := open(t, w, "/signin?next="+next, valid); r.status != http.StatusSeeOther || r.location != "/study" {
			t.Fatalf("signed in, next=%s: %d %q, want 303 to /study", next, r.status, r.location)
		}
	}
	if cj := readStatic(t, "clerk.js"); strings.Contains(cj, "location.search") || strings.Contains(cj, "URLSearchParams") || strings.Contains(cj, "nextTarget") {
		t.Fatal("clerk.js must not read or re-validate ?next= itself")
	}
}

// ---- [S140-1] The top of the app is crisp on a phone ---------------------

func TestStory_S140_1_FontPreloadsMatchTheLocalStylesheet(t *testing.T) {
	w := newWorld(t)
	page := w.browser().mustGet("/")
	css, _ := staticAsset(t, w, "/static/app.css")
	links := regexp.MustCompile(`<link rel="preload" href="(/static/fonts/[^"]+\.woff2\?v=[0-9a-f]{12})" as="font" type="font/woff2" crossorigin>`).FindAllStringSubmatch(page, -1)
	if len(links) != 3 || strings.Count(page, `as="font"`) != len(links) {
		t.Fatal("preload the three primary faces from versioned, local URLs")
	}
	for _, link := range links {
		has(t, css, `url("`+link[1]+`")`)
		font, mime := staticAsset(t, w, link[1])
		if mime != "font/woff2" || !strings.HasPrefix(font, "wOF2") {
			t.Errorf("invalid font preload %q (%s)", link[1], mime)
		}
	}
}

func TestStory_S140_1_OneApplyingThemeColorForTheRenderedMode(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("signal@example.com")
	metaRE := regexp.MustCompile(`<meta name="theme-color"[^>]*>`)
	for theme, want := range map[string][]string{
		"system": {`<meta name="theme-color" content="#ECE7DB" media="(prefers-color-scheme: light)" data-theme-color>`, `<meta name="theme-color" content="#0E1115" media="(prefers-color-scheme: dark)" data-theme-color>`},
		"light":  {`<meta name="theme-color" content="#ECE7DB" data-theme-color>`},
		"dark":   {`<meta name="theme-color" content="#0E1115" data-theme-color>`},
	} {
		if _, err := w.lib("signal@example.com").SetUserTheme(t.Context(), theme, "", 0); err != nil {
			t.Fatal(err)
		}
		for _, p := range []string{"/study", "/library", "/learn", "/settings", "/settings/practice", "/billing", "/shelf"} {
			_, body := b.get(p)
			got := metaRE.FindAllString(body, -1)
			expected := strings.Join(want, "\n")
			if strings.Join(got, "\n") != expected {
				t.Fatalf("Settings %s, %s: theme-color tags\n%s\nwant\n%s", theme, p, strings.Join(got, "\n"), expected)
			}
			if strings.Contains(body, "black-translucent") {
				t.Fatalf("%s carries black-translucent", p)
			}
		}
	}
	// Signed out: the system pair.
	_, body := w.browser().get("/")
	if n := len(metaRE.FindAllString(body, -1)); n != 2 {
		t.Fatalf("landing has %d theme-color tags", n)
	}
	if !strings.Contains(readStatic(t, "manifest.webmanifest"), `"theme_color": "#12101A"`) {
		t.Fatal("the manifest theme_color must stay #12101A")
	}
	js := readStatic(t, "app.js")
	if !strings.Contains(js, "syncThemeColor(theme);") || !strings.Contains(js, `anchor.dataset.light`) || !strings.Contains(js, `anchor.dataset.dark`) {
		t.Fatal("app.js must update theme-color at once when Settings changes the mode")
	}
}

// The initial HTML carries the mode before a stylesheet or script loads.
// Guest choices are local to a browser and cannot override account settings.
func TestStory_S140_1_ThemeFromTheFirstPaint(t *testing.T) {
	w := newWorld(t)
	for _, path := range []string{"/", "/signup", "/signin", "/not-here"} {
		for _, mode := range []string{"system", "light", "dark", "unused"} {
			page := open(t, w, path, map[string]string{"scry_guest_theme": mode}).body
			palette := `data-light="#ECE7DB" data-dark="#0E1115"`
			has(t, page, palette, "data-theme-button", "icon-light-theme", "icon-dark-theme", "icon-system-theme")
			hasNot(t, page, `action="/settings/theme"`)
			if mode == "system" || mode == "unused" {
				has(t, page, `<html lang="en">`, `name="color-scheme" content="light dark"`)
			} else {
				has(t, page, `<html lang="en" data-theme="`+mode+`">`, `name="color-scheme" content="`+mode+`"`)
			}
			if strings.Count(page, "data-theme-button") != 1 {
				t.Fatalf("%s should have one cycle button", path)
			}
		}
	}
	b := w.browser()
	b.signUp("color@example.com")
	origin, _ := url.Parse(w.srv.URL)
	b.c.Jar.SetCookies(origin, []*http.Cookie{{Name: "scry_guest_theme", Value: "light", Path: "/"}})
	has(t, b.mustGet("/settings"), `<html lang="en">`)
	b.addSet("nato-alphabet")
	if _, err := w.lib("color@example.com").SetUserTheme(t.Context(), "dark", "", 0); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/study", "/shelf", "/library", "/settings", "/billing", "/learn", "/signup/card"} {
		page := b.mustGet(path)
		has(t, page, `<html lang="en" data-theme="dark">`, `name="color-scheme" content="dark"`, "data-theme-button", `action="/settings/theme"`)
		if strings.Count(page, "data-theme-button") != 1 {
			t.Fatalf("%s should have one cycle button", path)
		}
	}
	status, missing := b.get("/not-here")
	if status != http.StatusNotFound {
		t.Fatalf("not-found response = %d", status)
	}
	has(t, missing, `<html lang="en" data-theme="dark">`, `action="/settings/theme"`)
}

func TestStory_S140_1_TheHeaderIsASolidStillGroundOnAPhone(t *testing.T) {
	css := readStatic(t, "app.css")
	for _, want := range []string{
		"background: var(--raised); border-block-end: var(--mb-hairline);",
		".wordmark, .top-app .nav, .theme-button, .top:not(.top-app) .nav a {\n  background: var(--raised);",
		".top.frame { padding-top: env(safe-area-inset-top, 0px); }",
		".top a:active, .top button:active { transform: none; }",
		"height: env(safe-area-inset-top, 0px); background: var(--page); pointer-events: none;",
		".top-app .nav a:not([aria-current]) { color: var(--ink-body); }",
	} {
		if !strings.Contains(css, want) {
			t.Errorf("app.css is missing %q", want)
		}
	}
	if strings.Contains(css, "will-change") || strings.Contains(css, "backdrop-filter") || strings.Contains(css, "mix-blend-mode") {
		t.Error("app.css must not carry soft layers")
	}
	js := readStatic(t, "app.js")
	i := strings.Index(js, "function snapHeader()")
	j := strings.Index(js, "function initSnap()")
	if i < 0 || j < i || strings.Contains(js[i:j], "transform") || !strings.Contains(js[i:j], "el.style.left") {
		t.Error("app.js must snap the phone header to whole pixels by offset, never by transform")
	}
	// A selector a browser cannot parse throws from querySelectorAll and
	// would stop the snapping (and the script) on older browsers: the
	// signed-out Sign in link is picked directly, without :has().
	if strings.Contains(js, ":has(") || !strings.Contains(js, `.nav .icon, .top:not(.top-app) .nav > a";`) {
		t.Error("app.js must pick the bare Sign in link with a direct selector, not :has()")
	}
}

func TestDesign_ManaburnFooter(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUp("footer@example.com")
	page := b.mustGet("/library")
	footer := between(t, page, `<footer class="foot-app">`, "</footer>")
	has(t, footer, `class="frame mb-footer"`, `class="mb-credit">By <a href="https://mistystep.io/">Misty Step`, `href="/learn"`, `href="/settings"`, `action="/signout"`)
	hasNot(t, footer, "footer-phases", "footer-wordmark")
}

func readStatic(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile("static/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func readTemplate(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile("templates/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// The resolving screen reserves a scrollbar gutter for destinations that
// scroll, so the header does not move on arrival where scrollbars take
// space; Study fits the window and reserves none.
func TestStory_S140_2_TheHeaderDoesNotMoveOnArrival(t *testing.T) {
	w := clerkWorld(t)
	m := map[string]string{"__client_uat": marker}
	for path, gutter := range map[string]bool{"/": false, "/study": false, "/signin": false, "/library": true, "/settings": true, "/signin?next=%2Flearn": true, "/signup/card": false} {
		r := open(t, w, path, m)
		if got := strings.Contains(r.body, `class="gutter-stable"`); got != gutter {
			t.Fatalf("%s: gutter %v, want %v", path, got, gutter)
		}
	}
	// The card step draws the bare header (no navigation, the 56 px row on
	// a phone), so its resolving screen draws the same header; every
	// other destination draws the signed-in brand row.
	for path, class := range map[string]string{"/signup/card": "top frame top-resolving", "/library": "top frame top-app top-resolving", "/signin?next=%2Fsignup%2Fcard": "top frame top-resolving"} {
		if r := open(t, w, path, m); !strings.Contains(r.body, `<header class="`+class+`">`) {
			t.Fatalf("%s: the resolving header is not %q", path, class)
		}
	}
	css := readStatic(t, "app.css")
	if !strings.Contains(css, "html.gutter-stable { scrollbar-gutter: stable; }") || !strings.Contains(css, ".top-app.top-resolving { min-height: 0; }") {
		t.Fatal("app.css does not reserve the gutter, or lets the bare resolving header shrink")
	}
}

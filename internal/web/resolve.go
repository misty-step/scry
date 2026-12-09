package web

import (
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

// [S140-2] No sign-in flash when the learner is already signed in.
//
// Clerk's browser SDK keeps two cookies on Scry's origin: __session, the
// short-lived session token the server verifies, and __client_uat, a
// marker that says this browser last saw a signed-in client (a Unix time,
// or 0 once signed out). When the marker is non-zero but __session is
// missing, invalid or expired (a cold load, a home-screen launch, a reload
// after the token lapsed), the server cannot know yet whether the learner
// is signed in; only Clerk's script can refresh the token. Instead of
// sending such a request to the sign-in screen, Scry answers the requested
// URL with the resolving screen (resolving.html, driven by
// static/resolve.js): the header's mark and wordmark on the page ground and,
// after 400 ms, "opening". The script then follows Clerk:
//
//   - signed in: location.replace to the final URL (finalURL);
//   - signed out: __client_uat=0, then location.replace of the same URL once,
//     which is the ordinary signed-out first response;
//   - nothing within 4 s: "Still opening." with Try again and Sign in.
//
// Two short-lived cookies carry the script's intent to the next load:
// arrivalCookie marks the load that follows a confirmed sign-in, so a
// server that still rejects the refreshed session shows recovery at once
// instead of resolving again; directCookie marks the recovery state's
// explicit "Sign in", so that one visit to /signin shows the sign-in screen
// even with a stale marker. Both are cleared by the response that reads
// them. Local (test-mode) sign-in has no marker and never resolves.
const (
	clerkMarkerCookie = "__client_uat"
	arrivalCookie     = "scry_arrival"
	directCookie      = "scry_signin_direct"
	// themeCookie remembers the learner's colour mode (light or dark) for
	// the one page drawn before Scry knows who is signed in: the resolving
	// screen. It holds no identity.
	themeCookie = "scry_theme"
)

// clerkMarker reports whether the request carries a non-zero __client_uat.
// Clerk writes a Unix time; "0", an empty value or anything that is not a
// positive integer does not count. Every cookie of that name is read (a
// host cookie and a parent-domain cookie can both be sent), and any
// non-zero one counts: static/resolve.js overwrites all of them with 0
// when Clerk confirms the learner is signed out.
func clerkMarker(r *http.Request) bool {
	for _, c := range r.Cookies() {
		if c.Name != clerkMarkerCookie {
			continue
		}
		if n, err := strconv.ParseInt(c.Value, 10, 64); err == nil && n > 0 {
			return true
		}
	}
	return false
}

func hasCookie(r *http.Request, name string) bool {
	c, err := r.Cookie(name)
	return err == nil && c.Value != ""
}

func (s *Server) clearCookie(w http.ResponseWriter, r *http.Request, name string) {
	http.SetCookie(w, &http.Cookie{Name: name, Value: "", Path: "/", MaxAge: -1, SameSite: http.SameSiteLaxMode,
		Secure: s.Secure || r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https"})
}

// isNavigation reports whether the request is a top-level page load. A
// fetch (Sec-Fetch-Dest other than "document") never gets the resolving
// screen: it keeps the ordinary 303 to sign-in. Browsers that send no
// Fetch Metadata are treated as navigations.
func isNavigation(r *http.Request) bool {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		return false
	}
	dest := r.Header.Get("Sec-Fetch-Dest")
	return dest == "" || dest == "document"
}

// finalURL is where a signed-in learner opening this URL ends up
// ([S140-2], Final URLs when signed in): "/" opens Study, /signin opens its
// next target when safeNext accepts it (else Study), and every other
// signed-in page is itself, query included.
func (s *Server) finalURL(r *http.Request) string {
	switch r.URL.Path {
	case "/":
		return "/study"
	case "/signin":
		return s.returnTo(r.URL.Query().Get("next"))
	}
	return r.URL.RequestURI()
}

// resolving serves the resolving screen at the requested URL with no
// redirect. With the arrival cookie (the load after Clerk confirmed sign-in
// that the server still could not verify) it opens straight on recovery.
func (s *Server) resolving(w http.ResponseWriter, r *http.Request, c *rc) error {
	final := s.finalURL(r)
	recovery := c.arrival
	if recovery {
		s.clearCookie(w, r, arrivalCookie)
	}
	theme := "system"
	if ck, err := r.Cookie(themeCookie); err == nil && (ck.Value == "light" || ck.Value == "dark") {
		theme = ck.Value
	}
	finalPath, _, _ := strings.Cut(final, "?")
	// The card step (/signup/card) draws the bare header (the 56 px
	// signed-out row on a phone, no navigation) and fits the window.
	cardStep := finalPath == "/signup/card"
	return s.render(w, r, c, http.StatusOK, "resolving.html", map[string]any{
		"Resolving": true, "Bare": true, "Final": final, "Recover": recovery, "Theme": theme,
		"SignInURL": "/signin?next=" + url.QueryEscape(final),
		// The header the destination draws: the signed-in brand row, or
		// the card step's bare header, so the mark does not move on arrival.
		"BareHeader": cardStep,
		// Where scrollbars take layout space (desktop Windows and Linux),
		// a destination that scrolls is narrower by its scrollbar; the
		// resolving screen reserves the same gutter so the header does not
		// move on arrival. Study and the card step fit the window and keep none.
		"Gutter": !strings.HasPrefix(final, "/study") && !cardStep,
	})
}

// rememberTheme keeps themeCookie in step with the signed-in learner's
// Settings mode, so the resolving screen ([S140-2]) is drawn in the mode
// the learner will arrive in. "system" needs no cookie.
func (s *Server) rememberTheme(w http.ResponseWriter, r *http.Request, theme string) {
	have := ""
	if ck, err := r.Cookie(themeCookie); err == nil {
		have = ck.Value
	}
	if theme != "light" && theme != "dark" {
		if have != "" {
			s.clearCookie(w, r, themeCookie)
		}
		return
	}
	if have == theme {
		return
	}
	http.SetCookie(w, &http.Cookie{Name: themeCookie, Value: theme, Path: "/", MaxAge: 365 * 24 * 3600, SameSite: http.SameSiteLaxMode,
		HttpOnly: true, Secure: s.Secure || r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https"})
}

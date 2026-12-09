package web

import (
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

// Return targets never name an action.
//
// A form posts to an action URL (/study/learn/move, /library/items/7/remove)
// that only accepts POST. When such a request reaches Scry signed out (most
// often a Clerk session token that lapsed while the learner was thinking),
// the sign-in round trip ends in a GET, never a replay of the POST. If the
// return target were the action URL itself, that GET would land on "Not
// here". So:
//
//   - a signed-out POST is sent to sign in with next set to the page the
//     action belongs to (landing), never the action;
//   - sign-in and the resolving screen refuse an action as next and use its
//     page instead (returnTo), which also repairs links minted before this;
//   - a GET of an action URL is answered 303 to its page (actionGET), so no
//     bounce, bookmark or back button can reach a 404 there.

// landing is the page a POST-only action belongs to: Study for every Study
// action, the concept's Studio for its practice, the item or idea for Topics
// actions, and so on. ok is false for paths outside the learner's pages
// (webhooks, the API, operator endpoints).
func landing(path string) (string, bool) {
	seg := strings.Split(strings.Trim(path, "/"), "/")
	id := func(i int) (string, bool) {
		if i >= len(seg) {
			return "", false
		}
		n, err := strconv.ParseInt(seg[i], 10, 64)
		if err != nil || n <= 0 {
			return "", false
		}
		return strconv.FormatInt(n, 10), true
	}
	switch seg[0] {
	case "study":
		return "/study", true
	case "concepts":
		if n, ok := id(1); ok {
			return "/concepts/" + n + "/studio", true
		}
		return "/library", true
	case "library":
		if len(seg) > 1 && (seg[1] == "items" || seg[1] == "ideas") {
			if n, ok := id(2); ok {
				return "/library/" + seg[1] + "/" + n, true
			}
		}
		return "/library", true
	case "suggestions":
		return "/library", true
	case "learn":
		if n, ok := id(1); ok {
			return "/learn/" + n, true
		}
		return "/learn", true
	case "signup":
		if len(seg) > 1 && seg[1] == "card" {
			return "/signup/card", true
		}
	case "settings", "billing", "shelf":
		return "/" + seg[0], true
	}
	return "", false
}

// isAction reports whether path is answered only to POST: the router has a
// POST route for it and no GET route (a GET falls through to the catch-all).
func (s *Server) isAction(path string) bool {
	if s.mux == nil {
		return false
	}
	u := &url.URL{Path: path}
	_, post := s.mux.Handler(&http.Request{Method: http.MethodPost, URL: u, Host: "scry"})
	if !strings.HasPrefix(post, http.MethodPost+" ") {
		return false
	}
	_, get := s.mux.Handler(&http.Request{Method: http.MethodGet, URL: u, Host: "scry"})
	return get == "/"
}

// signinNext is where sign-in should return the learner after a signed-out
// request: the request itself for a GET, else the page its action belongs
// to. An action outside the learner's pages falls back to a same-origin
// Referer that is itself a page, then Study.
func (s *Server) signinNext(r *http.Request) string {
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		return s.returnTo(r.URL.RequestURI())
	}
	if to, ok := landing(r.URL.Path); ok {
		return to
	}
	if ref, err := url.Parse(r.Referer()); err == nil && ref.Host == r.Host && ref.Path != "" {
		if next := safeNext(ref.RequestURI()); next == ref.RequestURI() && !s.isAction(ref.Path) {
			return next
		}
	}
	return "/study"
}

// returnTo is safeNext that also refuses an action URL: an action is
// replaced by its page (Study when it has none).
func (s *Server) returnTo(next string) string {
	next = safeNext(next)
	path, _, _ := strings.Cut(next, "?")
	if !s.isAction(path) {
		return next
	}
	if to, ok := landing(path); ok {
		return to
	}
	return "/study"
}

// actionGET answers a GET of an action URL with a 303 to its page; ok is
// false for any other path.
func (s *Server) actionGET(w http.ResponseWriter, r *http.Request) bool {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		return false
	}
	if !s.isAction(r.URL.Path) {
		return false
	}
	to, ok := landing(r.URL.Path)
	if !ok {
		return false
	}
	http.Redirect(w, r, to, http.StatusSeeOther)
	return true
}

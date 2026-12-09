package web

import (
	"net/http"
	"net/url"
	"slices"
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
//   - a GET of an action URL is answered 303 to its page by an explicit
//     route (actionGET), so no bounce, bookmark or back button can reach a
//     404 there.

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

// actionGET registers a GET (and so HEAD) of the POST-only form action at
// path as a 303 to page, the action's own page; "{id}" in page is the
// action's id. It is a plain handler: no session is read, refreshed or
// cleared. Go's ServeMux matches it on the escaped path, so
// /settings%2Ftheme is not /settings/theme and stays "Not here".
func (s *Server) actionGET(mux *http.ServeMux, path, page string) {
	pattern := http.MethodGet + " " + path
	s.actions[pattern] = page
	mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		to, _ := s.actionPage(r.URL)
		if to == "" {
			s.errorPage(w, r, http.StatusNotFound)
			return
		}
		http.Redirect(w, r, to, http.StatusSeeOther)
	})
}

// actionPage is where a GET of u goes when u names a POST-only form action
// (ok), found by the router itself. page is "" for an action with no valid
// id.
func (s *Server) actionPage(u *url.URL) (page string, ok bool) {
	if s.mux == nil {
		return "", false
	}
	_, pattern := s.mux.Handler(&http.Request{Method: http.MethodGet, URL: u, Host: "scry"})
	page, ok = s.actions[pattern]
	if !ok || !strings.Contains(page, "{id}") {
		return page, ok
	}
	want := strings.Split(strings.TrimPrefix(pattern, http.MethodGet+" "), "/")
	got := strings.Split(u.EscapedPath(), "/")
	i := slices.Index(want, "{id}")
	if len(got) != len(want) || i < 0 {
		return "", true
	}
	n, err := strconv.ParseInt(got[i], 10, 64)
	if err != nil || n <= 0 {
		return "", true
	}
	return strings.Replace(page, "{id}", strconv.FormatInt(n, 10), 1), true
}

// signinNext is where sign-in should return the learner after a signed-out
// request: the request itself for a GET, else the page its action belongs
// to. An action outside the learner's pages falls back to a same-origin
// Referer that is itself a page, then Study.
func (s *Server) signinNext(r *http.Request) string {
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		return s.returnTo(r.URL.RequestURI())
	}
	if to, ok := landing(r.URL.EscapedPath()); ok {
		return to
	}
	if ref, err := url.Parse(r.Referer()); err == nil && ref.Host == r.Host && ref.Path != "" {
		if _, action := s.actionPage(ref); !action && safeNext(ref.RequestURI()) == ref.RequestURI() {
			return ref.RequestURI()
		}
	}
	return "/study"
}

// returnTo is safeNext that also refuses an action URL (/study/learn/move,
// /learn/import, /signout): an action is replaced by the page its GET goes
// to (Study when it has none).
func (s *Server) returnTo(next string) string {
	next = safeNext(next)
	u, err := url.Parse(next)
	if err != nil {
		return "/study"
	}
	page, action := s.actionPage(u)
	switch {
	case !action:
		return next
	case page == "":
		return "/study"
	}
	return page
}

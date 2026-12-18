// Package web is Scry's HTTP surface: server-rendered pages, a small JSON
// API for the learner's agents, the processor's webhook and /healthz.
package web

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"errors"
	"fmt"
	"html/template"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"

	"scry/internal/app"
	"scry/internal/auth"
	"scry/internal/store"
)

//go:embed templates/*.html
var templateFS embed.FS

//go:embed static
var staticFS embed.FS

// Server serves Scry.
type Server struct {
	App    *app.App
	Log    *slog.Logger
	Secure bool // set cookies Secure (behind TLS)
	// BaseURL is SCRY_BASE_URL, Scry's external origin. Client telemetry
	// attributes /static/ assets on it to Scry; the request Host never is.
	BaseURL string

	pages   map[string]*template.Template
	handler http.Handler
	mux     *http.ServeMux    // the routes, for actionPage (landing.go)
	actions map[string]string // GET pattern of a POST-only form action -> its page

	mu       sync.Mutex
	attempts map[string][]time.Time

	clientErrs clientErrLimiter
}

// rc is what a handler knows about the request's learner.
type rc struct {
	user     store.User
	sess     store.Session
	token    string
	signedIn bool
	sub      store.Subscription
	us       *store.UserStore
	// [S140-2] Clerk only: a non-zero __client_uat with no verified
	// __session (marker), and the resolver's arrival and direct-sign-in
	// cookies (resolve.go).
	marker, arrival, direct bool
}

type ctxKey struct{}

type handler func(w http.ResponseWriter, r *http.Request, c *rc) error

// New builds the server and its routes.
func New(a *app.App, log *slog.Logger) *Server {
	s := &Server{App: a, Log: log, attempts: map[string][]time.Time{}, actions: map[string]string{}}
	s.pages = map[string]*template.Template{}
	names, err := fs.Glob(templateFS, "templates/*.html")
	if err != nil {
		panic(err)
	}
	for _, name := range names {
		base := strings.TrimPrefix(name, "templates/")
		if base == "layout.html" || base == "partials.html" {
			continue
		}
		s.pages[base] = template.Must(template.New("layout.html").Funcs(funcs).ParseFS(templateFS, "templates/layout.html", "templates/partials.html", name))
	}

	mux := http.NewServeMux()
	s.mux = mux
	assets := embeddedAssets()
	mux.HandleFunc("GET /static/", func(w http.ResponseWriter, r *http.Request) {
		serveAsset(w, r, assets)
	})
	// Skip account resolution for the design playground, even for a signed-in visitor.
	mux.HandleFunc("GET /storyboard", s.storyboard)
	mux.HandleFunc("GET /playground/explore", s.explore)
	mux.HandleFunc("GET /playground", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Robots-Tag", "noindex, nofollow")
		if err := s.landing(w, r, nil, true); err != nil {
			s.Log.Error("render playground", "error", err)
			http.Error(w, "Could not load the playground.", http.StatusInternalServerError)
		}
	})
	s.registerDiscovery(mux)
	s.registerAtlas(mux)
	s.registerAgentAPI(mux)
	mux.HandleFunc("GET "+visualImagesPath+"{id}/image", s.visualImage)
	mux.HandleFunc("GET /offline", func(w http.ResponseWriter, r *http.Request) {
		page, err := staticFS.ReadFile("static/offline.html")
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "public, max-age=300")
		_, _ = w.Write(page)
	})
	mux.HandleFunc("GET /sw.js", func(w http.ResponseWriter, r *http.Request) {
		b, err := staticFS.ReadFile("static/sw.js")
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/javascript")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(b)
	})
	if os.Getenv("SCRY_FAULT_DRILL") == "1" && os.Getenv("SCRY_FAULT_DRILL_TOKEN") != "" {
		secret := os.Getenv("SCRY_FAULT_DRILL_TOKEN")
		mux.HandleFunc("POST /ops/fault-drill", func(w http.ResponseWriter, r *http.Request) {
			if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+secret)) != 1 {
				http.NotFound(w, r)
				return
			}
			http.Error(w, "operator fault drill", 500)
		})
	}
	mux.HandleFunc("GET /robots.txt", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "User-agent: *\nAllow: /$\nAllow: /signup\nAllow: /index.md$\nAllow: /llms.txt$\nAllow: /openapi.json$\nDisallow: /\n")
	})
	// /favicon.ico holds the brand mark's hinted 16 and 32 px PNGs
	// ([S113-3]); pages link it beside the adaptive SVG favicon.
	mux.HandleFunc("GET /favicon.ico", func(w http.ResponseWriter, r *http.Request) {
		b, err := staticFS.ReadFile("static/favicon.ico")
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "image/x-icon")
		w.Header().Set("Cache-Control", "public, max-age=300")
		_, _ = w.Write(b)
	})
	mux.HandleFunc("POST /webhooks/stripe", s.webhook)
	// Browser CSP reports and client error telemetry: public, CSRF-exempt,
	// size- and rate-limited, sanitized before it reaches the logs.
	mux.HandleFunc("POST "+clientErrorPath, s.clientError)
	mux.Handle("GET /{$}", s.public(func(w http.ResponseWriter, r *http.Request, c *rc) error {
		w.Header().Add("Link", "<"+indexPath+">; rel=\"alternate\"; type=\"text/markdown\"")
		w.Header().Add("Link", "</llms.txt>; rel=\"service-doc\"; type=\"text/plain\"")
		w.Header().Add("Link", "</openapi.json>; rel=\"service-desc\"; type=\"application/json\"")
		return s.home(w, r, c)
	}))
	mux.Handle("GET /signup", s.public(s.signupForm))
	mux.Handle("POST /signup", s.public(s.signup))
	mux.Handle("GET /signin", s.public(s.signinForm))
	mux.Handle("POST /signin", s.public(s.signin))
	mux.Handle("POST /signout", s.authed(s.signout))
	mux.Handle("GET /signup/card", s.authed(s.cardForm))
	mux.Handle("POST /signup/card", s.authed(s.cardSubmit))

	mux.Handle("GET /shelf", s.member(s.shelf))
	mux.Handle("POST /shelf/add", s.member(s.shelfAdd))

	mux.Handle("GET /study/try", s.member(s.tryIdea))
	mux.Handle("GET /study/try/{id}", s.member(s.tryIdea))
	mux.Handle("POST /study/try/{id}", s.member(s.tryIdea))
	mux.Handle("POST /study/keep", s.member(s.keepQuestion))
	mux.Handle("GET /library/questions", s.member(s.keptQuestions))
	mux.Handle("POST /library/questions", s.member(s.keptQuestions))
	mux.Handle("GET /study", s.member(s.study))
	mux.Handle("POST /study/answer", s.member(s.studyAnswer))
	mux.Handle("POST /study/pause", s.member(s.studyPause))
	mux.Handle("POST /study/topic/pause", s.member(s.studyPauseTopic))
	mux.Handle("POST /study/topic/resume", s.member(s.studyResumeTopic))
	mux.Handle("GET /study/prefetch", s.member(s.studyPrefetch))
	mux.Handle("POST /study/next", s.member(s.studyNext))
	mux.Handle("GET /study/done", s.member(s.studyDone))
	// S111-1: "Study this idea" in Library, a focused session.
	mux.Handle("GET /study/idea/{id}", s.member(s.studyIdea))
	mux.Handle("POST /study/speech", s.member(s.studySpeech))
	mux.Handle("POST /study/explain", s.member(s.studyExplain))
	mux.Handle("POST /study/ask", s.member(s.studyAsk))
	mux.Handle("GET /study/ideas", s.member(s.studyIdeaSuggestions))
	mux.Handle("POST /study/edit", s.member(s.studyEdit))
	// S106-5: Snooze and Delete in Study, and Restore from its quiet line.
	mux.Handle("POST /study/snooze", s.member(s.studySnooze))
	mux.Handle("POST /study/delete", s.member(s.studyDelete))
	mux.Handle("POST /study/restore", s.member(s.studyRestore))
	mux.Handle("POST /study/teach", s.member(s.studyTeach))
	mux.Handle("POST /study/learn/answer", s.member(s.studyLearnAnswer))
	mux.Handle("POST /study/learn/move", s.member(s.studyLearnMove))
	mux.Handle("POST /study/learn/ask", s.member(s.studyLearnAsk))
	mux.Handle("POST /study/learn/done", s.member(s.studyLearnDone))
	mux.Handle("POST /study/learn/plate", s.member(s.studyLearnPlate))

	mux.Handle("GET /concepts/{id}", s.member(s.conceptTutor))
	mux.Handle("GET /settings/practice", s.member(s.practicePlan))
	mux.Handle("POST /settings/practice", s.member(s.practicePlan))
	mux.Handle("GET /plan", s.member(s.practice))
	mux.Handle("POST /plan/{proposal}/answer", s.member(s.answerPractice))
	mux.Handle("POST /plan/{proposal}/teach", s.member(s.teachPractice))
	mux.Handle("GET /plan/{proposal}/result", s.member(s.practiceResult))
	mux.Handle("POST /plan", s.member(s.practicePlan))
	mux.Handle("GET /plan/{proposal}/check", s.member(s.practiceCheck))
	mux.Handle("POST /plan/{proposal}/check", s.member(s.practiceCheck))
	mux.Handle("GET /concepts/{id}/progress", s.member(s.studyFit))
	mux.Handle("GET /concepts/{id}/check", s.member(s.lessonCheck))
	mux.Handle("POST /concepts/{id}/check", s.member(s.lessonCheck))
	mux.Handle("GET /concepts/{id}/tutor", s.member(s.conceptTutor))
	mux.Handle("GET /concepts/{id}/studio", s.member(s.studio))
	mux.Handle("GET /diagrams", s.member(s.diagrams))
	mux.Handle("GET /diagrams/{id}", s.member(s.diagrams))
	mux.Handle("POST /concepts/{id}/practice", s.member(s.studioPractice))

	mux.Handle("GET /library", s.member(s.library))
	mux.Handle("POST /library/topics/{id}/priority", s.member(s.topicPreference))
	s.actionGET(mux, "/library/topics/{id}/priority", "/library?view=by-topic")
	mux.Handle("GET /library/ideas/{id}", s.member(s.library))
	mux.Handle("POST /library/ideas/{id}/materials", s.member(s.ideaMaterialAdd))
	mux.Handle("POST /library/ideas/{id}/remove", s.member(s.ideaRemove))
	mux.Handle("POST /library/ideas/{id}/pause", s.member(s.ideaPause))
	mux.Handle("POST /library/ideas/{id}/pin", s.member(s.ideaPin))
	mux.Handle("GET /library/items/{id}", s.member(s.itemPage))
	mux.Handle("POST /library/items/{id}", s.member(s.itemSave))
	mux.Handle("POST /library/items/{id}/remove", s.member(s.itemRemove))
	// Slice 75: bridge cards for a struggling card, and the hold they make.
	mux.Handle("POST /library/items/{id}/bridges/draft", s.member(s.bridgesDraft))
	mux.Handle("POST /library/items/{id}/bridges/preview", s.member(s.bridgesPreview))
	mux.Handle("POST /library/items/{id}/bridges", s.member(s.bridgesAccept))
	mux.Handle("POST /library/items/{id}/bridges/release", s.member(s.bridgesRelease))
	// S106-2: no hand-written card forms. The old "Add an item" and "Add an
	// exact text" addresses send the learner to Create (303), where Scry's
	// drafting agent writes the cards; nothing is added from them.
	mux.HandleFunc("/library/texts/new", seeOther("/learn"))
	mux.HandleFunc("/library/texts", seeOther("/learn"))
	mux.HandleFunc("POST /library/ideas/{id}/items", seeOther("/learn"))

	// S106-4: there is no Inbox. Its addresses answer 303 to Library; old
	// pending suggestions were moved into the library when the store opened.
	mux.HandleFunc("/inbox", seeOther("/library"))
	mux.HandleFunc("/inbox/", seeOther("/library"))
	// Draft outlines still approve and dismiss their items one by one.
	mux.Handle("POST /suggestions/{id}/approve", s.member(s.suggestionApprove))
	mux.Handle("POST /suggestions/{id}/dismiss", s.member(s.suggestionDismiss))

	mux.Handle("GET /learn", s.member(s.learn))
	mux.Handle("POST /learn/later", s.member(s.queueQuestion))
	mux.Handle("POST /learn", s.member(s.learnAsk))
	mux.Handle("POST /learn/import", importGuard(s.member(s.learnImport)))
	mux.Handle("GET /learn/{id}", s.member(s.draft))
	mux.Handle("POST /learn/{id}/approve-all", s.member(s.draftApproveAll))

	mux.Handle("GET /billing", s.authed(s.billing))
	mux.Handle("POST /billing/topup", s.authed(s.billingTopup))
	mux.Handle("POST /billing/cancel", s.authed(s.billingCancel))
	mux.Handle("POST /billing/resume", s.authed(s.billingResume))
	mux.Handle("GET /billing/card", s.authed(s.billingCardForm))
	mux.Handle("POST /billing/card", s.authed(s.billingCard))

	mux.Handle("POST /settings/feedback", s.authed(s.browserFeedback))
	mux.Handle("GET /settings/reminders/key", s.authed(s.pushKey))
	mux.Handle("POST /settings/reminders", s.authed(s.pushToggle))
	mux.Handle("POST /settings/reminders/schedule", s.authed(s.reminderSchedule))
	mux.Handle("POST /settings/reminders/device", s.authed(s.pushDeviceStatus))
	mux.Handle("POST /settings/reminders/test", s.authed(s.testReminder))
	mux.HandleFunc("POST /settings/reminders/revoke", s.pushRevoke)
	mux.Handle("GET /settings/repairs", s.authed(s.questionRepairs))
	mux.Handle("POST /settings/repairs", s.authed(s.questionRepairs))
	mux.Handle("GET /settings", s.authed(s.settings))
	mux.Handle("POST /settings/theme", s.authed(s.settingsTheme))
	mux.Handle("POST /settings/about", s.authed(s.settingsAbout))
	mux.Handle("POST /settings/tokens", s.authed(s.settingsToken))
	mux.Handle("POST /settings/tokens/{id}/revoke", s.authed(s.settingsRevoke))
	mux.Handle("POST /settings/restore/{id}", s.authed(s.settingsRestore))
	mux.Handle("GET /settings/export", s.authed(s.settingsExport))

	// A GET or HEAD of a POST-only form action (a sign-in bounce, a
	// bookmark, the back button) is a 303 to the action's page, never "Not
	// here" (landing.go). Each is an explicit route outside the session.
	for page, actions := range map[string][]string{
		"/": {"/signout"},
		"/study": {"/study/answer", "/study/next", "/study/speech", "/study/explain", "/study/keep", "/study/edit",
			"/study/snooze", "/study/delete", "/study/restore", "/study/teach", "/study/pause", "/study/topic/pause", "/study/topic/resume",
			"/study/learn/answer", "/study/learn/move", "/study/learn/ask", "/study/learn/done", "/study/learn/plate"},
		"/shelf":                {"/shelf/add"},
		"/concepts/{id}/studio": {"/concepts/{id}/practice"},
		"/library/ideas/{id}":   {"/library/ideas/{id}/materials", "/library/ideas/{id}/remove", "/library/ideas/{id}/pause", "/library/ideas/{id}/pin", "/library/ideas/{id}/items"},
		"/library/items/{id}":   {"/library/items/{id}/remove", "/library/items/{id}/bridges/draft", "/library/items/{id}/bridges/preview", "/library/items/{id}/bridges", "/library/items/{id}/bridges/release"},
		"/library":              {"/suggestions/{id}/approve", "/suggestions/{id}/dismiss", "/learn/import"},
		"/learn":                {"/learn/later"},
		"/learn/{id}":           {"/learn/{id}/approve-all"},
		"/billing":              {"/billing/topup", "/billing/cancel", "/billing/resume"},
		"/settings": {"/settings/feedback", "/settings/reminders", "/settings/reminders/schedule", "/settings/reminders/device",
			"/settings/reminders/test", "/settings/reminders/revoke", "/settings/theme", "/settings/about", "/settings/tokens",
			"/settings/tokens/{id}/revoke", "/settings/restore/{id}"},
	} {
		for _, path := range actions {
			s.actionGET(mux, path, page)
		}
	}

	mux.Handle("/", s.public(func(w http.ResponseWriter, r *http.Request, c *rc) error { return store.ErrNotFound }))

	s.handler = s.observe(s.secure(mux))
	return s
}

// ServeHTTP makes Server an http.Handler.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) { s.handler.ServeHTTP(w, r) }

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(code int) {
	if w.status == 0 {
		w.status = code
	}
	w.ResponseWriter.WriteHeader(code)
}

// Unwrap lets http.ResponseController reach the connection (Flush).
func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	return w.ResponseWriter.Write(b)
}

type logInfo struct {
	user int64
	id   string
}

type logKey struct{}

// observe logs every request as one structured line, turns panics into a
// 500 and an alert, and alerts on any other 5xx.
func (s *Server) observe(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		raw := make([]byte, 6)
		_, _ = rand.Read(raw)
		info := &logInfo{id: hex.EncodeToString(raw)}
		sw := &statusWriter{ResponseWriter: w}
		sw.Header().Set("X-Request-Id", info.id)
		r = r.WithContext(context.WithValue(r.Context(), logKey{}, info))
		defer func() {
			if rec := recover(); rec != nil {
				s.Log.ErrorContext(r.Context(), "panic", "request_id", info.id, "panic", fmt.Sprint(rec), "stack", string(debug.Stack()))
				s.App.Alert.Notify(r.Context(), "A request panicked", fmt.Sprintf("%s %s: %v", r.Method, r.URL.Path, rec))
				if sw.status == 0 {
					s.errorPage(sw, r, http.StatusInternalServerError)
				}
			}
			level := slog.LevelInfo
			if sw.status >= 500 {
				level = slog.LevelError
			}
			if (r.URL.Path == healthPath || r.URL.Path == healthAlias) && sw.status < 500 {
				level = slog.LevelDebug
			}
			s.Log.Log(r.Context(), level, "request", "request_id", info.id, "method", r.Method, "path", r.URL.Path,
				"status", sw.status, "duration_ms", time.Since(start).Milliseconds(), "user", info.user)
		}()
		next.ServeHTTP(sw, r)
	})
}

// secure sets the headers that keep the page to its own origin.
func (s *Server) secure(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		switch {
		case r.URL.Path == indexPath, r.URL.Path == llmsPath, r.URL.Path == openAPIPath, strings.HasPrefix(r.URL.Path, visualImagesPath):
			h.Set("Content-Security-Policy", s.policy(false, true))
		default:
			h.Set("Content-Security-Policy", s.policy(true, false))
		}
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Permissions-Policy", "microphone=(), camera=(), geolocation=()")
		next.ServeHTTP(w, r)
	})
}

const cookieName = "scry_session"

func (s *Server) setCookie(w http.ResponseWriter, r *http.Request, token string, ttl time.Duration) {
	c := &http.Cookie{Name: cookieName, Value: token, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode,
		Secure: s.Secure || r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https", MaxAge: int(ttl.Seconds())}
	if token == "" {
		c.MaxAge = -1
	}
	http.SetCookie(w, c)
}

// load resolves the session cookie and, for anything that changes state,
// checks the CSRF token.
func (s *Server) load(w http.ResponseWriter, r *http.Request) (*rc, bool) {
	c := s.loadSession(w, r)
	if r.Method != http.MethodGet && r.Method != http.MethodHead && c.signedIn {
		got := r.Header.Get("X-CSRF-Token")
		if got == "" {
			got = r.FormValue("csrf")
		}
		if !validCSRF(got, c.sess.CSRF) {
			s.sessionErrorPage(w, r, c, http.StatusForbidden)
			return nil, false
		}
	}
	return c, true
}

func validCSRF(got, want string) bool {
	return want != "" && subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}

func (s *Server) loadSession(w http.ResponseWriter, r *http.Request) *rc {
	c := &rc{}
	if provider, ok := s.App.Auth.(*auth.Clerk); ok {
		if ck, err := r.Cookie("__session"); err == nil {
			scheme := "https"
			if !s.Secure && r.TLS == nil {
				scheme = "http"
			}
			subject, email, err := provider.Verify(r.Context(), ck.Value, scheme+"://"+r.Host)
			if err == nil {
				u, e := s.App.Store.UserBySubject(r.Context(), subject)
				if errors.Is(e, store.ErrNotFound) {
					// A first Clerk sign-in: the account starts its no-card trial.
					u, e = s.App.CreateUser(r.Context(), email, subject, "UTC")
				}
				if e == nil {
					c.user = u
					c.signedIn = true
					c.us = s.App.Store.For(u.ID)
					c.sess.CSRF = provider.CSRF(subject)
					if info, ok := r.Context().Value(logKey{}).(*logInfo); ok {
						info.user = u.ID
					}
				}
			}
		}
		c.arrival = hasCookie(r, arrivalCookie)
		c.direct = hasCookie(r, directCookie)
		if c.signedIn {
			// The arrival the resolver asked for: the session is good now.
			if c.arrival {
				s.clearCookie(w, r, arrivalCookie)
				c.arrival = false
			}
		} else {
			c.marker = clerkMarker(r)
		}
	} else {
		if ck, err := r.Cookie(cookieName); err == nil {
			if u, se, err := s.App.SessionUser(r.Context(), ck.Value); err == nil {
				c.user, c.sess, c.token, c.signedIn = u, se, ck.Value, true
				c.us = s.App.Store.For(u.ID)
				if s.App.KeepSession(r.Context(), ck.Value, se) {
					s.setCookie(w, r, ck.Value, app.SessionTTL)
				}
				if info, ok := r.Context().Value(logKey{}).(*logInfo); ok {
					info.user = u.ID
				}
			}
		}
	}
	return c
}

func (s *Server) run(w http.ResponseWriter, r *http.Request, c *rc, h handler) {
	err := h(w, r, c)
	switch {
	case err == nil:
	case errors.Is(err, store.ErrNotFound):
		s.sessionErrorPage(w, r, c, http.StatusNotFound)
	case errors.Is(err, app.ErrNoPlan):
		http.Redirect(w, r, "/signup/card", http.StatusSeeOther)
	case errors.Is(err, app.ErrPlanEnded):
		http.Redirect(w, r, "/billing", http.StatusSeeOther)
	default:
		s.Log.ErrorContext(r.Context(), "handler failed", "err", err, "path", r.URL.Path)
		s.App.Alert.Notify(r.Context(), "A request failed", r.Method+" "+r.URL.Path+": "+err.Error())
		s.sessionErrorPage(w, r, c, http.StatusInternalServerError)
	}
}

// public serves anyone.
func (s *Server) public(h handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if c, ok := s.load(w, r); ok {
			s.run(w, r, c, h)
		}
	})
}

// authed serves signed-in learners, whatever the state of their plan.
func (s *Server) authed(h handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, ok := s.load(w, r)
		if !ok {
			return
		}
		if !c.signedIn {
			// [S140-2] Signed in a moment ago (Clerk's marker) but the
			// session token is missing or expired: resolve, never flash
			// the sign-in screen.
			if c.marker && isNavigation(r) {
				s.run(w, r, c, s.resolving)
				return
			}
			// A POST's own URL is never the return target: sign-in ends in
			// a GET, which an action does not answer (landing.go).
			http.Redirect(w, r, "/signin?next="+url.QueryEscape(s.signinNext(r)), http.StatusSeeOther)
			return
		}
		s.run(w, r, c, h)
	})
}

// member serves learners with a live plan. There is no free tier: every
// account has the no-card trial (Plan starts it if it is missing), and
// with an ended plan or trial the learner is sent to Billing.
func (s *Server) member(h handler) http.Handler {
	return s.authed(func(w http.ResponseWriter, r *http.Request, c *rc) error {
		sub, err := s.App.Plan(r.Context(), c.user.ID)
		if err != nil {
			return err
		}
		c.sub = sub
		return h(w, r, c)
	})
}

func (s *Server) render(w http.ResponseWriter, r *http.Request, c *rc, status int, page string, data map[string]any) error {
	if (page == "study.html" || page == "study_empty.html" || page == "learn.html" || page == "lesson-check.html" || data["Exercise"] != nil) && c.signedIn {
		w.Header().Set("Permissions-Policy", "microphone=(self), camera=(), geolocation=()")
	}
	if data == nil {
		data = map[string]any{}
	}
	if data["QuizFront"] != nil || data["QuizReveal"] != nil || data["SupplementalVisual"] != nil {
		w.Header().Set("Content-Security-Policy", s.policy(true, true))
	} else if aids, ok := data["VisualAids"].([]visualAidView); ok && len(aids) > 0 {
		w.Header().Set("Content-Security-Policy", s.policy(true, true))
	}
	if page == "landing.html" {
		// The public page needs only Scry's assets. A returning
		// Clerk session renders the resolver, which retains provider access.
		w.Header().Set("Content-Security-Policy", s.policy(false, true))
	} else if provider, ok := s.App.Auth.(*auth.Clerk); ok && provider.Configured() {
		data["ClerkKey"] = provider.PublishableKey
		data["ClerkScript"] = "https://" + provider.Domain() + "/npm/@clerk/clerk-js@5/dist/clerk.browser.js"
	}

	t, ok := s.pages[page]
	if !ok {
		return fmt.Errorf("no template %q", page)
	}
	data["Path"] = r.URL.Path
	data["Now"] = s.App.Now()
	if _, ok := data["Theme"]; !ok && (c == nil || !c.signedIn) {
		data["Theme"] = guestTheme(r)
	}
	// Link previews need an absolute image URL: the configured external
	// origin when there is one, else the origin this request came to.
	origin := strings.TrimRight(s.BaseURL, "/")
	if origin == "" {
		scheme := "https"
		if r.TLS == nil && r.Header.Get("X-Forwarded-Proto") != "https" {
			scheme = "http"
		}
		origin = scheme + "://" + r.Host
	}
	data["SiteOrigin"] = origin
	if c != nil && c.signedIn {
		data["User"] = c.user
		data["CSRF"] = c.sess.CSRF
		data["Theme"] = c.user.Theme
		s.rememberTheme(w, r, c.user.Theme)
		sub := c.sub
		if sub.UserID == 0 {
			sub, _ = c.us.Subscription(r.Context())
		}
		if sub.UserID != 0 && sub.NoCard() {
			data["Trial"] = s.trialChip(sub)
		}
	}
	if _, ok := data["Title"]; !ok {
		data["Title"] = ""
	}
	buf := pageBuffers.Get().(*bytes.Buffer)
	defer func() {
		if buf.Cap() <= 64<<10 {
			buf.Reset()
			pageBuffers.Put(buf)
		}
	}()
	if err := t.Execute(buf, data); err != nil {
		return err
	}
	return writeHTML(w, r, status, buf.Bytes(), c != nil && c.signedIn)
}

// trialChip is the chrome's quiet line for a no-card trial: how much is
// left and the one step that keeps Scry after it.
func (s *Server) trialChip(sub store.Subscription) map[string]string {
	if s.App.HasAccess(sub) {
		return map[string]string{"Label": "Trial · " + trialLeft(sub.PeriodEnd.Sub(s.App.Now())), "Action": "Upgrade"}
	}
	return map[string]string{"Label": "Trial ended", "Action": "Add a card"}
}

func (s *Server) errorPage(w http.ResponseWriter, r *http.Request, status int) {
	s.sessionErrorPage(w, r, nil, status)
}

// When the session is already known, keep the same appearance and controls
// even on a missing page. Error handling must not require a database query.
func (s *Server) sessionErrorPage(w http.ResponseWriter, r *http.Request, c *rc, status int) {
	if strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == mcpPath {
		writeJSON(w, status, map[string]string{"error": http.StatusText(status)})
		return
	}
	head, line := "Something broke.", "Scry hit an error and has told its keepers. Try again in a moment."
	switch status {
	case http.StatusNotFound:
		head, line = "Not here.", "That page doesn't exist, or it isn't yours to see."
	case http.StatusForbidden:
		head, line = "That didn't go through.", "The form had expired. Go back, reload the page and try again."
	}
	data := map[string]any{"Title": head, "Head": head, "Line": line, "Theme": guestTheme(r), "Path": r.URL.Path, "Bare": true}
	if c != nil && c.signedIn {
		data["User"] = c.user
		data["CSRF"] = c.sess.CSRF
		data["Theme"] = c.user.Theme
	}
	w.Header().Set("Cache-Control", "no-store")
	var buf strings.Builder
	if err := s.pages["error.html"].Execute(&buf, data); err != nil {
		http.Error(w, head, status)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(buf.String()))
}

// healthz is the readiness report scry-lib.sh and scry-watch poll. It keeps
// "status" and "database" ("ok"/"ok" on 200, "unhealthy"/"failing" on 503)
// and adds what is wired: build, mode, each adapter's label, the model
// each AI capability calls, the grading chain (primary, fallbacks and
// escalation, [S113-1]) and the speech route. It never includes a key,
// secret, DSN or token.
func (s *Server) healthz(w http.ResponseWriter, r *http.Request) {
	rd := s.App.Readiness()
	body := map[string]any{
		"service": "scry", "status": "ok", "database": "ok", "db": true,
		"build_sha": rd.BuildSHA, "mode": rd.Mode, "release": rd.BuildSHA, "environment": rd.Mode,
		"grading": rd.Grading, "drafting": rd.Drafting, "explainer": rd.Explainer, "speech": rd.Speech,
		"billing_mode": rd.BillingMode, "auth_mode": rd.AuthMode,
		"providers": rd.Providers, "models": rd.Models, "grading_chain": rd.GradingChain, "speech_route": rd.SpeechRoute, "warnings": rd.Warnings,
		"feedback_events":  s.App.FeedbackEventsStatus(r.Context()),
		"image_generation": rd.ImageGeneration,
	}
	if err := s.App.Health(r.Context()); err != nil {
		s.Log.ErrorContext(r.Context(), "health check failed", "err", err)
		s.App.Alert.Notify(r.Context(), "Scry is unhealthy", "The database cannot be written: "+err.Error())
		body["status"], body["database"], body["db"] = "unhealthy", "failing", false
		writeJSON(w, http.StatusServiceUnavailable, body)
		return
	}
	writeJSON(w, http.StatusOK, body)
}

func pathID(r *http.Request) (int64, error) {
	return positivePathID(r.PathValue("id"))
}

func itemPathID(r *http.Request) (int64, error) {
	return positivePathID(strings.TrimPrefix(r.PathValue("id"), "scry#"))
}

func positivePathID(value string) (int64, error) {
	id, err := strconv.ParseInt(value, 10, 64)
	if err != nil || id <= 0 {
		return 0, store.ErrNotFound
	}
	return id, nil
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// tooMany limits password guesses: ten attempts per address and email in
// ten minutes.
func (s *Server) tooMany(key string) bool {
	now := s.App.Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	var keep []time.Time
	for _, t := range s.attempts[key] {
		if now.Sub(t) < 10*time.Minute {
			keep = append(keep, t)
		}
	}
	keep = append(keep, now)
	s.attempts[key] = keep
	if len(s.attempts) > 10000 {
		s.attempts = map[string][]time.Time{}
	}
	return len(keep) > 10
}

// seeOther answers every request with a 303 to a fixed page: the
// addresses of retired pages (the Inbox, the hand-written card forms).
func seeOther(to string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, to, http.StatusSeeOther) }
}

func back(w http.ResponseWriter, r *http.Request, to string) error {
	http.Redirect(w, r, to, http.StatusSeeOther)
	return nil
}

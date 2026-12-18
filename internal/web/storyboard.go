package web

import (
	_ "embed"
	"encoding/json"
	"html/template"
	"net/http"
	"sync"
)

// Keep review independent of authentication, account state and provider configuration.
//
//go:embed storyboard.html
var boardPage string

//go:embed explore.html
var explorePage string

var exploreTemplate = template.Must(template.New("explore").Funcs(funcs).Parse(explorePage))

func (s *Server) explore(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Security-Policy", s.policy(false, true))
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	if err := exploreTemplate.Execute(w, nil); err != nil {
		s.Log.Error("render discovery studies", "error", err)
	}
}

//go:embed storyboard.json
var boardData []byte

type boardFrame struct {
	ID, Title, Action, Path string
	Components              []string
	Print, Motion           bool
}

type boardJourney struct {
	Title  string
	Frames []boardFrame
}

var boardIndex = sync.OnceValue(func() []boardJourney {
	var groups []boardJourney
	if err := json.Unmarshal(boardData, &groups); err != nil {
		panic(err)
	}
	return groups
})
var boardTemplate = template.Must(template.New("board").Funcs(funcs).Parse(boardPage))

func (s *Server) storyboard(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Content-Security-Policy", s.policy(false, true))
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	if err := boardTemplate.Execute(w, boardIndex()); err != nil {
		s.Log.Error("render storyboard", "error", err)
	}
}

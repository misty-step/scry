package web

import (
	_ "embed"
	"encoding/json"
	"html/template"
	"net/http"

	"scry/internal/atlas"
)

//go:embed atlas.html
var atlasPage string
var atlasTemplate = template.Must(template.New("atlas").Funcs(funcs).Parse(atlasPage))

func (s *Server) registerAtlas(mux *http.ServeMux) {
	mux.Handle("GET /library/atlas", s.member(s.atlas))
	mux.Handle("POST /library/atlas", s.member(s.atlas))
	// The example never resolves a cookie and cannot address a user store.
	for _, method := range []string{"GET", "POST"} {
		mux.HandleFunc(method+" /playground/atlas", func(w http.ResponseWriter, r *http.Request) {
			if err := s.atlas(w, r, nil); err != nil {
				s.Log.Error("atlas example", "error", err)
			}
		})
	}
}
func (s *Server) atlas(w http.ResponseWriter, r *http.Request, c *rc) error {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	w.Header().Set("Content-Security-Policy", s.policy(false, true))
	if r.Method != http.MethodPost {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		var csrf, theme string
		if c != nil {
			csrf = c.sess.CSRF
			theme = c.user.Theme
		}
		return atlasTemplate.Execute(w, struct{ CSRF, Theme string }{csrf, theme})
	}
	var q atlas.Query
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32768)).Decode(&q); err != nil || len(q.Search) > 512 || q.Stage < 0 || q.Stage > 3 {
		http.Error(w, "Invalid selection", http.StatusBadRequest)
		return nil
	}
	now := s.App.Now()
	if c == nil {
		writeJSON(w, http.StatusOK, atlas.Example(q, now.Unix()))
		return nil
	}
	result, err := c.us.Atlas(r.Context(), q, c.user.CreatedAt, now)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, result)
	return nil
}

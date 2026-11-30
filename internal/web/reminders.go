package web

import (
	"errors"
	"io"
	"net/http"

	"scry/internal/store"
	"scry/internal/webpush"
)

func (s *Server) pushKey(w http.ResponseWriter, r *http.Request, c *rc) error {
	key := ""
	if s.App.Push != nil {
		key = s.App.Push.PublicKey()
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]string{"public_key": key})
	return nil
}

func (s *Server) pushToggle(w http.ResponseWriter, r *http.Request, c *rc) error {
	w.Header().Set("Cache-Control", "no-store")
	var in struct {
		Enabled  *bool  `json:"enabled"`
		Endpoint string `json:"endpoint"`
		Keys     struct {
			P256DH string `json:"p256dh"`
			Auth   string `json:"auth"`
		} `json:"keys"`
	}
	if !pushJSON(w, r, &in) || in.Enabled == nil {
		apiError(w, http.StatusBadRequest, "Specify whether reminders should be enabled.")
		return nil
	}
	if *in.Enabled {
		if s.App.Push == nil {
			apiError(w, http.StatusServiceUnavailable, "Review reminders are not configured.")
			return nil
		}
		if !webpush.ValidEndpoint(in.Endpoint) || !webpush.ValidKeys(in.Keys.P256DH, in.Keys.Auth) {
			apiError(w, http.StatusUnprocessableEntity, "This browser's push subscription isn't supported.")
			return nil
		}
		err := s.App.EnablePush(r.Context(), c.user.ID, store.PushSubscription{
			Endpoint: in.Endpoint, P256DH: in.Keys.P256DH, Auth: in.Keys.Auth,
		})
		if errors.Is(err, store.ErrPushOwned) {
			apiError(w, http.StatusConflict, "This browser already receives reminders for another Scry account.")
			return nil
		}
		if err != nil {
			return err
		}
	} else if err := s.App.DisablePush(r.Context(), c.user.ID); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// The worker may not have a signed-in session or a page to supply a CSRF
// token. This write-only capability endpoint accepts an endpoint and its
// random auth secret, never a user ID, and never reveals whether it existed.
func (s *Server) pushRevoke(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Endpoint string `json:"endpoint"`
		Auth     string `json:"auth"`
	}
	w.Header().Set("Cache-Control", "no-store")
	if !pushJSON(w, r, &in) || !webpush.ValidEndpoint(in.Endpoint) || !webpush.ValidAuth(in.Auth) {
		apiError(w, http.StatusBadRequest, "Invalid unsubscribe request.")
		return
	}
	if err := s.App.RevokePush(r.Context(), in.Endpoint, in.Auth); err != nil {
		apiError(w, http.StatusServiceUnavailable, "Couldn't remove that subscription.")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func pushJSON(w http.ResponseWriter, r *http.Request, out any) bool {
	if r.Header.Get("Content-Type") != "application/json" {
		return false
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
	return err == nil && decodeJSON(raw, out) == nil
}

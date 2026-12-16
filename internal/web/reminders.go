package web

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"scry/internal/app"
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

func (s *Server) reminderSchedule(w http.ResponseWriter, r *http.Request, c *rc) error {
	mode := r.FormValue("mode")
	clock := r.FormValue("time")
	if mode == "due" {
		// Keep the last daily time when its input is disabled.
		saved, err := c.us.ReminderSettings(r.Context())
		if err != nil {
			return err
		}
		clock = reminderClock(saved.Minute)
	}
	tz := strings.TrimSpace(r.FormValue("timezone"))
	threshold := r.FormValue("threshold")
	t, timeErr := time.Parse("15:04", clock)
	n, countErr := strconv.Atoi(threshold)
	zone, zoneErr := time.LoadLocation(tz)
	if (mode != "" && mode != "daily" && mode != "due") ||
		timeErr != nil || len(clock) != 5 || zoneErr != nil || len(tz) > 80 || tz == "" || zone == time.Local ||
		countErr != nil || n < 1 || n > 9999 {
		data, err := s.settingsData(r, c)
		if err != nil {
			return err
		}
		data["ReminderWhenDue"] = mode == "due"
		data["ReminderError"] = "Choose a valid schedule, time zone and minimum of 1 to 9999 cards."
		data["ReminderTime"], data["ReminderZone"], data["ReminderThreshold"] = clock, tz, threshold
		return s.render(w, r, c, http.StatusUnprocessableEntity, "settings.html", data)
	}
	settings := store.ReminderSettings{WhenDue: mode == "due", Minute: t.Hour()*60 + t.Minute(), Timezone: tz, Threshold: n}
	if err := c.us.SetReminderSettings(r.Context(), settings); err != nil {
		return err
	}
	return back(w, r, "/settings?ok=reminders#reminders")
}

func reminderClock(minute int) string {
	return fmt.Sprintf("%02d:%02d", minute/60, minute%60)
}

type pushDevice struct {
	Endpoint string `json:"endpoint"`
	Auth     string `json:"auth"`
}

func (s *Server) pushDeviceStatus(w http.ResponseWriter, r *http.Request, c *rc) error {
	w.Header().Set("Cache-Control", "no-store")
	var in pushDevice
	if !readPushDevice(w, r, &in) {
		return nil
	}
	enabled, active, err := c.us.PushDeviceStatus(r.Context(), in.Endpoint, in.Auth)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]bool{"enabled": enabled, "active": active})
	return nil
}

func (s *Server) testReminder(w http.ResponseWriter, r *http.Request, c *rc) error {
	w.Header().Set("Cache-Control", "no-store")
	var in pushDevice
	if !readPushDevice(w, r, &in) {
		return nil
	}
	switch err := s.App.SendTestReminder(r.Context(), c.user.ID, in.Endpoint, in.Auth); {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, webpush.ErrGone), errors.Is(err, store.ErrNotFound):
		apiError(w, http.StatusGone, "Enable reminders on this device before sending a test.")
	case errors.Is(err, app.ErrPushRateLimited):
		w.Header().Set("Retry-After", "60")
		apiError(w, http.StatusTooManyRequests, "Wait a minute before sending another test reminder.")
	case errors.Is(err, app.ErrPushUnavailable):
		apiError(w, http.StatusServiceUnavailable, "Review reminders are not configured.")
	case errors.Is(err, app.ErrPushDelivery):
		apiError(w, http.StatusBadGateway, "Couldn't send the test reminder. Try again in a minute.")
	default:
		return err
	}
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
	var in pushDevice
	w.Header().Set("Cache-Control", "no-store")
	if !readPushDevice(w, r, &in) {
		return
	}
	if err := s.App.RevokePush(r.Context(), in.Endpoint, in.Auth); err != nil {
		apiError(w, http.StatusServiceUnavailable, "Couldn't remove that subscription.")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func readPushDevice(w http.ResponseWriter, r *http.Request, in *pushDevice) bool {
	if pushJSON(w, r, in) && webpush.ValidEndpoint(in.Endpoint) && webpush.ValidAuth(in.Auth) {
		return true
	}
	apiError(w, http.StatusBadRequest, "Invalid device subscription.")
	return false
}

func pushJSON(w http.ResponseWriter, r *http.Request, out any) bool {
	if r.Header.Get("Content-Type") != "application/json" {
		return false
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
	return err == nil && decodeJSON(raw, out) == nil
}

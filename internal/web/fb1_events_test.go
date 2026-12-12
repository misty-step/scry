package web_test

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"scry/internal/app"
	"scry/internal/store"
)

const fb1Secret = "whsec_fb1-test-signing-secret-do-not-log"

// chimera is a stand-in event bus: it verifies each signature, records the
// exact body and answers with the next scripted status (default 202).
type chimera struct {
	t      *testing.T
	srv    *httptest.Server
	mu     sync.Mutex
	bodies [][]byte
	ids    []string
	script []int
	delay  time.Duration
}

func newChimera(t *testing.T) *chimera {
	c := &chimera{t: t}
	c.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if c.delay > 0 {
			time.Sleep(c.delay)
		}
		m := hmac.New(sha256.New, []byte(fb1Secret))
		m.Write(body)
		want := "sha256=" + hex.EncodeToString(m.Sum(nil))
		if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/json" ||
			!hmac.Equal([]byte(r.Header.Get(app.FeedbackSignatureHeader)), []byte(want)) ||
			r.Header.Get(app.FeedbackEventTypeHeader) != "feedback.created" {
			t.Errorf("unsigned or malformed delivery: %s %s %q", r.Method, r.Header.Get("Content-Type"), r.Header.Get(app.FeedbackSignatureHeader))
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		c.mu.Lock()
		c.bodies = append(c.bodies, body)
		c.ids = append(c.ids, r.Header.Get(app.FeedbackEventIDHeader))
		status := http.StatusAccepted
		if len(c.script) > 0 {
			status, c.script = c.script[0], c.script[1:]
		}
		c.mu.Unlock()
		w.WriteHeader(status)
	}))
	t.Cleanup(c.srv.Close)
	return c
}

func (c *chimera) received() [][]byte {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([][]byte(nil), c.bodies...)
}

func (w *world) hook(target string) *app.FeedbackHook {
	w.t.Helper()
	h, err := app.NewFeedbackHook(target, fb1Secret)
	if err != nil || h == nil {
		w.t.Fatalf("hook: %v", err)
	}
	h.Timeout = 2 * time.Second
	w.app.FeedbackHook = h
	return h
}

func (w *world) outbox() []store.FeedbackEvent {
	w.t.Helper()
	evs, err := w.store.FeedbackEvents(context.Background())
	if err != nil {
		w.t.Fatal(err)
	}
	return evs
}

func (w *world) deliver() int {
	w.t.Helper()
	n, err := w.app.DeliverFeedbackEvents(context.Background())
	if err != nil {
		w.t.Fatal(err)
	}
	return n
}

func fb1PNG(t *testing.T) string {
	var pic bytes.Buffer
	if err := png.Encode(&pic, image.NewRGBA(image.Rect(0, 0, 30, 20))); err != nil {
		t.Fatal(err)
	}
	return base64.StdEncoding.EncodeToString(pic.Bytes())
}

// [FB-1] Feedback arrives as an event, not by polling: one signed
// feedback.created event per saved submission, written in the same commit,
// carrying only the listed fields; read, export and recovery unchanged.
func TestFB1_FeedbackArrivesAsSignedEventWithOnlyItsFieldsAndReadExportUnchanged(t *testing.T) {
	ctx := context.Background()
	const owner = "events@example.com"
	w := newWorld(t)
	bus := newChimera(t)
	w.hook(bus.srv.URL + "/hooks/scry?route=feedback")
	a := w.browser()
	a.signUpNoCard(owner)
	tok := w.token(owner)
	card := w.addCards(tok, "Sample", "A question", "An answer")[0]
	ref := "scry#" + strconv.FormatInt(card, 10)
	shot := fb1PNG(t)

	a.mustGet("/study")
	if code, _ := a.fb1Post("/settings/feedback", map[string]any{"note": "Layout looks off.", "path": "/study", "card_ref": ref, "screenshot_png": shot}, true); code != 201 {
		t.Fatalf("browser feedback: %d", code)
	}
	if code, out := w.api("POST", "/api/v1/feedback", tok, `{"note":"From my script.","path":"/library"}`); code != 201 || num(out["id"]) <= 0 {
		t.Fatalf("API feedback: %d", code)
	}
	// The answer is complete and ordinary before delivery is woken: an
	// explicit length (not chunked) and the same {"id":N} body as before.
	req, _ := http.NewRequest("POST", w.srv.URL+"/api/v1/feedback", strings.NewReader(`{"note":"Framing check.","path":"/study"}`))
	req.Header.Set("Authorization", "Bearer "+tok)
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	framed, _ := io.ReadAll(res.Body)
	res.Body.Close()
	var created map[string]int64
	if res.StatusCode != 201 || len(res.TransferEncoding) != 0 || res.ContentLength != int64(len(framed)) ||
		json.Unmarshal(framed, &created) != nil || len(created) != 1 || created["id"] <= 0 || res.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("201 framing: %d %v %d %q", res.StatusCode, res.TransferEncoding, res.ContentLength, framed)
	}
	if _, err := w.store.DB().Exec("DELETE FROM feedback_events WHERE feedback_id=?", created["id"]); err != nil {
		t.Fatal(err)
	}
	if _, err := w.store.DB().Exec("DELETE FROM feedback WHERE id=?", created["id"]); err != nil {
		t.Fatal(err)
	}
	// The same committed write: each saved submission already has exactly
	// one pending event before anything is sent.
	evs := w.outbox()
	if len(evs) != 2 || evs[0].Status != "pending" || evs[1].Status != "pending" || evs[0].ID == evs[1].ID {
		t.Fatalf("outbox after two submissions: %+v", evs)
	}
	if n := w.deliver(); n != 2 {
		t.Fatalf("delivered %d events", n)
	}
	got := bus.received()
	if len(got) != 2 {
		t.Fatalf("receiver saw %d deliveries", len(got))
	}
	allowed := []string{"card_ref", "created_at", "feedback_id", "has_screenshot", "id", "note", "path", "type"}
	for i, body := range got {
		var m map[string]any
		if err := json.Unmarshal(body, &m); err != nil {
			t.Fatal(err)
		}
		var keys []string
		for k := range m {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		want := allowed
		if i == 1 {
			want = []string{"created_at", "feedback_id", "has_screenshot", "id", "note", "path", "type"}
		}
		if strings.Join(keys, ",") != strings.Join(want, ",") {
			t.Fatalf("payload %d fields: %v", i, keys)
		}
		if m["type"] != "feedback.created" || m["id"] != bus.ids[i] || m["id"] != evs[i].ID || num(m["feedback_id"]) != evs[i].FeedbackID {
			t.Fatalf("payload %d identity: %v", i, m)
		}
		if _, err := time.Parse(time.RFC3339, m["created_at"].(string)); err != nil {
			t.Fatalf("created_at: %v", m["created_at"])
		}
		s := string(body)
		for _, leak := range []string{shot[:40], owner, tok, fb1Secret, "screenshot_png"} {
			if strings.Contains(s, leak) {
				t.Fatalf("payload %d leaks %q", i, leak[:min(len(leak), 12)])
			}
		}
	}
	var first, second map[string]any
	_ = json.Unmarshal(got[0], &first)
	_ = json.Unmarshal(got[1], &second)
	if first["has_screenshot"] != true || first["card_ref"] != ref || first["path"] != "/study" || first["note"] != "Layout looks off." {
		t.Fatalf("browser event: %v", first)
	}
	if second["has_screenshot"] != false || second["path"] != "/library" || second["note"] != "From my script." {
		t.Fatalf("API event: %v", second)
	}
	for _, ev := range w.outbox() {
		if ev.Status != "delivered" || ev.Attempts != 1 || ev.DeliveredAt.IsZero() {
			t.Fatalf("not marked delivered: %+v", ev)
		}
	}
	if n := w.deliver(); n != 0 || len(bus.received()) != 2 {
		t.Fatal("a delivered event was sent again")
	}

	// Read and export unchanged: the screenshot still comes back through
	// /api/v1/feedback, and the outbox appears in no learner surface.
	code, out := w.api("GET", "/api/v1/feedback", tok, "")
	rows := list(t, out["feedback"])
	if code != 200 || len(rows) != 2 || obj(t, rows[1])["screenshot_png"] != shot || obj(t, rows[1])["card_ref"] != ref {
		t.Fatalf("feedback read changed: %d %d", code, len(rows))
	}
	for _, r := range rows {
		for _, k := range []string{"event_id", "status", "attempts", "delivered_at"} {
			if _, ok := obj(t, r)[k]; ok {
				t.Fatalf("feedback read exposes outbox field %s", k)
			}
		}
	}
	export, err := w.lib(owner).Export(ctx, w.now())
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(export)
	if _, ok := export.Tables["feedback_events"]; ok || strings.Contains(string(raw), evs[0].ID) || len(export.Tables["feedback"]) != 2 {
		t.Fatal("export includes the outbox or lost feedback")
	}
	for _, tbl := range store.UserTables() {
		if tbl == "feedback_events" {
			t.Fatal("the outbox is not learner data")
		}
	}
	snap, err := w.store.Snapshot(ctx, t.TempDir(), w.now())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.store.DB().Exec("DELETE FROM feedback WHERE user_id=?", w.user(owner).ID); err != nil {
		t.Fatal(err)
	}
	if _, err := w.store.RestoreUser(ctx, snap, owner); err != nil {
		t.Fatal(err)
	}
	if code, out := w.api("GET", "/api/v1/feedback", tok, ""); code != 200 || len(list(t, out["feedback"])) != 2 ||
		obj(t, list(t, out["feedback"])[1])["screenshot_png"] != shot {
		t.Fatal("recovery changed feedback")
	}
	if len(w.outbox()) != 2 || w.deliver() != 0 {
		t.Fatal("recovery re-queued or dropped events")
	}
	if strings.Contains(w.logs.String(), fb1Secret) || strings.Contains(w.logs.String(), "route=feedback") {
		t.Fatal("the secret or target path reached the log")
	}
	health := a.mustGet("/healthz")
	if strings.Contains(health, fb1Secret) || strings.Contains(health, "route=feedback") || !strings.Contains(health, `"feedback_events"`) {
		t.Fatalf("healthz: %s", health)
	}
}

// [FB-1] Delivery never touches the learner's submission: a failing target
// is retried with bounded exponential backoff, an exhausted event stays
// failed in the outbox, and no retry re-saves the feedback.
func TestFB1_FailingTargetRetriesWithBoundedBackoffThenKeepsEventFailed(t *testing.T) {
	const owner = "retry@example.com"
	w := newWorld(t)
	bus := newChimera(t)
	bus.script = []int{500, 503, 429, 301}
	w.hook(bus.srv.URL)
	w.browser().signUpNoCard(owner)
	tok := w.token(owner)
	if code, _ := w.api("POST", "/api/v1/feedback", tok, `{"note":"retry me","path":"/study"}`); code != 201 {
		t.Fatalf("submission: %d", code)
	}
	// Four failures, each pushing the next attempt out by a growing wait.
	for i, want := range []string{"HTTP 500", "HTTP 503", "HTTP 429", "HTTP 301"} {
		if n := w.deliver(); n != 1 {
			t.Fatalf("attempt %d: tried %d", i+1, n)
		}
		ev := w.outbox()[0]
		if ev.Status != "pending" || ev.Attempts != i+1 || ev.LastError != want {
			t.Fatalf("attempt %d: %+v", i+1, ev)
		}
		if wait := ev.NextAttempt.Sub(w.now()); wait != app.FeedbackEventBackoff(i+1) {
			t.Fatalf("attempt %d waits %s", i+1, wait)
		}
		if n := w.deliver(); n != 0 {
			t.Fatal("retried before its backoff elapsed")
		}
		w.advance(app.FeedbackEventBackoff(i + 1))
	}
	// The fifth attempt succeeds: delivered with the same event ID.
	if n := w.deliver(); n != 1 {
		t.Fatal("no fifth attempt")
	}
	evs := w.outbox()
	if evs[0].Status != "delivered" || evs[0].Attempts != 5 || len(bus.ids) != 5 {
		t.Fatalf("after recovery: %+v, %d", evs[0], len(bus.ids))
	}
	for _, id := range bus.ids {
		if id != evs[0].ID {
			t.Fatal("a retry changed the event ID")
		}
	}

	// An unreachable target exhausts its capped attempts and is kept failed.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	dead := "http://" + ln.Addr().String() + "/events"
	ln.Close()
	w.hook(dead)
	if code, _ := w.api("POST", "/api/v1/feedback", tok, `{"note":"nobody is listening","path":"/library"}`); code != 201 {
		t.Fatalf("submission with dead target: %d", code)
	}
	for i := 1; i <= app.FeedbackEventMaxAttempts; i++ {
		if n := w.deliver(); n != 1 {
			t.Fatalf("attempt %d: tried %d", i, n)
		}
		w.advance(app.FeedbackEventMaxDelay)
	}
	ev := w.outbox()[1]
	if ev.Status != "failed" || ev.Attempts != app.FeedbackEventMaxAttempts || ev.LastError != "network error" {
		t.Fatalf("exhausted event: %+v", ev)
	}
	if n := w.deliver(); n != 0 {
		t.Fatal("a failed event was retried")
	}
	if code, out := w.api("GET", "/api/v1/feedback", tok, ""); code != 200 || len(list(t, out["feedback"])) != 2 {
		t.Fatal("retries duplicated or lost feedback")
	}
	if !strings.Contains(w.logs.String(), "feedback event failed after every attempt") || strings.Contains(w.logs.String(), ln.Addr().String()) ||
		strings.Contains(w.logs.String(), fb1Secret) {
		t.Fatal("operator log missing, or it names the target or secret")
	}
	if got := []time.Duration{app.FeedbackEventBackoff(1), app.FeedbackEventBackoff(2), app.FeedbackEventBackoff(3), app.FeedbackEventBackoff(8), app.FeedbackEventBackoff(50)}; got[0] != 30*time.Second ||
		got[1] != time.Minute || got[2] != 2*time.Minute || got[3] != time.Hour || got[4] != time.Hour {
		t.Fatalf("backoff: %v", got)
	}
}

// [FB-1] A slow target never delays the learner, and a pending event
// survives a restart: a new process on the same database delivers it.
func TestFB1_SlowTargetNeverDelaysSubmissionAndPendingEventsSurviveRestart(t *testing.T) {
	const owner = "slow@example.com"
	w := newWorld(t)
	bus := newChimera(t)
	bus.delay = 1500 * time.Millisecond
	w.hook(bus.srv.URL)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { w.app.Run(ctx); close(done) }()
	w.browser().signUpNoCard(owner)
	tok := w.token(owner)
	began := time.Now()
	if code, _ := w.api("POST", "/api/v1/feedback", tok, `{"note":"slow bus","path":"/study"}`); code != 201 {
		t.Fatalf("submission: %d", code)
	}
	if took := time.Since(began); took > bus.delay/2 {
		t.Fatalf("submission waited on the target: %s", took)
	}
	deadline := time.Now().Add(5 * time.Second)
	for len(bus.received()) == 0 && time.Now().Before(deadline) {
		time.Sleep(25 * time.Millisecond)
	}
	if len(bus.received()) != 1 {
		t.Fatal("the background loop did not deliver after the response")
	}
	// Receipt is recorded before the bus responds. Wait for the sender's
	// commit too, or cancellation can leave the first event pending and
	// its retry consumes the 502 meant for the second event.
	for w.outbox()[0].Status != "delivered" && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if w.outbox()[0].Status != "delivered" {
		t.Fatal("the sender did not record the acknowledged event")
	}
	cancel()
	<-done

	// "Crash" with a pending event: the target is down while it is queued.
	bus.delay = 0
	bus.script = []int{502}
	w.hook(bus.srv.URL)
	if code, _ := w.api("POST", "/api/v1/feedback", tok, `{"note":"queued across restart","path":"/library"}`); code != 201 {
		t.Fatal("second submission")
	}
	w.deliver()
	if ev := w.outbox()[1]; ev.Status != "pending" || ev.Attempts != 1 {
		t.Fatalf("not pending: %+v", ev)
	}
	// A fresh process on the same database picks it up on start.
	w.advance(app.FeedbackEventBackoff(1))
	h, _ := app.NewFeedbackHook(bus.srv.URL, fb1Secret)
	restarted := &app.App{Store: w.store, Log: w.app.Log, Now: w.now, Cfg: w.app.Cfg, Alert: w.app.Alert, FeedbackHook: h}
	ctx, cancel = context.WithCancel(context.Background())
	done = make(chan struct{})
	go func() { restarted.Run(ctx); close(done) }()
	deadline = time.Now().Add(5 * time.Second)
	for w.outbox()[1].Status != "delivered" && time.Now().Before(deadline) {
		time.Sleep(25 * time.Millisecond)
	}
	cancel()
	<-done
	if ev := w.outbox()[1]; ev.Status != "delivered" || ev.Attempts != 2 {
		t.Fatalf("restart did not deliver: %+v", ev)
	}
}

// [FB-1] With either the target or the secret unset, no event is queued and
// no outbound call is attempted; a malformed target is refused the same way.
func TestFB1_NoEventWithoutBothTargetAndSecret(t *testing.T) {
	for _, c := range [][2]string{{"https://chimera.example/events", ""}, {"", fb1Secret}, {"chimera.example/events", fb1Secret},
		{"ftp://chimera.example/x", fb1Secret}, {"https://user:pw@chimera.example/x", fb1Secret}} {
		if h, err := app.NewFeedbackHook(c[0], c[1]); h != nil || err == nil {
			t.Fatalf("accepted %q with secret set=%v", c[0], c[1] != "")
		} else if strings.Contains(err.Error(), fb1Secret) || (c[0] != "" && strings.Contains(err.Error(), c[0])) {
			t.Fatal("config error repeats a value")
		}
	}
	if h, err := app.NewFeedbackHook("", ""); h != nil || err != nil {
		t.Fatal("unset should simply be off")
	}
	w := newWorld(t)
	bus := newChimera(t)
	w.browser().signUpNoCard("off@example.com")
	tok := w.token("off@example.com")
	if code, _ := w.api("POST", "/api/v1/feedback", tok, `{"note":"no hook","path":"/study"}`); code != 201 {
		t.Fatal("submission")
	}
	if n := w.deliver(); n != 0 || len(w.outbox()) != 0 || len(bus.received()) != 0 {
		t.Fatal("an event was queued or sent without configuration")
	}
}

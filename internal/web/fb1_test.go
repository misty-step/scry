package web_test

import (
	"bytes"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"scry/internal/webpush"
)

func (b *browser) fb1Post(path string, data any, csrf bool) (int, string) {
	b.t.Helper()
	raw, err := json.Marshal(data)
	if err != nil {
		b.t.Fatal(err)
	}
	req, err := http.NewRequest(http.MethodPost, b.w.srv.URL+path, bytes.NewReader(raw))
	if err != nil {
		b.t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	if csrf {
		req.Header.Set("X-CSRF-Token", b.csrf)
	}
	return b.do(req)
}

func TestFB1_FeedbackScreenshotRemovalOwnershipDiscoveryAndRecovery(t *testing.T) {
	const owner = "feedback@example.com"
	const peer = "another@example.com"
	w := newWorld(t)
	a, b := w.browser(), w.browser()
	a.signUpNoCard(owner)
	b.signUpNoCard(peer)
	at, bt := w.token(owner), w.token(peer)
	if code, _ := w.api("GET", "/api/v1/feedback", "", ""); code != 401 {
		t.Fatalf("anonymous GET: %d", code)
	}
	card := w.addCards(at, "Sample", "A question", "An answer")[0]
	ref := "scry#" + strconv.FormatInt(card, 10)
	var pic bytes.Buffer
	if err := png.Encode(&pic, image.NewRGBA(image.Rect(0, 0, 40, 60))); err != nil {
		t.Fatal(err)
	}
	encoded := base64.StdEncoding.EncodeToString(pic.Bytes())
	payload := map[string]any{"note": "Please check this layout.", "path": "/study", "card_ref": ref, "screenshot_png": encoded}
	if code, _ := a.fb1Post("/settings/feedback", payload, false); code != 403 {
		t.Fatalf("browser feedback without CSRF: %d", code)
	}
	a.mustGet("/study")
	if code, _ := a.fb1Post("/settings/feedback", payload, true); code != 201 {
		t.Fatalf("browser capture: %d", code)
	}
	delete(payload, "screenshot_png")
	payload["note"] = "I removed the screenshot."
	raw, _ := json.Marshal(payload)
	if code, _ := w.api("POST", "/api/v1/feedback", at, string(raw)); code != 201 {
		t.Fatalf("attachment-free submission: %d", code)
	}
	if code, _ := w.api("POST", "/api/v1/feedback", bt, string(raw)); code != 404 {
		t.Fatalf("accepted another learner's card ref: %d", code)
	}
	if code, out := w.api("GET", "/api/v1/feedback", bt, ""); code != 200 || len(list(t, out["feedback"])) != 0 {
		t.Fatalf("learner isolation: %d", code)
	}
	code, out := w.api("GET", "/api/v1/feedback", at, "")
	rows := list(t, out["feedback"])
	if code != 200 || len(rows) != 2 {
		t.Fatalf("feedback list: status %d, rows %d", code, len(rows))
	}
	first, second := obj(t, rows[0]), obj(t, rows[1])
	if _, attached := first["screenshot_png"]; attached || second["screenshot_png"] != encoded || second["card_ref"] != ref || second["path"] != "/study" {
		t.Fatal("attachment/metadata mismatch")
	}
	for _, invalid := range []string{base64.StdEncoding.EncodeToString([]byte("not-a-png")), base64.StdEncoding.EncodeToString(make([]byte, (512<<10)+1))} {
		raw, _ = json.Marshal(map[string]string{"note": "oversized or invalid", "path": "/study", "screenshot_png": invalid})
		if code, _ := w.api("POST", "/api/v1/feedback", at, string(raw)); code != 422 {
			t.Fatalf("bad attachment accepted: %d", code)
		}
	}
	for range 4 {
		if code, _ := w.api("POST", "/api/v1/feedback", at, `{"note":"another note","path":"/library"}`); code != 201 {
			t.Fatalf("pagination fixture: %d", code)
		}
	}
	code, out = w.api("GET", "/api/v1/feedback", at, "")
	before := num(out["next_before"])
	if code != 200 || before <= 0 || len(list(t, out["feedback"])) != 5 {
		t.Fatalf("first page: %d, next=%d", code, before)
	}
	if code, out := w.api("GET", "/api/v1/feedback?before="+strconv.FormatInt(before, 10), at, ""); code != 200 ||
		len(list(t, out["feedback"])) != 1 || obj(t, list(t, out["feedback"])[0])["screenshot_png"] != encoded {
		t.Fatalf("second page: %d", code)
	}
	for _, path := range []string{"/llms.txt", "/openapi.json"} {
		if !strings.Contains(a.mustGet(path), "/api/v1/feedback") {
			t.Fatalf("missing discovery in %s", path)
		}
	}
	snap, err := w.store.Snapshot(ctx, t.TempDir(), w.now())
	if err != nil {
		t.Fatal(err)
	}
	if _, err = w.store.DB().Exec("DELETE FROM feedback WHERE user_id=?", w.user(owner).ID); err != nil {
		t.Fatal(err)
	}
	if _, err := w.store.RestoreUser(ctx, snap, owner); err != nil {
		t.Fatal(err)
	}
	export, err := w.lib(owner).Export(ctx, w.now())
	found := false
	for _, row := range export.Tables["feedback"] {
		found = found || row["screenshot_png"] == encoded
	}
	if err != nil || len(export.Tables["feedback"]) != 6 || !found {
		t.Fatalf("restore/export lost captured image: %v", err)
	}
}

func TestFB1_PushRoutesRequireOptInAndIsolateTwoLearners(t *testing.T) {
	w := newWorld(t)
	a, b := w.browser(), w.browser()
	const alice, bob = "alice@example.com", "bob@example.com"
	a.signUpNoCard(alice)
	b.signUpNoCard(bob)
	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	pub := base64.RawURLEncoding.EncodeToString(key.PublicKey().Bytes())
	endpoint := "https://fcm.googleapis.com/fcm/send/unit-test"
	secret := base64.RawURLEncoding.EncodeToString(bytes.Repeat([]byte{3}, 16))
	body := map[string]any{"enabled": true, "endpoint": endpoint, "keys": map[string]string{"p256dh": pub, "auth": secret}}
	path := "/settings/reminders"
	if code, _ := a.fb1Post(path, body, true); code != 503 {
		t.Fatalf("push without keys: %d", code)
	}
	w.app.Push = webpush.Fixture{Key: pub}
	if code, _ := a.fb1Post(path, body, false); code != 403 {
		t.Fatalf("push without CSRF: %d", code)
	}
	if code, _ := a.fb1Post(path, body, true); code != 204 {
		t.Fatalf("valid opt-in: %d", code)
	}
	if code, _ := b.fb1Post(path, body, true); code != 409 {
		t.Fatalf("same endpoint re-owned by different account: %d", code)
	}
	state := func(email string, want bool) {
		t.Helper()
		on, err := w.lib(email).PushEnabled(ctx)
		if err != nil || on != want {
			t.Fatalf("push enabled=%v, want %v: %v", on, want, err)
		}
	}
	state(alice, true)
	state(bob, false)
	if code, _ := b.fb1Post(path, map[string]bool{"enabled": false}, true); code != 204 {
		t.Fatalf("disable: %d", code)
	}
	state(alice, true)
	device := map[string]string{"endpoint": endpoint, "auth": base64.RawURLEncoding.EncodeToString(make([]byte, 16))}
	if code, _ := w.browser().fb1Post(path+"/revoke", device, false); code != 204 {
		t.Fatalf("capability response must not reveal other rows: %d", code)
	}
	state(alice, true)
	device["auth"] = secret
	if code, _ := w.browser().fb1Post(path+"/revoke", device, false); code != 204 {
		t.Fatalf("worker teardown: %d", code)
	}
	state(alice, false)
}

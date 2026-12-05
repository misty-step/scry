package web_test

import (
	"bytes"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"os/exec"
	"testing"

	"scry/internal/webpush"
)

func TestS5_ReminderSettingsAndTestRoutesArePrivateAndValidateInput(t *testing.T) {
	w := newWorld(t)
	deviceKey, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	encode := base64.RawURLEncoding.EncodeToString
	key := encode(deviceKey.PublicKey().Bytes())
	w.app.Push = webpush.Fixture{Key: key}
	a, b := w.browser(), w.browser()
	a.signUpNoCard("owner@example.com")
	b.signUpNoCard("peer@example.com")

	const schedule = "/settings/reminders/schedule"
	if code, _ := a.post(schedule, "time", "25:61", "timezone", "Local", "threshold", "0"); code != 422 {
		t.Fatalf("invalid schedule: %d", code)
	}
	code, body := a.post(schedule, "time", "18:30", "timezone", "America/New_York", "threshold", "3")
	if code != 200 {
		t.Fatalf("save schedule: %d", code)
	}
	has(t, body, "Reminder schedule saved.", `value="18:30"`, `value="America/New_York"`, `value="3"`)
	other := b.mustGet("/settings")
	has(t, other, `value="09:00"`)
	hasNot(t, other, `value="18:30"`)

	const toggle = "/settings/reminders"
	endpoint := "https://web.push.apple.com/s5-device"
	auth := encode(bytes.Repeat([]byte{9}, 16))
	device := map[string]string{"endpoint": endpoint, "auth": auth}
	optIn := map[string]any{"enabled": true, "endpoint": endpoint, "keys": map[string]string{"p256dh": key, "auth": auth}}
	if code, _ := a.fb1Post(toggle, optIn, true); code != 204 {
		t.Fatalf("save subscription: %d", code)
	}
	if code, body := a.fb1Post(toggle+"/device", device, true); code != 200 || body != "{\"active\":true,\"enabled\":true}\n" {
		t.Fatalf("owner device status: %d %s", code, body)
	}
	if code, body := b.fb1Post(toggle+"/device", device, true); code != 200 || body != "{\"active\":false,\"enabled\":false}\n" {
		t.Fatalf("other learner gained device status: %d %s", code, body)
	}
	if code, _ := a.fb1Post(toggle+"/test", device, false); code != 403 {
		t.Fatalf("test send without CSRF: %d", code)
	}
	if code, _ := b.fb1Post(toggle+"/test", device, true); code != 410 {
		t.Fatalf("test send to another learner's subscription: %d", code)
	}
	if code, _ := a.fb1Post(toggle+"/test", device, true); code != 204 {
		t.Fatalf("send test: %d", code)
	}
	if code, _ := a.fb1Post(toggle+"/test", device, true); code != 429 {
		t.Fatalf("repeated test send: %d", code)
	}
	if code, _ := a.fb1Post(toggle, map[string]bool{"enabled": false}, true); code != 204 {
		t.Fatalf("account opt-out: %d", code)
	}
	if code, _ := a.fb1Post(toggle+"/test", device, true); code != 410 {
		t.Fatalf("test send after opt-out: %d", code)
	}
}

func TestS5_RevealUsesTheExistingGradedBlankAttempt(t *testing.T) {
	w := newWorld(t)
	b := w.browser()
	b.signUpNoCard("reveal@example.com")
	b.addSet("nato-alphabet")
	waiting := b.mustGet("/study")
	item := itemRE.FindStringSubmatch(waiting)
	if len(item) != 2 {
		t.Fatal("no active card")
	}
	has(t, waiting, `name="reveal" value="1" data-reveal>Reveal</button>`)
	code, review := b.post("/study/answer", "item_id", item[1], "answer", "my private unfinished draft", "reveal", "1")
	if code != http.StatusOK {
		t.Fatalf("reveal returned %d", code)
	}
	has(t, review, "No answer given.", "Correct answer", "data-next")
	hasNot(t, review, "my private unfinished draft")
}

func TestS5_OfflineShellUsesPublicAssetsAndCanonicalInstallMetadata(t *testing.T) {
	w := newWorld(t)
	page, _ := staticAsset(t, w, "/offline")
	has(t, page, "You’re offline.", `href="/static/offline.css"`, "#FFFFFF", "#12101A")
	hasNot(t, page, "<script", "name=\"csrf\"", "/signout")
	res, err := w.srv.Client().Get(w.srv.URL + "/offline")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	has(t, res.Header.Get("Content-Security-Policy"), "script-src 'self'", "style-src 'self'")
	manifest, contentType := staticAsset(t, w, "/static/manifest.webmanifest")
	var meta struct {
		ID, Display string
		Start       string `json:"start_url"`
		Theme       string `json:"theme_color"`
		Icons       []struct {
			Src, Sizes, Purpose string
		}
	}
	if err := json.Unmarshal([]byte(manifest), &meta); err != nil {
		t.Fatal(err)
	}
	if meta.ID != "/study" || meta.Start != "/study" || meta.Display != "standalone" || meta.Theme != "#12101A" {
		t.Fatalf("invalid install metadata: %+v", meta)
	}
	for _, icon := range meta.Icons {
		staticAsset(t, w, icon.Src)
	}
	if contentType != "application/manifest+json" {
		t.Fatalf("manifest MIME: %q", contentType)
	}
}

// S5 made a service worker serve every navigation. A cross-document view
// transition the browser skips before the new page is revealed then reaches
// pagereveal with no viewTransition, and its rejection surfaced as an
// uncaught page error. transition.js settles exactly that rejection.
func TestS5_SkippedNavigationTransitionIsSettledNotReported(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node is needed for the transition.js stand-in")
	}
	cmd := exec.Command("node", "-e", `
const vm = require("node:vm"), fs = require("node:fs"), assert = require("node:assert/strict");
const handlers = {};
vm.runInNewContext(fs.readFileSync("static/transition.js", "utf8"), {window: {addEventListener(ev, fn) { handlers[ev] = fn; }}});
assert.deepEqual(Object.keys(handlers).sort(), ["pagereveal", "pageswap", "unhandledrejection"]);
const reject = reason => { const e = {reason, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }}; handlers.unhandledrejection(e); return e.defaultPrevented; };
assert.equal(reject({name: "AbortError", message: "Transition was skipped"}), true);
assert.equal(reject({name: "AbortError", message: "Skipping view transition because viewport size changed."}), true);
// Every other rejection still reaches app.js's reporter.
assert.equal(reject({name: "AbortError", message: "signal is aborted without reason"}), false);
assert.equal(reject({name: "TypeError", message: "transition is not a function"}), false);
assert.equal(reject(new Error("Failed to fetch")), false);
assert.equal(reject("Transition was skipped"), false);
assert.equal(reject(undefined), false);
// A transition exposed on pagereveal/pageswap still has its promises settled.
let caught = 0;
const p = {catch() { caught++; }};
handlers.pagereveal({viewTransition: {ready: p, finished: p, updateCallbackDone: p}});
handlers.pageswap({viewTransition: null});
assert.equal(caught, 3);
`)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("transition.js: %v\n%s", err, out)
	}
}

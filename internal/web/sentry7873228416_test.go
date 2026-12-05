package web_test

import (
	"net/http"
	"os/exec"
	"testing"
)

// Sentry scry #7873228416: "client unhandled_rejection route=/
// code=DOMException". clerk.js awaited Clerk.load() bare in its load
// listener, so a Clerk that cannot start (site storage blocked: Clerk's own
// localStorage read throws a SecurityError DOMException) left an unhandled
// rejection, which app.js reported anonymously from every page that loads
// Clerk, the landing page included. clerk.js must settle every Clerk
// failure itself and report it by fixed integration code.
func TestClerkLoadFailureIsReportedNotUnhandled(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node is needed for the Clerk frontend stand-in")
	}
	cmd := exec.Command("node", "-e", `
const vm = require("node:vm"), fs = require("node:fs"), assert = require("node:assert/strict");
const source = fs.readFileSync("static/clerk.js", "utf8");
const unhandled = [];
process.on("unhandledRejection", (reason) => { unhandled.push(reason); });
async function run({target = false, signup = false, load, mountThrows = false}) {
  let onload; const reports = [], calls = [];
  const el = {dataset: {signup: String(signup), next: "/study"}, appendChild() {}};
  const document = {
    getElementById(id) { return id === "clerk-auth" ? (target ? el : null) : {}; },
    createElement() { return {}; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  const clerk = {
    user: null, session: null, load,
    mountSignIn() { calls.push("signin"); if (mountThrows) throw new TypeError("components not ready"); },
    mountSignUp() { calls.push("signup"); if (mountThrows) throw new TypeError("components not ready"); }
  };
  const window = {
    Clerk: clerk,
    scryReport(kind, code) { reports.push([kind, code]); },
    addEventListener(ev, fn) { if (ev === "load") onload = fn; }
  };
  vm.runInNewContext(source, {window, document, location: {hash: "", replace() {}}, getComputedStyle() { return {}; }});
  // The browser ignores the listener's return value: a rejection from it is
  // an unhandled rejection. Call it as the browser does and let the event
  // loop report any.
  onload();
  await new Promise((r) => setTimeout(r, 20));
  return {reports, calls};
}
(async () => {
  // The incident: Clerk.load() rejects with a DOMException on the landing
  // page (no #clerk-auth), exactly as the real clerk-js 5 does with site
  // storage blocked.
  const storage = new DOMException("Failed to read the 'localStorage' property from 'Window': Access is denied for this document.", "SecurityError");
  let r = await run({load: () => Promise.reject(storage)});
  assert.deepEqual(r.reports, [["integration_error", "clerk_load_failed"]]);
  // Any other DOMException (a name app.js used to report only as
  // "DOMException") and a non-DOMException failure end the same way.
  r = await run({load: async () => { throw new DOMException("x", "InvalidStateError"); }});
  assert.deepEqual(r.reports, [["integration_error", "clerk_load_failed"]]);
  r = await run({target: true, load: async () => { throw new Error("ClerkJS: network"); }});
  assert.deepEqual(r.reports, [["integration_error", "clerk_load_failed"]]);
  assert.deepEqual(r.calls, [], "nothing that needs a loaded Clerk runs without one");
  // A Clerk that loads but cannot mount its panel is reported too.
  r = await run({target: true, load: async () => {}, mountThrows: true});
  assert.deepEqual(r.calls, ["signin"]);
  assert.deepEqual(r.reports, [["integration_error", "clerk_mount_failed"]]);
  // A healthy Clerk reports nothing.
  r = await run({target: true, signup: true, load: async () => {}});
  assert.deepEqual(r.calls, ["signup"]);
  assert.deepEqual(r.reports, []);
  assert.deepEqual(unhandled.map(String), [], "clerk.js left a Clerk failure as an unhandled rejection");
})().catch(err => { console.error(err); process.exit(1); });
`)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("clerk.js on a failing Clerk: %v\n%s", err, output)
	}
}

// The report clerk.js now sends pages Sentry under its own fixed code, and
// a rejection that still escapes names its DOMException instead of the
// bare class that made #7873228416 undiagnosable.
func TestClerkFailureAndDOMExceptionNamesReachSentry(t *testing.T) {
	r := newCSPRig(t, true, true)
	for _, c := range []struct{ body, want string }{
		{`{"kind":"integration_error","code":"clerk_load_failed","route":"/"}`,
			"client integration_error route=/ code=clerk_load_failed build=abc1234"},
		{`{"kind":"integration_error","code":"clerk_mount_failed","route":"/signin"}`,
			"client integration_error route=/signin code=clerk_mount_failed build=abc1234"},
		{`{"kind":"unhandled_rejection","errorClass":"InvalidStateError","route":"/"}`,
			"client unhandled_rejection route=/ code=InvalidStateError build=abc1234"},
		{`{"kind":"unhandled_rejection","errorClass":"NotAllowedError","route":"/"}`,
			"client unhandled_rejection route=/ code=NotAllowedError build=abc1234"},
		{`{"kind":"unhandled_rejection","errorClass":"DOMException","route":"/"}`,
			"client unhandled_rejection route=/ code=DOMException build=abc1234"},
	} {
		before := len(r.captured())
		if status := r.report("application/json", c.body); status != http.StatusNoContent {
			t.Fatalf("status %d", status)
		}
		if got := r.captured(); len(got) != before+1 || got[len(got)-1] != c.want {
			t.Fatalf("captured %v, want %q", got, c.want)
		}
	}
}

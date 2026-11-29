package web_test

import (
	"net/http"
	"os/exec"
	"strings"
	"testing"
)

// Sentry scry #7873228764: "client unhandled_rejection route=/signin
// code=DOMException build=532bb858…". /signin runs app.js's telemetry,
// clerk.browser.js and /static/clerk.js, whose load listener awaited
// Clerk.load() bare: a Clerk that rejects with a DOMException left an
// unhandled rejection, and app.js reported it by class alone, with no
// script named, so the event could not say where it came from.

// telemetryJS loads app.js's telemetry block (its first IIFE) and
// clerk.js into one node vm context that stands in for a browser page at
// route, with node's unhandledRejection bridged to the page's
// "unhandledrejection" listeners as a browser fires them. Reports app.js
// sends are collected in reports.
const telemetryJS = `
const vm = require("node:vm"), fs = require("node:fs"), assert = require("node:assert/strict");
const app = fs.readFileSync("static/app.js", "utf8");
const telemetry = app.slice(0, app.indexOf("\n})();\n") + 6);
assert.ok(telemetry.includes("unhandledrejection"), "app.js telemetry block not found");
function page(route, {target = false} = {}) {
  const listeners = {}, reports = [];
  const on = (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); };
  const el = {dataset: {signup: "false", next: "/study"}, appendChild() {}};
  const document = {
    addEventListener: on,
    getElementById(id) { return id === "clerk-auth" ? (target ? el : null) : {}; },
    createElement() { return {}; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  const location = {pathname: route, href: "https://scry.mistystep.io" + route, hash: "", replace() {}};
  const window = {addEventListener: on};
  const ctx = vm.createContext({window, document, location, navigator: {}, URL, Blob, DOMException, JSON, setTimeout,
    getComputedStyle() { return {}; },
    fetch(url, opts) { reports.push(JSON.parse(opts.body)); return Promise.resolve({}); }});
  ctx.self = ctx;
  vm.runInContext(telemetry, ctx, {filename: "https://scry.mistystep.io/static/app.js"});
  const fire = (ev, e) => (listeners[ev] || []).forEach((fn) => fn(e));
  return {ctx, window, reports, fire, listeners};
}
let current = null;
process.on("unhandledRejection", (reason) => { if (current) current.fire("unhandledrejection", {reason}); });
const tick = () => new Promise((r) => setTimeout(r, 30));
`

func runNode(t *testing.T, name, script string) {
	t.Helper()
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node is needed for the browser-script stand-in")
	}
	if out, err := exec.Command("node", "-e", telemetryJS+script).CombinedOutput(); err != nil {
		t.Fatalf("%s: %v\n%s", name, err, out)
	}
}

// The incident path: Clerk.load() rejects with a DOMException on /signin
// (the Sign in panel's page). The learner's page must end with exactly one
// report under Clerk's fixed integration code and no unhandled rejection.
func TestSigninClerkDOMExceptionIsNamedNotUnhandled(t *testing.T) {
	runNode(t, "clerk.js + app.js on /signin", `
(async () => {
  for (const name of ["InvalidStateError", "NotAllowedError", "QuotaExceededError", "SecurityError"]) {
    current = page("/signin", {target: true});
    const mounted = [];
    // The rejection is made inside a script named as Clerk's bundle, so its
    // stack is a real V8 stack through that file.
    current.window.Clerk = vm.runInContext("({user: null, session: null," +
      " load: function load() { return Promise.reject(new DOMException('boom', " + JSON.stringify(name) + ")); }," +
      " mountSignIn: function () { mounted.push(1); }, mountSignUp: function () {} })",
      Object.assign(current.ctx, {mounted}), {filename: "https://clerk.scry.mistystep.io/npm/@clerk/clerk-js@5/dist/clerk.browser.js"});
    vm.runInContext(fs.readFileSync("static/clerk.js", "utf8"), current.ctx, {filename: "https://scry.mistystep.io/static/clerk.js"});
    current.fire("load", {});
    await tick();
    assert.deepEqual(current.reports, [{kind: "integration_error", code: "clerk_load_failed", route: "/signin"}], name);
    assert.equal(mounted.length, 0, "the Sign in panel mounted without a loaded Clerk");
  }
})().catch((err) => { console.error(err); process.exit(1); });
`)
}

// Any rejection that still escapes names the script it came from, so the
// next "code=DOMException" event says which script left it. Only stack
// frame lines are read, never the message, and nothing but scheme, host
// and path leaves the page.
func TestUnhandledRejectionNamesItsScript(t *testing.T) {
	runNode(t, "app.js unhandledrejection", `
(async () => {
  current = page("/signin");
  const reject = (reason) => current.fire("unhandledrejection", {reason});
  // A DOMException raised in /static/clerk.js, with the V8 stack node gives
  // it (Chrome gives the same to the DOMExceptions the browser raises).
  const real = vm.runInContext("(function load() { try { localStorage; } catch (e) {} return new DOMException('x', 'InvalidStateError'); })()",
    current.ctx, {filename: "https://scry.mistystep.io/static/clerk.js"});
  reject(real);
  // SpiderMonkey/JSC frames, through Clerk's bundle (whose path has '@').
  reject({name: "NotAllowedError", stack: "load@https://clerk.scry.mistystep.io/npm/@clerk/clerk-js@5/dist/clerk.browser.js?v=1#x:1:4242\n@https://scry.mistystep.io/static/clerk.js:74:21\n"});
  // A URL in V8's message line is never read.
  reject({name: "TypeError", stack: "TypeError: GET https://evil.example/x?token=s3cret failed\n    at async f (https://scry.mistystep.io/static/app.js:10:5)\n    at new Promise (<anonymous>)"});
  // A browser extension is named by scheme alone.
  reject({name: "AbortError", stack: "AbortError: y\n    at x (chrome-extension://abcdefghijkl/inject.js:3:9)"});
  reject({name: "TimeoutError", stack: "t@safari-web-extension://ABC-123/content.js:2:1"});
  // No stack (in Chrome, a DOMException a script builds itself) and a
  // primitive: no source.
  reject({name: "UnknownError"});
  reject("oops");
  const r = current.reports;
  assert.equal(r.length, 5, JSON.stringify(r)); // app.js sends at most 5 per page
  assert.equal(r[0].errorClass, "InvalidStateError");
  assert.equal(r[0].sourceFile, "https://scry.mistystep.io/static/clerk.js");
  assert.ok(r[0].line >= 1 && r[0].column >= 1, JSON.stringify(r[0]));
  assert.deepEqual(r[1], {kind: "unhandled_rejection", errorClass: "NotAllowedError",
    sourceFile: "https://clerk.scry.mistystep.io/npm/@clerk/clerk-js@5/dist/clerk.browser.js", line: 1, column: 4242, route: "/signin"});
  assert.deepEqual(r[2], {kind: "unhandled_rejection", errorClass: "TypeError",
    sourceFile: "https://scry.mistystep.io/static/app.js", line: 10, column: 5, route: "/signin"});
  assert.deepEqual(r[3], {kind: "unhandled_rejection", errorClass: "AbortError", sourceFile: "chrome-extension://", line: 0, column: 0, route: "/signin"});
  assert.deepEqual(r[4], {kind: "unhandled_rejection", errorClass: "TimeoutError", sourceFile: "safari-web-extension://", line: 0, column: 0, route: "/signin"});
  assert.ok(!JSON.stringify(r).includes("s3cret") && !JSON.stringify(r).includes("evil"), "message text left the page");
  const late = page("/signin");
  current = late;
  late.fire("unhandledrejection", {reason: {name: "UnknownError"}});
  late.fire("unhandledrejection", {reason: "oops"});
  assert.deepEqual(late.reports, [
    {kind: "unhandled_rejection", errorClass: "UnknownError", route: "/signin"},
    {kind: "unhandled_rejection", errorClass: "UnhandledRejection", route: "/signin"}]);
})().catch((err) => { console.error(err); process.exit(1); });
`)
}

// What app.js now sends reaches Sentry as a closed-set source: the Clerk
// origin or the first-party asset with its line, `external` without one,
// and an extension's rejection stays a local warn line.
func TestUnhandledRejectionSourceReachesSentry(t *testing.T) {
	r := newCSPRig(t, false, true)
	for _, c := range []struct{ body, want string }{
		{`{"kind":"unhandled_rejection","errorClass":"InvalidStateError","route":"/signin","sourceFile":"https://` + clerkTestDomain + `/npm/@clerk/clerk-js@5/dist/clerk.browser.js","line":1,"column":4242}`,
			"client unhandled_rejection route=/signin code=InvalidStateError source=https://" + clerkTestDomain + ":1:4242 build=abc1234"},
		{`{"kind":"unhandled_rejection","errorClass":"DOMException","route":"/signin","sourceFile":"https://` + cspRigHost + `/static/clerk.js","line":74,"column":21}`,
			"client unhandled_rejection route=/signin code=DOMException source=/static/clerk.js:74:21 build=abc1234"},
		{`{"kind":"unhandled_rejection","errorClass":"DOMException","route":"/signin","sourceFile":"https://evil.example/x.js","line":3,"column":4}`,
			"client unhandled_rejection route=/signin code=DOMException source=external build=abc1234"},
		{`{"kind":"unhandled_rejection","errorClass":"NotAllowedError","route":"/signin"}`,
			"client unhandled_rejection route=/signin code=NotAllowedError build=abc1234"},
	} {
		before := len(r.captured())
		if status := r.report("application/json", c.body); status != http.StatusNoContent {
			t.Fatalf("status %d for %s", status, c.body)
		}
		if got := r.captured(); len(got) != before+1 || got[len(got)-1] != c.want {
			t.Fatalf("captured %v, want %q", got, c.want)
		}
	}
	before := len(r.captured())
	if status := r.report("application/json", `{"kind":"unhandled_rejection","errorClass":"AbortError","route":"/signin","sourceFile":"chrome-extension://","line":0,"column":0}`); status != http.StatusNoContent {
		t.Fatalf("status %d", status)
	}
	if got := r.captured(); len(got) != before {
		t.Fatalf("an extension's rejection paged Sentry: %v", got[before:])
	}
	if logs := r.logs.String(); !strings.Contains(logs, `"msg":"client unhandled_rejection route=/signin code=AbortError source=extension build=abc1234"`) || !strings.Contains(logs, `"forwarded":false`) {
		t.Fatalf("extension rejection not kept as a local warn line:\n%s", logs)
	}
}

package web_test

import (
	"os/exec"
	"testing"
)

// P0 2026-12-09: clerk.js holds a same-origin POST whose Clerk session
// token has under 15 s left, asks Clerk for a fresh token, then sends the
// very same submit (same button, same typed text). A fresh token, a GET
// form, another origin or no Clerk session pass straight through.
func TestP0_ClerkRefreshesAnExpiringSessionBeforeAPostLeaves(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node is needed for the Clerk frontend stand-in")
	}
	cmd := exec.Command("node", "-e", `
const vm = require("node:vm"), fs = require("node:fs"), assert = require("node:assert/strict");
const source = fs.readFileSync("static/clerk.js", "utf8");
const jwt = exp => "h." + Buffer.from(JSON.stringify({exp})).toString("base64url") + ".s";
function run({cookie, session = true, method = "post", action = "https://scry.test/study/learn/move"}) {
  let onSubmit, tokens = 0;
  const document = {cookie, addEventListener(type, fn, capture) { if (type === "submit") { assert.equal(capture, true); onSubmit = fn; } }};
  const clerk = {session: session ? {getToken(opts) { tokens++; assert.equal(opts.skipCache, true); document.cookie = "__session=" + jwt(Date.now() / 1000 + 60); return Promise.resolve("t"); }} : null};
  const window = {Clerk: clerk, addEventListener() {}};
  vm.runInNewContext(source, {window, document, location: {origin: "https://scry.test", href: "https://scry.test/study"}, URL, WeakSet, Promise, setTimeout, clearTimeout, atob, JSON, Date});
  const resubmits = [], attrs = {};
  const form = {method, action, requestSubmit(b) { resubmits.push(b); onSubmit(event); },
    setAttribute(k, v) { attrs[k] = v; }, removeAttribute(k) { delete attrs[k]; }};
  const button = {form};
  let prevented = 0, stopped = 0;
  const event = {target: form, submitter: button, preventDefault() { prevented++; }, stopImmediatePropagation() { stopped++; }};
  onSubmit(event);
  return {prevented: () => prevented, stopped: () => stopped, tokens: () => tokens, resubmits, button, attrs};
}
(async () => {
  const now = Date.now() / 1000;
  // 81 s after the page drew it, the 60 s token has lapsed: held, refreshed, re-sent once.
  let r = run({cookie: "__client_uat=1; __session=" + jwt(now - 21)});
  assert.equal(r.prevented(), 1); assert.equal(r.stopped(), 1); assert.equal(r.attrs["aria-busy"], "true");
  await new Promise(res => setTimeout(res, 10));
  assert.equal(r.tokens(), 1);
  assert.deepEqual(r.resubmits, [r.button]);
  assert.equal(r.prevented(), 1, "the re-sent submit goes through untouched");
  assert.equal(r.attrs["aria-busy"], undefined);
  // About to lapse (under 15 s left) counts too; no __session at all too.
  for (const cookie of ["__session=" + jwt(now + 10), "__client_uat=1"]) {
    r = run({cookie}); await new Promise(res => setTimeout(res, 10));
    assert.equal(r.tokens(), 1, cookie);
  }
  // Pass-through: a fresh token, a GET form, another origin, no Clerk session.
  for (const opts of [{cookie: "__session=" + jwt(now + 50)}, {cookie: "", method: "get"},
      {cookie: "", action: "https://evil.test/x"}, {cookie: "", session: false}]) {
    r = run(opts);
    assert.equal(r.prevented(), 0, JSON.stringify(opts)); assert.equal(r.tokens(), 0);
  }
  console.log("ok");
})().catch(e => { console.error(e); process.exit(1); });
`)
	cmd.Dir = "."
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
}

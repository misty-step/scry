package web_test

import (
	"os/exec"
	"testing"
)

// Exercise our component wiring offline, not Clerk's hosted UI or email delivery.
func TestClerkFrontendStandIn(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node is needed for the Clerk frontend stand-in")
	}
	cmd := exec.Command("node", "-e", `
const vm = require("node:vm"), fs = require("node:fs"), assert = require("node:assert/strict");
const source = fs.readFileSync("static/clerk.js", "utf8");
async function run({signup = false, user = null, status = "active", target = true, hash = ""} = {}) {
  let load, submit, hashchange, onSession, observe, calls = [], listeners = {};
  // As the server renders: Sign up has #auth-lede, Sign in has none.
  const heading = {setAttribute() {}}, lede = signup ? {} : null;
  const location = {hash, replace(url) { calls.push(["redirect", url]); }};
  const document = {
    getElementById(id) { return id === "auth-heading" ? heading : id === "auth-lede" ? lede : target ? el : null; },
    createElement() { return {}; },
    querySelector() { return {addEventListener(event, callback) { submit = callback; }}; }
  };
  const el = {dataset: {signup: String(signup)}, appendChild() {}, addEventListener(type, fn) { listeners[type] = fn; },
    querySelector() { return el.error; }};
  const clerk = {
    user, session: {status},
    async load() { calls.push("load"); },
    addListener(fn) { onSession = fn; },
    mountSignUp(node, options) { calls.push(["signup", options]); },
    // Clerk's SignIn component owns its Forgot password flow.
    mountSignIn(node, options) { calls.push(["signin", options]); },
    mountUserProfile() { calls.push("verification"); },
    signOut(options) { calls.push(["signout", options.redirectUrl]); }
  };
  vm.runInNewContext(source, {
    window: {Clerk: clerk, addEventListener(event, callback) {
      if (event === "load") load = callback;
      if (event === "hashchange") hashchange = callback;
    }},
    setTimeout() {}, clearTimeout() {},
    MutationObserver: class { constructor(fn) { observe = fn; } observe() {} },
    document, location
  });
  await load();
  return {calls, submit, listeners, observe, onSession, el, heading, lede, document, navigate(hash) { location.hash = hash; hashchange(); }};
}
(async () => {
  for (const signup of [true, false]) {
    const r = await run({signup});
    assert.equal(r.heading.textContent, signup ? "Sign up" : "Sign in");
    assert.equal(r.document.title, (signup ? "Sign up" : "Sign in") + " · scry");
    if (signup) assert.ok(r.lede.textContent); else assert.equal(r.lede, null);
    assert.equal(r.calls[1][0], signup ? "signup" : "signin");
    // Clerk's own title and subtitle are hidden on Sign in only; both keep Scry's panel tokens.
    const els = r.calls[1][1].appearance.elements;
    for (const key of ["headerTitle", "headerSubtitle"]) assert.equal(signup ? els[key] : els[key].display, signup ? undefined : "none");
    assert.equal(els.cardBox.boxShadow, "none");
    assert.equal(r.calls[1][1].signInUrl, "/signin");
    assert.equal(r.calls[1][1].signUpUrl, "/signup");
    assert.equal(r.calls[1][1].forceRedirectUrl, "/study");
  }
  const signIn = await run();
  const look = signIn.calls[1][1].appearance.elements;
  assert.equal(look.card.margin, "0");
  assert.equal(look.cardBox.overflow, "visible");
  signIn.listeners.submit({target: {querySelector() {return null;}}});
  assert.equal(signIn.heading.textContent, "Checking…");
  signIn.navigate("#/factor-one");
  assert.equal(signIn.heading.textContent, "Sign in");
  signIn.listeners.submit({target: {querySelector() {return {getClientRects: () => [1]};}}});
  assert.equal(signIn.heading.textContent, "Signing in…");
  assert.equal(signIn.el.dataset.pending, "true");
  signIn.el.error = {getClientRects: () => [1]};
  signIn.observe();
  assert.equal(signIn.heading.textContent, "Sign in");
  assert.equal(signIn.el.dataset.pending, undefined);
  signIn.onSession({session: {status: "active"}});
  assert.equal(signIn.heading.textContent, "Signing in…");
  for (const [verification, status] of [["unverified", "active"], ["verified", "pending"]]) {
    for (const [signup, hash, title] of [
    [true, "#/verify-email-address", "Verify your email"],
    [false, "#/forgot-password", "Reset your password"],
    [false, "#/reset-password", "Reset your password"]
  ]) {
    const page = await run({signup, hash});
    assert.equal(page.heading.textContent, title);
    assert.equal(page.document.title, title + " · scry");
    if (signup) assert.ok(page.lede.textContent); else assert.equal(page.lede, null);
    page.navigate("");
    assert.equal(page.heading.textContent, signup ? "Sign up" : "Sign in");
    page.navigate(hash);
    assert.equal(page.heading.textContent, title);
    assert.equal(page.document.title, title + " · scry");
    assert.equal(page.calls.length, 2, "copy changes must not remount Clerk or redirect");
  }
  const r = await run({user: {primaryEmailAddress: {verification: {status: verification}}}, status});
    assert.equal(r.heading.textContent, "Verify your email");
    assert.equal(r.document.title, "Verify your email · scry");
    assert.ok(r.calls.includes("verification"));
    assert.match(r.el.textContent, /Verify your email/);
    assert.ok(!r.calls.some(c => Array.isArray(c) && c[0] === "redirect"));
  }
  for (const [signup, hash, title] of [
    [true, "#/verify-email-address", "Verify your email"],
    [false, "#/forgot-password", "Reset your password"],
    [false, "#/reset-password", "Reset your password"]
  ]) {
    const page = await run({signup, hash});
    assert.equal(page.heading.textContent, title);
    assert.equal(page.document.title, title + " · scry");
    if (signup) assert.ok(page.lede.textContent); else assert.equal(page.lede, null);
    page.navigate("");
    assert.equal(page.heading.textContent, signup ? "Sign up" : "Sign in");
    page.navigate(hash);
    assert.equal(page.heading.textContent, title);
    assert.equal(page.document.title, title + " · scry");
    assert.equal(page.calls.length, 2, "copy changes must not remount Clerk or redirect");
  }
  const r = await run({user: {primaryEmailAddress: {verification: {status: "verified"}}}});
  assert.equal(r.calls[1][0], "redirect");
  assert.equal(r.calls[1][1], "/study");
  const out = await run({target: false});
  let prevented = false;
  out.submit({preventDefault() { prevented = true; }});
  assert.ok(prevented);
  assert.equal(out.calls[1][0], "signout");
  assert.equal(out.calls[1][1], "/");
})().catch(err => { console.error(err); process.exit(1); });
`)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("Clerk frontend: %v\n%s", err, output)
	}
}

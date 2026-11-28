// [S140-2] The resolving screen (templates/resolving.html, resolve.go).
//
// The server sent this page because Clerk's marker (__client_uat) says this
// browser was signed in a moment ago, but no session token it could verify
// came with the request. Only Clerk's script can refresh that token, so
// this page waits for Clerk and then follows it:
//
//   - signed in: the arrival cookie is set and location.replace opens the
//     final URL (no /signin or resolving entry is left in history);
//   - signed out: every __client_uat cookie is set to 0 and the same URL is
//     loaded once more with location.replace: the ordinary signed-out
//     response;
//   - nothing confirmed within 4 s: "Still opening." with Try again and
//     Sign in; nothing retries or opens Sign in by itself, and if Clerk
//     settles before the learner acts, its answer is followed.
//
// "opening" appears after 400 ms in a polite live region. On the arrival
// load the server still rejected (data-recover), recovery shows at once
// and Clerk is not waited for again.
//
// This script is loaded before Clerk's (both defer), so its timers run even
// while Clerk's script is slow, blocked or failing.
(function () {
  "use strict";
  var root = document.querySelector("[data-resolving]");
  if (!root) return;
  var live = root.querySelector("[data-resolving-live]");
  var finalURL = root.getAttribute("data-final") || "/study";
  var secure = location.protocol === "https:" ? "; secure" : "";
  var still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var OPENING_AFTER = 400, RECOVER_AFTER = 4000;
  var settled = false, recovering = false, openingTimer = 0, recoverTimer = 0;

  function cookie(name, value, maxAge, domain) {
    document.cookie = name + "=" + value + "; path=/; max-age=" + maxAge + "; samesite=lax" + secure + (domain ? "; domain=" + domain : "");
  }

  function show(templateName) {
    var t = root.querySelector("template[" + templateName + "]");
    if (!t || !live) return;
    var next = t.content.firstElementChild.cloneNode(true);
    var prev = live.firstElementChild;
    if (prev && !still) {
      // Cross-fade in place: the old word fades out under the new line.
      prev.classList.add("is-leaving");
      prev.setAttribute("aria-hidden", "true");
      setTimeout(function () { if (prev.parentNode) prev.remove(); }, 200);
    } else if (prev) {
      prev.remove();
    }
    live.appendChild(next);
    return next;
  }

  function opening() {
    if (settled || recovering) return;
    show("data-resolving-opening");
  }

  function recovery() {
    if (recovering) return;
    recovering = true;
    clearTimeout(openingTimer);
    var box = show("data-resolving-recovery");
    if (!box) return;
    var retry = box.querySelector("[data-resolving-retry]");
    var signin = box.querySelector("[data-resolving-signin]");
    if (retry) retry.addEventListener("click", function () { location.replace(location.href); });
    if (signin) signin.addEventListener("click", function (e) {
      e.preventDefault();
      // This one visit to /signin shows the sign-in screen, even with a
      // stale marker; the server clears the cookie when it reads it.
      cookie("scry_signin_direct", "1", 60);
      location.replace(signin.getAttribute("href"));
    });
  }

  function signedIn() {
    if (settled) return;
    settled = true;
    cookie("scry_arrival", "1", 30);
    location.replace(finalURL);
  }

  function signedOut() {
    if (settled) return;
    // Reload once only: if the marker somehow survives, show recovery
    // instead of looping.
    var key = "scry-resolve-out", now = Date.now(), last = null;
    try { last = JSON.parse(sessionStorage.getItem(key) || "null"); } catch (err) { last = null; }
    if (last && last.url === location.href && now - last.at < 15000) {
      recovery();
      return;
    }
    try { sessionStorage.setItem(key, JSON.stringify({ url: location.href, at: now })); } catch (err) { /* private mode */ }
    settled = true;
    // Clerk may hold the marker on this host or on a parent domain:
    // overwrite every one of them.
    cookie("__client_uat", "0", 31536000);
    var parts = location.hostname.split(".");
    for (var i = 0; i < parts.length - 1; i++) {
      cookie("__client_uat", "0", 31536000, "." + parts.slice(i).join("."));
    }
    location.replace(location.href);
  }

  function verified(clerk) {
    var user = clerk.user, session = clerk.session;
    if (!user || !session || session.status !== "active") return false;
    var email = user.primaryEmailAddress;
    return !email || !email.verification || email.verification.status === "verified";
  }

  var asked = false;
  function ask() {
    var clerk = window.Clerk;
    if (asked || !clerk || typeof clerk.load !== "function") return;
    asked = true;
    Promise.resolve().then(function () { return clerk.load(); }).then(function () {
      if (clerk.user && !verified(clerk)) {
        // Signed in to Clerk but not finished (email not verified): the
        // sign-in screen is where that is completed.
        settled = true;
        cookie("scry_signin_direct", "1", 60);
        location.replace("/signin?next=" + encodeURIComponent(finalURL));
        return;
      }
      if (verified(clerk)) signedIn();
      else signedOut();
    }, function () { /* Clerk failed: recovery at 4 s says so */ });
  }

  if (root.hasAttribute("data-recover")) {
    recovery();
    return;
  }
  openingTimer = setTimeout(opening, OPENING_AFTER);
  recoverTimer = setTimeout(recovery, RECOVER_AFTER);
  var script = document.querySelector("script[data-clerk-publishable-key]");
  if (script) script.addEventListener("load", ask);
  // In case Clerk was already there, or its load event is missed.
  var polls = 0;
  (function poll() {
    if (asked) return;
    if (window.Clerk) { ask(); return; }
    if (++polls < 600) setTimeout(poll, 50);
  })();
  window.addEventListener("pagehide", function () { clearTimeout(openingTimer); clearTimeout(recoverTimer); });
})();

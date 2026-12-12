// token reads one of Scry's color tokens as the browser resolved it for
// the current mode (light or dark), as a plain rgb()/rgba() string Clerk can
// parse; outside a browser it falls back to the light token.
function token(name, fallback) {
 try {
 var probe = document.createElement("span");
 probe.style.color = "var(--" + name + ")";
 document.body.appendChild(probe);
 var value = getComputedStyle(probe).color;
 probe.remove();
 return value || fallback;
 } catch (err) { return fallback; }
}

// appearance makes the embedded Clerk panel one of Scry's surfaces in both
// modes (DESIGN.md, Sign-up and trial): page/raised surface, a 1 px line
// border, paper card, ink action, IBM Plex Sans, 16 px inputs, and no shadows
// or gradients, so dark mode never flashes a bright white card. On Sign in
// only, Clerk's own title and subtitle are hidden: Scry's one "Sign in"
// heading (#auth-heading) already names the page. Sign up keeps them.
function appearance(signin) {
 var page = token("page", "#ECE7DB"), raised = token("raised", "#F3EFE5"), ink = token("ink", "#1B1A16"),
 muted = token("ink-muted", "#5E5A4F"), line = token("line", "rgba(27, 26, 22, 0.15)"),
 onAccent = token("on-accent", "#F3EFE5"), sunken = token("sunken", "#E4DECF");
 var flat = {boxShadow: "none", backgroundImage: "none"};
 function with_(o) { var r = {}; for (var k in flat) r[k] = flat[k]; for (var j in o) r[j] = o[j]; return r; }
 var look = {
 variables: {fontFamily: "IBM Plex Sans, ui-sans-serif, system-ui, sans-serif", fontFamilyButtons: "IBM Plex Sans, ui-sans-serif, system-ui, sans-serif",
 fontSize: "16px", borderRadius: "4px", colorPrimary: ink, colorTextOnPrimaryBackground: onAccent,
 colorBackground: raised, colorText: ink, colorTextSecondary: muted, colorInputBackground: page,
 colorInputText: ink, colorNeutral: ink, colorShimmer: "transparent"},
 elements: {
 rootBox: {width: "100%"},
 cardBox: with_({width: "100%", maxWidth: "none", border: "1px solid " + line, borderRadius: "0", background: raised}),
 card: with_({borderRadius: "0", background: raised, border: "0"}),
 footer: with_({background: page, borderTop: "1px solid " + line, borderRadius: "0"}),
 formFieldInput: with_({fontSize: "16px", borderRadius: "4px", border: "1px solid " + line, background: page, color: ink}),
 formButtonPrimary: with_({borderRadius: "999px", background: ink, color: onAccent}),
 socialButtonsBlockButton: with_({borderRadius: "4px", border: "1px solid " + line}),
 otpCodeFieldInput: with_({fontSize: "16px", border: "1px solid " + line}),
 badge: with_({borderRadius: "4px"}),
 dividerLine: {background: line},
 identityPreview: with_({background: sunken, borderRadius: "4px"})
 }
 };
 if (signin) {
 look.variables.colorBackground = page;
 look.elements.cardBox.background = page;
 look.elements.card.background = page;
 look.elements.formFieldInput.background = raised;
 look.elements.formFieldInput.minHeight = "48px";
 look.elements.formFieldInput.borderRadius = "10px";
 look.variables.colorPrimary = token("accent", "#143FCC");
 Object.assign(look.elements.formButtonPrimary, {
   minHeight: "48px", borderRadius: "10px", background: look.variables.colorPrimary,
   transition: "transform 150ms cubic-bezier(.23,1,.32,1)"
 });
 look.elements.buttonArrowIcon = {display: "none"};
 look.elements.socialButtonsBlockButton.borderRadius = "999px";
 // Clerk normally overlaps a bordered cardBox by 1px. Our paper has
 // neither border nor inset, so that overlap clips inputs and buttons.
 Object.assign(look.elements.cardBox, {border: "0", overflow: "visible", minWidth: "0"});
 Object.assign(look.elements.card, {margin: "0", padding: "0", minWidth: "0"});
 look.elements.headerTitle = {display: "none"};
 look.elements.headerSubtitle = {display: "none"};
 look.elements.footer.borderTop = "0";
 }
 return look;
}

window.addEventListener("load", async function () {
 // The resolving screen ([S140-2]) asks Clerk itself (static/resolve.js).
 if (typeof document.querySelectorAll === "function" && document.querySelectorAll("[data-resolving]").length) return;
 // Clerk owns the hash-routed steps; update only Scry's surrounding copy.
 var target = document.getElementById("clerk-auth");
 var verifying = false;
 var pending = "", recovery;
 var heading = document.getElementById("auth-heading");
 function progress(message) {
   clearTimeout(recovery);
   pending = message;
   if (message) {
     target.dataset.pending = "true";
     recovery = setTimeout(function () { progress(""); }, 15000);
   } else {
     delete target.dataset.pending;
   }
   authCopy();
 }
 function authCopy() {
 if (!target) return;
 var signup = target.dataset.signup === "true";
 var title = signup ? "Sign up" : "Sign in";
 // Sign in has no lede (#auth-lede is absent there); Sign up keeps one.
 var lede = signup ? "Create your account with email and password. Verify your email before continuing to study or billing." : "";
 var step = (location.hash || "").split("?")[0].replace(/\/$/, "");
 if (verifying || step === "#/verify-email-address") {
 title = "Verify your email";
 if (signup) lede = "Verify your email before continuing to study or billing.";
 } else if (!signup && (step === "#/forgot-password" || step === "#/reset-password")) {
 title = "Reset your password";
 }
 if (pending) title = pending;
 var ledeEl = document.getElementById("auth-lede");
 if (heading) heading.textContent = title;
 if (ledeEl && lede) ledeEl.textContent = lede;
 document.title = title + " · scry";
 }
 authCopy();
 // Keep status outside the provider's tree. It survives the gap
 // between the last form unmounting and the destination painting.
 if (target && target.dataset.signup !== "true") {
   heading.setAttribute("aria-live", "polite");
   target.addEventListener("submit", function (event) {
     if (verifying || /forgot-password|reset-password/.test(location.hash)) return;
     var password = event.target.querySelector('input[autocomplete="current-password"],input[type="password"]');
     progress(password && password.getClientRects().length ? "Signing in…" : "Checking…");
   }, true);
   target.addEventListener("input", function () { if (pending) progress(""); });
   new MutationObserver(function () {
     if (!pending) return;
     var error = target.querySelector('[aria-invalid="true"],.cl-formFieldErrorText,.cl-alertText,[role="alert"]:not(:empty)');
     if (error && error.getClientRects().length) progress("");
   }).observe(target, {subtree: true, childList: true, attributes: true, attributeFilter: ["aria-invalid"]});
   window.addEventListener("pageshow", function (event) { if (event.persisted) progress(""); });
 }
 window.addEventListener("hashchange", function () { if (target) progress(""); });
 if (!window.Clerk) return;
 await window.Clerk.load();
 if (target) {
 // [S140-2] The return target is the one the server validated (safeNext)
 // and wrote into data-next: Study after sign-up, next after sign-in.
 var returnTo = target.dataset.next || "/study";
 if (window.Clerk.user) {
 var email = window.Clerk.user.primaryEmailAddress;
 if (email && email.verification.status === "verified" && window.Clerk.session && window.Clerk.session.status === "active") {
 if (target.dataset.signup !== "true") progress("Signing in…");
 location.replace(returnTo); return;
 }
 verifying = true; authCopy();
 target.textContent = "Verify your email before continuing. After verification, reload this page.";
 var profile = document.createElement("div"); target.appendChild(profile);
 window.Clerk.mountUserProfile(profile);
 return;
 }
 var options = {signInUrl:"/signin", signUpUrl:"/signup", forceRedirectUrl:returnTo, appearance:appearance(target.dataset.signup !== "true")};
 if (target.dataset.signup === "true") window.Clerk.mountSignUp(target,options);
 else {
   window.Clerk.addListener(function (state) {
     if (state.session && state.session.status === "active") progress("Signing in…");
   });
   window.Clerk.mountSignIn(target,options);
 }
 }
 var form=document.querySelector('form[action="/signout"]');
 if(form) form.addEventListener("submit",function(e){e.preventDefault();window.Clerk.signOut({redirectUrl:"/"});});
});

// A learner who reads a question for two minutes must not be bounced to
// sign-in by their own click. Clerk's __session token lives about 60 s and
// is refreshed by a background poller that browsers throttle in idle tabs,
// so a form posted after a pause can carry an expired token. Before any
// same-origin POST leaves the page, the token's own expiry is read from the
// cookie; with under 15 s left, the submit is held, Clerk is asked for a
// fresh token (which rewrites __session) and the same submit, with the same
// button and typed text, is sent again. Clerk not loaded, signed out, or no
// answer within 5 s: the submit goes as it is, and the server's sign-in
// return lands on the action's page, never the action (landing.go).
function sessionLeft(cookie, now) {
 var m = /(?:^|;\s*)__session=([^;]+)/.exec(cookie || "");
 if (!m) return -1;
 try {
 var part = m[1].split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
 var claims = JSON.parse(atob(part + "===".slice((part.length + 3) % 4)));
 return claims.exp * 1000 - now;
 } catch (err) { return -1; }
}

function freshSession() {
 var clerk = window.Clerk, session = clerk && clerk.session;
 if (!session || typeof session.getToken !== "function" || sessionLeft(document.cookie, Date.now()) > 15000) return Promise.resolve(false);
 return new Promise(function (resolve) {
 var timer = setTimeout(function () { resolve(false); }, 5000);
 session.getToken({skipCache: true}).then(function () { clearTimeout(timer); resolve(true); }, function () { clearTimeout(timer); resolve(false); });
 });
}
window.scryFreshSession = freshSession;

if (typeof document.addEventListener === "function") {
 var refreshed = typeof WeakSet === "function" ? new WeakSet() : null;
 document.addEventListener("submit", function (e) {
 var form = e.target;
 if (!refreshed || !form || (form.method || "").toLowerCase() !== "post") return;
 if (refreshed.has(form)) { refreshed.delete(form); return; }
 var clerk = window.Clerk;
 if (!clerk || !clerk.session || sessionLeft(document.cookie, Date.now()) > 15000) return;
 try { if (new URL(form.action, location.href).origin !== location.origin) return; } catch (err) { return; }
 e.preventDefault();
 e.stopImmediatePropagation();
 var submitter = e.submitter && e.submitter.form === form ? e.submitter : null;
 form.setAttribute("aria-busy", "true");
 freshSession().then(function () {
 form.removeAttribute("aria-busy");
 refreshed.add(form);
 if (submitter) form.requestSubmit(submitter); else form.requestSubmit();
 });
 }, true);
}

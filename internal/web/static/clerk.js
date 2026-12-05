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
// border, square card, 4 px controls, Geist, 16 px inputs, and no shadows
// or gradients, so dark mode never flashes a bright white card. On Sign in
// only, Clerk's own title and subtitle are hidden: Scry's one "Sign in"
// heading (#auth-heading) already names the page. Sign up keeps them.
function appearance(signin) {
 var page = token("page", "#FFFFFF"), raised = token("raised", "#FFFFFF"), ink = token("ink", "#0B1015"),
 muted = token("ink-muted", "rgba(11, 16, 21, 0.6)"), line = token("line", "rgba(11, 16, 21, 0.12)"),
 accent = token("accent", "#0562EF"), onAccent = token("on-accent", "#FFFFFF"), sunken = token("sunken", "#F4F4F6");
 var flat = {boxShadow: "none", backgroundImage: "none"};
 function with_(o) { var r = {}; for (var k in flat) r[k] = flat[k]; for (var j in o) r[j] = o[j]; return r; }
 var look = {
 variables: {fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif", fontFamilyButtons: "Geist, ui-sans-serif, system-ui, sans-serif",
 fontSize: "16px", borderRadius: "4px", colorPrimary: accent, colorTextOnPrimaryBackground: onAccent,
 colorBackground: raised, colorText: ink, colorTextSecondary: muted, colorInputBackground: page,
 colorInputText: ink, colorNeutral: ink, colorShimmer: "transparent"},
 elements: {
 rootBox: {width: "100%"},
 cardBox: with_({width: "100%", maxWidth: "none", border: "1px solid " + line, borderRadius: "0", background: raised}),
 card: with_({borderRadius: "0", background: raised, border: "0"}),
 footer: with_({background: page, borderTop: "1px solid " + line, borderRadius: "0"}),
 formFieldInput: with_({fontSize: "16px", borderRadius: "4px", border: "1px solid " + line, background: page, color: ink}),
 formButtonPrimary: with_({borderRadius: "4px", background: accent, color: onAccent}),
 socialButtonsBlockButton: with_({borderRadius: "4px", border: "1px solid " + line}),
 otpCodeFieldInput: with_({fontSize: "16px", border: "1px solid " + line}),
 badge: with_({borderRadius: "4px"}),
 dividerLine: {background: line},
 identityPreview: with_({background: sunken, borderRadius: "4px"})
 }
 };
 if (signin) { look.elements.headerTitle = {display: "none"}; look.elements.headerSubtitle = {display: "none"}; }
 return look;
}

window.addEventListener("load", async function () {
 // The resolving screen ([S140-2]) asks Clerk itself (static/resolve.js).
 if (typeof document.querySelectorAll === "function" && document.querySelectorAll("[data-resolving]").length) return;
 // Clerk owns the hash-routed steps; update only Scry's surrounding copy.
 var target = document.getElementById("clerk-auth");
 var verifying = false;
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
 var heading = document.getElementById("auth-heading"), ledeEl = document.getElementById("auth-lede");
 if (heading) heading.textContent = title;
 if (ledeEl && lede) ledeEl.textContent = lede;
 document.title = title + " · scry";
 }
 authCopy();
 window.addEventListener("hashchange", authCopy);
 if (!window.Clerk) return;
 // Clerk.load() rejects when Clerk cannot start in this browser: with site
 // storage blocked, its own localStorage read throws a SecurityError
 // DOMException. Awaited bare in this listener, that rejection had no
 // handler and reached Sentry as an anonymous "client unhandled_rejection
 // route=/ code=..." on every page that loads Clerk (the class of Sentry
 // scry #7873228416). A Clerk failure is
 // reported by fixed integration code instead, as stripe.js reports
 // Stripe's, and nothing that needs a loaded Clerk runs without one.
 var failure = "clerk_load_failed";
 try {
 await window.Clerk.load();
 failure = "clerk_mount_failed";
 start();
 } catch (err) {
 if (window.scryReport) window.scryReport("integration_error", failure);
 }
 function start() {
 if (target) {
 // [S140-2] The return target is the one the server validated (safeNext)
 // and wrote into data-next: Study after sign-up, next after sign-in.
 var returnTo = target.dataset.next || "/study";
 if (window.Clerk.user) {
 var email = window.Clerk.user.primaryEmailAddress;
 if (email && email.verification.status === "verified" && window.Clerk.session && window.Clerk.session.status === "active") {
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
 else window.Clerk.mountSignIn(target,options);
 }
 var form=document.querySelector('form[action="/signout"]');
 if(form) form.addEventListener("submit",function(e){e.preventDefault();window.Clerk.signOut({redirectUrl:"/"});});
 }
});

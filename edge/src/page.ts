import landing from "./landing.html";
import brand from "./brand.html";

export function page(
  path: string,
  preview: boolean,
  ai: boolean,
  mail: boolean,
  invalidLink = false,
) {
  const home = path === "/",
    sign = ["/signin", "/signup"].includes(path),
    legal = path === "/privacy" ? "Privacy" : path === "/terms" ? "Terms" : "",
    app = !home && !sign && !legal;
  const policy = `<article class="flow"><h1>${legal}</h1>
   ${
     legal === "Privacy"
       ? `<p>Scry stores your email, passkey public keys, study material, answers, progress and plan on Cloudflare. A saved backup is a separate private copy. You can download or delete it in Settings.</p>
   <h2>When you study</h2><p>Word-for-word checks stay in Scry. For AI checks we send the question, reference and your answer, including any attached file, to OpenRouter and its model provider. Drafting sends your topic or notes. Scry does not save the raw attachment.</p>
   <p>Cookies keep you signed in and protect the test inbox. This browser also stores your appearance preference. Use fictional information only. Preview records may be cleared when testing ends.</p>`
       : `<p>This is a test version of Scry, for practising with fictional material. Use only material you have permission to share. Do not enter real payment details, personal information or confidential notes.</p>
   <h2>Practice and payment</h2><p>AI drafts and feedback can be wrong. Check important facts before relying on them. Test subscriptions do not charge you or change a real account.</p>
   <p>Keep your links, passkeys and API keys private. Do not access other libraries or interfere with the service. Preview access and data may end without notice. Download any work you want to keep.</p>`
   }
   <a href="/">Back to Scry</a></article>`;
  const title =
    legal ||
    (home
      ? "Remember everything"
      : sign
        ? "Sign in"
        : path === "/study"
          ? "Study"
          : path === "/settings"
            ? "Settings"
            : path === "/progress"
              ? "Progress"
              : path === "/billing"
                ? "Billing"
                : "Topics");
  const signIn = `<section class="column signin-card">
   <span class="phase-plate" data-phase-name="Mastering" aria-hidden="true"></span>
   <h1 class="display">${path === "/signup" ? "Start studying" : "Sign in"}</h1>
   ${invalidLink ? `<p role="alert">This sign-in link has expired or was already used. Request a new link or use your saved passkey.</p>` : ""}
   ${mail && !preview ? `<form id="email" class="form"><label>Email<input class="input" type="email" name="email" required autocomplete="email"></label><button class="btn btn-accent">Email me a sign-in link</button></form>` : ""}
   ${
     preview
       ? `<div id="mailbox"><p>Use a test inbox in this browser. No real email or payment is needed.</p>
<label>Library<select class="input" id="source"><option value="new">New library</option><option value="active">Imported library · active plan</option><option value="ended">Imported library · plan ended</option></select></label>
<button id="send" class="btn btn-accent">Email a sign-in link</button></div>
<button id="sample" class="btn">Start with an empty library</button>`
       : ""
   }
   <button id="pass" class="btn">Sign in with a passkey</button>
 </section>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · scry</title><link rel="icon" href="/static/favicon.svg">
 <script src="/theme.js"></script><link rel="stylesheet" href="/static/app.css"><link rel="stylesheet" href="/edge.css">
 ${home ? '<script defer src="/static/field.js"></script>' : ""}<script type="module" src="/screen.js"></script></head>
 <body data-ai="${ai}"><a class="skip" href="#main">Skip to content</a>
 <header class="top frame ${app ? "top-app" : ""}">${brand}
 <nav class="tabs">${app ? `<a href="/study" ${path === "/study" ? 'aria-current="page"' : ""}>Study</a><a href="/library" ${["/library", "/topics", "/create", "/starter-sets", "/removed"].includes(path) || path.startsWith("/library/") ? 'aria-current="page"' : ""}>Topics</a>` : path !== "/signin" ? '<a href="/signin">Sign in</a>' : ""}</nav>
 <button id="theme" class="theme-button" aria-label="Appearance"></button>
 ${app ? `<a href="/settings" aria-label="Settings" class="theme-button"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 7 0 0116 0"/></svg></a>` : ""}</header>
 <main id="main" class="frame" tabindex="-1">${legal ? policy : home ? landing : sign ? signIn : '<section id="view" class="flow" aria-live="polite">Opening…</section>'}
 <p id="notice" role="alert"></p></main>
 <footer class="foot frame foot-public"><span class="mb-credit">By <a href="https://mistystep.io/">Misty Step</a></span><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/LICENSE">MIT license</a></footer></body></html>`;
}

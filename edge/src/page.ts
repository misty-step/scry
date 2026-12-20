import landing from "./landing.html";
import brand from "./brand.html";

export function page(
  path: string,
  preview: boolean,
  ai: boolean,
  mail: boolean,
) {
  const home = path === "/",
    sign = ["/signin", "/signup"].includes(path),
    app = !home && !sign;
  const title = home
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
              : "Topics";
  const signIn = `<section class="column signin-card">
   <span class="phase-plate" data-phase-name="Mastering" aria-hidden="true"></span>
   <h1 class="display">${path === "/signup" ? "Start studying" : "Sign in"}</h1>
   ${mail ? `<form id="email" class="form"><label>Email<input class="input" type="email" name="email" required autocomplete="email"></label><button class="btn btn-accent">Email me a sign-in link</button></form>` : ""}
   ${preview ? `<p>This preview uses a new private library. No emails or payments are sent. Save a passkey in Settings to return.</p><button id="sample" class="btn btn-accent">Open a sample library</button>` : ""}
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
 <main id="main" class="frame" tabindex="-1">${home ? landing : sign ? signIn : '<section id="view" class="flow" aria-live="polite">Opening…</section>'}
 <p id="notice" role="alert"></p></main>
 <footer class="foot frame foot-public"><span class="mb-credit">By <a href="https://mistystep.io/">Misty Step</a></span></footer></body></html>`;
}

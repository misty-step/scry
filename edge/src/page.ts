import landing from "./landing.html";
import brand from "./brand.html";
import { sample } from "./sample.ts";
import { VERSION } from "./version.ts";

const contact = `<a href="mailto:hello@mistystep.io">hello@mistystep.io</a>`;
const privacy = `<p>Scry is a study app made by Misty Step. This page explains what we keep, why, and how to have it deleted. Questions go to ${contact}.</p>
   <h2>What we keep</h2><ul><li>Your email address, so you can sign in and we can reach you about your account.</li><li>The public half of any passkey you save. Your fingerprint, face or device PIN never leaves your device.</li><li>Your topics, cards, answers, review history and settings.</li><li>Your plan: its status, renewal date, usage allowance and receipts.</li></ul>
   <p>Scry runs on Cloudflare, which stores this data for us. A backup you save in Settings is a separate private copy that you can download or delete at any time.</p>
   <h2>Signing in</h2><p>Sign-in uses Better Auth with an emailed link or a passkey. We send sign-in emails through Cloudflare Email Sending. One cookie keeps you signed in; your browser also remembers your light or dark appearance choice.</p>
   <h2>Readwise</h2><p>If you connect Readwise, Scry stores your access token encrypted and sends it only to Readwise. Sync imports highlights, selected Reader articles, notes and source details into your private library. Disconnect deletes the stored token, not your cards or reviews.</p>
   <h2>Payments</h2><p>Stripe handles subscriptions and payments. Your card details go straight to Stripe and never reach Scry. We keep only Stripe’s customer and subscription references, your plan status and your receipts.</p>
   <h2>When you study</h2><p>Word-for-word checks stay inside Scry. For AI checks we send the question, the expected answer and your answer, including any file you attach, to OpenRouter and the model provider it uses. Drafting cards sends them your topic or notes. Scry doesn’t keep attached files after checking them.</p>
   <p>If you keep missing a card, you can ask Scry to explain it through other cards you already have. The button for that is called “Explain with cards I know”. Only when you press it do we send that card, and up to 40 others from your library, to the same providers. If you press “Explain what I missed” after an answer, we send them the card, your answer and any reply you write.</p>
   <h2>The card on the home page</h2><p>If you answer the sample card without an account, we send your answer to OpenRouter and the model provider it uses to check it. Scry doesn’t save the answer. To limit how often the card is used, we count the day’s answers under a scrambled code made from your IP address and delete those counts once the next day’s begin.</p>
   <h2>No advertising or tracking</h2><p>Scry has no ads, no advertising trackers, no analytics cookies and no third-party scripts. We don’t sell or rent your information, and we don’t use it to advertise to you.</p>
   <h2>Usage counts and error reports</h2><p>To see whether Scry is working and being used, Scry’s own server tells PostHog when a page opens and when you start studying, review a card, sync Readwise or create an account. Each count carries the page, the time and a scrambled code instead of who you are; the code for a visitor who isn’t signed in changes every day. Your email, IP address, answers and cards are never included, and PostHog keeps no profile or location for you. If something breaks, the server sends Sentry a short error report naming only the page, the kind of error and where in Scry’s code it happened, never the error’s text.</p>
   <h2>Deleting your data</h2><p>Email ${contact} from your account’s address and we will delete your account, library, backups and plan details within 30 days. Stripe keeps payment records it is legally required to keep. Cards you remove yourself can be restored for 30 days, then they are gone.</p>
   <h2>Changes</h2><p>If this policy changes, we will update this page and its date. For a significant change we will tell you by email first.</p>`;
const terms = `<p>These terms are an agreement between you and Misty Step, which makes Scry. By using Scry you agree to them. Questions go to ${contact}.</p>
   <h2>Your account</h2><p>You sign in with an emailed link or a passkey. Keep your sign-in links, passkeys and API keys private; you are responsible for what happens with them. Tell us straight away if you think someone else has access.</p>
   <h2>Your material</h2><p>What you put into Scry stays yours. You give us permission to store and process it only to run Scry for you. Add only material you have the right to use.</p>
   <h2>AI feedback</h2><p>AI checks and drafted cards can be wrong. Check important facts before you rely on them.</p>
   <h2>Plans and payment</h2><p>New accounts start with a free 7-day trial with no card needed. The monthly plan costs $5 a month, billed by Stripe, and includes a monthly allowance for AI checks and drafting. It renews each month until you cancel. Cancel any time in Billing; you keep access until the end of the period you paid for. We don’t give refunds for partial months unless the law requires it. If we change the price, we will tell you at least 30 days before it applies to you.</p>
   <h2>Fair use</h2><p>Don’t try to reach other people’s libraries, overload or disrupt the service, or use Scry to break the law. We may suspend an account that does.</p>
   <h2>Ending</h2><p>You can stop using Scry at any time and ask us to delete your data, as described in the privacy policy. If we ever shut Scry down, we will give you at least 30 days to download your library.</p>
   <h2>Our responsibility</h2><p>We work hard to keep Scry available and your data safe, but we provide it as it is, without guarantees. To the extent the law allows, our total liability to you is limited to what you paid us in the previous 12 months.</p>
   <h2>Governing law</h2><p>These terms are governed by the laws of the State of Tennessee, USA. If we change them, we will update this page and its date, and tell you by email about significant changes.</p>`;

const themeIcons = `<svg class="icon icon-system-theme" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M12 3v18M9 4v16M6 6v12"/></svg><svg class="icon icon-light-theme" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg><svg class="icon icon-dark-theme" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20.9 13.3A9 9 0 0 1 10.7 3.1a9 9 0 1 0 10.2 10.2Z"/></svg>`;
const footerPrint = (
  app: boolean,
  outbox: string,
) => `<footer class="foot frame foot-public">
  ${app ? '<nav class="shortcuts-row" aria-label="Library"><a href="/starter-sets">Starter sets</a><a href="/create">Create</a><a href="/queue">Queue</a><a href="/settings">Settings</a><button id="leave">Sign out</button></nav>' : ""}
  <div class="colophon">
    <div class="imprint">
      <a class="return" href="#top" aria-label="Scry, back to top">Scry</a>
      <div class="imprint-meta">
        <span class="mb-credit">By <a href="https://mistystep.io/">Misty Step</a></span>
        <nav class="legal-links" aria-label="Legal">
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms of Service</a>
          <a href="mailto:hello@mistystep.io">Contact</a>
          <a href="/LICENSE">MIT license</a>${outbox}
        </nav>
        <span class="release">v${VERSION}</span>
      </div>
    </div>
    <div class="questions">
      <details name="about"><summary>What can I learn?</summary>
        <p>Start with a question, paste your notes, or pick a starter set. Scry can help you explain a concept in your own words or learn a passage word for word.</p>
      </details>
      <details name="about"><summary>What happens after 7 days?</summary>
        <p>Keep studying for $5 per month. If you haven’t added a card, your trial ends without a charge.</p>
      </details>
    </div>
  </div>
  <figure class="plate ending" aria-hidden="true">
    <img src="/landing/delphi.jpg" alt="" decoding="async" loading="lazy">
    <canvas data-plate="delphi" aria-hidden="true"></canvas>
    <svg class="meridian" viewBox="0 0 120 120" fill="none" stroke="currentColor">
      <circle cx="60" cy="60" r="44" stroke-dasharray="1 4"/>
      <circle cx="60" cy="60" r="35"/>
      <circle cx="60" cy="60" r="29" stroke-dasharray="0.8 2"/>
      <path d="M60 4v27m0 58v27M4 60h27m58 0h27"/>
      <path fill="currentColor" d="M60 37Q61 59 83 60Q61 61 60 83Q59 61 37 60Q59 59 60 37"/>
      <circle cx="60" cy="16" r="4" fill="currentColor"/>
    </svg>
  </figure>
</footer>`;

// One card a visitor can really answer. Both faces share a grid cell, so
// turning it over never moves the page.
const recallCard = (
  spent: boolean,
) => `<section class="recall" aria-label="Try a card">
    <div class="recall-sheet">
      <form class="recall-face" id="recall"${spent ? " data-spent" : ""}>
        <p class="recall-top"><span>Try a card</span></p>
        <h2><label for="recall-answer">${sample.question}</label></h2>
        <textarea class="input" id="recall-answer" name="answer" rows="2" maxlength="300" required autocomplete="off" enterkeyhint="done" placeholder="Answer in your own words"${spent ? " readonly" : ""}></textarea>
        <div class="recall-foot"><p id="recall-status" role="status"></p><p class="recall-note">No account needed. An AI provider checks your answer.</p><button class="btn">Check</button><p class="recall-spent" id="recall-spent">That’s all the sample answers for today.</p><a class="btn recall-spent" href="/signup" aria-describedby="recall-spent">Start a free trial</a></div>
      </form>
      <div class="recall-face recall-back" id="recall-back" tabindex="-1" role="group" aria-label="Your result" hidden></div>
    </div>
  </section>`;

const cover = (ai: boolean) => `<div class="shelf-head">
    <figure class="plate shelf-art" aria-hidden="true"><img src="/landing/owl.jpg" alt=""><canvas data-plate="owl"></canvas></figure>
    <h1 class="display">Choose a starter set</h1>
    <div><a href="/create">Create your own</a> <a href="/settings#readwise">Import cards</a></div>
  </div>
  <div class="catalog">
    <div class="shelf-tools">
      <span class="meta" role="status" id="found">Loading sets…</span>
      <label class="shelf-search"><svg class="icon" aria-hidden="true" width="20" height="20"><use href="/sets.svg#search"></use></svg><input type="search" aria-label="Find a starter set" placeholder="Search sets" maxlength="120" disabled></label>
    </div>
    ${!ai ? '<p class="availability">For word-for-word practice, try Ozymandias. Checking by meaning is unavailable right now.</p>' : ""}
    <div class="shelf" aria-hidden="true">${'<div class="tile"><i class="mb-skeleton"></i><i class="mb-skeleton"></i><i class="mb-skeleton"></i></div>'.repeat(8)}</div>
  </div>`;
// Real headings and the page's own measure, so nothing jumps when the data
// lands. Only what has to be fetched is a placeholder.
function loading(path: string, empty: boolean, ai: boolean) {
  const bones = (n: number) => '<i class="mb-skeleton"></i>'.repeat(n);
  const shell = (name: string, title: string, body: string) =>
    `<div class="waiting waiting-${name}" role="status"><span class="sr">Loading…</span>${title ? `<div class="line"><h1>${title}</h1></div>` : ""}${body}</div>`;
  const rows = (n: number) =>
    `<div class="waiting-row">${bones(2)}</div>`.repeat(n);
  const body =
    path === "/starter-sets" || empty
      ? cover(ai)
      : path === "/study"
        ? shell("study", "", bones(6))
        : ["/library", "/topics"].includes(path)
          ? shell(
              "topics",
              "Topics",
              `<div class="moons">${["Queued", "Learning", "Mastering"].map((p) => `<div><span class="phase-plate" aria-hidden="true" data-phase-name="${p}"></span><span>${p}</span></div>`).join("")}</div>${bones(1)}${rows(5)}`,
            )
          : path === "/settings"
            ? shell("settings", "Settings", rows(4))
            : path === "/queue"
              ? shell("rows", "Sort the queue", rows(5))
              : shell("rows", "", bones(1) + rows(3));
  return `<section id="view" class="flow" aria-live="polite">${body}</section>`;
}

// Addresses nobody has, and a learner's own pages while signed out.
export const notFound = (known: boolean, signedIn: boolean) =>
  `<h1 class="display">Page not found</h1>
   <p>${known ? "This page belongs to a private library. If it’s yours, sign in to open it." : "Nothing lives at this address. It may have been mistyped, or the page may have moved."}</p>
   <div class="line"><a class="btn btn-accent" href="${signedIn ? "/study" : "/"}">${signedIn ? "Back to Study" : "Go to the Scry home page"}</a>${known ? '<a class="btn" href="/signin">Sign in</a>' : ""}</div>`;

export function page(
  path: string,
  preview: boolean,
  ai: boolean,
  mail: boolean,
  invalidLink = false,
  content = "",
  reader?: { theme: string; empty: number; newcomer: number } | null,
  spent = false,
) {
  const home = path === "/",
    sign = ["/signin", "/signup"].includes(path),
    legal =
      {
        "/privacy": "Privacy",
        "/terms": "Terms of Service",
        "/LICENSE": "MIT License",
      }[path] ?? "",
    lost = path === "/404",
    app = !home && !sign && !legal && !(lost && !reader);
  const policy = `<article class="flow legal"><h1>${legal}</h1>
   ${path === "/LICENSE" ? content : `<p class="caption">Last updated 22 December 2026</p>${path === "/privacy" ? privacy : terms}`}
   <p><a href="/">Back to Scry</a></p></article>`;
  const title =
    legal ||
    (lost && "Page not found") ||
    (path === "/signup" && "Start your free trial") ||
    (path === "/starter-sets" && "Starter sets") ||
    (home
      ? "Remember everything"
      : sign
        ? "Sign in"
        : path === "/study"
          ? "Study"
          : path === "/settings"
            ? "Settings"
            : path === "/queue"
              ? "Queue"
              : path === "/progress"
                ? "Progress"
                : path === "/billing"
                  ? "Billing"
                  : path.startsWith("/preview/stripe/")
                    ? "Test payment"
                    : path === "/preview/telemetry"
                      ? "Preview telemetry"
                      : "Topics");
  const printed = (card: string) =>
    `<figure class="plate account-print" aria-hidden="true"><img src="/landing/atlas.jpg" alt=""><canvas data-plate="atlas"></canvas></figure><section class="column signin-card">${card}</section>`;
  const emailForm = (label: string, intro = "") =>
    `<form id="email" class="form"${preview ? " data-preview" : ""}>${intro}<label>Email<input class="input" type="email" name="email" required autocomplete="email"></label><button class="btn btn-accent">${label}</button></form>`;
  // A newcomer has no passkey yet, so only /signin offers one.
  const signIn = printed(
    path === "/signup"
      ? `<h1 class="display">Start your free trial</h1>
   <p class="offer">7 days free · no card needed</p>
   ${
     mail || preview
       ? emailForm(
           "Start my free trial",
           "<p>Enter your email to create your account. We’ll send you a link that opens it, so there’s no password to choose.</p>",
         )
       : "<p>New accounts are paused while email is unavailable. Please come back later.</p>"
   }
   <p id="notice" role="alert"></p>`
      : `<h1 class="display">Sign in</h1>
   ${invalidLink ? `<p role="alert">This sign-in link has expired or was already used. Request a new link or use your saved passkey.</p>` : ""}
   ${mail && !preview ? emailForm("Email me a sign-in link") : ""}
   ${
     preview
       ? `<div id="mailbox"><p>Use a test inbox in this browser. No real email or payment is needed. Choosing the same imported library again brings you back to it.</p>
<label>Library<select class="input" id="source"><option value="new">New library</option><option value="active">Imported library · active plan</option><option value="ended">Imported library · plan ended</option></select></label>
<button id="send" class="btn btn-accent">Email a sign-in link</button></div>
<button id="sample" class="btn">Start with an empty library</button>`
       : ""
   }
   <button id="pass" class="btn">Sign in with a passkey</button>
   <p id="notice" role="alert"></p>
   <p class="newcomer">New to Scry? <a href="/signup">Start a free trial</a></p>`,
  );
  const nav = home
    ? `<nav class="nav" aria-label="Account"><a href="/signin">Sign in</a></nav>`
    : `<nav class="tabs">${app ? `<a href="/study" ${["/study", "/queue"].includes(path) ? 'aria-current="page"' : ""}>Study</a><a href="/library" ${["/library", "/topics", "/create", "/starter-sets", "/removed"].includes(path) || path.startsWith("/library/") ? 'aria-current="page"' : ""}>Topics</a>` : path !== "/signin" ? '<a href="/signin">Sign in</a>' : ""}</nav>`;
  const outbox = preview
    ? '<a href="/preview/telemetry">Preview telemetry</a> <span>Preview: answer the sample card “demo-outage” to see a failed check.</span>'
    : "";
  const footer = footerPrint(app && !!reader, outbox);
  const preference =
    reader && (reader.theme === "light" || reader.theme === "dark")
      ? reader.theme
      : "system";
  return `<!doctype html><html lang="en"${reader ? ` data-reader-theme="${preference}"` : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark" data-light="#ECE7DB" data-dark="#0E1115"><meta name="theme-color" content="#ECE7DB" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#0E1115" media="(prefers-color-scheme: dark)"><title>${title} · Scry</title><link rel="icon" href="/static/favicon.svg">
 <script src="/theme.js"></script><link rel="stylesheet" href="/static/app.css"><link rel="stylesheet" href="/static/primitives.css"><link rel="stylesheet" href="/static/feedback.css"><link rel="stylesheet" href="/edge.css"><link rel="stylesheet" href="/landing/press.css"><script defer src="/landing/plates.js"></script>${reader ? '<link rel="modulepreload" href="/passkey.js">' : ""}
 <script type="module" src="/screen.js"></script></head>
 <body${home ? ' id="top" class="public-print" data-edition="c" data-ending="a"' : ' id="top" class="daily mb-feedback"'} data-ai="${ai}"${reader?.newcomer ? " data-newcomer" : ""}><a class="skip" href="#main">Skip to content</a>
 <header class="top frame ${app ? "top-app" : ""}">${brand}
 ${nav}
 <button id="theme" type="button" class="theme-button" aria-label="Appearance">${themeIcons}</button>
 ${app ? `<a href="/settings" aria-label="Settings" class="theme-button"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 7 0 0116 0"/></svg></a>` : ""}</header>
 <main id="main" class="frame" tabindex="-1">${legal ? policy : lost ? printed(content) : content || (home ? landing.replace("<!-- sample -->", ai ? recallCard(spent) : "") : sign ? signIn : loading(path, !!reader?.empty, ai))}
 ${sign ? "" : '<p id="notice" role="alert"></p>'}</main>
 ${footer}${path === "/study" && !reader?.empty ? `<template id="cover">${cover(ai)}</template>` : ""}</body></html>`;
}

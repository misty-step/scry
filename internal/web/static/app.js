// Scry's progressive enhancement. Every page works without this file;
// with it, the keyboard does more and the study session never reloads.

// Register the public offline shell even on browsers without Web Push.
if ("serviceWorker" in navigator) {
  window.scryWorker = navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(function () { return null; });
}

// Client telemetry: a blocked resource, a script error or an unhandled
// rejection is reported to /api/client-error so it reaches the operator
// instead of failing silently. Reports carry fixed codes and error class
// names, never message text, query strings, fragments or page content; they
// are de-duplicated and capped per page load. The server maps every field
// onto its own closed allowlists again before logging.
(function () {
  "use strict";
  var endpoint = "/api/client-error", max = 5, sent = 0, seen = {};
  var keywords = { "inline": 1, "eval": 1, "wasm-eval": 1, "self": 1, "trusted-types-policy": 1, "trusted-types-sink": 1 };

  // clean keeps scheme, host and path: never userinfo, query or fragment.
  function clean(uri) {
    if (!uri) return "";
    uri = String(uri);
    if (keywords[uri]) return uri;
    try {
      var u = new URL(uri, location.href);
      if (u.protocol === "http:" || u.protocol === "https:" || u.protocol === "ws:" || u.protocol === "wss:") {
        return u.protocol + "//" + u.host + u.pathname;
      }
      return u.protocol.replace(":", "");
    } catch (err) {
      return uri.split(/[?#]/)[0].slice(0, 200);
    }
  }

  // errorClass is the error's standard class name (error.name, or the
  // prefix of a browser's "Uncaught TypeError: ..." line), or fallback.
  // The message itself is never sent.
  var classes = /^(TypeError|ReferenceError|SyntaxError|RangeError|URIError|SecurityError|NetworkError|AbortError|DOMException|Error)$/;
  function errorClass(v, line, fallback) {
    var name = "";
    try { if (v && typeof v === "object" && typeof v.name === "string") name = v.name; } catch (err) { /* opaque */ }
    if (!classes.test(name)) {
      var m = /^(?:Uncaught\s+)?([A-Za-z]+)(?::|$)/.exec(typeof line === "string" ? line : "");
      name = m ? m[1] : "";
    }
    if (!classes.test(name)) {
      try { if (typeof DOMException !== "undefined" && v instanceof DOMException) name = "DOMException"; } catch (err) { /* ignore */ }
    }
    return classes.test(name) ? name : fallback;
  }

  function send(report) {
    report.route = location.pathname;
    var key = JSON.stringify(report);
    if (seen[key] || sent >= max) return;
    seen[key] = 1;
    sent++;
    var body = JSON.stringify(report);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(endpoint, new Blob([body], { type: "application/json" }))) return;
    } catch (err) { /* fall through to fetch */ }
    try {
      fetch(endpoint, { method: "POST", body: body, keepalive: true, credentials: "same-origin",
        headers: { "Content-Type": "application/json" } }).catch(function () {});
    } catch (err) { /* nothing else to try */ }
  }

  var blocked = {}; // URIs the policy blocked: their load errors are not news

  document.addEventListener("securitypolicyviolation", function (e) {
    blocked[clean(e.blockedURI)] = 1;
    send({
      kind: "csp_violation", violatedDirective: e.violatedDirective || "", effectiveDirective: e.effectiveDirective || "",
      blockedURI: clean(e.blockedURI), disposition: e.disposition || ""
    });
  });

  window.addEventListener("error", function (e) {
    var el = e.target;
    if (el && el !== window && el.tagName) {
      // A script, stylesheet or image that failed to load (capture phase).
      // The violation event can arrive just after the load error, so wait a
      // moment before deciding this is a separate failure.
      var src = clean(el.src || el.href || "");
      setTimeout(function () {
        if (!blocked[src]) send({ kind: "resource_error", code: "resource_load_failed", sourceFile: src });
      }, 100);
      return;
    }
    // Cross-origin scripts we don't control report only "Script error.".
    if (!e.filename && /^Script error\.?$/.test(e.message || "")) return;
    if (/^(chrome|moz|safari-web)-extension:/.test(e.filename || "")) return;
    send({ kind: "js_error", errorClass: errorClass(e.error, e.message, "UnknownError"), sourceFile: clean(e.filename),
      line: e.lineno || 0, column: e.colno || 0 });
  }, true);

  window.addEventListener("unhandledrejection", function (e) {
    send({ kind: "unhandled_rejection", errorClass: errorClass(e.reason, "", "UnhandledRejection") });
  });

  // For Scry's own scripts (stripe.js) to report an integration failure
  // by fixed code.
  window.scryReport = function (kind, code) { send({ kind: kind, code: String(code) }); };


})();
(function () {
  "use strict";

  var doc = document;
  var $ = function (sel, root) { return (root || doc).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); };
  var typing = function (el) {
    return el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
  };

  // ---- Focus ring: for the keyboard only --------------------------------

  // DESIGN.md (Color): the 2 px accent ring shows while the learner moves
  // by keyboard (Tab, arrows, Enter or Space on a control). A control Scry
  // focuses by script after a tap, a click or typing in a field ("Next
  // card" when a review opens) shows no ring: on iPhone a tapped button
  // never takes focus, so the browser's own :focus-visible carried the text
  // field's keyboard state over to Next card and drew a ring around its
  // fill. Without script, the browser's :focus-visible rule applies.
  var root = doc.documentElement;
  root.classList.add("js-focus");
  var navKeys = { Tab: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, Enter: 1, " ": 1 };
  doc.addEventListener("keydown", function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey || !navKeys[e.key]) return;
    if (e.key === "Tab" || !typing(e.target)) root.classList.add("kbd-nav");
  }, true);
  ["pointerdown", "mousedown", "touchstart"].forEach(function (ev) {
    doc.addEventListener(ev, function () { root.classList.remove("kbd-nav"); }, { capture: true, passive: true });
  });

  // ---- Waits, status lines and errors (S113-2) ---------------------------

  // DESIGN.md (Waits, errors and recovery): the control that starts a wait
  // is disabled and marked busy at once, so a second press does nothing; its
  // word (Meta mono) appears once the wait passes 400 ms, in a polite live
  // region; a failure says what happened in words, nudges the control once
  // and leaves everything typed or chosen as it was, to retry in place. A
  // page restored by Back gives every control back (pageshow, below).
  var still = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  var WAIT_DELAY = 400;

  // restart re-runs a one-shot CSS animation class.
  function restart(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  // nudge moves the field or control a failure names 4 px to the side and
  // back, once (180 ms; nothing under reduced motion).
  function nudge(el) {
    if (!el) return;
    restart(el, "is-nudged");
    clearTimeout(el.nudgeTimer);
    el.nudgeTimer = setTimeout(function () { el.classList.remove("is-nudged"); }, 240);
  }

  // tell sets a status line's words (a string or nodes): they fade in with
  // a 4 px rise; an empty line fades out (120 ms) and is cleared.
  function tell(el, content) {
    if (!el) return;
    clearTimeout(el.tellTimer);
    el.classList.remove("is-out");
    if (!content) {
      el.removeAttribute("data-failed");
      if (!el.textContent) return;
      el.classList.remove("is-in");
      if (still.matches) { el.textContent = ""; return; }
      el.classList.add("is-out");
      el.tellTimer = setTimeout(function () { el.textContent = ""; el.classList.remove("is-out"); }, 120);
      return;
    }
    if (typeof content === "string") el.textContent = content;
    else el.replaceChildren.apply(el, content);
    restart(el, "is-in");
  }

  // waitWord says a wait's word in a status line. A later word ("still
  // checking", "transcribing") cross-fades in over the last, in place.
  function waitWord(el, word, label) {
    if (!el) return;
    clearTimeout(el.tellTimer);
    el.classList.remove("is-out", "is-in");
    el.removeAttribute("data-failed");
    var box = el.firstElementChild && el.firstElementChild.classList.contains("wait-words") ? el.firstElementChild : null;
    if (!box) {
      box = doc.createElement("span");
      box.className = "wait-words";
      el.replaceChildren(box);
    }
    var old = box.lastElementChild;
    var w = doc.createElement("span");
    w.className = "wait-word";
    w.setAttribute("data-wait-word", word);
    w.textContent = label || word;
    box.appendChild(w);
    if (old) {
      old.classList.add("is-leaving");
      old.setAttribute("aria-hidden", "true");
      setTimeout(function () { old.remove(); }, still.matches ? 0 : 120);
    }
  }

  // [STUDYFAST-1] Thinking, not a spinner: a pixelated dither waveform,
  // the word, and the seconds since the request started ("Thinking 0s",
  // "1s", ...) in tabular figures. The word is said once in the polite
  // live region; the ticking seconds are hidden from screen readers. Under
  // reduced motion app.css holds the wave still; the seconds still count.
  // clock is the one monotonic reading the waits use (elapsed seconds).
  function clock() { return performance.now(); }
  function thinking(el, word, started) {
    if (!el) return;
    waitWord(el, "thinking", "");
    var shown = $(".wait-words", el).lastElementChild;
    shown.classList.add("thinking");
    var wave = doc.createElement("span");
    wave.className = "think-wave";
    wave.setAttribute("aria-hidden", "true");
    for (var i = 0; i < 12; i++) wave.append(doc.createElement("i"));
    var label = doc.createElement("span");
    label.className = "think-word";
    label.textContent = word;
    var secs = doc.createElement("span");
    secs.className = "think-secs";
    secs.setAttribute("aria-hidden", "true");
    secs.setAttribute("data-think-secs", "");
    shown.replaceChildren(wave, label, secs);
    var t0 = started || clock();
    var tick = function () {
      if (!secs.isConnected) return;
      secs.textContent = Math.floor((clock() - t0) / 1000) + "s";
      setTimeout(tick, 250);
    };
    tick();
  }

  // labelNode is the control's own word: its last text node with letters
  // (an icon may sit before or after it), or the text in a dedicated label.
  function labelNode(control) {
    control = control.querySelector("[data-explain-label]") || control;
    for (var n = control.lastChild; n; n = n.previousSibling) {
      if (n.nodeType === 3 && n.nodeValue.trim()) return n;
    }
    return null;
  }

  // hold marks the control that started a wait: disabled (a link is
  // aria-disabled) and aria-busy at once, [data-waiting] while it lasts.
  // With a word, the control's label reads it after 400 ms (opts.now: at
  // once), and opts.live (a polite status line) says it too.
  function hold(control, word, opts) {
    if (!control) return;
    opts = opts || {};
    var h = { label: labelNode(control), shown: null, live: opts.live || null, timer: 0,
      hadFocus: doc.activeElement === control };
    control.scryHold = h;
    control.setAttribute("aria-busy", "true");
    control.setAttribute("data-waiting", word || "");
    if (control.tagName === "A") control.setAttribute("aria-disabled", "true");
    else control.disabled = true;
    if (!word) return;
    var show = function () {
      if (control.scryHold !== h) return;
      if (h.label) {
        h.shown = doc.createElement("span");
        h.shown.className = "wait-word";
        h.shown.setAttribute("data-wait-word", word);
        h.shown.textContent = word;
        h.label.replaceWith(h.shown);
      }
      if (h.live) {
        h.sr = doc.createElement("span");
        h.sr.className = "sr";
        h.sr.textContent = word;
        tell(h.live, [h.sr]);
      }
    };
    if (opts.now) show(); else h.timer = setTimeout(show, WAIT_DELAY);
  }

  // release gives a held control back as it was, focus included.
  function release(control) {
    var h = control && control.scryHold;
    if (!h) return;
    control.scryHold = null;
    clearTimeout(h.timer);
    if (h.shown && h.label) h.shown.replaceWith(h.label);
    if (h.sr && h.sr.isConnected) tell(h.live, "");
    control.removeAttribute("aria-busy");
    control.removeAttribute("data-waiting");
    if (control.tagName === "A") control.removeAttribute("aria-disabled");
    else control.disabled = false;
    if (h.hadFocus && (doc.activeElement === doc.body || !doc.activeElement)) control.focus({ preventScroll: true });
  }
  function held(control) { return !!(control && control.hasAttribute("data-waiting")); }

  // Others a wait sets aside (Snooze, Delete, Check, Next card while one of
  // them runs) are only disabled, and marked so they can be given back.
  function setAside(controls) {
    var taken = controls.filter(function (b) { return b && !b.disabled; });
    taken.forEach(function (b) { b.disabled = true; b.setAttribute("data-set-aside", ""); });
    return function () { taken.forEach(function (b) { b.disabled = false; b.removeAttribute("data-set-aside"); }); };
  }

  // A page brought back by Back (the back/forward cache) gives every
  // control back as it was, and the answer field re-measures.
  window.addEventListener("pageshow", function (e) {
    if (e.persisted) {
      studyBuffer.clear();
      if ($("[data-unconfirmed-card]")) { location.replace("/study?on=1"); return; }
      prefetchStudy($("[data-session]"));
      $$("[data-waiting]").forEach(release);
      $$("[data-set-aside]").forEach(function (b) { b.disabled = false; b.removeAttribute("data-set-aside"); });
      $$("[data-import-progress]").forEach(function (p) { p.hidden = true; });
      $$("[data-status] .wait-words").forEach(function (w) { w.remove(); });
      $$(".answer-status").forEach(function (row) { row.style.removeProperty("min-block-size"); });
      $$("[data-answer-input]").forEach(function (i) { i.readOnly = false; });
    }
    if (growAnswer) growAnswer();
  });

  // ---- Swap <main> from a fetched page -----------------------------------

  // opts.top: this swap is the answer-submit -> review transition. Focusing
  // the answer field below a long question scrolls the waiting page down (a
  // phone keyboard does), and swapping <main> in place would keep that
  // offset and clip the question off the top; the review is reframed at
  // the top instead. Every other swap (Ask Why, Edit card, ...) keeps the
  // learner's own scroll position.
  //
  // opts.vt (S113-2): how the card moves. "verdict": the waiting card fades
  // out while the review's own marks draw in; "card": the review fades out
  // and the next card rises in; "leave": a snoozed or deleted card fades out
  // moving left, and the next one rises in. Focus moves as soon as the new
  // card is in; nothing waits on the animation.
  function swap(html, url, opts) {
    var next = typeof html === "string" ? new DOMParser().parseFromString(html, "text/html") : html;
    var main = $("main", next);
    // A fetch that ended on sign-in (a session that really did end) is a
    // page of its own, never painted into Study.
    if (!main || (url && new URL(url, location.href).pathname === "/signin")) { location.href = url; return; }
    var apply = function () {
      var oldSession = $("[data-deck-key]");
      $("main").replaceChildren(...main.childNodes);
      var newSession = $("[data-deck-key]"), deck = $("[data-waiting-deck]");
      if (deck && oldSession && newSession && oldSession.dataset.deckKey !== newSession.dataset.deckKey && !still.matches) {
        deck.classList.add("deck-arriving");
      }
      doc.title = next.title;
      var quietPalette = ".in-session, .in-studio";
      if (doc.body.matches(quietPalette) !== next.body.matches(quietPalette)) {
        $$("meta[data-theme-color]").forEach(function (meta) { meta.remove(); });
        doc.head.append(...$$("meta[data-theme-color]", next));
      }
      doc.body.className = next.body.className;
      // Update the active navigation destination with the page.
      var nav = $(".nav", next), here = $(".nav");
      if (nav && here && nav.innerHTML !== here.innerHTML) {
        here.innerHTML = nav.innerHTML;
        snapHeader();
      }
      if (url && url !== location.href) history.replaceState(null, "", url);
      init();
      if (opts && opts.draft !== undefined) {
        var answer = $("[data-answer-input]");
        if (answer) { answer.value = opts.draft; if (growAnswer) growAnswer(); }
      }
      var done = $("[data-session-done]");
      // F2: a new waiting card (after Next card, Snooze or Delete) starts at
      // the top too; the longer review's scroll offset never carries over.
      if (done || $("[data-asking]") || (opts && opts.top && $("[data-review], [data-learn]"))) window.scrollTo(0, 0);
      if (frameReview()) return;
      if (done) $("h1", done).focus({ preventScroll: true });
      var focus = $("main [autofocus]");
      if (focus) focus.focus();
    };
    move(opts && opts.vt, apply);
  }

  // move runs a card swap inside a same-document view transition (styled in
  // app.css by html[data-vt]); without one, or under reduced motion, the
  // swap is immediate and the next card still rises in (.is-arriving).
  function move(kind, apply) {
    if (!kind || still.matches) { apply(); return; }
    // "now": a prepared card is painted in this task (no view-transition
    // snapshot to wait for) and still rises in.
    if (kind === "now") {
      apply();
      var now = $("main .current, main .done, main .empty-state");
      if (now) now.classList.add("is-arriving-now");
      return;
    }
    if (!doc.startViewTransition || doc.hidden) {
      apply();
      var card = kind !== "verdict" && $("main .current, main .done, main .empty-state");
      if (card) card.classList.add("is-arriving");
      return;
    }
    root.setAttribute("data-vt", kind);
    var clear = function () { root.removeAttribute("data-vt"); };
    var t;
    try { t = doc.startViewTransition(apply); } catch (err) { clear(); apply(); return; }
    t.finished.then(clear, clear);
    t.ready.catch(function () {});
    if (t.updateCallbackDone) t.updateCallbackDone.catch(function () {});
  }

  // The post-answer review stays framed at the question and its judgment
  // (DESIGN.md, Post-answer review): "Next card" takes focus without
  // scrolling, so the question and its verdict stay in view. The button carries no HTML autofocus (a browser
  // without script would scroll a sentence-length review down to it); it
  // is marked data-autofocus-no-scroll and focused only here.
  function frameReview() {
    var review = $("[data-review]"), next = $("[data-next][data-autofocus-no-scroll]");
    if (!review || !next) return false;
    next.focus({ preventScroll: true });
    return true;
  }

  // post sends a form by fetch and resolves with the page that came back
  // (and whether it was a success); timeout (ms) gives up on a request
  // that never answers.
  function post(form, extra, timeout, url) {
    var body = new URLSearchParams(new FormData(form));
    if (extra) Object.keys(extra).forEach(function (k) { body.set(k, extra[k]); });
    var ctl = timeout && window.AbortController ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, timeout) : 0;
    return fetch(url || form.action, {
      method: "POST", body: body, credentials: "same-origin",
      headers: { "X-Requested-With": "fetch" }, signal: ctl ? ctl.signal : undefined
    }).then(function (res) {
      return res.text().then(function (html) {
        clearTimeout(timer);
        return { html: html, url: res.url, ok: res.ok, status: res.status };
      });
    }, function (err) { clearTimeout(timer); throw err; });
  }

  // Native details supplies the trigger's keyboard interaction and a no-script
  // disclosure. Sync its explicit ARIA state and add light dismissal.
  function initShortcuts() {
    var shortcuts = $("[data-shortcuts]");
    if (!shortcuts) return;
    var trigger = $("summary", shortcuts);
    trigger.addEventListener("click", function (e) {
      shortcuts.toggleAttribute("data-instant", e.detail === 0);
    });
    shortcuts.addEventListener("toggle", function () {
      trigger.setAttribute("aria-expanded", String(shortcuts.open));
    });
  }

  doc.addEventListener("pointerdown", function (e) {
    var shortcuts = $("[data-shortcuts][open]");
    if (shortcuts && !shortcuts.contains(e.target)) shortcuts.open = false;
  });
  doc.addEventListener("keydown", function (e) {
    var shortcuts = e.key === "Escape" && $("[data-shortcuts][open]");
    if (!shortcuts) return;
    e.preventDefault();
    shortcuts.open = false;
    $("summary", shortcuts).focus({ preventScroll: true });
  }, true);

  // ---- Global keys -------------------------------------------------------

  var go = { s: "/study", l: "/library", n: "/learn", b: "/billing" };
  var pendingG = 0;
  doc.addEventListener("keydown", function (e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.target.closest("#feedback-sheet, #concept-tutor")) return;
    if (typing(e.target)) {
      if (e.key === "Escape") { e.preventDefault(); e.target.blur(); }
      return;
    }
    if (!$(".nav a[href='/study']")) return; // signed out
    var next = $("[data-next]"), answer = $("[data-answer-form]"), again = $("[data-again]");
    if ((e.key === "a" || e.key === "A") && again) {
      e.preventDefault(); again.click(); return;
    }
    // Buttons, links and the Edit card toggle retain their native
    // Enter/Space activation.
    var nativeControl = e.target.closest("button, a, input, select, textarea, summary");
    if (e.key === "Enter" && !nativeControl && (next || answer)) {
      e.preventDefault();
      if (next) next.click(); else answer.requestSubmit();
      return;
    }
    // In the post-answer review, Space also moves on to the next card.
    if (e.key === " " && e.repeat && next) {
      e.preventDefault();
      return;
    }
    if (e.key === " " && !nativeControl && next) {
      e.preventDefault(); next.click(); return;
    }
    if (e.key === " " && !nativeControl && answer && answer.hasAttribute("data-cloze")) {
      e.preventDefault();
      if (!e.repeat) pressReveal($("[data-reveal]", answer));
      return;
    }
    if (pendingG && Date.now() - pendingG < 1200 && go[e.key]) {
      pendingG = 0;
      e.preventDefault();
      location.href = go[e.key];
      return;
    }
    pendingG = e.key === "g" ? Date.now() : 0;
    if (e.key === "/") {
      // On phones the outline (and its search) is hidden; the collapsible
      // idea picker holds the search instead, so open it and focus that.
      var search = $("[data-search]"), picker = $("[data-idea-picker]");
      if (search && search.offsetParent === null && picker && picker.offsetParent !== null) {
        search = $("[data-picker-search]", picker);
        if (search) picker.open = true;
      }
      if (search && search.offsetParent !== null) { e.preventDefault(); search.focus(); search.select(); }
    }
  });

  // ---- Time zone ---------------------------------------------------------

  function initTZ() {
    var tz = "";
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (err) { /* keep UTC */ }
    $$("[data-tz-form] input[name=tz]").forEach(function (el) { el.value = tz; });
  }

  // ---- Starter shelf: the adding state -----------------------------------

  // Adding a set confirms in place: "+ Add" becomes "Adding…" and then
  // the "Added" tag, and the "Start studying" bar appears, without a page
  // load, so the window never jumps back to the top. If the request fails,
  // the form posts the plain way.
  function initShelf() {
    var bar = $("[data-shelf-bar]"), summary = $("[data-shelf-summary]"), tpl = $("[data-added-template]");
    $$("form[data-add]").forEach(function (form) {
      form.addEventListener("submit", function (e) {
        var b = $("button", form), label = $("[data-add-label]", form) || b, tile = form.closest("[data-tile]");
        if (b.disabled) { e.preventDefault(); return; }
        label.textContent = "Adding…";
        if (!window.fetch || !tpl || !tpl.content || !tile) {
          // Disable after the submit has been dispatched.
          setTimeout(function () { b.disabled = true; }, 0);
          return;
        }
        e.preventDefault();
        b.disabled = true;
        b.setAttribute("aria-busy", "true");
        fetch(form.action, {
          method: "POST", body: new URLSearchParams(new FormData(form)), credentials: "same-origin",
          headers: { "Accept": "application/json" }
        }).then(function (res) {
          if (!res.ok) throw new Error("add failed");
          return res.json();
        }).then(function (j) {
          var tag = tpl.content.firstElementChild.cloneNode(true);
          tile.classList.add("is-added");
          form.replaceWith(tag);
          tag.tabIndex = -1;
          tag.focus({ preventScroll: true });
          if (summary) summary.textContent = j.summary || "";
          if (bar) bar.hidden = false;
        }).catch(function () { form.submit(); });
      });
    });
  }

  // ---- Card and billing forms: the processing state ----------------------

  // Submitting a card or a top-up shows at once that it is being confirmed:
  // the button is disabled (no double submit), a spinner and plain words
  // appear with a progress line. stripe.js ends it again if the processor
  // refuses the card; a page brought back from the back cache starts clean.
  //
  // Each submission is one attempt, numbered on the form
  // (form.dataset.submitAttempt). Starting the state and ending it (an
  // error, the 30 second timeout, the back cache) both move the number on,
  // so work still in flight for an earlier attempt (stripe.js waiting on
  // the card processor) can tell it has been superseded and must not touch
  // the form or submit it.
  function busyAttempt(form) {
    return Number(form.dataset.submitAttempt) || 0;
  }
  function busySupersede(form) {
    var next = busyAttempt(form) + 1;
    form.dataset.submitAttempt = String(next);
    return next;
  }
  function busyStart(form) {
    busySupersede(form);
    var button = $("button:not([type=button])", form), box = $("[data-busy]", form);
    form.classList.add("is-busy");
    form.setAttribute("aria-busy", "true");
    if (button) {
      button.setAttribute("aria-busy", "true");
      // Disable after the submit has been dispatched.
      setTimeout(function () { if (form.classList.contains("is-busy")) button.disabled = true; }, 0);
    }
    if (box) {
      var text = $("[data-busy-text]", box);
      if (text && form.dataset.busyText) text.textContent = form.dataset.busyText;
      box.hidden = false;
    }
    // If the page is still here long after (the request was stopped or
    // never left), give the form back rather than leave it locked. That
    // supersedes the attempt: whatever it was waiting for is ignored.
    clearTimeout(form.busyTimer);
    form.busyTimer = setTimeout(function () { busyStop(form); }, 30000);
  }
  function busyStop(form) {
    var button = $("button:not([type=button])", form), box = $("[data-busy]", form);
    busySupersede(form);
    clearTimeout(form.busyTimer);
    form.classList.remove("is-busy");
    form.removeAttribute("aria-busy");
    if (button) { button.removeAttribute("aria-busy"); button.disabled = false; }
    if (box) box.hidden = true;
  }
  window.scryBusy = { start: busyStart, stop: busyStop, attempt: busyAttempt };

  function initBusy() {
    $$("form[data-busy-form]").forEach(function (form) {
      form.addEventListener("submit", function (e) {
        if (e.defaultPrevented) return;
        if (form.classList.contains("is-busy")) { e.preventDefault(); return; }
        busyStart(form);
      });
    });
  }
  window.addEventListener("pageshow", function (e) {
    if (e.persisted) $$("form[data-busy-form].is-busy").forEach(busyStop);
  });

  // ---- Study -------------------------------------------------------------

  var growAnswer = null;  // re-measures the waiting card's answer field
  var COULDNT_CHECK = "Couldn't check that just now. Your answer is still here; press Enter to try again.";

  // S111-2: the answer field grows with what is typed, pasted or dictated.
  // Its height is measured on a hidden twin (same class, one row, the same
  // width), never by collapsing the visible field, so it never flickers,
  // shrinks mid-word or moves the prompt above; the field then eases to it
  // (120 ms, [data-grown]; at once under reduced motion). Past max-height
  // (45vh) it scrolls inside itself.
  function answerField(input) {
    var twin = doc.createElement("textarea");
    twin.className = input.className + " answer-measure";
    twin.rows = 1;
    twin.tabIndex = -1;
    twin.setAttribute("aria-hidden", "true");
    twin.setAttribute("inert", "");
    input.parentNode.appendChild(twin);
    input.rows = 1;
    var last = -1;
    function grow() {
      if (!input.isConnected) return;
      var cs = getComputedStyle(input);
      var border = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
      twin.style.width = input.offsetWidth + "px";
      twin.value = input.value;
      var h = twin.scrollHeight + border;
      var max = parseFloat(cs.maxHeight);
      if (max > 0 && h > max) h = max;
      if (h === last) return;
      last = h;
      input.style.height = h + "px";
      keepInView(input, h);
    }
    grow();
    void input.offsetHeight; // the first height is set at once, not eased
    input.setAttribute("data-grown", "");
    input.addEventListener("input", grow);
    input.addEventListener("paste", function () { setTimeout(grow, 0); });
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(grow);
    return grow;
  }

  // Phones: as the field grows it stays in view above the keyboard and the
  // pinned Check bar.
  function keepInView(input, h) {
    if (doc.activeElement !== input || !window.visualViewport || !phone?.matches) return;
    var vv = window.visualViewport, bar = $(".answer-actions");
    var cover = bar && getComputedStyle(bar).position === "fixed" ? bar.offsetHeight : 0;
    var bottom = input.getBoundingClientRect().top + h;
    var limit = vv.offsetTop + vv.height - cover - 8;
    if (bottom > limit) window.scrollBy(0, bottom - limit);
  }
  function positionComposer() {
    var viewport = window.visualViewport;
    var input = $("[data-answer-input]");
    if (!viewport) return input;
    var inset = input && phone?.matches && viewport.scale === 1
      ? Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)) : 0;
    if (inset > 0) {
      doc.body.style.setProperty("--keyboard-inset", inset + "px");
      doc.body.style.setProperty("--answer-limit", Math.floor(viewport.height * 0.45) + "px");
    } else {
      doc.body.style.removeProperty("--keyboard-inset");
      doc.body.style.removeProperty("--answer-limit");
    }
    return input;
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener("scroll", positionComposer);
    window.visualViewport.addEventListener("resize", function () {
      var input = positionComposer();
      if (growAnswer) growAnswer();
      if (input) keepInView(input, input.offsetHeight);
    });
  }
  window.addEventListener("resize", function () { positionComposer(); if (growAnswer) growAnswer(); });
  window.addEventListener("orientationchange", function () { if (growAnswer) growAnswer(); });

  // The status line a re-rendered study page carries ("Couldn't check that
  // just now…", an allowance sentence and its link), as nodes for this page.
  function statusFrom(html) {
    var page = new DOMParser().parseFromString(html, "text/html");
    var el = $("[data-answer-form] [data-status]", page);
    if (!el || !el.textContent.trim()) return null;
    return Array.prototype.map.call(el.childNodes, function (n) { return doc.importNode(n, true); });
  }

  function pressReveal(button) {
    if (!button || button.disabled) return;
    button.classList.add("key-pressed");
    setTimeout(function () { button.classList.remove("key-pressed"); }, 160);
    button.click();
  }

  function enableCodeCopy() {
    $$("[data-copy-code][hidden]").forEach(function (button) { button.hidden = false; });
  }

  function initStudy() {
    enableCodeCopy();
    var form = $("[data-answer-form]");
    var nextForm = $("[data-next-form]");
    if (nextForm) initNext(nextForm);
    if (!$("[data-unconfirmed-card]")) prefetchStudy($("[data-session]"));
    initExplain();
    initReviewMaterials();
    initEdit();
    initManage();
    growAnswer = null;
    positionComposer();
    if (!form) return;

    var input = $("[data-answer-input]", form);
    var status = $("[data-status]", form);
    var check = $("[data-check]", form);
    var reveal = $("[data-reveal]", form);

    growAnswer = answerField(input);

    // Enter checks. Shift+Enter starts a new line. Space reveals an empty cloze.
    // "?" in an empty field is Teach me.
    input.addEventListener("keydown", function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      var teach = $("[data-teach]", form);
      if (e.key === "?" && input.value === "" && teach && !input.readOnly) {
        e.preventDefault();
        form.requestSubmit(teach);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        form.requestSubmit();
      }
      if (e.key === " " && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey &&
          !input.readOnly && input.value === "" && form.hasAttribute("data-cloze")) {
        e.preventDefault();
        if (!e.repeat) pressReveal(reveal);
      }
    });

    // Checking (S113-2): Check is disabled and busy at once, the field keeps
    // its text and height. "checking" appears after 400 ms,
    // then "still checking" replaces the label after 3 s.
    // If grading cannot finish, or no answer comes back, the line says so,
    // the field nudges once and keeps the answer exactly as written, and
    // Enter retries.
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (check.disabled || reveal.disabled) return;
      if (e.submitter && e.submitter.hasAttribute("data-teach")) { teachMe(form, e.submitter, status); return; }
      var revealing = e.submitter === reveal;
      var trigger = revealing ? reveal : check;
      hold(trigger);
      var giveBack = setAside([revealing ? check : reveal]);
      input.readOnly = true;
      // A retry can start with a multiline error in the live region.
      // Keep that space until the request settles, too.
      var statusRow = status.parentElement;
      statusRow.style.minBlockSize = statusRow.getBoundingClientRect().height + "px";
      var slow = 0, started = clock();
      var settle = function () { clearTimeout(slow); };
      var fail = function (nodes) {
        settle();
        statusRow.style.removeProperty("min-block-size");
        release(trigger);
        giveBack();
        input.readOnly = false;
        tell(status, nodes || COULDNT_CHECK);
        status.setAttribute("data-failed", "");
        nudge(input);
        input.focus({ preventScroll: true });
        if (growAnswer) growAnswer();
      };
      tell(status, "");
      slow = setTimeout(function () { thinking(status, "Thinking", started); }, WAIT_DELAY);
      post(form, revealing ? { reveal: "1" } : null, 90000).then(function (r) {
        if (!r.ok) { fail(statusFrom(r.html)); return; }
        settle();
        swap(r.html, r.url, { top: true, vt: "verdict" });
      }, function () { fail(); });
    });
  }

  function initReviewMaterials() {
    var toggle = $("[data-connected-toggle][aria-controls='review-materials']");
    if (!toggle) return;
    var drawer = $("#review-materials");
    $("[data-materials-fallback]", drawer).hidden = true;
    toggle.hidden = false;
    toggle.addEventListener("click", function () {
      drawer.open = !drawer.open;
      toggle.setAttribute("aria-expanded", String(drawer.open));
      if (drawer.open) drawer.scrollIntoView({ block: "nearest" });
    });
  }

  // Why uses the API's durable cache. Opening the same drawer repeatedly
  // only submits once after success; a failure stays visible and retryable.
  function initExplain() {
    var form = $("[data-explain-form]"), button = $("[data-explain]");
    if (!form || !button || !window.fetch) return;
    var out = $("[data-explanation]"), block = $("[data-explanation-block]");
    var note = $("[data-explain-note]"), retry = $("[data-explain-retry]");
    var provenance = $("[data-explain-provenance]"), waiting = false;
    function open(value) {
      block.hidden = !value;
      button.setAttribute("aria-expanded", String(value));

    }
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (waiting) return;
      if (e.submitter !== retry && !block.hidden) { open(false); return; }
      open(true);
      if (out.textContent.trim()) return;
      waiting = true;
      button.setAttribute("aria-disabled", "true");
      retry.setAttribute("aria-disabled", "true");
      note.textContent = "explaining";
      function settled() {
        waiting = false;
        button.removeAttribute("aria-disabled");
        retry.removeAttribute("aria-disabled");
      }
      function fail() {
        settled();
        note.textContent = "Couldn't explain that just now. Try again.";
        retry.hidden = false;
      }
      fetch(form.action, {
        method: "POST", body: new URLSearchParams(new FormData(form)), credentials: "same-origin",
        headers: { "X-Requested-With": "fetch", "Accept": "application/json" }
      }).then(function (res) { return res.json().then(function (j) {
        if (!res.ok || !j.text) { fail(); return; }
        if (j.fallback) {
          if ($("[data-skipped]")) out.textContent = j.text;
          fail();
          return;
        }
        settled();
        note.textContent = "";
        out.textContent = j.text;
        provenance.hidden = false;
        if (doc.activeElement === retry) button.focus({ preventScroll: true });
        retry.hidden = true;
      }); }).catch(fail);
    });
  }

  doc.addEventListener("click", async function (e) {
    var button = e.target.closest("[data-copy-code]");
    if (!button || button.copyPending) return;
    var block = button.closest(".recall-code");
    var status = $("[data-code-status]", block);
    clearTimeout(button.copyTimer);
    status.textContent = "";
    button.copyPending = true;
    try {
      await navigator.clipboard.writeText($(".recall-code-body", block).textContent);
      button.textContent = "Copied";
      button.classList.add("is-copied");
      status.textContent = "Code copied";
    } catch (err) {
      button.textContent = "Retry";
      button.classList.remove("is-copied");
      status.textContent = "Couldn't copy code.";
    } finally {
      button.copyPending = false;
      button.copyTimer = setTimeout(function () {
        button.textContent = "Copy";
        button.classList.remove("is-copied");
      }, 2000);
    }
  });

  // Delegate across Study's in-place swaps and Library rows.
  doc.addEventListener("click", async function (e) {
    var button = e.target.closest("[data-copy-ref]");
    if (!button) return;
    var ref = button.dataset.copyRef, note = $("[data-copy-feedback]", button.parentNode);
    clearTimeout(button.copyTimer);
    note.textContent = "";
    // STUDY-1, F5: Copy ID (in Study, Library rows and the card's page)
    // turns its icon to a check and reads "Copied" for about 2 s, and the
    // polite region says "Copied scry#<id>"; focus stays on the button.
    var study = button.hasAttribute("data-copy-id");
    button.classList.remove("is-copied", "is-failed");
    try {
      if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(ref);
      if (study) button.classList.add("is-copied");
      note.textContent = study ? "Copied " + ref : "Copied";
    } catch (err) {
      if (study) button.classList.add("is-failed");
      note.textContent = "Couldn't copy";
    }
    button.copyTimer = setTimeout(function () {
      note.textContent = "";
      button.classList.remove("is-copied", "is-failed");
    }, study ? 2000 : 2500);
  });

  // "Edit card" in the post-answer review: the question, correct answer
  // and idea are saved without leaving the review. What is on screen (the
  // question, the correct answer and the breadcrumb) is updated in
  // place and "Saved" is shown; the grade and schedule are never touched.
  // A refused field is said in words under that field. While it saves,
  // "Save card" is disabled and reads "saving" (S113-2); if the save cannot
  // be made, the line beside it says so and every field keeps its text.
  function initEdit() {
    var form = $("[data-edit-form]");
    if (!form || !window.fetch) return;
    var status = $("[data-edit-status]", form), save = $("[data-edit-save]", form), failed = $("[data-edit-fail]", form);
    var errors = $$("[data-edit-error]", form);
    var clearErrors = function () {
      errors.forEach(function (el) {
        el.hidden = true; el.textContent = "";
        el.parentNode.classList.remove("has-error");
        var field = form.elements[el.getAttribute("data-edit-error")];
        if (field) field.removeAttribute("aria-invalid");
      });
    };
    form.addEventListener("input", function () { status.hidden = true; });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (held(save)) return;
      hold(save, "saving", { live: failed });
      clearErrors();
      status.hidden = true;
      var refuse = function (text, field) {
        release(save);
        var el = $("[data-edit-error='" + field + "']", form) || errors[0];
        el.textContent = text; el.hidden = false;
        el.parentNode.classList.add("has-error");
        var input = form.elements[el.getAttribute("data-edit-error")];
        if (input) { input.setAttribute("aria-invalid", "true"); input.focus(); }
      };
      var broke = function (text) {
        release(save);
        tell(failed, text || "Couldn't save that just now. Your edits are still here.");
        nudge(save);
      };
      fetch(form.action, {
        method: "POST", body: new URLSearchParams(new FormData(form)), credentials: "same-origin",
        headers: { "Accept": "application/json" }
      }).then(function (res) { return res.json().then(function (j) {
        if (res.ok && j.saved) { saved(j); return; }
        if (res.ok && j.field) { refuse(j.error, j.field); return; }
        broke(res.status < 500 && j.error ? j.error : "");
      }, function () { broke(); }); }, function () { broke(); });
    });
    function saved(j) {
      release(save);
      tell(failed, "");
      // An edited lead can wrap differently: keep the form in place.
      var before = save.getBoundingClientRect().top;
      $$("[data-canonical]").forEach(function (el) { el.innerHTML = j.answer_html; });
      $$("[data-extended-prompt]").forEach(function (el) { el.innerHTML = j.prompt_html; });
      var prompt = $("[data-core-prompt]");
      prompt.innerHTML = j.core_prompt_html;
      prompt.hidden = !j.core_prompt;
      $("[data-prompt-fallback]").hidden = !!j.core_prompt;
      $("[data-read-prompt]").hidden = !j.core_prompt || !j.extended_prompt;
      $("[data-full-prompt]").hidden = !j.extended_prompt;
      enableCodeCopy();
      $("[data-review]").toggleAttribute("data-cloze-revealed", j.cloze);
      form.elements.prompt.value = j.prompt;
      form.elements.answer.value = j.answer;
      var path = $("[data-review-path]");
      if (path) path.textContent = path.title = j.header;
      var learn = $("[data-learn-concept]");
      if (learn && j.concept_path) {
        learn.href = j.concept_path + new URL(learn.href).search;
      }
      if (j.idea && form.elements.idea) {
        form.elements.idea.value = j.idea;
        // A newly named idea is offered from now on, too.
        var list = $("[data-edit-ideas]", form);
        var known = list && $$("option", list).some(function (o) { return o.value.toLowerCase() === j.idea.toLowerCase(); });
        if (list && !known) { var o = doc.createElement("option"); o.value = j.idea; list.appendChild(o); }
      }
      status.hidden = false;
      var moved = save.getBoundingClientRect().top - before;
      if (moved) window.scrollBy(0, moved);
    }
  }

  // Snooze, Delete and Restore in Study (S106-5): each acts at once and
  // the next card (or the session's end) opens in place under one quiet
  // line, as Next card does. Without script they are plain form posts.
  // While one runs (S113-2) it reads "snoozing", "removing" or
  // "restoring", and the card's other actions are disabled; if it fails,
  // the line beside it says so and the card and any typed answer stay.
  var manageWords = { snooze: ["snoozing", "Couldn't snooze that just now."], delete: ["removing", "Couldn't remove that just now."],
    restore: ["restoring", "Couldn't restore that just now."] };
  function initManage() {
    $$("form[data-manage-form]").forEach(function (form) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var button = $("button", form);
        if (!button || held(button)) return;
        var kind = button.hasAttribute("data-snooze") ? "snooze" : button.hasAttribute("data-delete") ? "delete" : "restore";
        if (kind === "snooze" && $("[data-session]")) { snoozeNow(form, button); return; }
        var line = $("[data-manage-status]") || manageLine(form);
        tell(line, "");
        hold(button, manageWords[kind][0], { live: line });
        var giveBack = setAside($$("[data-snooze], [data-delete], [data-restore], [data-check], [data-reveal], [data-next], [data-again], [data-edit-save]")
          .filter(function (b) { return b !== button; }));
        var fail = function () {
          release(button);
          giveBack();
          tell(line, manageWords[kind][1]);
          nudge(button);
        };
        post(form).then(function (r) {
          if (!r.ok) { fail(); return; }
          swap(r.html, r.url, { vt: kind === "restore" ? "card" : "leave" });
        }, fail);
      });
    });
  }
  // [STUDYFAST-2] Optimistic Snooze. The card leaves on press: with a
  // prefetched next card that card is painted at once (no round-trip),
  // and a quiet toast says "Snoozed until tomorrow." while the snooze
  // posts in the background. The server still decides: if it placed a
  // different card, that card replaces the prepared one; if the request
  // fails, the snoozed card comes back with its typed answer and one line
  // says so. Without a prepared card the card still leaves at once and the
  // server's page replaces it.
  function snoozeNow(form, button) {
    var session = $("[data-session]");
    var key = session.dataset.studyId + ":" + session.dataset.feedbackCard;
    var cached = studyBuffer.get(key);
    var field = $("[data-answer-input]");
    var draft = field ? field.value : undefined;
    var saved = snapshot();
    var back = location.href, pending = null, expected = null, giveBack = function () {};
    var toast = snoozeToast("Snoozed until tomorrow.");
    var rollback = function () {
      toast.remove();
      swap(saved, back, { draft: draft });
      var line = $("[data-manage-status]");
      if (line) { tell(line, manageWords.snooze[1]); line.setAttribute("data-failed", ""); }
      var again = $("[data-snooze]");
      if (again) nudge(again);
    };
    if (cached) {
      studyBuffer.delete(key);
      var prepared = $("[data-session]", cached);
      expected = prepared.dataset.studyId + ":" + prepared.dataset.feedbackCard;
      prepared.setAttribute("data-unconfirmed-card", "");
      swap(cached, "/study?on=1", { vt: "now" });
      pending = $("[data-unconfirmed-card]");
      giveBack = setAside($$("[data-check], [data-reveal], [data-snooze], [data-delete], [data-teach]", pending || doc));
    } else {
      $$(".session-flow > .current").forEach(function (c) { c.classList.add("is-snoozing"); });
      giveBack = setAside($$("[data-snooze], [data-delete], [data-restore], [data-check], [data-reveal], [data-next], [data-again], [data-edit-save], [data-teach]"));
    }
    post(form, null, 15000).then(function (r) {
      if (!r.ok) { giveBack(); rollback(); return; }
      if (!pending) { swap(r.html, r.url, { vt: "leave" }); return; }
      if (!pending.isConnected) return;
      var actual = new DOMParser().parseFromString(r.html, "text/html");
      var placed = $("[data-session]", actual);
      if (placed && placed.dataset.studyId + ":" + placed.dataset.feedbackCard === expected && $("[data-asking]", actual)) {
        pending.removeAttribute("data-unconfirmed-card");
        giveBack();
        prefetchStudy(pending);
        return;
      }
      var answer = $("[data-answer-input]", pending);
      swap(actual, r.url, { draft: answer && answer.value ? answer.value : undefined });
    }, function () { giveBack(); rollback(); });
  }
  // snapshot keeps the page as it stands for a rollback: clones, never
  // re-parsed markup, so CSSOM-set styles raise no CSP report.
  function snapshot() {
    var d = doc.implementation.createHTMLDocument(doc.title);
    d.body.className = doc.body.className;
    $$("meta[data-theme-color]").forEach(function (m) { d.head.append(m.cloneNode(true)); });
    var nav = $(".nav");
    if (nav) d.body.append(nav.cloneNode(true));
    d.body.append($("main").cloneNode(true));
    return d;
  }
  function snoozeToast(words) {
    $$("[data-snooze-toast]").forEach(function (t) { t.remove(); });
    var toast = doc.createElement("p");
    toast.className = "snooze-toast meta";
    toast.setAttribute("role", "status");
    toast.setAttribute("data-snooze-toast", "");
    toast.textContent = words;
    doc.body.append(toast);
    setTimeout(function () { toast.classList.add("is-leaving"); }, 1800);
    setTimeout(function () { toast.remove(); }, 2100);
    return toast;
  }

  // A quiet line with no status line of its own (Restore after the session
  // ended) says a failure just after its form.
  function manageLine(form) {
    var line = doc.createElement("span");
    line.className = "status-line manage-status";
    line.setAttribute("role", "status");
    form.after(line);
    return line;
  }

  // Keys: in the review E opens Edit card; S snoozes the card in its review
  // or, while it waits, once focus has left the answer line (Escape). Never
  // while typing in a field, never with a modifier, and never a key another
  // binding took ("g s" goes to Study).
  doc.addEventListener("keydown", function (e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat || typing(e.target) || e.target.closest("#feedback-sheet, #concept-tutor")) return;
    if (!$("[data-session]")) return;
    var key = e.key.toLowerCase();
    if (key === "e" && $("[data-review]")) {
      var edit = $("[data-edit]");
      if (!edit) return;
      e.preventDefault();
      edit.open = true;
      var field = $("#edit-prompt", edit);
      if (field) field.focus();
      return;
    }
    if (key === "s") {
      var snooze = $("[data-snooze]");
      if (snooze) { e.preventDefault(); snooze.click(); }
    }
  });

  // The buffer only contains waiting-card markup and lives in this page.
  // Entries are keyed by the session and the card that precedes them.
  var studyBuffer = new Map(), studyPrefetch = null;
  function prefetchStudy(session) {
    if (!session || !session.dataset.feedbackCard || $("[data-next][data-last]")) return;
    var id = session.dataset.studyId, item = session.dataset.feedbackCard;
    var key = id + ":" + item;
    if (studyPrefetch && studyPrefetch.key === key) return;
    if (studyPrefetch) studyPrefetch.controller.abort();
    var controller = new AbortController();
    var request = { key: key, controller: controller };
    studyPrefetch = request;
    fetch("/study/prefetch?" + new URLSearchParams({ session: id, item: item }), {
      credentials: "same-origin", signal: controller.signal
    }).then(function (res) {
      return res.ok && (res.headers.get("content-type") || "").includes("application/json") ? res.json() : [];
    }).then(function (cards) {
      if (studyPrefetch !== request || !session.isConnected) return;
      var buffer = new Map(), previous = item;
      cards.forEach(function (card) {
        var page = new DOMParser().parseFromString('<body class="in-session"><main>' + card.html + '</main>', "text/html");
        page.title = doc.title;
        buffer.set(id + ":" + previous, page);
        previous = card.item;
      });
      studyBuffer = buffer;
    }).catch(function () {
      // A missed prefetch leaves the normal server-rendered transition available.
    }).finally(function () {
      if (studyPrefetch === request) {
        studyPrefetch = null;
        var current = $("[data-session]");
        if (current && current !== session && !$("[data-unconfirmed-card]")) prefetchStudy(current);
      }
    });
  }

  function initNext(form) {
    var next = $("[data-next]", form), again = $("[data-again]");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (next.disabled) return;
      var extra = e.submitter && e.submitter.name === "again" ? { again: "1" } : null;
      var session = form.closest("[data-session]");
      var key = session.dataset.studyId + ":" + session.dataset.feedbackCard;
      var cached = !extra && !next.hasAttribute("data-last") && studyBuffer.get(key);
      hold(next);
      var giveBack = setAside([again].concat($$("[data-snooze], [data-delete], [data-edit-save]")));
      var pending;
      var fail = function () {
        if (pending && pending.isConnected) {
          var retry = doc.createElement("button");
          retry.type = "button";
          retry.className = "link";
          retry.textContent = "Retry opening card";
          retry.addEventListener("click", function () {
            tell($("[data-status]", pending), "");
            send();
          }, { once: true });
          tell($("[data-status]", pending), [doc.createTextNode("Couldn't confirm this card. "), retry]);
          $("[data-status]", pending).setAttribute("data-failed", "");
          return;
        }
        if (!form.isConnected) return;
        release(next);
        giveBack();
        tell($("[data-next-status]"), "Couldn't open the next card just now. Try again.");
        nudge(next);
      };
      var expected;
      function send() {
        post(form, extra, 15000).then(function (r) {
          if (!r.ok) { fail(); return; }
          if (!pending) {
            if (form.isConnected) swap(r.html, r.url, { vt: "card" });
            return;
          }
          if (!pending.isConnected) return;
          var actual = new DOMParser().parseFromString(r.html, "text/html");
          if ($("[data-session]", actual)?.outerHTML === expected) {
            pending.removeAttribute("data-unconfirmed-card");
            giveBack();
            prefetchStudy(pending);
            return;
          }
          var updated = $("[data-session]", actual);
          var samePrompt = updated && updated.dataset.studyId === pending.dataset.studyId &&
            updated.dataset.feedbackCard === pending.dataset.feedbackCard &&
            $("[data-asking] .prompt", updated)?.innerHTML === $("[data-asking] .prompt", pending)?.innerHTML;
          swap(actual, r.url, { draft: samePrompt ? $("[data-answer-input]", pending).value : undefined });
        }, fail);
      }
      if (cached) {
        studyBuffer.delete(key);
        var prepared = $("[data-session]", cached);
        expected = prepared.outerHTML;
        prepared.setAttribute("data-unconfirmed-card", "");
        swap(cached, "/study?on=1");
        pending = $("[data-unconfirmed-card]");
        giveBack = setAside($$("[data-check], [data-reveal], [data-snooze], [data-delete]", pending));
      }
      send();
    });
  }

  // ---- Draft rows --------------------------------------------------------

  function initRows() {
    var rows = $$("[data-row]");
    if (!rows.length) return;
    rows.forEach(function (row) {
      row.addEventListener("keydown", function (e) {
        if (e.target !== row || e.metaKey || e.ctrlKey || e.altKey) return;
        var all = $$("[data-row]");
        var i = all.indexOf(row);
        var key = e.key.toLowerCase();
        if (key === "j" || e.key === "ArrowDown") { e.preventDefault(); (all[i + 1] || row).focus(); }
        else if (key === "k" || e.key === "ArrowUp") { e.preventDefault(); (all[i - 1] || row).focus(); }
        else if (key === "a") { e.preventDefault(); decide(row, $("form[data-approve]", row), i); }
        else if (key === "d") { e.preventDefault(); decide(row, $("form[data-dismiss]", row), i); }
      });
      $$("form", row).forEach(function (form) {
        form.addEventListener("submit", function (e) {
          e.preventDefault();
          decide(row, form, $$("[data-row]").indexOf(row));
        });
      });
    });
  }

  // decide approves or dismisses a row: it collapses upward, then the
  // page is brought in line with the server.
  function decide(row, form, index) {
    if (row.dataset.busy) return;
    row.dataset.busy = "1";
    row.style.maxHeight = row.offsetHeight + "px";
    row.offsetHeight; // settle the starting height before collapsing
    row.classList.add("is-leaving");
    var wait = new Promise(function (resolve) { setTimeout(resolve, 120); });
    Promise.all([post(form), wait]).then(function (r) {
      swap(r[0].html, r[0].url);
      var all = $$("[data-row]");
      if (all.length) all[Math.min(index, all.length - 1)].focus();
    }).catch(function () { form.submit(); });
  }

  // A draft being written: bring in the ideas as they are ready.
  var polling = 0;
  function initDraft() {
    clearTimeout(polling);
    if (!$("[data-drafting]")) return;
    polling = setTimeout(function () {
      fetch(location.href, { credentials: "same-origin" }).then(function (res) { return res.text(); }).then(function (html) {
        if (!$("[data-drafting]")) return;
        var focused = doc.activeElement && doc.activeElement.closest && doc.activeElement.closest("[data-row]");
        var index = focused ? $$("[data-row]").indexOf(focused) : -1;
        swap(html, location.href);
        if (index >= 0) { var all = $$("[data-row]"); if (all[index]) all[index].focus(); }
      }).catch(function () { initDraft(); });
    }, 700);
  }

  // ---- Create: the composer and its example prompts ----------------------

  // The field is about six lines tall and grows with what is typed or
  // pasted, up to the CSS max-height (then it scrolls). Cmd/Ctrl+Enter
  // sends; a plain Enter is a new line. Tapping an example fills the field
  // (each is a plain link without script).
  function initExamples() {
    var input = $("[data-ask-input]");
    if (!input) return;
    var grow = function () {
      input.style.height = "auto";
      var max = parseFloat(getComputedStyle(input).maxHeight) || Infinity;
      var h = input.scrollHeight + (input.offsetHeight - input.clientHeight);
      input.style.height = Math.min(h, max) + "px";
    };
    input.addEventListener("input", grow);
    grow();
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        if (input.form.reportValidity()) input.form.requestSubmit();
      }
    });
    $$("[data-example]").forEach(function (a) {
      a.addEventListener("click", function (e) {
        e.preventDefault();
        input.value = a.getAttribute("data-example");
        grow();
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      });
    });
  }

  // ---- Create: Import a deck (S106-3, S113-2) ------------------------------

  // A file over 20 MiB is refused in words before it is sent. Otherwise
  // "Import" is disabled and reads "importing", with the 2 px progress line
  // under it. With script the file is sent by fetch, so a refusal is said
  // in words under the form with the idea title and the chosen file still
  // there, ready to try again; an import that goes through opens where the
  // server sends it (Library on the idea, or the draft). Without script the
  // form posts as usual and the server keeps the idea title.
  var IMPORT_BROKE = "Couldn't import that just now. Your file and idea title are still here; try again.";
  function initImport() {
    var form = $("[data-import-form]");
    if (!form) return;
    var status = $("[data-import-status]", form);
    var button = $("[data-import-submit]", form);
    var progress = $("[data-import-progress]", form);
    var file = form.querySelector('input[type="file"]');
    var refuse = function (text) {
      var err = doc.createElement("span");
      err.className = "field-error";
      err.textContent = text;
      tell(status, [err]);
      status.setAttribute("data-refused", "");
    };
    var stop = function () {
      release(button);
      if (progress) progress.hidden = true;
    };
    form.addEventListener("submit", function (e) {
      var f = file && file.files && file.files[0];
      if (held(button)) { e.preventDefault(); return; }
      if (f && f.size > 20 * 1024 * 1024) {
        e.preventDefault();
        refuse("That file is larger than 20 MiB. Split it and import the parts.");
        nudge(button);
        return;
      }
      status.removeAttribute("data-refused");
      if (!window.fetch || !window.FormData || !window.DOMParser) {
        // The plain post: disable after the submit has been dispatched.
        setTimeout(function () { hold(button, "importing", { now: true, live: status }); if (progress) progress.hidden = false; }, 0);
        return;
      }
      e.preventDefault();
      var body = new FormData(form);
      hold(button, "importing", { now: true, live: status });
      if (progress) progress.hidden = false;
      fetch(form.action, {
        method: "POST", body: body, credentials: "same-origin", headers: { "X-Requested-With": "fetch" }
      }).then(function (res) { return res.text().then(function (html) {
        var page = new DOMParser().parseFromString(html, "text/html");
        var refused = $("[data-import-status][data-refused]", page);
        if (refused) {
          stop();
          refuse(refused.textContent.trim());
          nudge(button);
          return;
        }
        if (!res.ok) throw new Error("import failed");
        location.assign(res.url);
      }); }).catch(function () {
        stop();
        refuse(IMPORT_BROKE);
        nudge(button);
      });
    });
  }

  // ---- Settings: Download Markdown, CSV or JSON (S113-2) -------------------

  // Each link fetches its file: it reads "preparing" (after 400 ms) until
  // the download begins, and a failure says "Couldn't prepare that
  // download. Try again." beside it. Without script (or with a modifier
  // key) it is a plain download link.
  var DOWNLOAD_BROKE = "Couldn't prepare that download. Try again.";
  function initDownloads() {
    var status = $("[data-download-status]");
    $$("a[data-download]").forEach(function (a) {
      a.addEventListener("click", function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
        if (!window.fetch || !window.URL || !URL.createObjectURL) return;
        e.preventDefault();
        if (held(a)) return;
        tell(status, "");
        hold(a, "preparing", { live: status });
        fetch(a.href, { credentials: "same-origin" }).then(function (res) {
          if (!res.ok || res.redirected) throw new Error("export failed");
          var m = /filename="?([^";]+)"?/.exec(res.headers.get("Content-Disposition") || "");
          return res.blob().then(function (blob) {
            var url = URL.createObjectURL(blob), link = doc.createElement("a");
            link.href = url;
            link.download = m ? m[1] : "scry-export";
            link.hidden = true;
            doc.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
            release(a);
          });
        }).catch(function () {
          release(a);
          tell(status, DOWNLOAD_BROKE);
          nudge(a);
        });
      });
    });
  }

  // ---- Settings: appearance applies at once ------------------------------

  // Choosing a mode changes the page immediately, and saves it as well.
  // Saves are serialized: one POST is in flight at a time, and changes made
  // while it runs coalesce into a single follow-up carrying the latest
  // selection, so rapid switching always persists the mode last chosen.
  // If the learner leaves (or hides) the page while that follow-up is still
  // waiting, it is sent at once as a keepalive request, which outlives the
  // page, so the last choice is never lost to a quick navigation.
  //
  // Each choice is numbered when it is made, with no clock involved: every
  // page load makes its own tab token and counts its choices from 1, and
  // each choice's POST freezes { theme, tab, number }. Within one tab the
  // server applies a save only when it is newer than that tab's stored one,
  // so an earlier POST held up on the way and overtaken by this page's own
  // keepalive flush cannot overwrite the later mode. Saves from other tabs,
  // other devices (whatever their clocks) and plain Saves always apply:
  // across tabs the last save to arrive wins.
  // [S140-1] The browser and home-screen bars follow the one applying
  // <meta name="theme-color">: the page colour of the mode actually drawn.
  // A Settings mode gets one unconditional tag; "Follow my system" gets
  // the light/dark pair, of which exactly one applies. Changed at once
  // with the mode, before the save reaches the server.
  var THEME_PAGE = { light: "#FFFFFF", dark: "#12101A" };
  function syncThemeColor(theme) {
    var head = doc.head;
    if (!head) return;
    $$('meta[name="theme-color"]').forEach(function (m) { m.parentNode.removeChild(m); });
    var anchor = $('meta[name="color-scheme"]');
    function add(content, media) {
      var m = doc.createElement("meta");
      m.setAttribute("name", "theme-color");
      m.setAttribute("content", content);
      if (media) m.setAttribute("media", media);
      m.setAttribute("data-theme-color", "");
      head.insertBefore(m, anchor ? anchor.nextSibling : head.firstChild);
      anchor = m;
    }
    if (THEME_PAGE[theme]) add(THEME_PAGE[theme]);
    else {
      add(THEME_PAGE.light, "(prefers-color-scheme: light)");
      add(THEME_PAGE.dark, "(prefers-color-scheme: dark)");
    }
  }

  // [S140-1] Whole pixels on a phone: the mark, the wordmark, the trial line
  // and each navigation icon and label sit on whole CSS pixels. Text widths
  // are fractional, so whatever follows or is centred beside them can land
  // between pixels; each is moved by its own fraction with a relative
  // offset (left/top, never a transform), measured again whenever the
  // header's size or the fonts change. Desktop is left exactly as it is.
  var SNAP = ".wordmark, .mark, .wordmark-text, .trial-chip, .nav .icon, .top:not(.top-app) .nav > a";
  var phone = window.matchMedia ? window.matchMedia("(max-width: 760px)") : null;
  function snapHeader() {
    var top = $("header.top");
    if (!top) return;
    var els = $$(SNAP, top);
    els.forEach(function (el) { el.style.left = ""; el.style.top = ""; });
    if (!phone || !phone.matches) return;
    // In document order, so an element is measured after any snapped
    // ancestor (a bare Sign in link) has moved.
    els.forEach(function (el) {
      var r = el.getBoundingClientRect();
      // Layout positions are multiples of 1/64 px, so the offsets are too.
      var dx = Math.round((Math.round(r.left) - r.left) * 64) / 64, dy = Math.round((Math.round(r.top) - r.top) * 64) / 64;
      if (dx) el.style.left = dx + "px";
      if (dy) el.style.top = dy + "px";
    });
  }
  function initSnap() {
    snapHeader();
    var top = $("header.top");
    if (top && window.ResizeObserver) new ResizeObserver(function () { snapHeader(); }).observe(top);
    if (phone && phone.addEventListener) phone.addEventListener("change", snapHeader);
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(snapHeader);
    window.addEventListener("load", snapHeader);
    window.addEventListener("pageshow", snapHeader);
  }

  var themeFlush = null;
  function initTheme() {
    var form = $("[data-theme-form]");
    themeFlush = null;
    if (!form) return;
    var saving = false, pending = false, latest = null;
    const tabId = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + "-" + String(Math.random()).slice(2));
    let seq = 0;
    // The body is built when the POST is sent, from the choice it carries.
    function body(choice) {
      var b = new URLSearchParams(new FormData(form));
      b.set("theme", choice.theme);
      b.set("theme_tab", choice.tabId);
      b.set("theme_seq", String(choice.seq));
      return b;
    }
    function saveTheme() {
      if (saving) { pending = true; return; }
      saving = true;
      pending = false;
      fetch(form.action, {
        method: "POST", body: body(latest), credentials: "same-origin",
        headers: { "X-Requested-With": "fetch" }
      }).catch(function () { /* the Save button still posts the plain way */ })
        .then(function () {
          saving = false;
          if (pending) saveTheme();
        });
    }
    themeFlush = function () {
      if (!pending) return;
      pending = false; // sent once: the in-flight save's follow-up is now moot
      try {
        fetch(form.action, {
          method: "POST", body: body(latest), keepalive: true, credentials: "same-origin",
          headers: { "X-Requested-With": "fetch" }
        }).catch(function () {});
      } catch (err) { /* nothing else to try */ }
    };
    $$("input[name=theme]", form).forEach(function (radio) {
      radio.addEventListener("change", function () {
        if (!radio.checked) return;
        if (radio.value === "system") doc.documentElement.removeAttribute("data-theme");
        else doc.documentElement.setAttribute("data-theme", radio.value);
        syncThemeColor(radio.value);
        seq += 1;
        latest = { theme: radio.value, tabId: tabId, seq: seq };
        saveTheme();
      });
    });
  }

  window.addEventListener("pagehide", function () { if (themeFlush) themeFlush(); });
  doc.addEventListener("visibilitychange", function () {
    if (doc.visibilityState === "hidden" && themeFlush) themeFlush();
  });

  // ---- Bridge cards (Slice 75) --------------------------------------------

  // "Build bridge cards" waits on the model: the button says "building" in
  // mono and is disabled once the form is sent, so a second press does
  // nothing (like "explaining" on Ask Why?; no spinner, nothing loops).
  // In the preview, "Remove" takes a drafted bridge out in place; without
  // script it posts and the preview comes back without that row. The last
  // row cannot be removed: cancel instead.
  function initBridges() {
    $$("form[data-bridge-build]").forEach(function (form) {
      form.addEventListener("submit", function (e) {
        var button = $("[data-build-bridges]", form), label = $("[data-build-label]", form);
        if (form.dataset.sent === "1") { e.preventDefault(); return; }
        form.dataset.sent = "1";
        if (button) {
          button.setAttribute("aria-busy", "true");
          setTimeout(function () { if (form.dataset.sent === "1") button.disabled = true; }, 0);
        }
        if (label) {
          if (!label.dataset.idle) label.dataset.idle = label.textContent;
          label.textContent = "building";
        }
      });
    });
    var list = $("[data-bridge-list]");
    if (!list) return;
    function renumber() {
      var cards = $$("[data-bridge-card]", list);
      cards.forEach(function (card, i) {
        var n = String(i + 1);
        var num = $("[data-bridge-num]", card);
        if (num) num.textContent = "Bridge " + n;
        var name = $("[data-bridge-remove-name]", card);
        if (name) name.textContent = " bridge " + n;
        var drop = $("[data-bridge-remove]", card);
        if (drop) { drop.value = String(i); drop.hidden = cards.length < 2; }
        var q = $("[data-bridge-q]", card), a = $("[data-bridge-a]", card);
        var ql = $("[data-bridge-q-label]", card), al = $("[data-bridge-a-label]", card);
        if (q && ql) { q.id = "bridge-q-" + i; ql.htmlFor = q.id; }
        if (a && al) { a.id = "bridge-a-" + i; al.htmlFor = a.id; }
      });
    }
    $$("[data-bridge-remove]", list).forEach(function (button) {
      button.addEventListener("click", function (e) {
        e.preventDefault();
        var cards = $$("[data-bridge-card]", list);
        if (cards.length < 2) return;
        var card = button.closest("[data-bridge-card]");
        var index = cards.indexOf(card);
        card.parentNode.removeChild(card);
        renumber();
        var left = $$("[data-bridge-card]", list);
        var focus = left[Math.min(index, left.length - 1)];
        var target = focus && ($("[data-bridge-remove]:not([hidden])", focus) || $("[data-bridge-q]", focus));
        if (target) target.focus();
      });
    });
    renumber();
  }

  // A page restored from the back/forward cache comes back as it was left:
  // give a sent bridge form back, like the busy forms above.
  function bridgeBuildReset(form) {
    var button = $("[data-build-bridges]", form), label = $("[data-build-label]", form);
    form.removeAttribute("data-sent");
    if (button) { button.disabled = false; button.removeAttribute("aria-busy"); }
    if (label && label.dataset.idle) label.textContent = label.dataset.idle;
  }
  window.addEventListener("pageshow", function (e) {
    if (e.persisted) $$("form[data-bridge-build][data-sent]").forEach(bridgeBuildReset);
  });

  // ---- Learn stage ------------------------------------------------------
  //
  // Teach me, and every step of the Learn stage, posts by fetch and swaps
  // the stage in place (a 200 ms fade and rise, nothing under reduced
  // motion). The server renders every step whole, so cached content
  // appears with no loading flash; the Thinking waveform shows only after 400 ms.
  function teachMe(form, button, status) {
    hold(button);
    var giveBack = setAside($$("[data-check], [data-reveal]", form));
    var fail = function (nodes) {
      release(button);
      giveBack();
      tell(status, nodes || "Couldn't open the lesson just now. Try again.");
      status.setAttribute("data-failed", "");
    };
    post(form, null, 90000, button.formAction).then(function (r) {
      if (!r.ok) { fail(statusFrom(r.html)); return; }
      swap(r.html, r.url, { top: true, vt: "card" });
    }, function () { fail(); });
  }

  var learnFocus = null;
  function initLearn() {
    var stage = $("[data-learn]");
    if (!stage) return;
    var input = $("[data-learn-input]", stage);
    if (input) {
      growAnswer = answerField(input);
      input.addEventListener("keydown", function (e) {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          input.form.requestSubmit($("[data-learn-submit]", input.form));
        } else if (e.key === "?" && input.value === "") {
          e.preventDefault();
          var stuck = $("[data-learn-stuck]", stage);
          if (stuck) stuck.form.requestSubmit(stuck);
        }
      });
    }
    var compare = $("[data-learn-compare]", stage);
    if (compare) compare.addEventListener("click", function () {
      var ask = $("[data-learn-ask]", stage);
      ask.value = "Compare it to ";
      ask.focus();
      ask.setSelectionRange(ask.value.length, ask.value.length);
    });
    $$("form[data-learn-form]", stage).forEach(function (form) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        if (stage.hasAttribute("data-busy")) return;
        var kind = form.getAttribute("data-learn-form");
        var button = e.submitter || $("button", form);
        var extra = null;
        if (button && button.name) { extra = {}; extra[button.name] = button.value; }
        if (kind === "ask" && !extra && !$("[data-learn-ask]", form).value.trim()) {
          $("[data-learn-ask]", form).focus();
          return;
        }
        stage.setAttribute("data-busy", "");
        hold(button);
        var status = $("[data-learn-status]", stage);
        if (input) input.readOnly = true;
        var started = clock();
        var slow = status ? setTimeout(function () { thinking(status, "Thinking", started); }, WAIT_DELAY) : 0;
        var failed = function () {
          clearTimeout(slow);
          stage.removeAttribute("data-busy");
          release(button);
          if (input) input.readOnly = false;
          if (status) { tell(status, "Couldn't reach the tutor just now. Your answer is still here; try again."); status.setAttribute("data-failed", ""); }
          else nudge(button);
        };
        post(form, extra, 60000).then(function (r) {
          // Only a Study page replaces the stage: an error page (a 404, a
          // refused request) keeps the learner's question and answer.
          if (!r.ok && r.html.indexOf("data-learn") < 0 && r.html.indexOf("data-session-done") < 0) { failed(); return; }
          clearTimeout(slow);
          learnFocus = kind === "ask" ? "ask" : null;
          swap(r.html, r.url, { top: kind !== "ask", vt: kind === "ask" ? null : "card" });
        }, failed);
      });
    });
    if (learnFocus === "ask") {
      learnFocus = null;
      var ask = $("[data-learn-ask]", stage);
      var thread = $("[data-learn-thread]", stage);
      if (thread && thread.lastElementChild) thread.lastElementChild.scrollIntoView({ block: "nearest", behavior: still.matches ? "auto" : "smooth" });
      if (ask) ask.focus({ preventScroll: true });
    }
    var plate = $("[data-plate-pending]", stage);
    if (plate) drawPlate(stage, plate);
  }

  // A pending Learn plate: ask the same-origin image pipeline for it,
  // waiting out "Still drawing" (409 + Retry-After) a few times. The
  // frame already holds the plate's 4:3 space, so the diagram is decoded
  // first and then replaces the skeleton in place: nothing moves (CLS 0).
  // On failure the plate's column closes and the text takes the width.
  function drawPlate(stage, plate) {
    var frame = $("[data-plate-frame]", plate);
    var words = $("[data-plate-words]", plate);
    var body = new URLSearchParams({ csrf: $("input[name=csrf]", stage).value, item_id: stage.dataset.item }).toString();
    var tries = 0;
    var slow = setTimeout(function () { if (words && plate.isConnected) words.textContent = "Still drawing. The idea stands on its own meanwhile."; }, 12000);
    var give = function () {
      clearTimeout(slow);
      if (!plate.isConnected) return;
      var teach = plate.closest(".learn-teach");
      if (teach) teach.classList.remove("has-plate");
      plate.remove();
    };
    var ask = function () {
      var ctl = window.AbortController ? new AbortController() : null;
      var timer = ctl ? setTimeout(function () { ctl.abort(); }, 90000) : 0;
      fetch("/study/learn/plate", { method: "POST", body: body, credentials: "same-origin", signal: ctl && ctl.signal,
        headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" } })
        .then(function (res) {
          clearTimeout(timer);
          if (res.status === 409 && ++tries < 8) {
            var wait = Math.min(Math.max(Number(res.headers.get("Retry-After")) || 3, 1), 10);
            setTimeout(function () { if (plate.isConnected) ask(); }, wait * 1000);
            return null;
          }
          return res.ok ? res.json() : Promise.reject();
        })
        .then(function (j) {
          if (!j) return;
          if (!j.url) return Promise.reject();
          var img = new Image(1024, 1024);
          img.alt = j.alt || "";
          img.decoding = "async";
          img.src = j.url;
          return (img.decode ? img.decode() : Promise.resolve()).then(function () {
            clearTimeout(slow);
            if (!plate.isConnected) return;
            var link = doc.createElement("a");
            link.className = "plate-zoom";
            link.href = j.url; link.target = "_blank"; link.rel = "noopener";
            link.setAttribute("data-plate-zoom", "");
            img.setAttribute("data-plate-arrived", "");
            var hint = doc.createElement("span");
            hint.className = "plate-zoom-hint";
            hint.setAttribute("aria-hidden", "true");
            hint.innerHTML = EXPAND_ICON;
            var sr = doc.createElement("span");
            sr.className = "sr";
            sr.textContent = "Enlarge diagram";
            link.append(img, hint, sr);
            frame.replaceChildren(link);
            plate.removeAttribute("data-plate-pending");
            plate.removeAttribute("aria-busy");
          });
        })
        .catch(function () { clearTimeout(timer); give(); });
    };
    ask();
  }

  // The expand icon, the same fixed markup icons.go draws (trusted, never
  // built from learner or model text).
  var EXPAND_ICON = '<svg class="icon icon-expand" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M14.5 4.5h5v5M9.5 19.5h-5v-5M19.5 4.5l-5.75 5.75M4.5 19.5l5.75-5.75"/></svg>';
  var CLOSE_ICON = '<svg class="icon icon-remove" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>';

  // Enlarge a Learn plate in place: one modal dialog with the same image
  // as large as the window allows and its caption. Escape, the close
  // button or a click on the backdrop closes it, and focus returns to the
  // plate. Without script the plate is a plain link to the image.
  doc.addEventListener("click", function (e) {
    var link = e.target.closest && e.target.closest("[data-plate-zoom]");
    if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    var dialog = doc.createElement("dialog");
    if (typeof dialog.showModal !== "function") return;
    e.preventDefault();
    var shown = $("img", link);
    var caption = link.closest("figure") && $("figcaption", link.closest("figure"));
    dialog.className = "plate-dialog";
    dialog.setAttribute("aria-label", "Diagram");
    var inner = doc.createElement("div");
    inner.className = "plate-dialog-inner";
    var img = doc.createElement("img");
    img.src = shown.currentSrc || shown.src; img.alt = shown.alt;
    var bar = doc.createElement("div");
    bar.className = "plate-dialog-bar";
    var note = doc.createElement("p");
    note.className = "meta";
    note.textContent = caption ? caption.textContent : "";
    var close = doc.createElement("button");
    close.type = "button";
    close.className = "btn btn-small plate-dialog-close";
    close.innerHTML = CLOSE_ICON;
    close.append("Close");
    bar.append(note, close);
    inner.append(img, bar);
    dialog.append(inner);
    close.addEventListener("click", function () { dialog.close(); });
    dialog.addEventListener("click", function (ev) { if (ev.target === dialog) dialog.close(); });
    dialog.addEventListener("close", function () { dialog.remove(); if (link.isConnected) link.focus({ preventScroll: true }); });
    doc.body.append(dialog);
    dialog.showModal();
    close.focus();
  });

  // Learn keys outside fields: ? and T are the one stuck action, Show me
  // (? is Teach me on a waiting card).
  doc.addEventListener("keydown", function (e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat || typing(e.target) || e.target.closest("#feedback-sheet, #concept-tutor")) return;
    var target = null;
    if (e.key === "?") target = $("[data-learn-stuck]") || $("[data-teach]");
    else if (e.key === "t" || e.key === "T") target = $("[data-learn-stuck]");
    if (!target) return;
    e.preventDefault();
    if (target.form) target.form.requestSubmit(target); else target.click();
  });

  // Step diagrams: the first time a page, or a Learn stage swapped in
  // place, shows one, load the vendored Rough.js and then the engine (same
  // origin, versioned URLs from the figure). diagram.js mounts every
  // diagram on the page when it runs, and again on each later call here.
  var diagramLoad = null;
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var script = doc.createElement("script");
      script.src = src;
      script.onload = resolve;
      script.onerror = reject;
      doc.head.append(script);
    });
  }
  function initDiagrams() {
    var fig = $("[data-diagram]") || $("[data-diagram-warm]");
    if (!fig) return;
    if (window.ScryDiagram) { window.ScryDiagram.mountAll(doc); return; }
    if (diagramLoad) return;
    diagramLoad = loadScript(fig.dataset.roughSrc).then(function () { return loadScript(fig.dataset.engineSrc); })
      .catch(function () {
        diagramLoad = null;
        $$("[data-diagram]").forEach(function (f) { f.setAttribute("data-diagram-failed", ""); });
      });
  }

  function init() {
    initTZ();
    initExamples();
    initImport();
    initDownloads();
    initTheme();
    initShelf();
    initBusy();
    initStudy();
    initLearn();
    initDiagrams();
    initShortcuts();
    initRows();
    initDraft();
    initBridges();
  }

  initSnap();
  init();
  frameReview();
})();

// ---- Landing: the Study Specimen ---------------------------------------
//
// DESIGN.md (Landing, Motion): the one ambient demonstration. The server
// renders the Judged stage and inert step controls, so without this script
// the Specimen is complete and still. With it the steps work, and the
// stages move on (Prompt, Answer, Judged, again) every 4 s with a 200 ms
// cross-fade drawn by app.css, holding while the Specimen is hovered or
// holds focus, and stopping for good once a step is chosen. Under reduced
// motion it never moves on by itself: it rests on Judged.
(function () {
  "use strict";
  var fig = document.querySelector("[data-specimen]");
  if (!fig) return;
  var steps = Array.prototype.slice.call(fig.querySelectorAll("[data-specimen-step]"));
  var stages = Array.prototype.slice.call(fig.querySelectorAll("[data-specimen-stage]"));
  var order = steps.map(function (b) { return b.getAttribute("data-specimen-step"); });
  if (!steps.length || steps.length !== stages.length) return;
  var still = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  var every = 4000, timer = 0, chosen = false, hovered = false, focused = false, current = order.length - 1;
  stages.forEach(function (s) {
    if (s.classList.contains("is-shown")) current = Math.max(0, order.indexOf(s.getAttribute("data-specimen-stage")));
  });

  function show(i) {
    current = i;
    stages.forEach(function (s) { s.classList.toggle("is-shown", s.getAttribute("data-specimen-stage") === order[i]); });
    steps.forEach(function (b, j) { b.setAttribute("aria-pressed", j === i ? "true" : "false"); });
  }
  function hold() {
    if (timer) clearTimeout(timer);
    timer = 0;
  }
  function run() {
    hold();
    if (chosen || hovered || focused || still.matches || document.hidden) return;
    timer = setTimeout(function () {
      timer = 0;
      show((current + 1) % order.length);
      run();
    }, every);
  }

  steps.forEach(function (b, i) {
    b.disabled = false;
    b.addEventListener("click", function () { chosen = true; hold(); show(i); });
  });
  fig.addEventListener("mouseenter", function () { hovered = true; hold(); });
  fig.addEventListener("mouseleave", function () { hovered = false; run(); });
  fig.addEventListener("focusin", function () { focused = true; hold(); });
  fig.addEventListener("focusout", function (e) {
    if (e.relatedTarget && fig.contains(e.relatedTarget)) return;
    focused = false;
    run();
  });
  document.addEventListener("visibilitychange", run);
  if (still.addEventListener) still.addEventListener("change", run);
  run();
})();

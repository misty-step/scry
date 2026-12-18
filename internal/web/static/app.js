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

  // One short label for both sighted readers and the polite live region.
  // The print wave is decoration, even when the lettering stays still.
  function thinking(status, message) {
    var wave = doc.createElement("span");
    wave.className = "think-wave";
    wave.setAttribute("aria-hidden", "true");
    for (var i = 0; i < 12; i++) wave.append(doc.createElement("i"));
    var label = doc.createElement("span");
    label.textContent = message;
    var words = doc.createElement("span"), line = doc.createElement("span");
    words.className = "wait-words";
    line.className = "wait-word thinking";
    line.append(wave, label);
    words.append(line);
    tell(status, [words]);
  }

  var waitPage = 0;
  function thinkAfter(status, message) {
    var page = waitPage;
    return setTimeout(function () {
      if (page === waitPage && status.isConnected) thinking(status, message);
    }, WAIT_DELAY);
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
      waitPage++;
      studyBuffer.clear();
      if ($("[data-unconfirmed-card]")) { location.replace("/study?on=1"); return; }
      prefetchStudy($("[data-session]"));
      $$("[data-waiting]").forEach(release);
      $$("[data-set-aside]").forEach(function (b) { b.disabled = false; b.removeAttribute("data-set-aside"); });
      $$("[data-import-progress]").forEach(function (p) { p.hidden = true; });
      $$(".session .wait-words").forEach(function (w) { w.remove(); });
      $$(".answer-status").forEach(function (row) { row.style.removeProperty("min-block-size"); });
      $$("[data-answer-input]").forEach(function (i) { i.readOnly = false; });
      resetLesson();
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
    var feedback;
    if (opts?.vt === "verdict" && url) {
      var destination = new URL(url, location.href);
      feedback = destination.searchParams.get("feedback");
      destination.searchParams.delete("feedback");
      url = destination.href;
    }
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
      doc.body.className = next.body.className;
      // Update the active navigation destination with the page.
      var nav = $(".nav", next), here = $(".nav");
      if (nav && here && nav.innerHTML !== here.innerHTML) {
        here.innerHTML = nav.innerHTML;
        snapHeader();
      }
      if (url && url !== location.href) history.replaceState(null, "", url);
      init();
      // Only the answer POST supplies this one-time signal. Never start a
      // paid request from page initialization, history or a prefetched card.
      if (feedback) {
        var form = $("[data-explain-form]");
        if (form?.elements.review_id.value === feedback) form.requestSubmit($("[data-explain]"));
      }
      restoreStudyDraft($("[data-session]"));
      var done = $("[data-session-done]");
      // F2: a new waiting card (after Next card, Snooze or Delete) starts at
      // the top too; the longer review's scroll offset never carries over.
      if (done || $("[data-asking]") || (opts && opts.top && $("[data-review], [data-learn]"))) window.scrollTo(0, 0);
      if (frameReview()) return;
      if (done && !done.contains(doc.activeElement)) $("h1", done).focus({ preventScroll: true });
      var focus = $("main [autofocus]");
      if (focus) focus.focus();
    };
    move(opts && opts.vt, apply);
  }

  // move runs a card swap inside a same-document view transition (styled in
  // app.css by html[data-vt]); without one, or under reduced motion, the
  // swap is immediate and the next card still rises in (.is-arriving).
  var activeTransition;
  function move(kind, apply) {
    if (!kind || still.matches) { apply(); return; }
    if (!doc.startViewTransition || doc.hidden) {
      apply();
      var card = kind === "recall" ? $("[data-answer-form]") :
        kind !== "verdict" && $("main .current, main .done, main .empty-state");
      if (card) card.classList.add("is-arriving");
      return;
    }
    root.setAttribute("data-vt", kind);
    // A fast second action can finish the first transition after the next
    // one has started. Only the owner can clear its snapshot names.
    var clear = function () {
      if (activeTransition !== t) return;
      activeTransition = null;
      root.removeAttribute("data-vt");
    };
    var t;
    try { t = doc.startViewTransition(apply); } catch (err) { root.removeAttribute("data-vt"); apply(); return; }
    activeTransition = t;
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
  function initStudyHelp() {
    var phase = $(".study-phase");
    if (phase) {
      var disc = $("summary", phase);
      // Touch and clicks toggle the native disclosure. Only a mouse
      // previews it on approach, so a tap can't flash it open and shut.
      phase.addEventListener("pointerenter", function (e) {
        if (e.pointerType === "mouse") phase.open = true;
      });
      phase.addEventListener("pointerleave", function (e) {
        if (e.pointerType === "mouse" && !disc.matches(":focus-visible")) phase.open = false;
      });
      disc.addEventListener("focus", function () {
        if (disc.matches(":focus-visible")) phase.open = true;
      });
      disc.addEventListener("blur", function () { phase.open = false; });
    }
    var shortcuts = $("[data-shortcuts]");
    if (!shortcuts) return;
    var trigger = $("summary", shortcuts);
    trigger.addEventListener("click", function (e) {
      shortcuts.toggleAttribute("data-instant", e.detail === 0);
    });
    shortcuts.addEventListener("toggle", function () {
      trigger.setAttribute("aria-expanded", String(shortcuts.open));
      if (shortcuts.open) $(".shortcuts-popover", shortcuts).scrollIntoView({block: "nearest"});
    });
  }

  doc.addEventListener("pointerdown", function (e) {
    var help = $('details[name="study-help"][open]');
    if (help && !help.contains(e.target)) help.open = false;
  });
  doc.addEventListener("keydown", function (e) {
    var help = e.key === "Escape" && $('details[name="study-help"][open]');
    if (!help && e.key === "Escape" && !typing(e.target) && !e.target.closest("dialog, #feedback-sheet")) {
      help = $("[data-card-tools][open]") ||
        $('[data-review-more][open] [data-review-materials][open] details[open]') ||
        $('[data-review-more][open] details[name="review-help"][open]') ||
        $("[data-review-more][open]");
    }
    if (!help) return;
    e.preventDefault();
    if (!help.matches(".study-phase")) $("summary", help).focus();
    help.open = false;
  }, true);

  // Let the click land before closing the inline tools. Keep an editor
  // open across outside clicks, including interactions with the idea list.
  doc.addEventListener("click", function (e) {
    var tools = $("[data-card-tools][open]");
    if (tools && !tools.contains(e.target) && !$("[data-edit][open]", tools)) tools.open = false;
  });

  // ---- Global keys -------------------------------------------------------

  var go = { s: "/study", l: "/library", n: "/learn", b: "/billing" };
  function pauseForQuestion() {
    var pause = $("[data-study-pause]");
    if (!pause || !pause.form) return false;
    if (!pause.disabled) pause.form.requestSubmit(pause);
    return true;
  }
  doc.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.button !== 0) return;
    if (e.target.closest(".top .nav a[href='/learn']") && pauseForQuestion()) e.preventDefault();
  });
  var pendingG = 0;
  doc.addEventListener("keydown", function (e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.target.closest("#feedback-sheet")) return;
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
      if (e.key === "n" && pauseForQuestion()) return;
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
        // The optional lesson reuses the draft, but does not grade it.
        if (form.hasAttribute("data-fit-form")) form.dataset.busyText = e.submitter?.hasAttribute("data-teach") ? "Opening…" : "Checking…";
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
    window.scryVoice?.attach(input, setAside);
    if (input.hasAttribute("data-autofocus") && !phone?.matches && !matchMedia("(pointer: coarse)").matches) {
      input.focus({ preventScroll: true });
    }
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
    var el = $("[data-learn-status]", page) || $("[data-answer-form] [data-status]", page);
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

  // Keep the decision in reach on small screens. Measure rendered lines,
  // including explicit line breaks. Never hide a focusable child (e.g. Copy).
  function fitComparison(edited) {
    $$(".review-compare .compare-answer").forEach(function (answer) {
      var cell = answer.parentElement, label = $("dt", cell);
      var toggle = $(".answer-length", label);
      if (toggle && toggle.getAttribute("aria-expanded") === "true" && answer !== edited) return;
      if (toggle) toggle.remove();
      answer.classList.remove("fold-answer", "is-expanded");
      if (answer.querySelector("button, a, [tabindex]")) return;
      var lines = parseFloat(getComputedStyle(answer).lineHeight);
      if (!lines || answer.scrollHeight <= 5 * lines + 1) return;
      toggle = document.createElement("button");
      toggle.className = "answer-length";
      toggle.type = "button";
      var name = label.textContent.toLowerCase();
      function expand(open) {
        answer.classList.toggle("fold-answer", !open);
        toggle.textContent = open ? "Show less" : "Show more";
        toggle.setAttribute("aria-label", toggle.textContent + " of " + name);
        toggle.setAttribute("aria-expanded", String(open));
      }
      toggle.addEventListener("click", function () {
        var open = toggle.getAttribute("aria-expanded") !== "true";
        expand(open);
        answer.classList.toggle("is-expanded", open);
      });
      label.appendChild(toggle);
      expand(false);
    });
  }

  // Switching sections can collapse a long reading above the control.
  // Keep the selected heading and the first lines of text in view.
  function showReadingStart(panel) {
    var header = $("summary", panel), box = header.getBoundingClientRect();
    if (box.top < 0 || box.bottom > innerHeight - 120) header.scrollIntoView({block: "start"});
  }

  function initStudy() {
    enableCodeCopy();
    var session = $("[data-session]");
    if (draftSession !== session?.dataset.studyId) {
      studyDrafts.clear();
      draftSession = session?.dataset.studyId;
    }
    var form = $("[data-answer-form]");
    var nextForm = $("[data-next-form]");
    if (nextForm) {
      initNext(nextForm);
      var comparison = $("[data-review-more]");
      if (comparison) {
        comparison.addEventListener("toggle", function () {
          if (!comparison.open) return;
          fitComparison();
          showReadingStart(comparison);
        });
        $$('details[name="review-help"], details[name="review-source-note"]', comparison).forEach(function (panel) {
          panel.addEventListener("toggle", function () {
            if (panel.open && !panel.closest("details:not([open])")) showReadingStart(panel);
          });
        });
      }
      fitComparison();
    }
    if (!$("[data-unconfirmed-card]")) prefetchStudy($("[data-session]"));
    initExplain();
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
    // its text and height. The waveform appears after 400 ms.
    // If grading cannot finish, or no answer comes back, the line says so,
    // the field nudges once and keeps the answer exactly as written, and
    // Enter retries.
    form.addEventListener("submit", function (e) {
      if (e.submitter?.hasAttribute("data-study-pause")) {
        if (check.disabled || input.readOnly) e.preventDefault();
        return; // ordinary form post to /study/pause, never a grade
      }
      e.preventDefault();
      if (check.disabled) return;
      if (e.submitter && e.submitter.hasAttribute("data-teach")) { teachMe(form, e.submitter, status); return; }
      var revealing = reveal && e.submitter === reveal;
      var trigger = revealing ? reveal : check;
      hold(trigger);
      var giveBack = setAside($$(studyActions).filter(function (b) { return b !== trigger; }));
      input.readOnly = true;
      // A retry can start with a multiline error in the live region.
      // Keep that space until the request settles, too.
      var statusRow = status.parentElement;
      statusRow.style.minBlockSize = statusRow.getBoundingClientRect().height + "px";
      var slow = 0;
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
      slow = thinkAfter(status, revealing ? "Revealing answer" : "Checking answer");
      post(form, revealing ? { reveal: "1" } : null, 90000).then(function (r) {
        if (!r.ok) { fail(statusFrom(r.html)); return; }
        settle();
        swap(r.html, r.url, { top: true, vt: "verdict" });
      }, function () { fail(); });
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
    var details = $("[data-review-more]");
    var followUp = $("[data-review-ask]", block);
    if (followUp) initReviewAsk(followUp, block);
    function open(value) {
      if (value) details.open = false;
      block.hidden = !value;
      button.setAttribute("aria-expanded", String(value));
    }
    details.addEventListener("toggle", function () {
      if (details.open) open(false);
    });
    button.closest(".verdict").addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !block.hidden) {
        open(false);
        button.focus();
        e.preventDefault();
      }
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (e.submitter !== retry && !block.hidden) { open(false); return; }
      open(true);
      if (waiting) return;
      if (out.textContent.trim() && e.submitter !== retry) return;
      waiting = true;
      retry.setAttribute("aria-disabled", "true");
      button.setAttribute("aria-busy", "true");
      note.textContent = "";
      var slow = thinkAfter(note, "Explaining");
      function settled() {
        clearTimeout(slow);
        waiting = false;
        button.removeAttribute("aria-busy");
        retry.removeAttribute("aria-disabled");
      }
      function fail() {
        settled();
        note.textContent = "Couldn't explain that just now. Try again.";
        retry.hidden = false;
      }
      fetch(form.action, {
        method: "POST", body: new URLSearchParams(new FormData(form)), credentials: "same-origin",
        signal: window.AbortSignal?.timeout?.(30000),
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

  // A reply belongs to the question that prompted it. Leave the verdict,
  // Next and any open comparison alone while the tutor is working.
  function initReviewAsk(form, block) {
    var input = form.elements.ask, send = $("button", form), status = $("#ask-status", block);
    block.addEventListener("submit", async function (e) {
      const direct = e.target === form && e.submitter?.hasAttribute("formaction");
      if (!direct && !e.target.hasAttribute("data-keep-question")) return;
      e.preventDefault();
      if (input.readOnly) return;
      const button = e.submitter || $("button", e.target);
      const body = new URLSearchParams(new FormData(e.target));
      input.readOnly = true;
      hold(button);
      status.textContent = "Saving…";
      try {
        const response = await fetch("/study/keep", {method: "POST", body,
          headers: {Accept: "application/json"}, redirect: "error", signal: window.AbortSignal?.timeout?.(15000)});
        if (!response.ok || !(await response.json()).saved) throw new Error();
        if (direct) input.value = "";
        status.textContent = "Saved in Topics.";
      } catch (_) {
        status.textContent = "Couldn’t save that question. Try again.";
      } finally {
        input.readOnly = false;
        release(button);
        if (direct) input.focus();
      }
    });
    form.addEventListener("submit", async function (e) {
      if (e.submitter?.hasAttribute("formaction")) return;
      e.preventDefault();
      if (input.readOnly || !input.value.trim()) return;
      input.readOnly = true;
      hold(send);
      status.textContent = "";
      var slow = thinkAfter(status, "Answering");
      try {
        var result = await post(form, null, 30000);
        if (!form.isConnected) return;
        var page = new DOMParser().parseFromString(result.html, "text/html");
        var answer = $("[data-review-thread]", page);
        if (!result.ok || !$("[data-last-reply]", page) ||
            $("[data-review-ask]", page)?.elements.review_id.value !== form.elements.review_id.value) {
          status.textContent = $("#ask-status", page)?.textContent || "Couldn't answer that just now. Try again.";
          return;
        }
        $("[data-review-thread]", block).replaceChildren(...answer.childNodes);
        status.textContent = "";
        input.value = "";
      } catch (_) {
        status.textContent = "Couldn't answer that just now. Try again.";
      } finally {
        clearTimeout(slow);
        input.readOnly = false;
        release(send);
      }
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
    var idea = form.elements.idea, list = $("[data-edit-ideas]", form), suggestTimer;
    if (idea && list) idea.addEventListener("input", function (e) {
      clearTimeout(suggestTimer);
      if (e.isComposing) return;
      var query = idea.value.trim();
      suggestTimer = setTimeout(async function () {
        if (!form.isConnected || doc.activeElement !== idea) return;
        try {
          var res = await fetch("/study/ideas?" + new URLSearchParams({ q: query }));
          if (!res.ok) return;
          var names = await res.json();
          if (!form.isConnected || idea.value.trim() !== query) return;
          list.replaceChildren(...names.map(function (name) { return new Option("", name); }));
        } catch (_) {
          // A lookup is optional. Any existing or new name still saves.
        }
      }, 160);
    });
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
      if (save.disabled) return;
      hold(save, "saving", { live: failed });
      var giveBack = setAside($$(studyActions));
      clearErrors();
      status.hidden = true;
      var refuse = function (text, field) {
        release(save);
        giveBack();
        var el = $("[data-edit-error='" + field + "']", form) || errors[0];
        el.textContent = text; el.hidden = false;
        el.parentNode.classList.add("has-error");
        var input = form.elements[el.getAttribute("data-edit-error")];
        if (input) { input.setAttribute("aria-invalid", "true"); input.focus(); }
      };
      var broke = function (text) {
        release(save);
        giveBack();
        tell(failed, text || "Couldn't save that just now. Your edits are still here.");
        nudge(save);
      };
      fetch(form.action, {
        method: "POST", body: new URLSearchParams(new FormData(form)), credentials: "same-origin",
        headers: { "Accept": "application/json" }
      }).then(function (res) { return res.json().then(function (j) {
        if (res.ok && j.saved) { giveBack(); saved(j); return; }
        if (res.ok && j.field) { refuse(j.error, j.field); return; }
        broke(res.status < 500 && j.error ? j.error : "");
      }, function () { broke(); }); }, function () { broke(); });
    });
    function saved(j) {
      release(save);
      tell(failed, "");
      // An edited lead can wrap differently: keep the form in place.
      var before = save.getBoundingClientRect().top;
      // An edited reference replaces the old contrast in the reading column.
      var teaching = $("[data-review-teaching]");
      if (teaching) {
        var reference = $("[data-core-answer]").parentElement;
        var lead = doc.createElement("dl");
        lead.className = "compare review-compare";
        lead.appendChild(reference);
        teaching.replaceWith(lead);
        $("[data-review-more] .review-compare").classList.add("attempt");
      }
      $("[data-explain-provenance]")?.classList.replace("sr", "meta");
      $$("[data-canonical]").forEach(function (el) { el.innerHTML = j.answer_html; });
      $$("[data-same-answer]").forEach(function (el) { el.hidden = false; });
      $("[data-reminder]")?.remove();
      $$("[data-extended-prompt]").forEach(function (el) { el.innerHTML = j.prompt_html; });
      var prompt = $("[data-core-prompt]");
      prompt.innerHTML = j.core_prompt ? j.core_prompt_html : j.prompt_html;
      $("[data-review]").toggleAttribute("data-brief", Array.from(j.prompt).length <= 60);
      $("[data-core-answer]").parentNode.toggleAttribute("data-brief", Array.from(j.answer).length <= 80);
      $("[data-full-prompt]").hidden = !j.core_prompt || !j.extended_prompt;
      enableCodeCopy();
      fitComparison($("[data-core-answer]"));
      $("[data-review]").toggleAttribute("data-cloze-revealed", j.cloze);
      form.elements.prompt.value = j.prompt;
      form.elements.answer.value = j.answer;
      var path = $("[data-review-path]");
      if (path) path.textContent = path.title = j.header;
      var topic = $("[data-study-topic] [name=topic_id]");
      if (topic) topic.value = j.topic_id;
      var state = $("[data-card-state]");
      if (state) {
        state.textContent = j.concept_state;
        var disc = $("summary", state.parentNode);
        disc.dataset.phaseName = j.concept_state;
        disc.setAttribute("aria-label", j.concept_state);
        state.parentNode.hidden = !j.concept_state;
      }
      var learn = $("[data-learn-concept]");
      if (learn && j.concept_path) {
        learn.href = j.concept_path + new URL(learn.href).search;
      }
      if (j.idea && form.elements.idea) {
        form.elements.idea.value = j.idea;
        // A newly named idea is offered from now on, too.
        var known = list && $$("option", list).some(function (o) { return o.value.toLowerCase() === j.idea.toLowerCase(); });
        if (list && !known) {
          list.prepend(new Option("", j.idea));
          if (list.children.length > 50) list.lastElementChild.remove();
        }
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
        if (!button || button.disabled) return;
        var kind = button.hasAttribute("data-snooze") ? "snooze" : button.hasAttribute("data-delete") ? "delete" : "restore";
        var line = $("[data-next-status]") || $("[data-manage-status]") || manageLine(form);
        if (kind === "snooze" && form.closest("[data-session]")) {
          advanceStudy(form, button, line, null, true);
          return;
        }
        tell(line, "");
        hold(button, manageWords[kind][0], { live: line });
        var giveBack = setAside($$(studyActions)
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
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat || typing(e.target) || e.target.closest("#feedback-sheet")) return;
    if (!$("[data-session]")) return;
    var key = e.key.toLowerCase();
    if (key === "e" && $("[data-review]")) {
      var edit = $("[data-edit]");
      if (!edit) return;
      e.preventDefault();
      edit.closest("[data-review-more]").open = true;
      edit.closest("[data-card-tools]").open = true;
      // Skip the drawer transition so the field accepts the very next key.
      edit.setAttribute("data-instant", "");
      edit.open = true;
      $("#edit-prompt", edit).focus();
      edit.removeAttribute("data-instant");
      return;
    }
    if (key === "s") {
      var snooze = $("[data-snooze]");
      if (snooze) { e.preventDefault(); snooze.click(); }
    }
  });

  // The buffer only contains waiting-card markup and lives in this page.
  // Entries are keyed by the session and the card that precedes them.
  var studyActions = "[data-check], [data-reveal], [data-teach], [data-study-pause], [data-study-topic] button, [data-snooze], [data-delete], [data-restore], [data-next], [data-again], [data-edit-save], [data-mic], [data-card-feedback], [data-learn-form] button";
  var studyBuffer = new Map(), studyPrefetch = null;
  var studyDrafts = new Map(), draftSession;
  function cardKey(session) {
    return session.dataset.studyId + ":" + session.dataset.feedbackCard;
  }
  function draftKey(session) {
    var prompt = session && $("[data-asking] .prompt", session);
    return prompt ? cardKey(session) + ":" + prompt.innerHTML : null;
  }
  function parkStudyDraft(session) {
    var key = draftKey(session), input = session && $("[data-answer-input]", session);
    if (key && input) studyDrafts.set(key, {
      text: input.value, start: input.selectionStart, end: input.selectionEnd
    });
  }
  function restoreStudyDraft(session) {
    if (!session || draftSession !== session.dataset.studyId) {
      studyDrafts.clear();
      draftSession = session && session.dataset.studyId;
    }
    var key = draftKey(session), draft = studyDrafts.get(key);
    if (!draft) return;
    var input = $("[data-answer-input]", session);
    input.value = draft.text;
    input.setSelectionRange(draft.start, draft.end);
    if (growAnswer) growAnswer();
    studyDrafts.delete(key);
  }
  // A document change (e.g. Topics and back) loses the in-memory map.
  // Prepare one sealed draft while typing so pagehide is synchronous. It
  // lives in this tab only, never enters CacheStorage or leaves the device.
  // A new sign-in, prompt, card or session cannot open an earlier draft.
  function initTabDraft() {
    const slot = "scry.pending-answer";
    const current = () => $("[data-session] [data-asking] [data-answer-input]");
    let sealed, sequence = 0;
    function clear() {
      try { sessionStorage.removeItem(slot); } catch (_) {}
    }
    if (!$("form[action='/signout']")) { clear(); return; }
    let signingOut = false;
    $("form[action='/signout']").addEventListener("submit", () => { signingOut = true; clear(); });
    if (!crypto.subtle) return;
    const utf = new TextEncoder();
    async function key(input) {
      const secret = input.form.elements.csrf.value;
      const bytes = await crypto.subtle.digest("SHA-256", utf.encode("scry/tab-draft/v1/" + secret));
      return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt","decrypt"]);
    }
    function params(input, iv) {
      return { name: "AES-GCM", iv, additionalData: utf.encode(JSON.stringify([draftKey(input.closest("[data-session]")), input.defaultValue])) };
    }
    document.addEventListener("input", async function (event) {
      const input = event.target;
      if (input !== current()) return;
      const version = ++sequence;
      sealed = null;
      const text = input.value;
      if (text === input.defaultValue || text.length > 16000) return;
      try {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const data = utf.encode(JSON.stringify({text, until: Date.now() + 600000}));
        const bytes = await crypto.subtle.encrypt(params(input, iv), await key(input), data);
        if (version === sequence) sealed = {input, text, packet: JSON.stringify([[...iv],[...new Uint8Array(bytes)]])};
      } catch (_) { /* Keep the field usable when storage or crypto is unavailable. */ }
    });
    window.addEventListener("pagehide", function () {
      const input = current();
      if (!input) return;
      clear();
      if (signingOut || input.readOnly || sealed?.input !== input || sealed.text !== input.value) return;
      try { sessionStorage.setItem(slot, sealed.packet); } catch (_) {}
    });
    async function restore() {
      const input = current();
      if (!input) {
        if ($("[data-session], [data-session-done]")) clear();
        return;
      }
      try {
        const packet = sessionStorage.getItem(slot);
        clear();
        if (!packet || input.value !== input.defaultValue) return;
        const [iv, data] = JSON.parse(packet);
        const bytes = await crypto.subtle.decrypt(params(input, Uint8Array.from(iv)), await key(input), Uint8Array.from(data));
        const draft = JSON.parse(new TextDecoder().decode(bytes));
        if (Date.now() >= draft.until || current() !== input || input.value !== input.defaultValue || input.readOnly || sequence) return;
        input.value = draft.text;
        input.dispatchEvent(new Event("input", {bubbles:true}));
      } catch (_) { /* An expired session or changed prompt starts empty. */ }
    }
    restore();
  }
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
    var next = $("[data-next]", form);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (next.disabled) return;
      var extra = e.submitter && e.submitter.name === "again" ? { again: "1" } : null;
      advanceStudy(form, extra ? e.submitter : next, $("[data-next-status]"), extra, false);
    });
  }

  function displaySnoozeProgress(prepared, current) {
    if (!current.hasAttribute("data-drops-on-snooze")) return;
    var before = $("[data-session-gauge]", current), after = $("[data-session-gauge]", prepared);
    var position = Number(after.dataset.position) - 1, total = Number(after.dataset.total) - 1;
    after.dataset.position = position;
    after.dataset.total = total;
    $("[data-session-count]", after).textContent = "Card " + position + " of " + total;
    $$(".session-tick", after)[Number(before.dataset.position) - 1]?.remove();
  }

  // A prepared card is a prediction, not permission to mutate Study. Its
  // textarea is usable immediately, but the server must confirm the card
  // before Check, Teach, Snooze or Delete can post. Rollback reattaches the
  // original live nodes (including listeners, focus and textarea state).
  function advanceStudy(form, button, status, extra, snooze) {
    var from = form.closest("[data-session]"), main = $("main");
    var key = cardKey(from), cached = !extra && !button.hasAttribute("data-last") && studyBuffer.get(key);
    var focus = doc.activeElement, scroll = window.scrollY, title = doc.title, palette = doc.body.className;
    var original = Array.from(main.childNodes), originalGrow = growAnswer;
    var pending, expected, enablePending;
    var endpoint = post(form, extra, 15000);
    tell(status, "");
    hold(button, snooze && !cached ? "snoozing" : null);
    var enableOriginal = setAside($$(studyActions, from));
    if (cached) {
      studyBuffer.clear();
      if (studyPrefetch) {
        studyPrefetch.controller.abort();
        studyPrefetch = null;
      }
      var prepared = $("[data-session]", cached);
      if (snooze) displaySnoozeProgress(prepared, from);
      expected = prepared.outerHTML;
      prepared.setAttribute("data-unconfirmed-card", "");
      swap(cached);
      pending = $("[data-unconfirmed-card]");
      // A buffered card is ready synchronously. Animate its contents without
      // delaying input or transforming the keyboard's fixed action bar.
      if (!still.matches) $(".current", pending)?.classList.add("prefetched");
      enablePending = setAside($$(studyActions, pending));
    } else if (snooze) {
      from.setAttribute("data-snooze-pending", "");
    }

    // On the optimistic path the next card can already be typed into.
    // Explain its disabled actions there while we wait for confirmation.
    var line = pending ? $("[data-status]", pending) : status;
    var slow = snooze && !pending ? 0 : thinkAfter(line, pending ? "Opening card" :
      extra ? "Opening retry" : button.hasAttribute("data-last") ? "Finishing session" : "Loading next card");
    function fail() {
      clearTimeout(slow);
      if (!(pending || from).isConnected) return;
      if (pending) {
        parkStudyDraft(pending);
        main.replaceChildren(...original);
        doc.body.className = palette;
        doc.title = title;
        growAnswer = originalGrow;
        positionComposer();
        if (growAnswer) growAnswer();
        focus?.focus({ preventScroll: true });
        window.scrollTo(0, scroll);
        prefetchStudy(from);
      }
      from.removeAttribute("data-snooze-pending");
      release(button);
      enableOriginal();
      tell(status, snooze ? manageWords.snooze[1] : "Couldn't open the next card just now. Try again.");
      status.setAttribute("data-failed", "");
      nudge(button);
    }
    endpoint.then(function (r) {
      clearTimeout(slow);
      if (!r.ok) { fail(); return; }
      if (!(pending || from).isConnected) return;
      var actual = new DOMParser().parseFromString(r.html, "text/html");
      var updated = $("[data-session]", actual);
      var note = snooze && $("[data-study-note]", actual);
      if (pending && note && updated?.contains(note)) note.remove();
      if (pending && updated?.outerHTML === expected) {
        tell(line, "");
        pending.removeAttribute("data-unconfirmed-card");
        enablePending();
        if (r.url && r.url !== location.href) history.replaceState(null, "", r.url);
        prefetchStudy(pending);
      } else {
        if (pending) parkStudyDraft(pending);
        swap(actual, r.url, { vt: pending ? null : snooze ? "leave" : "card" });
      }
      if (pending && note) snoozeToast(note.textContent);
    }, fail);
  }

  function snoozeToast(message) {
    $("[data-snooze-toast]")?.remove();
    var toast = doc.createElement("p");
    toast.className = "study-toast meta";
    toast.setAttribute("data-snooze-toast", "");
    toast.setAttribute("role", "status");
    doc.body.append(toast);
    toast.textContent = message;
    setTimeout(function () { toast.remove(); }, 2300);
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
    window.scryVoice?.attach(input, setAside);
    input.form.addEventListener("submit", function (e) {
      if (e.defaultPrevented) return;
      if (input.readOnly || $("[data-waiting]", input.form)) { e.preventDefault(); return; }
      if (!input.value.trim()) {
        e.preventDefault();
        input.setCustomValidity("What would you like to learn?");
        input.reportValidity();
        return;
      }
      var trigger = e.submitter || $(".composer-actions button", input.form);
      var restore = setAside($$("button", input.form).filter(function (b) { return b !== trigger; }));
      // Preserve the browser's submitted action (including Save for later).
      hold(trigger, trigger.hasAttribute("formaction") ? "Saving…" : "Preparing…");
      setTimeout(function () { release(trigger); restore(); }, 30000);
    });
    var grow = function () {
      input.setCustomValidity("");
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
        if (!e.isComposing && !input.readOnly && input.form.reportValidity()) input.form.requestSubmit();
      }
    });
    $$("[data-example]").forEach(function (a) {
      a.addEventListener("click", function (e) {
        e.preventDefault();
        if (input.readOnly) return;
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
  function syncThemeColor(theme) {
    var head = doc.head;
    var anchor = $('meta[name="color-scheme"]');
    var palette = { light: anchor.dataset.light, dark: anchor.dataset.dark };
    anchor.content = theme === "system" ? "light dark" : theme;
    $$('meta[name="theme-color"]').forEach(function (m) { m.remove(); });
    function add(content, media) {
      var m = doc.createElement("meta");
      m.setAttribute("name", "theme-color");
      m.setAttribute("content", content);
      if (media) m.setAttribute("media", media);
      m.setAttribute("data-theme-color", "");
      head.insertBefore(m, anchor ? anchor.nextSibling : head.firstChild);
      anchor = m;
    }
    if (palette[theme]) add(palette[theme]);
    else {
      add(palette.light, "(prefers-color-scheme: light)");
      add(palette.dark, "(prefers-color-scheme: dark)");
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
    var settings = $("[data-theme-form]"), toggle = $("[data-theme-switch]");
    var form = toggle || settings;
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
        method: "POST", keepalive: true, body: body(latest), credentials: "same-origin",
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
    var modes = ["system", "light", "dark"];
    var names = { system: "System", light: "Light", dark: "Dark" };
    var button = toggle && $("[data-theme-button]", toggle);
    function announce(theme) {
      if (!button) return;
      var label = "Appearance: " + names[theme] + ". Switch to " + names[modes[(modes.indexOf(theme) + 1) % modes.length]];
      button.setAttribute("aria-label", label);
      button.title = label;
    }
    function choose(theme) {
      if (theme === "system") root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", theme);
      syncThemeColor(theme);
      announce(theme);
      if (toggle && toggle.hasAttribute("data-guest-theme")) {
        // A public preference is limited to this browser. The server can
        // apply it before CSS loads, even during a navigation without JS.
        try {
          doc.cookie = "scry_guest_theme=" + theme + "; Path=/; SameSite=Lax; Max-Age=" +
            (theme === "system" ? 0 : 31536000) + (location.protocol === "https:" ? "; Secure" : "");
        } catch (_) { /* The choice still applies when cookies are disabled. */ }
        return;
      }
      seq += 1;
      latest = { theme: theme, tabId: tabId, seq: seq };
      saveTheme();
    }
    var radios = settings ? $$("input[name=theme]", settings) : [];
    radios.forEach(function (radio) {
      radio.addEventListener("change", function () { if (radio.checked) choose(radio.value); });
    });
    if (button) {
      announce(root.dataset.theme || "system");
      toggle.hidden = false;
      button.addEventListener("click", function () {
        var next = modes[(modes.indexOf(root.dataset.theme || "system") + 1) % modes.length];
        radios.forEach(function (radio) { radio.checked = radio.value === next; });
        choose(next);
      });
    }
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
  // appears with no loading flash. Name the action only after 400 ms.
  function teachMe(form, button, status) {
    var input = $("[data-answer-input]", form);
    input.readOnly = true;
    hold(button);
    var giveBack = setAside($$(studyActions).filter(function (b) { return b !== button; }));
    tell(status, "");
    var slow = thinkAfter(status, "Opening lesson");
    var fail = function (nodes) {
      clearTimeout(slow);
      release(button);
      giveBack();
      input.readOnly = false;
      tell(status, nodes || "Couldn't open the lesson just now. Try again.");
      status.setAttribute("data-failed", "");
    };
    post(form, null, 90000, button.formAction).then(function (r) {
      clearTimeout(slow);
      if (!r.ok) { fail(statusFrom(r.html)); return; }
      swap(r.html, r.url, { top: true, vt: "card" });
    }, function () { fail(); });
  }

  var learnFocus = null;
  function resetLesson() {
    var stage = $("[data-learn][data-busy]");
    if (!stage) return;
    stage.removeAttribute("data-busy");
    $$("[data-learn-input], [data-learn-ask]", stage).forEach(function (input) { input.readOnly = false; });
  }

  function lessonWait(kind, button) {
    if (kind === "ask") return "Answering";
    if (kind === "answer" && button.name !== "skip") return "Checking answer";
    if (kind === "retry") return "Opening retry";
    if (kind === "check") return "Opening practice";
    if (kind !== "done") return "Opening lesson";
    return button.closest('[data-phase="preview"]') ? "Opening recall" : "Continuing";
  }

  function initLearn() {
    var stage = $("[data-learn]");
    if (!stage) return;
    var input = $("[data-learn-input]", stage);
    if (input) {
      growAnswer = answerField(input);
      if (input.value) input.setSelectionRange(input.value.length, input.value.length);
      input.addEventListener("keydown", function (e) {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          input.form.requestSubmit($("[data-learn-submit]", input.form));
        } else if (e.key === "?" && input.value === "") {
          e.preventDefault();
          input.form.requestSubmit($("[data-learn-stuck]", input.form));
        }
      });
    }
    $$("form[data-learn-form]", stage).forEach(function (form) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        if (stage.hasAttribute("data-busy")) return;
        var button = e.submitter || $("button", form);
        if (!button || button.disabled) return;
        var kind = button?.hasAttribute("data-learn-done") ? "done" : form.dataset.learnForm;
        var extra = null;
        if (button && button.name) { extra = {}; extra[button.name] = button.value; }
        if (kind === "ask" && !extra && !$("[data-learn-ask]", form).value.trim()) {
          $("[data-learn-ask]", form).focus();
          return;
        }
        stage.setAttribute("data-busy", "");
        hold(button);
        var giveBack = setAside($$(studyActions, stage.closest("[data-session]")));
        var status = $("[data-learn-local]", form) || $("[data-learn-status]", stage);
        var draft = $("[data-learn-ask]", stage);
        if (input) input.readOnly = true;
        if (draft) draft.readOnly = true;
        var attempt = button.scryHold;
        tell(status, "");
        var slow = thinkAfter(status, lessonWait(kind, button));
        var failed = function (nodes) {
          clearTimeout(slow);
          if (!stage.isConnected || button.scryHold !== attempt) return;
          stage.removeAttribute("data-busy");
          release(button);
          giveBack();
          if (input) input.readOnly = false;
          if (draft) draft.readOnly = false;
          var message = kind === "ask" ? "Couldn't answer that just now. Try again." :
            kind === "answer" ? "Couldn't check your answer. Try again." :
            "Couldn't open that step. Try again.";
          tell(status, Array.isArray(nodes) ? nodes : message);
          status.setAttribute("data-failed", "");
          nudge(button);
        };
        var target = button?.hasAttribute("formaction") ? button.formAction : form.action;
        post(form, extra, 60000, target).then(function (r) {
          clearTimeout(slow);
          if (!stage.isConnected || button.scryHold !== attempt) return;
          if (!r.ok) { failed(statusFrom(r.html)); return; }
          learnFocus = kind === "ask" ? "ask" : null;
          var recall = kind === "done" && stage.dataset.phase === "preview";
          swap(r.html, r.url, { top: kind !== "ask", vt: kind === "ask" ? null : recall ? "recall" : "card" });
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
      (plate.closest(".lesson-part") || plate).remove();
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

  // Learn keys outside fields: ? or T activates the single tutor escape.
  doc.addEventListener("keydown", function (e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat || typing(e.target) || e.target.closest("#feedback-sheet")) return;
    var target = null;
    if (e.key === "?") target = $("[data-learn-stuck]") || $("[data-teach]");
    else if (e.key === "t" || e.key === "T") target = $("[data-learn-stuck]");
    if (!target || target.disabled) return;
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
    window.scryVoice?.cancel();
    initTZ();
    initExamples();
    initImport();
    initDownloads();
    initShelf();
    initBusy();
    initStudy();
    initLearn();
    var checkInput = $("[data-fit-form] textarea");
    if (checkInput) {
      growAnswer = answerField(checkInput);
      checkInput.addEventListener("keydown", function (event) {
        if (!event.isComposing && event.key === "Enter" && !event.shiftKey && !event.altKey) {
          event.preventDefault();
          if (!checkInput.readOnly) checkInput.form.requestSubmit();
        }
      });
    }
    initDiagrams();
    initStudyHelp();
    initRows();
    initDraft();
    initBridges();
  }

  initSnap();
  initTheme();
  init();
  initTabDraft();
  frameReview();
})();

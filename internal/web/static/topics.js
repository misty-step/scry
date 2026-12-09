// Topics: fast search and in-place Pause / Resume. Everything here also
// works without script: the search form posts to the server-side search
// and the Pause forms post and return to the page.
(function () {
  "use strict";
  var doc = document;
  function $(sel, root) { return (root || doc).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || doc).querySelectorAll(sel)); }
  function count(n, one, many) { return n + " " + (n === 1 ? one : many); }

  // ---- Search: filter Topics and Concepts as the learner types ----------

  var form = $("[data-topics-search]");
  if (form) {
    var input = $("[data-search]", form), status = $("[data-topics-status]"), none = $("[data-topics-none]");
    var cards = $("[data-card-results]"), topics = $$("[data-topic]", $("[data-topics]"));
    // What the server already searched for, cards included.
    var served = status ? (status.getAttribute("data-query") || "") : "";
    var servedLine = $("[data-topics-served]"), live = $("[data-topics-live]");

    var filter = function () {
      var q = input.value.trim(), words = q.toLowerCase().split(/\s+/).filter(Boolean);
      var has = function (text) { return words.every(function (w) { return text.indexOf(w) !== -1; }); };
      var shownTopics = 0, shownConcepts = 0;
      topics.forEach(function (topic) {
        var title = topic.getAttribute("data-title") || "", whole = has(title), any = false;
        $$("[data-concept]", topic).forEach(function (concept) {
          var keep = whole || has((concept.getAttribute("data-title") || "") + " " + title);
          concept.hidden = !keep;
          if (keep) { any = true; shownConcepts++; }
        });
        topic.hidden = !whole && !any;
        if (!topic.hidden) shownTopics++;
      });
      if (none) none.hidden = shownTopics > 0;
      // The server's card results and its line belong to the query it answered.
      var same = q === served;
      if (cards) cards.hidden = !same;
      if (servedLine) servedLine.hidden = !same;
      if (live) live.textContent = !words.length || same ? "" :
        count(shownTopics, "topic", "topics") + " · " + count(shownConcepts, "concept", "concepts") + " match · Enter searches your cards too";
    };

    input.addEventListener("input", filter);
    // Escape clears the search (the page's own handler then leaves the field).
    input.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" || !input.value) return;
      input.value = "";
      filter();
      if (served && window.history && history.replaceState) history.replaceState(null, "", "/library");
    });
    // A page restored by Back may keep what was typed.
    window.addEventListener("pageshow", function () { if (input.value.trim() !== served) filter(); });
  }

  // ---- Pause / Resume: toggle in place, no reload -----------------------

  if (!window.fetch) return;
  doc.addEventListener("submit", function (e) {
    var pause = e.target.closest("[data-pause-form]");
    if (!pause) return;
    var button = $("[data-pause]", pause), value = $("[data-pause-value]", pause);
    if (button.getAttribute("aria-busy") === "true") { e.preventDefault(); return; }
    e.preventDefault();
    button.setAttribute("aria-busy", "true");
    fetch(pause.action, {
      method: "POST", credentials: "same-origin",
      headers: { "Accept": "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(new FormData(pause)).toString()
    }).then(function (res) {
      if (!res.ok) throw new Error("pause failed");
      return res.json();
    }).then(function (body) {
      var paused = !!body.paused, topic = pause.closest("[data-topic]") || doc;
      var title = (button.getAttribute("aria-label") || "").replace(/^(Pause|Resume) /, "");
      value.value = paused ? "0" : "1";
      $("[data-pause-word=pause]", button).hidden = paused;
      $("[data-pause-word=resume]", button).hidden = !paused;
      button.setAttribute("aria-label", (paused ? "Resume " : "Pause ") + title);
      if (topic.classList) topic.classList.toggle("is-paused", paused);
      var word = $("[data-topic-paused]", topic), due = $("[data-topic-due]", topic);
      if (word) word.hidden = !paused;
      if (due) due.hidden = paused || /^0 /.test(due.textContent);
      var totals = $("[data-topics-totals]");
      if (totals && body.totals) {
        totals.textContent = "";
        body.totals.forEach(function (part, i) {
          if (i) totals.appendChild(doc.createTextNode(" · "));
          var span = doc.createElement("span");
          span.textContent = part;
          totals.appendChild(span);
        });
      }
      var said = $("[data-pause-said]");
      if (said) said.textContent = paused ? "Paused " + title + ". It is left out of Study until you resume it." : "Resumed " + title + ". It is back in Study.";
      button.removeAttribute("aria-busy");
    }).catch(function () {
      // The plain form still works: post it and return to the page.
      button.removeAttribute("aria-busy");
      pause.submit();
    });
  });
})();

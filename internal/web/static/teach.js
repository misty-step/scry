// Learn first ([LEARN-1]): the full-stage lesson. "Teach me" on a card (or
// "Learn this concept" in its review) puts one question on stage at a time.
// The server renders every fragment and judges every answer; this script
// only moves the stage. Without it the same links open the lesson by page.
(() => {
  "use strict";
  const doc = document;
  const $ = (sel, el) => (el || doc).querySelector(sel);
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const coarse = window.matchMedia("(pointer: coarse)");
  const WAIT = 400; // DESIGN.md, Waits: a word appears only once a wait passes 400 ms
  const typing = el => el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
  const stage = () => $("[data-teach-stage]");

  // Question fragments already fetched on this page, so reopening a lesson
  // or stepping to a prepared question is synchronous: no wait, no flash.
  const cache = new Map(), flights = new Map();
  let lesson = null; // { card, review, launcher, scroll }

  const key = (card, step, review) => card + ":" + step + ":" + (review ? 1 : 0);
  function load(card, step, review) {
    const k = key(card, step, review);
    if (cache.has(k)) return Promise.resolve(cache.get(k));
    if (flights.has(k)) return flights.get(k);
    const query = new URLSearchParams({ item_id: card, step: step });
    if (review) query.set("review", "1");
    const flight = fetch("/study/teach?" + query, { headers: { Accept: "text/html" }, credentials: "same-origin", redirect: "error" })
      .then(res => { if (!res.ok) throw new Error("lesson"); return res.text(); })
      .then(html => { cache.set(k, html); return html; })
      .finally(() => flights.delete(k));
    flights.set(k, flight);
    return flight;
  }

  // One deliberate transition, then on with it. Nothing waits under
  // reduced motion.
  function play(el, cls, ms) {
    return new Promise(resolve => {
      if (!el || still.matches) { resolve(); return; }
      el.classList.add(cls);
      setTimeout(() => { resolve(); el.classList.remove(cls); }, ms);
    });
  }

  function grow(field) {
    field.style.height = "auto";
    field.style.height = field.scrollHeight + 2 + "px";
  }

  function say(status, text, link, href) {
    if (!status) return;
    status.textContent = text || "";
    if (text && link && href) {
      const a = doc.createElement("a");
      a.className = "link";
      a.href = href;
      a.textContent = link;
      status.append(" ", a);
    }
  }

  function send(form, extra) {
    const body = new URLSearchParams(new FormData(form));
    Object.keys(extra || {}).forEach(k => body.set(k, extra[k]));
    return fetch(form.action, { method: "POST", body: body, credentials: "same-origin", headers: { Accept: "application/json" } })
      .then(res => { if (!res.ok) throw new Error("lesson"); return res.json(); });
  }

  function hold(form) {
    const buttons = Array.from(form.querySelectorAll("button")).filter(b => !b.disabled);
    buttons.forEach(b => { b.disabled = true; });
    form.setAttribute("aria-busy", "true");
    return () => { buttons.forEach(b => { b.disabled = false; }); form.removeAttribute("aria-busy"); };
  }

  // present puts a fragment on stage. The first one arrives; later ones turn.
  function present(html) {
    const el = stage();
    if (!el || !lesson) return;
    const arriving = el.hidden;
    el.innerHTML = html;
    el.hidden = false;
    doc.body.classList.add("teaching");
    if (arriving) window.scrollTo(0, 0);
    play(el, arriving ? "is-arriving" : "is-turning", arriving ? 220 : 180);
    ready(el);
  }

  function ready(el) {
    el.querySelectorAll("textarea.teach-grow").forEach(grow);
    // On a touch screen the question is read before the keyboard rises.
    const focus = $("[data-teach-focus]", el);
    (focus && !(coarse.matches && typing(focus)) ? focus : el).focus({ preventScroll: true });
    drawPlate(el);
    const next = $("[data-teach-next]:not([data-teach-retry])", el);
    if (next) load(lesson.card, next.dataset.step, lesson.review).catch(() => {});
  }

  function open(card, launcher, review) {
    const el = stage();
    if (lesson || !el) return;
    lesson = { card: card, review: review, launcher: launcher, scroll: window.scrollY };
    const k = key(card, 0, review);
    if (cache.has(k)) { present(cache.get(k)); return; }
    launcher.setAttribute("aria-busy", "true");
    const mine = lesson;
    const slow = setTimeout(() => {
      if (lesson === mine) present('<p class="meta teach-wait" role="status">Preparing your lesson…</p>');
    }, WAIT);
    load(card, 0, review).then(html => {
      clearTimeout(slow);
      launcher.removeAttribute("aria-busy");
      if (lesson === mine) present(html);
    }, () => {
      clearTimeout(slow);
      launcher.removeAttribute("aria-busy");
      if (lesson !== mine) return;
      present('<p role="status">The lesson couldn’t load.</p><div class="teach-actions">' +
        '<a class="btn" href="' + launcher.href + '">Try again</a><a class="link quiet" href="/study?on=1" data-teach-close>Close</a></div>');
    });
  }

  // close leaves the lesson: the stage fades out first, then the card
  // returns where it was. done means the lesson ran to its end.
  function close(done) {
    const el = stage(), was = lesson;
    if (!was || !el) return;
    lesson = null;
    play(el, "is-leaving", 170).then(() => {
      el.hidden = true;
      el.replaceChildren();
      doc.body.classList.remove("teaching");
      if (/[?&]teach=/.test(location.search)) history.replaceState(null, "", "/study?on=1");
      play($(".current"), "is-returning", 180);
      window.scrollTo(0, done ? 0 : was.scroll);
      if (done && !was.review) { openQuiz(true); return; }
      const next = done && $("[data-next]");
      const back = next || (was.launcher && was.launcher.isConnected && was.launcher.offsetParent !== null ? was.launcher : $("[data-teach-open]"));
      if (back) back.focus({ preventScroll: true });
    });
  }

  // openQuiz shows the answer field a Queued card kept closed.
  function openQuiz(focus) {
    const form = $("[data-quiz-closed]"), input = $("[data-answer-input]");
    if (form) {
      form.hidden = false;
      form.removeAttribute("data-quiz-closed");
      const first = $("[data-teach-first]");
      if (first) first.hidden = true;
      if (input) input.dispatchEvent(new Event("input", { bubbles: true }));
      window.dispatchEvent(new Event("resize"));
    }
    if (focus && input) input.focus({ preventScroll: true });
  }

  function turn(link) {
    if (!lesson) return;
    const mine = lesson;
    link.setAttribute("aria-busy", "true");
    load(lesson.card, link.dataset.step, lesson.review).then(html => {
      if (lesson === mine) present(html);
    }, () => { location.href = link.href; });
  }

  function check(form, submitter) {
    const told = !!submitter && submitter.hasAttribute("data-teach-tell");
    const status = $("[data-teach-status]", form), input = $("[data-teach-answer]", form);
    if (form.hasAttribute("aria-busy")) return;
    if (!told && !input.value.trim()) {
      say(status, "Write a line first, or choose Just tell me.");
      input.focus();
      return;
    }
    const mine = lesson, release = hold(form);
    say(status, "");
    const slow = setTimeout(() => say(status, told ? "One moment…" : "Reviewing your answer…"), WAIT);
    send(form, told ? { tell: "1" } : null).then(out => {
      clearTimeout(slow);
      if (lesson !== mine) return;
      if (!out.ok) { release(); say(status, out.error, out.link, out.href); input.focus(); return; }
      present(out.html);
    }, () => {
      clearTimeout(slow);
      release();
      say(status, told ? "Couldn’t load that just now. Try again." : "Couldn’t check that just now. Your answer is still here; try again.");
    });
  }

  function ask(form, submitter) {
    const input = $("[data-teach-ask-input]", form), status = $("[data-teach-ask-status]", form);
    const chip = submitter && submitter.name === "kind" ? submitter : null;
    if (form.hasAttribute("aria-busy")) return;
    if (chip && chip.dataset.teachPrefill) {
      if (!input.value.trim()) input.value = chip.dataset.teachPrefill;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      grow(input);
      return;
    }
    if (!chip && !input.value.trim()) { say(status, "Type a question first."); input.focus(); return; }
    const mine = lesson, release = hold(form);
    say(status, "");
    const slow = setTimeout(() => say(status, "Thinking…"), WAIT);
    send(form, chip ? { kind: chip.value, ask: "" } : { kind: "" }).then(out => {
      clearTimeout(slow);
      release();
      if (lesson !== mine) return;
      if (!out.ok) { say(status, out.error, out.link, out.href); return; }
      say(status, "");
      const list = $("[data-teach-thread]", form.parentElement), field = $("[data-teach-thread-field]", form);
      const item = doc.createElement("li"), q = doc.createElement("p"), a = doc.createElement("p");
      item.className = "is-new";
      q.className = "teach-ask";
      q.textContent = out.ask;
      a.className = "teach-reply";
      a.textContent = out.reply;
      item.append(q, a);
      list.append(item);
      let thread = [];
      try { thread = JSON.parse(field.value) || []; } catch (_) { thread = []; }
      thread.push({ ask: out.ask, reply: out.reply });
      field.value = JSON.stringify(thread);
      if (!chip) { input.value = ""; grow(input); }
    }, () => {
      clearTimeout(slow);
      release();
      say(status, "Couldn’t answer that just now. Try again in a moment.");
    });
  }

  // drawPlate asks for a generated plate when the lesson has none yet. The
  // image only ever comes from Scry's own origin; without one the idea
  // simply takes the full width.
  function drawPlate(el) {
    const slot = $("[data-teach-drawing]", el), form = $("[data-teach-plate-form]", el);
    if (!slot || !form) return;
    const drop = () => {
      const ground = slot.closest(".teach-ground");
      slot.remove();
      if (ground) ground.classList.remove("has-plate");
    };
    send(form).then(out => {
      if (!slot.isConnected) return;
      if (!out.ok) { drop(); return; }
      const img = new Image();
      img.alt = out.alt;
      img.width = 1024;
      img.height = 1024;
      img.decoding = "async";
      img.setAttribute("data-teach-plate", "");
      img.onload = () => {
        slot.classList.remove("is-drawing");
        slot.removeAttribute("data-teach-drawing");
        slot.replaceChildren(img);
      };
      img.onerror = drop;
      img.src = out.url;
    }, drop);
  }

  doc.addEventListener("click", e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const el = e.target.closest("[data-teach-open], [data-teach-close], [data-teach-next], [data-teach-done], [data-quiz-me]");
    if (!el) return;
    if (el.matches("[data-quiz-me]")) { e.preventDefault(); openQuiz(true); return; }
    if (!stage()) return;
    e.preventDefault();
    if (el.matches("[data-teach-open]")) open(el.dataset.teachCard, el, el.hasAttribute("data-teach-review"));
    else if (el.matches("[data-teach-close]")) close(false);
    else if (el.matches("[data-teach-done]")) close(true);
    else turn(el);
  });

  doc.addEventListener("submit", e => {
    const form = e.target;
    if (form.matches("[data-teach-check]")) { e.preventDefault(); check(form, e.submitter); }
    else if (form.matches("[data-teach-ask]")) { e.preventDefault(); ask(form, e.submitter); }
    // A graded answer can move the Concept's level: prepared fragments go.
    else if (form.matches("[data-answer-form]")) cache.clear();
  });

  doc.addEventListener("input", e => {
    if (e.target.matches && e.target.matches("textarea.teach-grow")) grow(e.target);
  });

  // Keys. On the card, ? asks to be taught (from an empty answer field or
  // outside fields), and on a Queued card Enter does too. In the lesson,
  // Escape closes, Enter sends the field it is in, and the card's own keys
  // (Enter to check, S to snooze, G then a letter) are off stage with it.
  doc.addEventListener("keydown", e => {
    if (e.metaKey || e.ctrlKey || e.altKey || !e.target.closest || e.target.closest("#feedback-sheet")) return;
    const t = e.target;
    if (lesson) {
      if (e.key === "Escape") {
        if (typing(t) && t.value) return; // the field is left first; its text stays
        e.preventDefault();
        e.stopPropagation();
        close(false);
        return;
      }
      if (typing(t)) {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && t.form && t.closest("[data-teach-stage]")) {
          e.preventDefault();
          e.stopPropagation();
          t.form.requestSubmit();
        }
        return;
      }
      if (e.key === "Tab") return;
      e.stopPropagation();
      if (e.key === "Enter" && !t.closest("button, a, summary")) {
        e.preventDefault();
        const go = $("[data-teach-focus]", stage());
        if (go) go.focus();
      }
      return;
    }
    const opener = $("[data-teach-open]");
    if (!opener || !stage()) return;
    const input = $("[data-answer-input]");
    if (e.key === "?" && (!typing(t) || (t === input && !input.value))) {
      e.preventDefault();
      e.stopPropagation();
      opener.click();
      return;
    }
    if ($("[data-quiz-closed]") && !typing(t) && (e.key === "Enter" || e.key === " ") && !t.closest("button, a, summary")) {
      // A Queued card is never quizzed cold: Enter teaches, it never checks.
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Enter" && !e.repeat) opener.click();
    }
  }, true);

  // A lesson the server opened (no script on the way in) carries on here.
  const opened = stage();
  if (opened && !opened.hidden) {
    const body = $("[data-teach-body]", opened);
    lesson = { card: body ? body.dataset.item : "", review: false, launcher: $("[data-teach-open]"), scroll: 0 };
    ready(opened);
  }
})();

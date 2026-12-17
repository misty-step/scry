(() => {
  "use strict";
  const dialog = document.querySelector("#feedback-sheet");
  if (!dialog || !dialog.showModal) return;
  const trigger = document.querySelector("[data-feedback-open]");
  const form = dialog.querySelector("form");
  const preview = dialog.querySelector("[data-feedback-preview]");
  const image = preview.querySelector("img");
  const attachment = dialog.querySelector("[data-feedback-attachment]");
  const status = dialog.querySelector("[data-feedback-status]");
  const submit = form.querySelector("[type=submit]");
  const sent = document.querySelector("[data-feedback-sent]");
  // The trigger is an icon and its word; only the word changes.
  const label = trigger.querySelector("[data-feedback-label]") || trigger;
  const scope = dialog.querySelector("[data-feedback-scope]");
  const fullPage = form.elements.full_page;
  const viewLabel = dialog.querySelector("[data-feedback-view]");
  let report, removed = false, viewportImage = "", pageImage = "";

  async function sendFeedback(body) {
    const request = new AbortController();
    const deadline = setTimeout(() => request.abort(), 15000);
    try {
      const res = await fetch("/settings/feedback", {
        method: "POST", credentials: "same-origin", redirect: "error",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": form.elements.csrf.value },
        body: JSON.stringify(body), signal: request.signal
      });
      if (res.status !== 201) throw new Error();
      return res.headers.get("X-Scry-Repair") === "queued";
    } finally {
      clearTimeout(deadline);
    }
  }

  // Study replaces the card in place. Bind a report to the opener the
  // learner actually tapped. Never borrow the general form's draft or PNG.
  const sheet = document.querySelector("#question-sheet");
  if (sheet) {
    const flag = sheet.querySelector("[data-flag-form]");
    const action = flag.querySelector("[type=submit]");
    const message = flag.querySelector("[data-flag-status]");
    const note = flag.elements.note;
    const choices = flag.querySelector("fieldset");
    // Keep the receipt through preview → lesson → recall → review. The
    // document owns only IDs, never a persisted copy of the report.
    const flagged = new Set();
    const split = flag.elements.check_split;
    const option = sheet.querySelector("[data-split-choice]");
    let opener, target, revision, ceiling, generation;
    const queued = new Set();

    function showReceipt() {
      const card = document.querySelector("[data-session][data-feedback-card]");
      if (!card || !flagged.has(card.dataset.feedbackCard)) return;
      const button = card.querySelector("[data-card-feedback]");
      if (!button) return;
      button.querySelector("span").textContent = queued.has(card.dataset.feedbackCard) ? "Split requested" : "Flagged";
      button.dataset.sent = "";
      button.title = "Send more feedback on this question";
    }
    new MutationObserver(showReceipt).observe(document.querySelector("main"), { childList: true });

    function ready() {
      option.hidden = !revision || queued.has(target) || flag.elements.reason.value !== "Asks more than one thing";
      action.disabled = choices.disabled || !(flag.elements.reason.value || note.value.trim());
    }
    flag.addEventListener("input", ready);
    sheet.addEventListener("keydown", event => event.stopPropagation());
    sheet.querySelector("[data-flag-close]").addEventListener("click", () => sheet.close());
    sheet.addEventListener("close", () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    });
    document.addEventListener("click", event => {
      const button = event.target.closest("[data-card-feedback]");
      const card = button?.closest("[data-session][data-feedback-card]");
      if (!card || card.hasAttribute("data-unconfirmed-card")) return;
      if (opener !== button) {
        opener = button;
        target = card.dataset.feedbackCard;
        flag.reset();
        revision = card.dataset.splitRevision;
        ceiling = Number(card.dataset.splitCeiling);
        generation = Number(card.dataset.splitGrant || 0);
        split.checked = Boolean(generation);
        const automatic = card.hasAttribute("data-split-auto");
        sheet.querySelector("[data-split-label]").textContent = automatic ? "Check and split if safe" : "Suggest a split";
        const price = ceiling < 10000 ? "less than 1¢" : "up to " + Math.ceil(ceiling / 10000) + "¢";
        sheet.querySelector("[data-split-hint]").textContent =
          (automatic ? "After study. " : "Review in Settings. ") + "Uses " + price + " of your allowance.";
        message.textContent = "";
        flag.querySelector("[data-flag-grading]").hidden = !card.querySelector("[data-review], .learn-feedback");
      }
      sheet.querySelector("[data-flag-prompt]").textContent =
        card.querySelector("[data-prompt], #prompt")?.innerText.trim() || "";
      ready();
      sheet.showModal();
      sheet.scrollTop = 0;
    });
    flag.addEventListener("submit", async event => {
      event.preventDefault();
      if (action.disabled || !target) return;
      const source = opener;
      const item = target;
      const issue = flag.elements.reason.value || "Other";
      const detail = note.value.trim();
      const text = flag.dataset.prefix + issue + (detail ? "\n" + detail : "");
      action.disabled = choices.disabled = note.readOnly = true;
      action.setAttribute("aria-busy", "true");
      action.textContent = "Sending…";
      message.textContent = "";
      try {
        const requested = !option.hidden && split.checked;
        const checking = await sendFeedback({
          path: location.pathname, card_ref: "scry#" + item, note: text,
          ...(requested ? { split: {revision, ceiling, generation} } : {})
        });
        if (checking) queued.add(item);
        flagged.add(item);
        showReceipt();
        if (source !== opener) return;
        flag.reset();
        split.checked = Boolean(generation);
        sheet.close();
        if (source.isConnected) {
          sent.textContent = checking ? "Flagged. Check Question repairs in Settings." :
            requested ? "Flagged. No new check started." : "Question flagged.";
          if (checking) source.querySelector("span").textContent = "Split requested";
        }
      } catch (_) {
        if (source === opener) message.textContent = "Couldn’t send feedback. Your choices are still here. Try again.";
      } finally {
        choices.disabled = note.readOnly = false;
        action.removeAttribute("aria-busy");
        action.textContent = "Send feedback";
        ready();
      }
    });
    document.documentElement.classList.add("can-flag");
  }

  // Leave room for controls that share the bottom edge.
  let lift = 0, pending = false;
  function placeTrigger() {
    pending = false;
    const corner = trigger.getBoundingClientRect();
    const bottom = corner.bottom + lift;
    const top = corner.top + lift;
    let offset = 0;
    for (const dock of document.querySelectorAll(".answer-actions, .review-dock, .shelf-bar:not([hidden])")) {
      const area = dock.getBoundingClientRect();
      if (area.width && area.height && area.right > corner.left && area.left < corner.right &&
          area.bottom > top && area.top < bottom && area.top > innerHeight / 2) {
        offset = Math.max(offset, bottom - area.top + 8);
      }
    }
    lift = Math.ceil(offset);
    trigger.style.setProperty("--feedback-lift", lift + "px");
  }
  function schedulePlacement() {
    if (!pending) {
      pending = true;
      requestAnimationFrame(placeTrigger);
    }
  }
  window.addEventListener("scroll", schedulePlacement, { passive: true, capture: true });
  window.addEventListener("resize", schedulePlacement);
  window.visualViewport?.addEventListener("resize", schedulePlacement);
  new ResizeObserver(schedulePlacement).observe(document.querySelector("main"));

  // Reconstruct the visible text and major surfaces at their actual viewport
  // positions. No DOM serialization, screen/media permissions, images,
  // assets, form values or remote resources enter the bitmap.
  function captureView(full = false) {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    const x = full ? -window.scrollX : (viewport?.offsetLeft || 0);
    const y = full ? -window.scrollY : (viewport?.offsetTop || 0);
    const width = full ? root.scrollWidth : (viewport?.width || root.clientWidth);
    const height = full ? root.scrollHeight : (viewport?.height || window.innerHeight);
    const scale = Math.min(1, 960 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(width * scale));
    canvas.height = Math.max(1, Math.floor(height * scale));
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.translate(-x, -y);
    ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
    ctx.fillRect(x, y, width, height);
    const visible = r => r.width > 0 && r.height > 0 && r.right > x && r.left < x + width &&
      r.bottom > y && r.top < y + height;
    const range = document.createRange();
    let remaining = 16000;

    function text(node, style) {
      const value = node.data;
      if (!value.trim() || remaining <= 0) return;
      ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      ctx.fillStyle = style.color;
      ctx.textBaseline = "middle";
      // Range geometry follows real wrapping, including long unbroken words.
      for (const word of value.matchAll(/\S+/gu)) {
        remaining -= word[0].length;
        if (remaining < 0) break;
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const rects = range.getClientRects();
        if (rects.length === 1) {
          const r = rects[0];
          if (visible(r)) ctx.fillText(word[0], r.left, r.top + r.height / 2, r.width);
        } else {
          let offset = word.index;
          for (const char of word[0]) {
            range.setStart(node, offset);
            offset += char.length;
            range.setEnd(node, offset);
            const r = range.getBoundingClientRect();
            if (visible(r)) ctx.fillText(char, r.left, r.top + r.height / 2, r.width);
          }
        }
      }
    }

    function paint(el, depth) {
      if (depth > 36 || (el === trigger && depth > 0) || el.matches("script, style, svg, [hidden], .sr, [data-capture-private], dialog, select, option")) return;
      const style = getComputedStyle(el);
      if (style.visibility !== "visible" || style.display === "none" || Number(style.opacity) === 0) return;
      const r = el.getBoundingClientRect();
      if (style.display !== "contents" && !visible(r)) return;
      ctx.globalAlpha = Number(style.opacity);
      if (visible(r)) {
        ctx.fillStyle = style.backgroundColor;
        ctx.fillRect(r.left, r.top, r.width, r.height);
        if (parseFloat(style.borderTopWidth)) {
          ctx.fillStyle = style.borderTopColor;
          ctx.fillRect(r.left, r.top, r.width, 1);
        }
        if (parseFloat(style.borderBottomWidth)) {
          ctx.fillStyle = style.borderBottomColor;
          ctx.fillRect(r.left, r.bottom - 1, r.width, 1);
        }
      }
      if (el.matches("input, textarea")) return;
      const closed = el.matches("details:not([open])");
      for (const node of el.childNodes) {
        if (closed && !(node.nodeType === Node.ELEMENT_NODE && node.matches("summary"))) continue;
        if (node.nodeType === Node.ELEMENT_NODE) paint(node, depth + 1);
        else if (node.nodeType === Node.TEXT_NODE) {
          ctx.globalAlpha = Number(style.opacity);
          text(node, style);
        }
      }
    }

    for (const el of document.querySelectorAll("body > header, body > main, body > footer, body > footer .feedback-trigger, .app-viewport > header, .app-viewport > main")) paint(el, 0);
    const url = canvas.toDataURL("image/png");
    const base64 = url.split(",")[1];
    return base64 && base64.length <= 699052 ? url : "";
  }

  function setAttachment(url, message) {
    if (url) image.src = url;
    else image.removeAttribute("src");
    preview.hidden = !url;
    attachment.textContent = message;
  }

  function selectImage(url) {
    delete report.screenshot_png;
    if (url) report.screenshot_png = url.split(",")[1];
    viewLabel.textContent = fullPage.checked ? "Full page" : "Current view";
    setAttachment(url, url ? "Only the preview above will be attached." : removed ? "Screenshot removed." : "No screenshot attached.");
  }

  // The fixed tab fits in the outer margin on wide screens. On narrower
  // ones, reserve a real place beside Appearance so no action sits under it.
  const compact = window.matchMedia("(max-width: 1320px)");
  const appearance = document.querySelector(".top .theme-switch");
  function placeInHeader() {
    if (!appearance) return;
    const anchor = compact.matches ? appearance : sent;
    if (trigger.nextElementSibling !== anchor) anchor.before(trigger);
    schedulePlacement();
  }
  compact.addEventListener("change", placeInHeader);
  placeInHeader();
  trigger.hidden = false;
  placeTrigger();
  trigger.addEventListener("click", () => {
    if (!submit.disabled) {
      const card = document.querySelector("[data-feedback-card]");
      report = { path: location.pathname };
      if (card) report.card_ref = "scry#" + card.dataset.feedbackCard;
      dialog.querySelector("[data-feedback-context]").textContent =
        report.path + (report.card_ref ? " · " + report.card_ref : "");
      viewportImage = "";
      pageImage = "";
      fullPage.checked = false;
      if (!removed) {
        try {
          viewportImage = captureView();
          pageImage = captureView(true);
        } catch (_) { /* feedback works without an image */ }
      }
      scope.hidden = !pageImage || pageImage === viewportImage;
      selectImage(viewportImage);
    }
    sent.textContent = "";
    label.textContent = "Feedback";
    dialog.showModal();
  });
  fullPage.addEventListener("change", () => selectImage(fullPage.checked ? pageImage : viewportImage));
  dialog.querySelector("[data-feedback-close]").addEventListener("click", () => dialog.close());
  dialog.querySelector("[data-feedback-remove]").addEventListener("click", () => {
    removed = true;
    viewportImage = "";
    pageImage = "";
    scope.hidden = true;
    selectImage("");
    form.elements.note.focus();
  });
  dialog.addEventListener("close", () => trigger.focus());
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const note = form.elements.note.value.trim();
    if (!note) {
      status.textContent = "Write a note before sending.";
      form.elements.note.focus();
      return;
    }
    submit.disabled = true;
    submit.setAttribute("aria-busy", "true");
    form.elements.note.readOnly = true;
    const remove = dialog.querySelector("[data-feedback-remove]");
    remove.disabled = true;
    fullPage.disabled = true;
    status.textContent = "Sending…";
    try {
      await sendFeedback({ ...report, note });
      form.reset();
      report = null;
      removed = false;
      viewportImage = "";
      pageImage = "";
      setAttachment("", "");
      dialog.close();
      sent.textContent = "Feedback sent.";
      label.textContent = "Sent";
      setTimeout(() => { label.textContent = "Feedback"; }, 2200);
      status.textContent = "";
    } catch (_) {
      status.textContent = "Couldn't send feedback. Your note is still here; try again.";
    } finally {
      form.elements.note.readOnly = false;
      remove.disabled = false;
      fullPage.disabled = false;
      submit.disabled = false;
      submit.removeAttribute("aria-busy");
    }
  });
})();

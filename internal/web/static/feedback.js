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

    function text(node, style, zoom) {
      const value = node.data;
      if (!value.trim() || remaining <= 0) return;
      ctx.font = `${style.fontStyle} ${style.fontWeight} ${parseFloat(style.fontSize) * zoom}px ${style.fontFamily}`;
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

    function clip(r) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(r.left, r.top, r.width, r.height);
      ctx.clip();
    }

    function paintGraph(svg, depth) {
      const matrix = svg.querySelector("[data-map-camera]").getScreenCTM();
      if (!matrix) return;
      const zoom = Math.hypot(matrix.a, matrix.b);
      ctx.save();
      ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
      for (const path of svg.querySelectorAll("[data-edge]:not([hidden])")) {
        const style = getComputedStyle(path);
        ctx.globalAlpha = Number(style.opacity);
        ctx.strokeStyle = style.stroke;
        ctx.lineWidth = parseFloat(style.strokeWidth) / zoom;
        ctx.setLineDash(style.strokeDasharray === "none" ? [] : style.strokeDasharray.split(",").map(value => parseFloat(value) / zoom));
        ctx.stroke(new Path2D(path.getAttribute("d")));
        if (style.markerEnd !== "none") {
          const end = path.getTotalLength();
          const tip = path.getPointAtLength(end), back = path.getPointAtLength(Math.max(0, end - 5));
          const angle = Math.atan2(tip.y - back.y, tip.x - back.x);
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(tip.x - 6 * Math.cos(angle - .52), tip.y - 6 * Math.sin(angle - .52));
          ctx.lineTo(tip.x, tip.y);
          ctx.lineTo(tip.x - 6 * Math.cos(angle + .52), tip.y - 6 * Math.sin(angle + .52));
          ctx.stroke();
        }
      }
      ctx.restore();
      for (const node of svg.querySelectorAll(".map-tile:not([hidden]) > [data-map-node]")) paint(node, depth + 1, zoom);
    }

    function paint(el, depth, zoom = 1) {
      if (el.matches("[data-map-graph]")) { paintGraph(el, depth); return; }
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
      const clipped = el.matches("[data-map-board], [data-map-inspector], [data-map-node] .map-name");
      if (clipped) clip(r);
      const closed = el.matches("details:not([open])");
      for (const node of el.childNodes) {
        if (closed && !(node.nodeType === Node.ELEMENT_NODE && node.matches("summary"))) continue;
        if (node.nodeType === Node.ELEMENT_NODE) paint(node, depth + 1, zoom);
        else if (node.nodeType === Node.TEXT_NODE) {
          ctx.globalAlpha = Number(style.opacity);
          text(node, style, zoom);
        }
      }
      if (clipped) ctx.restore();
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
    const request = new AbortController();
    const deadline = setTimeout(() => request.abort(), 15000);
    try {
      const res = await fetch("/settings/feedback", {
        method: "POST", credentials: "same-origin", redirect: "error",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": form.elements.csrf.value },
        body: JSON.stringify({ ...report, note }), signal: request.signal
      });
      if (res.status !== 201) throw new Error();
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
      clearTimeout(deadline);
      form.elements.note.readOnly = false;
      remove.disabled = false;
      fullPage.disabled = false;
      submit.disabled = false;
      submit.removeAttribute("aria-busy");
    }
  });
})();

(() => {
  "use strict";
  // Both in-place Study lessons and the review drawer can change without
  // a page load. Keep the learner on the current example while saving.
  document.addEventListener("submit", async event => {
    const form = event.target.closest("form[data-save-source]");
    if (!form) return;
    event.preventDefault();
    const button = form.querySelector("button");
    if (button.disabled) return;
    const status = form.querySelector('[role="status"]');
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    status.textContent = "Saving…";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(form.action, {
        method: "POST", body: new FormData(form), headers: { Accept: "application/json" },
        redirect: "error", signal: controller.signal,
      });
      if (!response.ok || !(await response.json()).saved) throw new Error();
      button.hidden = true;
      status.textContent = "Saved to concept";
    } catch (_) {
      status.textContent = "Couldn’t save that source. Try again.";
      button.disabled = false;
    } finally {
      clearTimeout(timeout);
      button.removeAttribute("aria-busy");
    }
  });

  const drawer = document.querySelector("#concept-tutor");
  if (!drawer?.showModal) return;
  const content = drawer.querySelector("[data-tutor-content]");
  const close = drawer.querySelector("[data-tutor-close]");
  let source, request;

  document.addEventListener("click", async event => {
    const link = event.target.closest("a[data-learn-concept]");
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey ||
        event.ctrlKey || event.shiftKey || event.altKey || link.target) return;
    const url = new URL(link.href);
    if (url.origin !== location.origin || !/^\/concepts\/\d+$/.test(url.pathname)) return;
    event.preventDefault();
    source = link;
    drawer.showModal();
    close.focus({ preventScroll: true });
    content.innerHTML = '<p role="status">Preparing your explanation and resources…</p>' +
      '<div class="tutor-skeleton" aria-hidden="true"><span></span><span></span><span></span></div>';
    content.setAttribute("aria-busy", "true");
    const controller = new AbortController();
    request = controller;
    url.pathname += "/tutor";
    try {
      const response = await fetch(url, { headers: { Accept: "text/html" }, redirect: "error", signal: controller.signal });
      if (!response.ok) throw new Error();
      const html = await response.text();
      if (request === controller && drawer.open) {
        content.innerHTML = html;
        drawer.scrollTop = 0;
      }
    } catch (_) {
      if (request !== controller || !drawer.open) return;
      const message = document.createElement("p");
      message.setAttribute("role", "status");
      message.textContent = "The tutor couldn’t load.";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn";
      retry.textContent = "Try again";
      retry.addEventListener("click", () => { drawer.close(); link.click(); });
      content.replaceChildren(message, retry);
    } finally {
      if (request === controller) content.removeAttribute("aria-busy");
    }
  });

  close.addEventListener("click", () => drawer.close());
  let backdropPress = false;
  drawer.addEventListener("pointerdown", event => { backdropPress = event.target === drawer; });
  drawer.addEventListener("click", event => {
    if (backdropPress && event.target === drawer) drawer.close();
    backdropPress = false;
  });
  drawer.addEventListener("close", () => {
    if (drawer.open) return;
    request?.abort();
    request = null;
    content.replaceChildren();
    source?.focus({ preventScroll: true });
  });
})();

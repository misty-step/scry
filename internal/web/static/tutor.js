(() => {
  "use strict";
  // Keep the learner on the current example while saving from Study or a lesson.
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

  const back = document.querySelector("[data-tutor-page] .tutor-return");
  if (back) {
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      back.click();
    });
    return;
  }

  // Keep navigation native, including middle-click, Back and no-script visits.
  // Save the exact launch URL on this history entry, never a learner answer.
  let timer, loading;
  function clearLoading() {
    clearTimeout(timer);
    loading?.remove();
    loading = null;
  }
  document.addEventListener("click", event => {
    const link = event.target.closest("a[data-learn-concept]");
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey ||
        event.ctrlKey || event.shiftKey || event.altKey || link.target) return;
    clearLoading();
    history.replaceState({ ...history.state, tutor: link.href }, "");
    timer = setTimeout(() => {
      loading = document.createElement("span");
      loading.className = "tutor-skeleton";
      loading.setAttribute("role", "status");
      loading.innerHTML = 'Preparing your lesson…<span aria-hidden="true"></span>';
      link.append(loading);
    }, 250);
  });
  addEventListener("pagehide", clearLoading);
  addEventListener("keydown", event => {
    if (event.key === "Escape") clearLoading();
  });
  addEventListener("pageshow", () => {
    const link = document.querySelector("a[data-learn-concept]");
    if (link && (history.state?.tutor === link.href || document.referrer === link.href)) {
      link.focus({ preventScroll: true });
      link.scrollIntoView({ block: "nearest" });
    }
  });
})();

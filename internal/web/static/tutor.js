(() => {
  "use strict";
  // A chart can arrive during a Study swap. Replay its own beats, including
  // the pauses between practice days, without replacing the focused button.
  document.documentElement.classList.add("tutor-ready");
  document.addEventListener("click", event => {
    const replay = event.target.closest("[data-spacing-replay]");
    if (!replay) return;
    for (const motion of replay.closest("figure").getAnimations({ subtree: true })) {
      if (motion.animationName === "practice-beat") {
        motion.currentTime = 0;
        motion.play();
      }
    }
  });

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
    const simpler = document.getElementById("simpler");
    if (simpler) {
      const open = () => { if (location.hash === "#simpler") simpler.open = true; };
      open();
      addEventListener("hashchange", open);
      simpler.addEventListener("toggle", () => {
        if (simpler.open) simpler.scrollIntoView({ block: "nearest" });
      });
    }
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      back.click();
    });
  }

  // Keep navigation native, including middle-click, Back and no-script visits.
  // Save the exact launch URL on this history entry, never a learner answer.
  let timer, loading, pending;
  function clearLoading() {
    clearTimeout(timer);
    loading?.remove();
    pending?.removeAttribute("aria-busy");
    loading = pending = null;
  }
  document.addEventListener("click", event => {
    const link = event.target.closest("a[data-learn-concept]");
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey ||
        event.ctrlKey || event.shiftKey || event.altKey || link.target) return;
    if (link === pending) {
      event.preventDefault();
      return;
    }
    clearLoading();
    pending = link;
    link.setAttribute("aria-busy", "true");
    history.replaceState({ ...history.state, tutor: link.href }, "");
    timer = setTimeout(() => {
      loading = document.createElement("span");
      loading.className = "tutor-skeleton";
      loading.setAttribute("role", "status");
      loading.innerHTML = 'Preparing…<span aria-hidden="true"></span>';
      link.append(loading);
      // Browsers without the Navigation API can also cancel a navigation.
      timer = setTimeout(clearLoading, 30000);
    }, 160);
  });
  addEventListener("pagehide", clearLoading);
  window.navigation?.addEventListener("navigateerror", clearLoading);
  addEventListener("keydown", event => {
    if (event.key === "Escape") clearLoading();
  });
  addEventListener("pageshow", () => {
    clearLoading();
    const link = [...document.querySelectorAll("a[data-learn-concept]")].find(
      a => history.state?.tutor === a.href || document.referrer === a.href);
    if (link) {
      const more = link.closest("[data-review-more]");
      if (more) more.open = true;
      link.focus({ preventScroll: true });
      link.scrollIntoView({ block: "nearest" });
    }
  });
})();

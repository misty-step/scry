// Measure each visible answer form independently, including in-page swaps.
// Only coarse durations leave the browser. No content or keystroke log.
(() => {
  const main = document.querySelector("main");
  if (!main) return;
  let active, clock;
  function attach() {
    const form = main.querySelector("[data-answer-form]");
    if (form === active) return;
    active = form;
    clock = null;
    if (!form) return;
    requestAnimationFrame(() => {
      if (active !== form || !form.isConnected) return;
      let last = performance.now(), hidden = document.hidden;
      let visible = 0, away = 0, typing = 0, typedAt = -Infinity;
      function tick(typed = false) {
        const now = performance.now(), dt = now - last;
        if (hidden) away += dt;
        else visible += dt;
        if (typed && !hidden && now - typedAt <= 1500) typing += now - typedAt;
        if (typed) typedAt = now;
        if (hidden || document.hidden) typedAt = -Infinity;
        hidden = document.hidden;
        last = now;
      }
      clock = tick;
      form.addEventListener("input", e => {
        if (e.isTrusted && e.target.matches("[data-answer-input]")) tick(true);
      });
      form.addEventListener("formdata", e => {
        tick();
        e.formData.set("visible_ms", Math.round(visible));
        e.formData.set("hidden_ms", Math.round(away));
        e.formData.set("typing_ms", Math.round(typing));
      });
    });
  }
  document.addEventListener("visibilitychange", () => { if (clock) clock(); });
  new MutationObserver(attach).observe(main, { childList: true, subtree: true });
  attach();
})();

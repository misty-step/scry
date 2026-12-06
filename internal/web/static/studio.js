(() => {
  const diagram = document.querySelector("[data-studio-diagram]");
  if (!diagram) return;
  const steps = [...diagram.querySelectorAll("[data-studio-step]")];
  const markCurrent = () => {
    const target = location.hash.slice(1);
    for (const step of steps) {
      if (step.dataset.studioStep === target) step.setAttribute("aria-current", "step");
      else step.removeAttribute("aria-current");
    }
  };
  window.addEventListener("hashchange", markCurrent);
  markCurrent();
})();

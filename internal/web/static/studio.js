(() => {
  const diagram = document.querySelector("[data-studio-diagram]");
  if (!diagram) return;
  const steps = [...diagram.querySelectorAll("[data-studio-step]")];

  const markCurrent = () => {
    const target = location.hash.slice(1);
    for (const step of steps) {
      if (step.dataset.studioStep === target) {
        step.dataset.active = "true";
        step.setAttribute("aria-current", "step");
      } else {
        delete step.dataset.active;
        step.removeAttribute("aria-current");
      }
    }
  };

  diagram.addEventListener("keydown", event => {
    const index = steps.indexOf(event.target);
    if (index < 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    let next;
    switch (event.key) {
      case "ArrowUp":
      case "ArrowLeft":
        next = Math.max(0, index - 1);
        break;
      case "ArrowDown":
      case "ArrowRight":
        next = Math.min(steps.length - 1, index + 1);
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = steps.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    steps[next].focus();
  });

  window.addEventListener("hashchange", markCurrent);
  markCurrent();
})();

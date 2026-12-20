(() => {
  const saved = localStorage.getItem("appearance");
  const root = document.documentElement;
  const mode = saved === "light" || saved === "dark" ? saved : "system";
  if (mode === "system") root.removeAttribute("data-theme");
  else root.dataset.theme = mode;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = mode === "system" ? "light dark" : mode;
})();

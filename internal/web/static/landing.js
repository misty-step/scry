(() => {
  "use strict";

  const header = document.querySelector("[data-landing-header]");
  const toggle = document.querySelector("[data-landing-theme]");
  const root = document.documentElement;
  const modes = ["system", "light", "dark"];
  const labels = { system: "Auto", light: "Light", dark: "Dark" };
  const pageColors = { light: "#FFFFFF", dark: "#12101A" };
  let mode = root.dataset.theme || "system";

  function labelToggle() {
    toggle.dataset.mode = mode;
    const label = "Theme: " + labels[mode];
    toggle.setAttribute("aria-label", label);
    toggle.title = label + " · Switch to " + labels[modes[(modes.indexOf(mode) + 1) % modes.length]];
  }

  toggle.addEventListener("click", () => {
    mode = modes[(modes.indexOf(mode) + 1) % modes.length];
    if (mode === "system") delete root.dataset.theme;
    else root.dataset.theme = mode;

    // Apply the same chrome colors as the server-rendered theme.
    document.querySelectorAll("[data-theme-color]").forEach(meta => meta.remove());
    for (const value of mode === "system" ? ["light", "dark"] : [mode]) {
      const meta = document.createElement("meta");
      meta.name = "theme-color";
      meta.content = pageColors[value];
      if (mode === "system") meta.media = "(prefers-color-scheme: " + value + ")";
      meta.setAttribute("data-theme-color", "");
      document.head.append(meta);
    }

    const secure = location.protocol === "https:" ? "; Secure" : "";
    const maxAge = mode === "system" ? 0 : 31536000;
    document.cookie = "scry_landing_theme=" + mode + "; Path=/; SameSite=Lax; Max-Age=" + maxAge + secure;
    labelToggle();
  });
  labelToggle();
  toggle.hidden = false;

  function dockHeader() {
    header.classList.toggle("is-docked", window.scrollY >= 144);
  }

  window.addEventListener("scroll", dockHeader, { passive: true });
  window.addEventListener("pageshow", dockHeader);
  dockHeader();
})();

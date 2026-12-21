(() => {
  const saved = localStorage.getItem("appearance");
  const root = document.documentElement;
  const mode = saved === "light" || saved === "dark" ? saved : "system";
  if (mode === "system") root.removeAttribute("data-theme");
  else root.dataset.theme = mode;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = mode === "system" ? "light dark" : mode;
})();
// Fatal script errors go only to Scry's own server as the error type, the
// page and code locations; never the error message, which can quote what
// is on screen. At most three per page.
(() => {
  let sent = 0;
  const clean = (s) =>
    String(s || "")
      .replace(/(["'`“‘«])[^]*?(["'`”’»])/g, "[text]")
      .replace(/[^\s@<>()"']+@[^\s@<>()"']+\.[a-z]{2,}/gi, "[email]")
      .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/gi, "$1")
      .replace(/[A-Za-z0-9+_=-]{24,}/g, "[redacted]");
  // Only "at function (file:line:column)" lines; never the message line.
  const trace = (stack) =>
    String(stack || "")
      .split("\n")
      .filter((line) => /:\d+:\d+\)?\s*$/.test(line))
      .slice(0, 30)
      .map(clean)
      .join("\n");
  const report = (type, error) => {
    if (sent++ >= 3) return;
    const e = error instanceof Error ? error : null;
    fetch("/api/client-error", {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: e ? clean(e.name).slice(0, 40) : type,
        stack: e ? trace(e.stack).slice(0, 4000) : "",
        route: location.pathname,
      }),
    }).catch(() => {});
  };
  addEventListener("error", (event) => report("Error", event.error));
  addEventListener("unhandledrejection", (event) =>
    report("UnhandledRejection", event.reason),
  );
})();

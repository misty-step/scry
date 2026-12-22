(() => {
  const saved =
    document.documentElement.dataset.readerTheme ||
    localStorage.getItem("appearance");
  const root = document.documentElement;
  const mode = saved === "light" || saved === "dark" ? saved : "system";
  if (mode === "system") root.removeAttribute("data-theme");
  else root.dataset.theme = mode;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = mode === "system" ? "light dark" : mode;
})();
// Study and Topics turn like facing pages (see edge.css). Browsers decide on a
// page transition while sheets are still loading, so opt in before any of them.
if (
  ["/study", "/library", "/topics"].includes(location.pathname) &&
  !matchMedia("(prefers-reduced-motion: reduce)").matches
)
  try {
    const turn = new CSSStyleSheet();
    turn.replaceSync("@view-transition { navigation: auto; }");
    document.adoptedStyleSheets.push(turn);
  } catch {} // Older browsers simply open the page.
// Fatal script errors go only to Scry's own server as closed-vocabulary error
// types, the page path and script line/column locations; never the error
// message or function names. At most three per page.
(() => {
  let sent = 0;
  const TYPES = new Set([
    "Error",
    "TypeError",
    "ReferenceError",
    "SyntaxError",
    "RangeError",
    "URIError",
    "EvalError",
    "AggregateError",
    "DOMException",
    "SecurityError",
    "NotAllowedError",
    "AbortError",
    "NetworkError",
    "UnhandledRejection",
  ]);
  const trace = (error) => {
    let s = String(error?.stack || "");
    const m = String(error?.message || "");
    if (m) {
      const i = s.indexOf(m);
      if (i >= 0) s = s.slice(i + m.length);
    }
    const out = [];
    for (const line of s.split("\n")) {
      const match =
        /((?:https?:\/\/[^\s()@]+|\/[^\s()@]+)):(\d+):(\d+)\)?\s*$/.exec(line);
      if (!match) continue;
      let path = "[other]";
      try {
        const u = new URL(match[1], location.origin);
        if (u.origin === location.origin) path = u.pathname;
      } catch {}
      out.push(`at ${path}:${match[2]}:${match[3]}`);
      if (out.length >= 30) break;
    }
    return out.join("\n");
  };
  const report = (fallback, error) => {
    if (sent++ >= 3) return;
    const e = error instanceof Error ? error : null;
    const type = e && TYPES.has(e.name) ? e.name : fallback;
    fetch("/api/client-error", {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type,
        stack: e ? trace(e).slice(0, 4000) : "",
        route: location.pathname,
      }),
    }).catch(() => {});
  };
  addEventListener("error", (event) => report("Error", event.error));
  addEventListener("unhandledrejection", (event) => {
    // Leaving mid-turn skips a page transition. Nothing broke.
    if (event.reason?.name === "AbortError") return event.preventDefault();
    report("UnhandledRejection", event.reason);
  });
})();

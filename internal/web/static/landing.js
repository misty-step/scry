// Scry landing (S2; NOTES.md). Loaded on "/" only, in <head>, so the
// visitor's colour mode is applied before the first paint. Everything else
// waits for the document. No inline script or style: the page's CSP is
// 'self' only, and element styles are set through the CSSOM.
(function () {
  "use strict";
  var doc = document, root = doc.documentElement;
  var KEY = "scry-theme";
  var MODES = ["auto", "light", "dark"];
  var NAMES = { auto: "Auto", light: "Light", dark: "Dark" };
  var PAGE = { light: "#FFFFFF", dark: "#12101A" };

  function stored() {
    try {
      var v = window.localStorage.getItem(KEY);
      return v === "light" || v === "dark" ? v : "auto";
    } catch (e) { return "auto"; }
  }

  // The browser bars follow the mode actually drawn (as app.js does for
  // Settings): one tag for a fixed mode, the light/dark pair for Auto.
  function syncThemeColor(mode) {
    var head = doc.head;
    if (!head) return;
    Array.prototype.forEach.call(head.querySelectorAll('meta[name="theme-color"]'), function (m) { m.parentNode.removeChild(m); });
    var anchor = head.querySelector('meta[name="color-scheme"]');
    function add(content, media) {
      var m = doc.createElement("meta");
      m.setAttribute("name", "theme-color");
      m.setAttribute("content", content);
      if (media) m.setAttribute("media", media);
      m.setAttribute("data-theme-color", "");
      head.insertBefore(m, anchor ? anchor.nextSibling : head.firstChild);
      anchor = m;
    }
    if (PAGE[mode]) add(PAGE[mode]);
    else {
      add(PAGE.light, "(prefers-color-scheme: light)");
      add(PAGE.dark, "(prefers-color-scheme: dark)");
    }
  }

  function apply(mode) {
    if (mode === "auto") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", mode);
  }

  // Before first paint: the remembered mode, if any.
  var mode = stored();
  if (mode !== "auto") apply(mode);
  root.classList.add("landing-js");

  function labelToggle(btn) {
    var next = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
    btn.setAttribute("data-mode", mode);
    btn.setAttribute("aria-label", "Colour mode: " + NAMES[mode] + ". Switch to " + NAMES[next] + ".");
    btn.setAttribute("title", "Colour mode: " + NAMES[mode]);
  }

  // Auto -> Light -> Dark -> Auto. Applied at once, with no view
  // transition; remembered on this device only.
  function initToggle() {
    var btn = doc.querySelector("[data-theme-toggle]");
    if (!btn) return;
    labelToggle(btn);
    syncThemeColor(mode);
    btn.addEventListener("click", function () {
      mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
      apply(mode);
      try {
        if (mode === "auto") window.localStorage.removeItem(KEY);
        else window.localStorage.setItem(KEY, mode);
      } catch (e) { /* private mode: the choice lasts this page */ }
      labelToggle(btn);
      syncThemeColor(mode);
    });
  }

  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // The island reveals its ground and the section links once the headline
  // has scrolled under it; the footer's ghost wordmark slides sideways as
  // the footer comes into view.
  function initScroll() {
    var nav = doc.querySelector("[data-landing-nav]");
    var stage = doc.querySelector("[data-hero-stage]");
    var ghost = doc.querySelector("[data-ghost]");
    var queued = false;
    function update() {
      queued = false;
      if (nav && stage) {
        var threshold = Math.min(stage.offsetHeight * 0.35, 320);
        nav.classList.toggle("is-revealed", window.scrollY > threshold);
      }
      if (ghost && !reduced) {
        var r = ghost.parentElement.getBoundingClientRect();
        var vh = window.innerHeight;
        if (r.top < vh && r.bottom > 0) {
          var p = (vh - r.top) / (vh + r.height);
          var shift = Math.round(Math.min(1, Math.max(0, p)) * 160);
          ghost.style.transform = "translateX(-" + shift + "px)";
        }
      }
    }
    function onScroll() {
      if (!queued) { queued = true; window.requestAnimationFrame(update); }
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    update();
  }

  // Bento cards and statements rise into place once, as they enter.
  function initReveal() {
    var els = Array.prototype.slice.call(doc.querySelectorAll("[data-reveal], .plain-list > *"));
    if (!("IntersectionObserver" in window) || reduced) {
      els.forEach(function (el) { el.classList.add("is-in"); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      var n = 0;
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        var el = e.target;
        window.setTimeout(function () { el.classList.add("is-in"); }, 70 * n++);
        io.unobserve(el);
      });
    }, { threshold: 0.12 });
    els.forEach(function (el) { io.observe(el); });

    var wave = doc.querySelector("[data-wave]");
    if (wave) {
      new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { wave.classList.toggle("is-live", e.isIntersecting); });
      }).observe(wave);
    }
  }

  // The recall constellation: cards as nodes drifting on the stage, linked
  // when near, each "coming due" on its own widening interval (1, 2, 4, 8 s
  // ...) with a single ring, the way a review schedule spaces out. Solid
  // dots and hairlines only. Still under reduced motion; paused when the
  // stage is out of view or the tab is hidden.
  function initConstellation() {
    var canvas = doc.querySelector("[data-constellation]");
    var stage = doc.querySelector("[data-hero-stage]");
    if (!canvas || !stage || !canvas.getContext) return;
    var ctx = canvas.getContext("2d");
    if (!ctx) return;
    var w = 0, h = 0, dpr = 1, raf = 0, visible = true, start = 0;
    var pointer = { x: 0.5, y: 0.45, on: false };
    var seed = 7;
    function rand() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
    var count = window.innerWidth < 760 ? 26 : 48;
    var nodes = [];
    for (var i = 0; i < count; i++) {
      nodes.push({
        x: rand(), y: 0.04 + rand() * 0.9,
        vx: (rand() - 0.5) * 0.00016, vy: (rand() - 0.5) * 0.00016,
        r: 1.4 + rand() * 1.8,
        base: 1 + Math.floor(rand() * 4),
        offset: rand() * 8,
        cobalt: i % 5 === 0
      });
    }
    function resize() {
      var r = stage.getBoundingClientRect();
      w = r.width; h = r.height;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (reduced || !raf) draw(start);
    }
    function ring(n, t) {
      // The node's interval doubles each time it comes due, up to 16 s,
      // then the cycle starts again.
      var period = n.base * 16, local = (t + n.offset) % period, edge = 0, step = n.base;
      while (edge + step <= local) { edge += step; step = Math.min(step * 2, 16); }
      return (local - edge) / 1.6; // 0..1 over 1.6 s after coming due
    }
    function draw(ms) {
      var t = ms / 1000;
      ctx.clearRect(0, 0, w, h);
      var link = Math.min(150, w * 0.16);
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (!reduced) {
          n.x += n.vx; n.y += n.vy;
          if (n.x < 0.02 || n.x > 0.98) n.vx *= -1;
          if (n.y < 0.04 || n.y > 0.94) n.vy *= -1;
          if (pointer.on) {
            var dx = pointer.x - n.x, dy = pointer.y - n.y, d = Math.sqrt(dx * dx + dy * dy);
            if (d < 0.22 && d > 0.01) { n.x += dx * 0.0016; n.y += dy * 0.0016; }
          }
        }
        var nx = n.x * w, ny = n.y * h;
        for (var j = i + 1; j < nodes.length; j++) {
          var m = nodes[j], mx = m.x * w, my = m.y * h;
          var dd = Math.sqrt((nx - mx) * (nx - mx) + (ny - my) * (ny - my));
          if (dd < link) {
            ctx.strokeStyle = "rgba(203, 213, 225, " + ((1 - dd / link) * 0.18).toFixed(3) + ")";
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(nx, ny); ctx.lineTo(mx, my); ctx.stroke();
          }
        }
      }
      for (var k = 0; k < nodes.length; k++) {
        var q = nodes[k], qx = q.x * w, qy = q.y * h;
        var due = reduced ? 1 : ring(q, t);
        if (due < 1) {
          ctx.strokeStyle = (q.cobalt ? "rgba(77, 141, 255, " : "rgba(219, 234, 254, ") + ((1 - due) * 0.5).toFixed(3) + ")";
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(qx, qy, q.r + 2 + due * 16, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.fillStyle = q.cobalt ? "#4D8DFF" : "rgba(226, 232, 240, " + (due < 1 ? 0.95 : 0.6) + ")";
        ctx.beginPath(); ctx.arc(qx, qy, q.r, 0, Math.PI * 2); ctx.fill();
      }
      if (!reduced && visible && !doc.hidden) raf = window.requestAnimationFrame(draw);
      else raf = 0;
    }
    function wake() {
      if (!reduced && visible && !doc.hidden && !raf) raf = window.requestAnimationFrame(draw);
    }
    if (window.ResizeObserver) new ResizeObserver(resize).observe(stage);
    else window.addEventListener("resize", resize);
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        visible = entries[entries.length - 1].isIntersecting;
        wake();
      }).observe(stage);
    }
    doc.addEventListener("visibilitychange", wake);
    stage.addEventListener("pointermove", function (e) {
      var r = stage.getBoundingClientRect();
      pointer.x = (e.clientX - r.left) / r.width;
      pointer.y = (e.clientY - r.top) / r.height;
      pointer.on = true;
    }, { passive: true });
    stage.addEventListener("pointerleave", function () { pointer.on = false; });
    resize();
    wake();
  }

  function init() {
    initToggle();
    initScroll();
    initReveal();
    try { initConstellation(); } catch (e) { /* the stage stays a still ink ground */ }
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();
})();

// landing.js: the landing page's stage ([S141-1]), its header reveal
// ([S141-2]) and the footer's watching emblem ([S141-3]). Only the landing
// page loads it. Without it the page is complete: the copy, the action, the
// Specimen and the footer are all server-rendered, the header simply
// scrolls away with the stage and the stage ground is its quiet dot grid.
//
// The recall constellation. A card you remember drifts further out each
// time: five tilted orbits stand for the next review ("tomorrow", "in 3
// days", "next week", "next month", "next season"), spaced on a log scale
// round a luminous iris. Inner orbits turn faster than outer ones. On its
// own spaced beat each orbit blooms one of its stars (a ring of light opens
// and a thin thread reaches back to the iris: a recall), so blooms come
// often near the centre and rarely at the edge. Nearby stars are joined by
// hairlines; the pointer is a soft lantern that brightens and gently draws
// the stars near it. Under reduced motion the stage draws one still frame
// and never moves. It pauses whenever it is off screen or the tab is
// hidden. Colours are read from the theme tokens and follow the theme.
(function () {
  "use strict";
  var doc = document, root = doc.documentElement;
  var stage = doc.querySelector("[data-stage]");
  if (!stage) return;
  root.classList.add("stage-live");

  // ---- Header reveal ([S141-2]) -----------------------------------------
  var top = doc.querySelector(".top-stage");
  function reveal() {
    if (!top) return;
    var y = window.scrollY || 0;
    var past = stage.getBoundingClientRect().bottom <= top.offsetHeight + 1;
    top.classList.toggle("is-veiled", y > 4 && !past);
    top.classList.toggle("is-solid", past);
  }
  window.addEventListener("scroll", reveal, { passive: true });
  window.addEventListener("resize", reveal);
  window.addEventListener("pageshow", reveal);
  reveal();

  // ---- Footer emblem ([S141-3]) -------------------------------------------
  var still = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  var foot = doc.querySelector("[data-grand-foot]");
  var eye = foot && foot.querySelector(".grand-emblem [data-emblem-iris]");
  if (foot && eye) {
    foot.addEventListener("pointermove", function (e) {
      if (still.matches) return;
      var r = eye.ownerSVGElement.getBoundingClientRect();
      var dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      var d = Math.sqrt(dx * dx + dy * dy) || 1, k = Math.min(1, d / 240) * 2.2;
      eye.style.transform = "translate(" + (dx / d * k).toFixed(2) + "px," + (dy / d * k * 0.7).toFixed(2) + "px)";
    }, { passive: true });
    foot.addEventListener("pointerleave", function () { eye.style.transform = ""; });
  }

  // ---- The constellation ([S141-1]) --------------------------------------
  var canvas = stage.querySelector("[data-constellation]");
  var ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
  if (!ctx) return;

  var ORBITS = [
    { label: "tomorrow", days: 1, count: 6, period: 46, beat: 1.7 },
    { label: "in 3 days", days: 3, count: 8, period: 70, beat: 2.6 },
    { label: "next week", days: 7, count: 10, period: 104, beat: 3.7 },
    { label: "next month", days: 30, count: 13, period: 150, beat: 5.3 },
    { label: "next season", days: 90, count: 16, period: 220, beat: 7.9 }
  ];
  var TILT = -0.2; // radians: the orbit plane leans a little

  // A small seeded random, so the sky is the same on every visit.
  var seed = 20261205;
  function rand() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }

  var stars = [], dust = [], blooms = [];
  ORBITS.forEach(function (o, i) {
    o.index = i;
    o.next = 0.6 + i * 0.9;
    for (var j = 0; j < o.count; j++) {
      stars.push({
        orbit: o, phase: (j / o.count) * Math.PI * 2 + rand() * 0.5, wobble: (rand() - 0.5) * 0.08,
        size: 1.1 + rand() * 1.5 + (i < 2 ? 0.4 : 0), glow: 0, x: 0, y: 0, pull: 0
      });
    }
  });
  for (var d = 0; d < 90; d++) dust.push({ x: rand(), y: rand(), r: 0.4 + rand() * 0.8, tw: rand() * Math.PI * 2 });

  var W = 0, H = 0, dpr = 1, cx = 0, cy = 0, R = 0, ry = 0.42, phone = false, quiet = null;
  var pointer = { x: -1e4, y: -1e4, on: false, lx: -1e4, ly: -1e4 };
  var colors = {};

  function token(name, fallback) {
    var v = getComputedStyle(stage).getPropertyValue(name).trim();
    return v || fallback;
  }
  function readColors() {
    var inkRGB = token("--ink-rgb", "11 16 21").split(/[\s,]+/).map(Number);
    var dark = (getComputedStyle(root).colorScheme || "").indexOf("dark") >= 0;
    colors = {
      ink: inkRGB.length >= 3 ? inkRGB.slice(0, 3) : [11, 16, 21],
      accent: hex(token("--accent", "#0562EF")),
      glow: dark ? [120, 170, 255] : [5, 98, 239],
      dark: dark
    };
  }
  function hex(h) {
    h = h.replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return isNaN(n) ? [5, 98, 239] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgba(c, a) { return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + Math.max(0, Math.min(1, a)).toFixed(3) + ")"; }

  // The stage's free region: right of the copy on a desk, under it on a
  // phone. Stars that pass behind the copy are quieted so it stays legible.
  function layout() {
    var r = stage.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width));
    H = Math.max(1, Math.round(r.height));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    phone = W <= 760;
    var copy = stage.querySelector(".hero-copy"), footEl = stage.querySelector(".stage-foot");
    var c = copy ? copy.getBoundingClientRect() : { left: 0, right: W * 0.45, top: 0, bottom: H * 0.6 };
    var f = footEl ? footEl.getBoundingClientRect() : { top: r.bottom };
    quiet = { left: c.left - r.left - 24, right: c.right - r.left + 24, top: c.top - r.top - 24, bottom: c.bottom - r.top + 24 };
    if (phone) {
      var free = Math.max(120, (f.top - r.top) - quiet.bottom);
      cx = W * 0.56;
      cy = quiet.bottom + free * 0.55;
      R = Math.max(W * 0.62, 220);
      ry = 0.36;
    } else {
      var right = Math.max(quiet.right, W * 0.44);
      cx = right + (W - right) * 0.52;
      cy = H * 0.5;
      R = Math.min(W * 0.46, H * 0.86, 700);
      ry = 0.44;
    }
  }
  function orbitRadius(o) {
    // Log-spaced: tomorrow is close, next season far out.
    var t = Math.log(1 + o.days) / Math.log(91);
    return R * (0.16 + 0.84 * t);
  }
  function quietAt(x, y) {
    if (!quiet) return 1;
    var dx = Math.max(quiet.left - x, 0, x - quiet.right), dy = Math.max(quiet.top - y, 0, y - quiet.bottom);
    var dist = Math.sqrt(dx * dx + dy * dy);
    return 0.16 + 0.84 * Math.min(1, dist / 90);
  }
  function project(o, angle, rr) {
    var ex = Math.cos(angle) * rr, ey = Math.sin(angle) * rr * ry;
    var ct = Math.cos(TILT), st = Math.sin(TILT);
    var lx = pointer.on ? (pointer.lx - cx) * 0.012 : 0, ly = pointer.on ? (pointer.ly - cy) * 0.012 : 0;
    return { x: cx + lx * (1 + o.index * 0.3) + ex * ct - ey * st, y: cy + ly * (1 + o.index * 0.3) + ex * st + ey * ct };
  }

  function bloom(t) {
    ORBITS.forEach(function (o) {
      if (t < o.next) return;
      o.next = t + o.beat * (0.85 + rand() * 0.3);
      var pick = null, best = -1;
      stars.forEach(function (s) {
        if (s.orbit !== o) return;
        var score = quietAt(s.x, s.y) + rand() * 0.4;
        if (score > best) { best = score; pick = s; }
      });
      if (pick) blooms.push({ star: pick, born: t });
    });
    blooms = blooms.filter(function (b) { return t - b.born < 2.4; });
  }

  function draw(t) {
    var ink = colors.ink, acc = colors.accent, glow = colors.glow, dark = colors.dark;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // Dust: a faint, slowly twinkling field.
    dust.forEach(function (p) {
      var a = (dark ? 0.32 : 0.18) * (0.6 + 0.4 * Math.sin(t * 0.6 + p.tw)) * quietAt(p.x * W, p.y * H);
      ctx.fillStyle = rgba(ink, a);
      ctx.fillRect(p.x * W, p.y * H, p.r, p.r);
    });

    // The iris: a luminous core where recall happens.
    var core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.22);
    core.addColorStop(0, rgba(glow, dark ? 0.42 : 0.26));
    core.addColorStop(0.35, rgba(glow, dark ? 0.12 : 0.08));
    core.addColorStop(1, rgba(glow, 0));
    ctx.fillStyle = core;
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.22, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = rgba(acc, 0.95);
    ctx.beginPath(); ctx.arc(cx, cy, 5.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = rgba(acc, 0.5);
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, 11 + Math.sin(t * 1.3) * 0.8, 0, Math.PI * 2); ctx.stroke();

    // Orbits with their plain-language labels.
    ctx.font = "11px 'Geist Mono', ui-monospace, monospace";
    ctx.textBaseline = "middle";
    var lastLabel = 1e9;
    ORBITS.forEach(function (o) {
      var rr = orbitRadius(o);
      ctx.strokeStyle = rgba(ink, (dark ? 0.16 : 0.11) - o.index * 0.012);
      ctx.lineWidth = 1;
      ctx.setLineDash(o.index >= 3 ? [2, 5] : []);
      ctx.beginPath();
      for (var a = 0; a <= 96; a++) {
        var p = project(o, (a / 96) * Math.PI * 2, rr);
        if (a === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      // Labels stack up the top of the orbits, one per ring, skipping any
      // that would crowd the one inside it.
      var lp = project(o, -Math.PI / 2, rr);
      var la = 0.66 * quietAt(lp.x, lp.y);
      if (o.index === 0) lastLabel = 1e9;
      if (lp.x > 8 && lp.x < W - 90 && lp.y > 64 && lp.y < H - 20 && lastLabel - lp.y >= 18) {
        lastLabel = lp.y;
        ctx.fillStyle = rgba(ink, la);
        ctx.fillRect(lp.x - 2, lp.y - 2, 4, 4);
        ctx.fillText(o.label, lp.x + 8, lp.y);
      }
    });

    // Stars: place them, then let the pointer's lantern draw them in.
    stars.forEach(function (s) {
      var o = s.orbit, rr = orbitRadius(o) * (1 + s.wobble);
      var p = project(o, s.phase + (t / o.period) * Math.PI * 2, rr);
      var px = p.x, py = p.y, near = 0;
      if (pointer.on) {
        var dx = pointer.x - px, dy = pointer.y - py, dd = Math.sqrt(dx * dx + dy * dy);
        near = Math.max(0, 1 - dd / 170);
        px += dx * near * 0.07; py += dy * near * 0.07;
      }
      s.pull += (near - s.pull) * 0.12;
      s.x = px; s.y = py;
    });

    // Hairlines between neighbours: the constellation.
    var link = phone ? 72 : 118;
    for (var i = 0; i < stars.length; i++) {
      var a1 = stars[i];
      for (var j = i + 1; j < stars.length; j++) {
        var b1 = stars[j], dx2 = a1.x - b1.x, dy2 = a1.y - b1.y;
        if (Math.abs(dx2) > link || Math.abs(dy2) > link) continue;
        var dist = Math.sqrt(dx2 * dx2 + dy2 * dy2);
        if (dist > link) continue;
        var q = Math.min(quietAt(a1.x, a1.y), quietAt(b1.x, b1.y));
        var al = (1 - dist / link) * (dark ? 0.28 : 0.2) * q + Math.max(a1.pull, b1.pull) * 0.25;
        ctx.strokeStyle = rgba(Math.max(a1.pull, b1.pull) > 0.1 ? acc : ink, al);
        ctx.beginPath(); ctx.moveTo(a1.x, a1.y); ctx.lineTo(b1.x, b1.y); ctx.stroke();
      }
    }

    // Blooms: a ring opens round the star, and a thread runs to the iris.
    blooms.forEach(function (b) {
      var age = (t - b.born) / 2.4, s = b.star, q = quietAt(s.x, s.y);
      var e = 1 - Math.pow(1 - Math.min(1, age), 3);
      s.glow = Math.max(s.glow, 1 - age);
      ctx.strokeStyle = rgba(acc, (1 - age) * 0.7 * q);
      ctx.lineWidth = 1.25;
      ctx.beginPath(); ctx.arc(s.x, s.y, 4 + e * 26, 0, Math.PI * 2); ctx.stroke();
      if (age < 0.6) {
        var th = Math.min(1, age / 0.35);
        ctx.strokeStyle = rgba(acc, (0.6 - age) * 0.55 * q);
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x + (cx - s.x) * th, s.y + (cy - s.y) * th); ctx.stroke();
      }
    });
    ctx.lineWidth = 1;

    stars.forEach(function (s) {
      var q = quietAt(s.x, s.y), lit = Math.max(s.glow, s.pull);
      if (lit > 0.05) {
        var g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, 14 + lit * 10);
        g.addColorStop(0, rgba(glow, (dark ? 0.55 : 0.35) * lit * q));
        g.addColorStop(1, rgba(glow, 0));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(s.x, s.y, 14 + lit * 10, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = lit > 0.2 ? rgba(acc, (0.55 + lit * 0.45) * Math.max(q, lit)) : rgba(ink, (dark ? 0.72 : 0.55) * q);
      ctx.beginPath(); ctx.arc(s.x, s.y, s.size + lit * 1.6, 0, Math.PI * 2); ctx.fill();
      s.glow *= 0.965;
    });

    // The lantern: a soft halo where the pointer is.
    if (pointer.on) {
      var h = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, 120);
      h.addColorStop(0, rgba(glow, dark ? 0.1 : 0.06));
      h.addColorStop(1, rgba(glow, 0));
      ctx.fillStyle = h;
      ctx.beginPath(); ctx.arc(pointer.x, pointer.y, 120, 0, Math.PI * 2); ctx.fill();
    }
  }

  var running = false, visible = true, raf = 0, clock = 0, last = 0;
  function frame(now) {
    raf = 0;
    if (!running) return;
    if (!last) last = now;
    clock += Math.min(0.05, (now - last) / 1000); // never jump after a pause
    last = now;
    pointer.lx += (pointer.x - pointer.lx) * 0.06;
    pointer.ly += (pointer.y - pointer.ly) * 0.06;
    bloom(clock);
    draw(clock);
    raf = requestAnimationFrame(frame);
  }
  function still1() {
    // Reduced motion: one composed, still frame with two recalls lit.
    clock = 12;
    blooms = [];
    pointer.on = false;
    draw(clock);
    [stars[2], stars[9], stars[20]].forEach(function (s) { if (s) { blooms.push({ star: s, born: clock - 0.5 }); } });
    draw(clock);
    blooms = [];
  }
  function sync() {
    var should = visible && !doc.hidden && !still.matches;
    if (should && !running) { running = true; last = 0; if (!raf) raf = requestAnimationFrame(frame); }
    if (!should) { running = false; if (raf) { cancelAnimationFrame(raf); raf = 0; } }
    if (still.matches) still1();
  }
  function refresh() { layout(); readColors(); if (!running) { if (still.matches) still1(); else draw(clock); } }

  stage.addEventListener("pointermove", function (e) {
    if (still.matches || e.pointerType === "touch") return;
    var r = stage.getBoundingClientRect();
    pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top;
    if (!pointer.on) { pointer.lx = pointer.x; pointer.ly = pointer.y; }
    pointer.on = true;
  }, { passive: true });
  stage.addEventListener("pointerleave", function () { pointer.on = false; });

  if (window.ResizeObserver) new ResizeObserver(refresh).observe(stage);
  else window.addEventListener("resize", refresh);
  if (window.IntersectionObserver) {
    new IntersectionObserver(function (entries) {
      visible = entries[entries.length - 1].isIntersecting;
      sync();
    }).observe(stage);
  }
  doc.addEventListener("visibilitychange", sync);
  if (still.addEventListener) still.addEventListener("change", sync);
  // The theme toggle, Settings in another tab, or the system can change the
  // mode: read the tokens again so the sky follows at once.
  root.addEventListener("scry:theme", refresh);
  if (window.MutationObserver) new MutationObserver(refresh).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  var scheme = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  if (scheme && scheme.addEventListener) scheme.addEventListener("change", refresh);
  if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(refresh);

  layout();
  readColors();
  draw(0);
  sync();
})();

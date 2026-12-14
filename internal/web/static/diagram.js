/* Scry step diagrams (diagram_steps_v1). Draws a spec with the vendored
   Rough.js (rough.js) and steps through it: Prev, Play / Pause, Next,
   Replay, the step stops, and the keys ← → Space (Home / End).

   Minimum text: the drawing carries the mechanism (strokes trace, packets
   fly, tones shift, dither shades what is hot); on the canvas words are
   short labels only. The step caption is spoken in a visually hidden live
   region, never painted under the drawing. Under prefers-reduced-motion every step
   snaps to its final state and nothing traces, flies or fades.

   CSP: no eval, no inline styles, no innerHTML. Styles are written through
   CSSOM (el.style.x = …) and motion through the Web Animations API, which
   Scry's style-src 'self' allows; every learner-visible string is set with
   textContent. */
(function (root) {
  "use strict";
  var doc = root.document;
  var NS = "http://www.w3.org/2000/svg";
  var EASE = "cubic-bezier(0.2, 0, 0, 1)";
  var SIZE = { hand: 21, mono: 15, sans: 16 };
  var STEP_MS = 2900;
  var reduce = root.matchMedia ? root.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  var mounted = [];

  function seed(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 2147483646) + 1;
  }
  function el(tag, attrs, parent) {
    var e = doc.createElementNS(NS, tag);
    for (var k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function text(parent, x, y, s, face, size, anchor, weight, rot) {
    var t = el("text", {
      x: x, y: y, "class": "t t-" + (face || "hand"), "font-size": size || SIZE[face || "hand"],
      "text-anchor": anchor || "middle", "dominant-baseline": "central", "font-weight": weight || null,
      transform: rot ? "rotate(" + rot + " " + x + " " + y + ")" : null
    }, parent);
    t.textContent = s;
    return t;
  }
  function tag(node, cls) { node.setAttribute("class", cls); return node; }
  function pt(p) { return p || [0, 0]; }

  // The server validates every spec; this re-checks what the engine relies
  // on and throws, so a bad spec keeps the server-rendered step list.
  function check(spec) {
    if (!spec || spec.schema !== "diagram_steps_v1") throw new Error("diagram: unknown schema");
    if (!spec.steps || spec.steps.length < 2 || spec.steps.length > 8) throw new Error("diagram: 2-8 steps");
    if (!spec.elements || !spec.elements.length) throw new Error("diagram: no elements");
    var ids = {};
    spec.elements.forEach(function (e) { if (ids[e.id]) throw new Error("diagram: duplicate id"); ids[e.id] = 1; });
    spec.steps.forEach(function (s) {
      ["tone", "move", "ring"].forEach(function (k) { for (var id in s[k] || {}) if (!ids[id]) throw new Error("diagram: unknown ref"); });
      (s.travel || []).forEach(function (t) { if (!ids[t.id]) throw new Error("diagram: unknown ref"); });
    });
  }

  // Dither: two ordered-dither tiles (ink and signal) per drawing, 1.5
  // unit pixels on a 4 unit grid, ids unique to this figure.
  var ditherN = 0;
  function dither(svg, spec) {
    var defs = el("defs", {}, svg), ids = {};
    ditherN++;
    ["ink", "signal"].forEach(function (tone) {
      var id = "dz-" + seed(spec.id) + "-" + ditherN + "-" + tone;
      var pat = el("pattern", { id: id, width: 4, height: 4, patternUnits: "userSpaceOnUse" }, defs);
      [[0, 0], [2, 2]].forEach(function (xy) {
        el("rect", { x: xy[0], y: xy[1], width: 1.5, height: 1.5, "class": "dither-px-" + tone }, pat);
      });
      ids[tone] = "url(#" + id + ")";
    });
    return ids;
  }

  function draw(svg, spec) {
    var rc = root.rough.svg(svg);
    var nodes = [];
    svg.textContent = "";
    var dz = dither(svg, spec);
    spec.elements.forEach(function (e) {
      var g = el("g", { "class": "el", "data-el": e.id }, svg);
      var o = { roughness: 0.9, bowing: 0.7, strokeWidth: 1.6, stroke: "currentColor", seed: seed(spec.id + ":" + e.id) };
      if (e.dash) o.strokeLineDash = [7, 7];
      var n = { e: e, g: g, vis: null, draws: [] };
      var stroke = function (node) { tag(node, e.dash ? "stroke" : "stroke drawable"); g.appendChild(node); n.draws.push(node); return node; };
      var paper = function (name, attrs) { tag(el(name, attrs, g), "paperfill"); };
      // A dithered drop shade, 4 units down and right, under the paper.
      var shade = function (name, attrs) {
        ["ink", "signal"].forEach(function (tone) {
          var a = Object.assign({}, attrs, { fill: dz[tone] });
          if (name === "rect") { a.x += 4; a.y += 4; } else { a.cx = 3; a.cy = 3; }
          tag(el(name, a, g), "dither-shade dither-shade-" + tone);
        });
      };
      var hatch = function (node) { tag(node, "hatch"); g.appendChild(node); };
      var fillHatch = { stroke: "none", fill: "currentColor", fillStyle: "hachure", hachureGap: 6, fillWeight: 0.9, hachureAngle: -41 };
      var w = e.w || 0, h = e.h || 0;
      switch (e.kind) {
        case "box":
        case "key":
          if (e.paper !== false) {
            if (e.kind === "box") shade("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: 3 });
            paper("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: 3 });
          }
          if (e.fill === "hatch") hatch(rc.rectangle(-w / 2, -h / 2, w, h, Object.assign({}, o, fillHatch)));
          if (e.outline !== false) stroke(rc.rectangle(-w / 2, -h / 2, w, h, e.kind === "key" ? Object.assign({}, o, { roughness: 0.7, strokeWidth: 1.4 }) : o));
          if (e.text) text(g, 0, 1, e.text, e.face, e.size || (e.kind === "key" ? 23 : 22), "middle", e.weight);
          break;
        case "circle":
          if (e.paper) { shade("circle", { cx: 0, cy: 0, r: e.r }); paper("circle", { cx: 0, cy: 0, r: e.r }); }
          if (e.fill === "hatch") hatch(rc.circle(0, 0, e.r * 2, Object.assign({}, o, fillHatch)));
          if (e.outline !== false) stroke(rc.circle(0, 0, e.r * 2, o));
          if (e.text) text(g, 0, 1, e.text, e.face, e.size || 22, "middle", e.weight);
          break;
        case "ring":
          g.appendChild(tag(rc.circle(0, 0, e.r * 2, Object.assign({}, o, { roughness: 0.6, strokeWidth: 1 })), "ring-track"));
          n.prog = el("circle", { r: e.r, cx: 0, cy: 0, pathLength: 100, "class": "ring-prog", transform: "rotate(-90)" }, g);
          break;
        case "text":
          var rot = 0, x = 0, y = 0;
          if (e.along) {
            var a = e.along, dx = a[1][0] - a[0][0], dy = a[1][1] - a[0][1], ang = Math.atan2(dy, dx) * 180 / Math.PI;
            if (ang > 90 || ang < -90) ang += 180;
            var L = Math.hypot(dx, dy), off = e.offset || 0, nx = -dy / L, ny = dx / L;
            if ((ang > 0 && nx > 0) || (ang <= 0 && nx < 0)) { nx = -nx; ny = -ny; }
            x = -nx * off; y = -ny * off; rot = ang;
          }
          text(g, x, y, e.text, e.face, e.size, e.anchor, e.weight, rot);
          break;
        case "line":
          stroke(rc.line(e.from[0], e.from[1], e.to[0], e.to[1], o));
          break;
        case "path":
          stroke(rc.path(e.d, o));
          break;
        case "cross":
          var s = e.size / 2;
          stroke(rc.line(-s, -s, s, s, Object.assign({}, o, { strokeWidth: 2.2 })));
          stroke(rc.line(-s, s, s, -s, Object.assign({}, o, { strokeWidth: 2.2 })));
          break;
        case "arrow":
          var f = e.from, t = e.to, ddx = t[0] - f[0], ddy = t[1] - f[1], len = Math.hypot(ddx, ddy);
          var ux = ddx / len, uy = ddy / len, ang2 = Math.atan2(ddy, ddx);
          if (e.bend) {
            var mx = (f[0] + t[0]) / 2 - uy * e.bend, my = (f[1] + t[1]) / 2 + ux * e.bend;
            stroke(rc.path("M" + f[0] + " " + f[1] + " Q" + mx + " " + my + " " + t[0] + " " + t[1], o));
            ang2 = Math.atan2(t[1] - my, t[0] - mx);
          } else {
            stroke(rc.line(f[0], f[1], t[0], t[1], o));
          }
          var hl = 13, sp = 0.46;
          var h1 = [t[0] - hl * Math.cos(ang2 - sp), t[1] - hl * Math.sin(ang2 - sp)];
          var h2 = [t[0] - hl * Math.cos(ang2 + sp), t[1] - hl * Math.sin(ang2 + sp)];
          var head = rc.linearPath([h1, t, h2], Object.assign({}, o, { strokeLineDash: undefined }));
          tag(head, "stroke drawable"); g.appendChild(head); n.draws.push(head);
          if (e.text) {
            var deg = ang2 * 180 / Math.PI;
            if (deg > 90 || deg < -90) deg += 180;
            var side = e.side || -1, pnx = -uy, pny = ux;
            // "above" means toward the top of the plate whichever way the arrow points
            if (pny > 0) { pnx = -pnx; pny = -pny; }
            var d = 14 * (side < 0 ? 1 : -1);
            text(g, (f[0] + t[0]) / 2 + pnx * d, (f[1] + t[1]) / 2 + pny * d, e.text, e.face || "hand", e.size || 21, "middle", e.weight || 700, deg);
          }
          break;
        case "packet":
          if (e.text) {
            shade("rect", { x: -e.w / 2, y: -e.h / 2, width: e.w, height: e.h, rx: 3 });
            paper("rect", { x: -e.w / 2, y: -e.h / 2, width: e.w, height: e.h, rx: 3 });
            stroke(rc.rectangle(-e.w / 2, -e.h / 2, e.w, e.h, Object.assign({}, o, { roughness: 0.6, strokeWidth: 1.4 })));
            text(g, 0, 1, e.text, "mono", 12, "middle", 500);
          } else {
            g.appendChild(tag(rc.circle(0, 0, e.w, Object.assign({}, o, { fill: "currentColor", fillStyle: "solid", roughness: 0.4 })), "dot"));
          }
          n.packet = true;
          break;
      }
      n.draws.forEach(function (node) {
        if (node.getAttribute("class").indexOf("drawable") < 0) return;
        [].forEach.call(node.querySelectorAll("path"), function (p) { p.setAttribute("pathLength", "1"); });
      });
      nodes.push(n);
    });
    return nodes;
  }

  // What each element holds at step i: its position and ring fill carry
  // forward from the steps before it.
  function states(spec) {
    var out = [], pos = {}, ring = {};
    spec.elements.forEach(function (e) { pos[e.id] = pt(e.at); });
    spec.steps.forEach(function (s, i) {
      for (var id in s.move || {}) pos[id] = s.move[id];
      for (var r in s.ring || {}) ring[r] = s.ring[r];
      out.push({ step: s, n: i + 1, pos: Object.assign({}, pos), ring: Object.assign({}, ring) });
    });
    return out;
  }

  // Wait (briefly) for the hand face, so labels never swap fonts mid-draw.
  // The plate's frame already holds its 4:3 space, so waiting moves nothing.
  function handReady() {
    if (!doc.fonts || !doc.fonts.load) return Promise.resolve();
    var faces = Promise.all(["400 21px Kalam", "700 21px Kalam"].map(function (f) { return doc.fonts.load(f); }));
    return Promise.race([faces, new Promise(function (ok) { setTimeout(ok, 1200); })]).catch(function () {});
  }

  function mount(fig) {
    var specNode = fig.querySelector("script[data-diagram-spec]");
    var spec = JSON.parse(specNode.textContent);
    check(spec);
    var svg = fig.querySelector("[data-diagram-svg]");
    var nodes = draw(svg, spec);
    var all = states(spec);
    var last = spec.steps.length - 1;
    var ui = {
      prev: fig.querySelector("[data-diagram-prev]"), next: fig.querySelector("[data-diagram-next]"),
      play: fig.querySelector("[data-diagram-play]"), replay: fig.querySelector("[data-diagram-replay]"),
      word: fig.querySelector("[data-diagram-play-word]"), now: fig.querySelector("[data-diagram-now]"),
      where: fig.querySelector("[data-diagram-where]"), label: fig.querySelector("[data-diagram-label]"),
      words: fig.querySelector("[data-diagram-words]"), line: fig.querySelector("[data-diagram-line]"),
      progress: fig.querySelector("[data-diagram-progress]"),
      stops: [].slice.call(fig.querySelectorAll("[data-diagram-go]"))
    };
    var api = { fig: fig, i: 0, playing: false, last: last };
    var timer = 0;

    function visible(e, n) {
      return !e.packet && (e.on || 1) <= n && (!e.off || n < e.off);
    }
    function tone(e, st) {
      var t = (st.step.tone || {})[e.id];
      if (t) return t;
      if (e.hot && st.n === (e.on || 1)) return "signal";
      if (e.recede && st.n > (e.on || 1)) return "muted";
      return e.tone || "ink";
    }
    function trace(n, e) {
      n.draws.forEach(function (d) {
        if (d.getAttribute("class").indexOf("drawable") < 0) return;
        [].forEach.call(d.querySelectorAll("path"), function (path) {
          path.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: e.dur || (e.draw ? 760 : 560), delay: e.delay || 0, easing: EASE, fill: "backwards" });
        });
      });
    }
    function apply(i, how) {
      var st = all[i], moving = how.anim && !reduce.matches;
      svg.classList.toggle("still", !moving);
      nodes.forEach(function (n) {
        var e = n.e, vis = visible(e, st.n), was = n.vis, p = st.pos[e.id];
        if (n.packet) {
          n.g.getAnimations && n.g.getAnimations().forEach(function (a) { a.cancel(); });
          n.g.style.opacity = "0";
          n.g.setAttribute("class", "el pk tone-" + (e.tone || "signal"));
          n.vis = false;
          return;
        }
        n.g.setAttribute("class", "el tone-" + tone(e, st));
        n.g.style.transitionDelay = vis && !was && moving && how.forward && e.delay ? e.delay + "ms" : "0ms";
        n.g.style.opacity = vis ? "1" : "0";
        n.g.style.transform = "translate(" + p[0] + "px," + p[1] + "px)";
        if (n.prog) n.prog.style.strokeDasharray = ((st.ring[e.id] || 0) * 100) + " 100";
        // Every stroke that appears on a forward step is drawn by hand, in
        // ink order; "draw" marks the slower, emphasized ones.
        if (vis && !was && moving && how.forward && was !== null) trace(n, e);
        n.vis = vis;
      });
      if (moving && how.forward) {
        (st.step.travel || []).forEach(function (t) {
          var n = nodes.filter(function (x) { return x.e.id === t.id; })[0];
          var a = "translate(" + t.from[0] + "px," + t.from[1] + "px)", b = "translate(" + t.to[0] + "px," + t.to[1] + "px)";
          n.g.animate([
            { transform: a, opacity: 0 }, { transform: a, opacity: 1, offset: 0.08 },
            { transform: b, opacity: 1, offset: 0.9 }, { transform: b, opacity: 0 }
          ], { duration: t.dur || 900, delay: t.delay || 0, easing: EASE, fill: "none" });
        });
      }
    }

    // The words: counter, caption (one live region), stops, rail, controls.
    function sync(announce) {
      var s = spec.steps[api.i], n = spec.steps.length;
      fig.setAttribute("data-step", String(api.i + 1));
      fig.toggleAttribute("data-playing", api.playing);
      ui.now.textContent = String(api.i + 1);
      if (announce !== false || ui.words.textContent !== s.caption) {
        ui.where.textContent = "Step " + (api.i + 1) + " of " + n + ". ";
        ui.label.textContent = s.label + ".";
        ui.words.textContent = s.caption;
        if (!reduce.matches && announce !== false) {
          ui.line.getAnimations && ui.line.getAnimations().forEach(function (a) { a.cancel(); });
          ui.line.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: EASE });
        }
      }
      ui.stops.forEach(function (b, k) {
        if (k === api.i) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
        b.classList.toggle("is-past", k < api.i);
        b.disabled = false;
      });
      // The rail fills by clip, as underlines draw (DESIGN.md, Motion).
      ui.progress.style.clipPath = "inset(0 " + (100 - (n > 1 ? api.i / (n - 1) : 0) * 100) + "% 0 0)";
      ui.prev.disabled = api.i === 0;
      ui.next.disabled = api.i === last;
      ui.play.disabled = false;
      ui.replay.disabled = false;
      ui.play.classList.toggle("is-playing", api.playing);
      ui.word.textContent = api.playing ? "Pause" : "Play";
      ui.play.setAttribute("aria-pressed", api.playing ? "true" : "false");
    }

    function go(i, how) {
      i = Math.max(0, Math.min(last, i));
      var forward = i === api.i + 1;
      var changed = i !== api.i;
      api.i = i;
      apply(i, { anim: !(how && how.anim === false), forward: forward });
      sync(changed || (how && how.announce));
    }
    var observer;
    function cancelIntro() {
      if (observer) observer.disconnect();
      observer = null;
    }
    function stopTimer() { clearTimeout(timer); timer = 0; }
    function schedule() {
      stopTimer();
      timer = setTimeout(function () {
        if (!fig.isConnected) { api.destroy(); return; }
        if (api.i < last) go(api.i + 1);
        if (api.i < last) schedule(); else { api.playing = false; sync(false); }
      }, reduce.matches ? STEP_MS + 300 : STEP_MS);
    }

    api.go = function (i) { api.pause(true); go(i); };
    api.next = function () { api.pause(true); go(api.i + 1); };
    api.prev = function () { api.pause(true); go(api.i - 1); };
    // Replay: back to step 1 with its strokes traced afresh, then play on.
    api.replay = function () {
      api.pause(true);
      nodes.forEach(function (n) { n.vis = false; });
      api.i = -1;
      go(0, { announce: true });
      api.playing = true;
      schedule();
      sync(false);
    };
    api.play = function () {
      cancelIntro();
      if (api.i >= last) { api.replay(); return; }
      api.playing = true;
      go(api.i + 1);
      if (api.i < last) schedule(); else api.playing = false;
      sync(false);
    };
    api.pause = function (quiet) { cancelIntro(); var was = api.playing; stopTimer(); api.playing = false; if (was && !quiet) sync(false); };
    api.toggle = function () { if (api.playing) api.pause(); else api.play(); };
    api.destroy = function () { cancelIntro(); stopTimer(); api.playing = false; mounted = mounted.filter(function (m) { return m !== api; }); };

    ui.prev.addEventListener("click", api.prev);
    ui.next.addEventListener("click", api.next);
    ui.play.addEventListener("click", api.toggle);
    ui.replay.addEventListener("click", api.replay);
    ui.stops.forEach(function (b, k) { b.addEventListener("click", function () { api.go(k); }); });

    // First paint of the plate: step 1, its drawn strokes traced once.
    nodes.forEach(function (n) { n.vis = false; });
    apply(0, { anim: true, forward: true });
    sync(false);
    fig.setAttribute("data-diagram-live", "");
    // Let the learner read the explanation before the first step advances.
    if (root.IntersectionObserver && !reduce.matches && fig.closest("[data-learn-diagram]")) {
      observer = new root.IntersectionObserver(function (entries) {
        if (!observer || !fig.isConnected) { cancelIntro(); return; }
        if (entries[0].intersectionRatio < 0.65) return;
        cancelIntro();
        if (!reduce.matches && !doc.hidden && !fig.contains(doc.activeElement)) api.replay();
      }, { threshold: 0.65 });
      observer.observe(fig);
    }
    // Both the diagram and its enclosing review can be collapsed.
    for (var panel = fig.closest("details"); panel; panel = panel.parentElement.closest("details")) {
      panel.addEventListener("toggle", function () {
        if (!this.open && api.playing) api.pause();
      });
    }
    return api;
  }

  function fail(fig, err) {
    fig.setAttribute("data-diagram-failed", "");
    if (root.console) console.warn("Scry diagram could not draw:", err && err.message);
  }

  function mountAll(scope) {
    var figs = [].slice.call((scope || doc).querySelectorAll("[data-diagram]:not([data-diagram-live]):not([data-diagram-failed]):not([data-diagram-pending])"));
    if (!figs.length) return;
    figs.forEach(function (f) { f.setAttribute("data-diagram-pending", ""); });
    var hand = figs.some(function (f) { return f.querySelector("script[data-diagram-spec]").textContent.indexOf('"hand"') >= 0; });
    (hand ? handReady() : Promise.resolve()).then(function () {
      figs.forEach(function (fig) {
        fig.removeAttribute("data-diagram-pending");
        if (!fig.isConnected) return;
        try { mounted.push(mount(fig)); } catch (err) { fail(fig, err); }
      });
    });
  }

  // The one diagram keys act on: the one holding focus, else the only one
  // on the page. Fields, the feedback sheet and dialogs keep their keys.
  function target(e) {
    var live = mounted.filter(function (m) { return m.fig.isConnected && !m.fig.closest("details:not([open])"); });
    var t = e.target;
    for (var k = 0; k < live.length; k++) if (live[k].fig.contains(t)) return live[k];
    return live.length === 1 ? live[0] : null;
  }
  doc.addEventListener("keydown", function (e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    var t = e.target, name = t && t.tagName;
    if (name === "INPUT" || name === "TEXTAREA" || name === "SELECT" || (t && t.isContentEditable)) return;
    if (t && t.closest && t.closest("dialog, #feedback-sheet")) return;
    var d = target(e);
    if (!d) return;
    var inside = d.fig.contains(t);
    var control = !inside && t && t.closest && t.closest("button, a, summary, select");
    if (e.key === "ArrowRight") { e.preventDefault(); d.next(); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); d.prev(); }
    else if (e.key === "Home" && inside) { e.preventDefault(); d.go(0); }
    else if (e.key === "End" && inside) { e.preventDefault(); d.go(d.last); }
    else if ((e.key === " " || e.key === "Spacebar") && !control && !(inside && name === "BUTTON")) {
      if (e.repeat) { e.preventDefault(); return; }
      e.preventDefault(); d.toggle();
    }
  });
  if (reduce.addEventListener) reduce.addEventListener("change", function () {
    mounted.forEach(function (m) { if (m.playing) { m.pause(); } });
  });

  root.ScryDiagram = { mount: mount, mountAll: mountAll, check: check, version: "diagram_steps_v1" };
  mountAll(doc);
})(window);

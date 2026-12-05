(() => {
  "use strict";

  const root = document.documentElement;
  const nav = document.querySelector("[data-landing-nav]");
  const themeToggle = document.querySelector("[data-landing-theme]");
  const stage = document.querySelector("[data-landing-stage]");
  if (!nav || !themeToggle || !stage) return;

  const themeKey = "scry-landing-theme";
  const themes = ["auto", "light", "dark"];
  const colors = [...document.querySelectorAll("meta[data-theme-color]")];
  const label = (mode) => mode[0].toUpperCase() + mode.slice(1);
  const nextTheme = (mode) => themes[(themes.indexOf(mode) + 1) % themes.length];

  function setTheme(mode) {
    if (!themes.includes(mode)) mode = "auto";
    if (mode === "auto") root.removeAttribute("data-theme");
    else root.dataset.theme = mode;

    for (const meta of colors) {
      const scheme = meta.content === "#FFFFFF" ? "light" : "dark";
      meta.media = mode === "auto" ? `(prefers-color-scheme: ${scheme})` : mode === scheme ? "all" : "not all";
    }
    themeToggle.dataset.mode = mode;
    const hint = `Theme: ${label(mode)}. Switch to ${label(nextTheme(mode))}`;
    themeToggle.setAttribute("aria-label", hint);
    themeToggle.title = hint;
  }

  let savedTheme;
  try { savedTheme = localStorage.getItem(themeKey); } catch { /* The toggle still works in this tab. */ }
  setTheme(savedTheme);
  themeToggle.hidden = false;
  themeToggle.addEventListener("click", () => {
    const next = nextTheme(themeToggle.dataset.mode);
    setTheme(next);
    try { localStorage.setItem(themeKey, next); } catch { /* Storage can be disabled. */ }
  });
  window.addEventListener("storage", (event) => {
    if (event.key === themeKey || event.key === null) setTheme(event.newValue);
  });

  function updateNav() {
    nav.classList.toggle("is-scrolled", window.scrollY > 64);
  }
  window.addEventListener("scroll", updateNav, { passive: true });
  window.addEventListener("pageshow", updateNav);
  updateNav();

  const canvas = stage.querySelector("[data-constellation]");
  const pen = canvas?.getContext("2d");
  if (!pen) return;

  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const turn = 2 * Math.PI;
  const tilted = -.22;
  const orbitScales = [1, .83, .67];
  const pointer = { x: 0, y: 0 };
  const attraction = { x: 0, y: 0 };
  let width = 0;
  let height = 0;
  let frame = 0;
  let lastDraw = 0;
  let visible = true;
  // The field settles within five seconds. Pointer movement can wake it again.
  let awakeUntil = performance.now() + 4300;

  // A fixed seed keeps the same star field across sizes and reloads.
  let seed = 1167;
  function sample() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  const stars = Array.from({ length: 68 }, (_, index) => ({
    x: .018 + sample() * .964,
    y: .075 + sample() * .78,
    size: .7 + sample() * 1.65,
    phase: sample() * turn,
    interval: 1.6 + sample() * 2.8,
    accent: index % 6 === 0,
  }));
  const satellites = orbitScales.flatMap((scale, index) => (
    [0, 1, 2, 3].map((step) => ({
      scale,
      phase: 1.52 * step + index * .83 + sample() * .46,
      size: step === 1 ? 3.3 : 1.85,
      interval: 2.3 + index * .86,
    }))
  ));

  function dot(x, y, radius, color) {
    pen.fillStyle = color;
    pen.beginPath();
    pen.arc(x, y, radius, 0, turn);
    pen.fill();
  }

  function draw(time, moving) {
    pen.clearRect(0, 0, width, height);
    const seconds = time / 1000;
    const mobile = width < 600;
    const centerX = width * .50 + attraction.x * 17;
    const centerY = height * (mobile ? .43 : .42) + attraction.y * 11;
    const radiusX = width * (mobile ? .66 : .43);
    const radiusY = height * (mobile ? .20 : .23);

    for (const scale of orbitScales) {
      pen.beginPath();
      pen.ellipse(centerX, centerY, radiusX * scale, radiusY * scale, tilted, 0, turn);
      pen.strokeStyle = `rgba(123, 164, 232, ${.06 + scale * .09})`;
      pen.stroke();
    }

    const points = stars.slice(0, mobile ? 37 : stars.length).map((star) => ({
      ...star,
      x: star.x * width + attraction.x * star.size * 5,
      y: star.y * height + attraction.y * star.size * 3,
    }));
    const reach = mobile ? 68 : 134;
    for (let i = 0; i < points.length; i++) {
      const star = points[i];
      for (let j = i + 1; j < points.length; j++) {
        const neighbor = points[j];
        const distance = Math.hypot(star.x - neighbor.x, star.y - neighbor.y);
        if (distance >= reach) continue;
        pen.strokeStyle = `rgba(129, 166, 230, ${(1 - distance / reach) * .28})`;
        pen.beginPath();
        pen.moveTo(star.x, star.y);
        pen.lineTo(neighbor.x, neighbor.y);
        pen.stroke();
      }
      const pulse = moving ? .69 + .26 * Math.cos(seconds * turn / star.interval + star.phase) : .69;
      dot(star.x, star.y, star.size * 3, `rgba(77, 141, 255, ${pulse * .13})`);
      dot(star.x, star.y, star.size, `rgba(${star.accent ? "124, 219, 255" : "197, 216, 248"}, ${pulse})`);
    }

    for (const satellite of satellites) {
      const angle = satellite.phase + (moving ? Math.sin(seconds * .5) * .05 : 0);
      const x = Math.cos(angle) * radiusX * satellite.scale;
      const y = Math.sin(angle) * radiusY * satellite.scale;
      const orbitX = centerX + x * Math.cos(tilted) - y * Math.sin(tilted);
      const orbitY = centerY + x * Math.sin(tilted) + y * Math.cos(tilted);
      const pulse = moving ? .64 + .28 * Math.sin(seconds * turn / satellite.interval + satellite.phase) : .64;
      dot(orbitX, orbitY, satellite.size * 3.2, `rgba(77, 141, 255, ${pulse * .31})`);
      dot(orbitX, orbitY, satellite.size, `rgba(173, 221, 255, ${pulse})`);
    }
  }

  function tick(time) {
    frame = 0;
    const moving = !motion.matches && visible && !document.hidden && time < awakeUntil;
    if (!moving || time - lastDraw >= 32) {
      attraction.x += (pointer.x - attraction.x) * .15;
      attraction.y += (pointer.y - attraction.y) * .15;
      draw(time, moving);
      lastDraw = time;
    }
    if (moving) frame = requestAnimationFrame(tick);
  }

  function resize() {
    width = stage.clientWidth;
    height = stage.clientHeight;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    draw(performance.now(), false);
  }

  function wake() {
    awakeUntil = Math.max(awakeUntil, performance.now() + 850);
    if (!frame) frame = requestAnimationFrame(tick);
  }

  stage.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch" || motion.matches) return;
    const rect = stage.getBoundingClientRect();
    pointer.x = (event.clientX - rect.left) / rect.width - .5;
    pointer.y = (event.clientY - rect.top) / rect.height - .5;
    wake();
  }, { passive: true });
  stage.addEventListener("pointerleave", () => {
    pointer.x = pointer.y = 0;
    if (!motion.matches) wake();
  });
  motion.addEventListener("change", () => {
    pointer.x = pointer.y = attraction.x = attraction.y = 0;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    draw(performance.now(), false);
  });

  new ResizeObserver(resize).observe(stage);
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; }).observe(stage);
  resize();
  if (!motion.matches) wake();
})();

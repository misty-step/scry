/*
 * Scry’s landing field adapts the 8×8 Bayer screen, metaballs and pointer
 * ripple from misty-step/manaburn, src/field.mjs (Umber Gable).
 *
 * MIT License
 *
 * Copyright (c) 2026 Misty Step
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
(() => {
  "use strict";
  const canvas = document.querySelector("[data-memory-field]");
  const copy = canvas?.parentElement.querySelector(".hero-copy");
  const ctx = canvas?.getContext("2d", { willReadFrequently: true });
  if (!ctx || !copy) return;

  // One canvas pixel is one printed dot. Cache the paper between interactions,
  // so the idle page needs no animation loop, GPU context or scrolling work.
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const life = new AbortController();
  const options = { signal: life.signal, passive: true };
  let ink, accent, sheet, pointer, wave, frame;

  function threshold(x, y) {
    const r = x ^ y;
    const v = ((r & 1) << 5) | ((y & 1) << 4) | ((r & 2) << 2) |
      ((y & 2) << 1) | ((r & 4) >> 1) | ((y & 4) >> 2);
    return (v + 0.5) / 64;
  }

  function fade(x) {
    const k = Math.max(0, Math.min(1, x));
    return k * k * (3 - 2 * k);
  }

  function print() {
    const box = canvas.getBoundingClientRect();
    const style = getComputedStyle(canvas);
    const page = style.getPropertyValue("--page");
    ink = style.getPropertyValue("--ink");
    accent = style.getPropertyValue("--vermilion");
    if (!box.width || !box.height || !page || !ink || !accent) return;
    const cell = Math.max(box.width < 640 ? 2.5 : 3, box.width / 760, box.height / 420);
    const w = Math.min(760, Math.ceil(box.width / cell));
    const h = Math.min(420, Math.ceil(box.height / cell));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.fillStyle = page;
    ctx.fillRect(0, 0, w, h);

    const text = copy.getBoundingClientRect();
    const top = document.querySelector("header.top")?.getBoundingClientRect().bottom ?? box.top;
    const small = box.width < 760;
    const radius = small ? Math.min(w * 0.16, 25) : Math.min(w * 0.065, h * 0.16);
    const clusters = small
      ? [[0.91, 0.089, 1], [0.04, 0.93, 0.9]]
      : [[-0.014, 0.65, 1.3], [-0.04, 0.84, 0.68], [0.68, 0.12, 0.78],
        [0.97, 0.34, 1.16], [1.04, 0.53, 0.96], [0.86, 0.91, 0.88]];
    const calm = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const py = box.top + (y + 0.5) * box.height / h;
      const margin = fade((py - top + 4) / 44) * fade((h - y) / (h * 0.13));
      if (!margin) continue;
      for (let x = 0; x < w; x++) {
        const px = box.left + (x + 0.5) * box.width / w;
        const gap = Math.max(text.left - px, px - text.right, text.top - py, py - text.bottom);
        const mask = margin * fade((gap - 16) / (small ? 24 : 84));
        if (!mask) continue;
        calm[y * w + x] = mask;
        let field = 0;
        for (const [cx, cy, scale] of clusters) {
          field += (radius * scale) ** 2 / (1 + (x - cx * w) ** 2 + (y - cy * h) ** 2);
        }
        const screen = threshold(x, y);
        if (screen >= mask * fade((field - 0.24) / 2.5)) continue;
        ctx.fillStyle = field > 4.2 + 3.4 * screen ? accent : ink;
        ctx.fillRect(x, y, 1, 1);
      }
    }
    sheet = { w, h, calm, paper: ctx.getImageData(0, 0, w, h) };
    pointer = wave = null;
  }

  function draw(now) {
    frame = 0;
    const { w, h, calm, paper } = sheet;
    ctx.putImageData(paper, 0, 0);
    if (motion.matches) return;
    const point = wave || pointer;
    if (!point) return;
    const age = wave ? Math.max(0, Math.min(1, (now - wave.start) / 880)) : 0;
    const reach = Math.min(w / 4, 54);
    const dist = age * reach;
    const width = wave ? 4 : 23;
    const bound = Math.ceil(dist + width);
    ctx.fillStyle = wave ? accent : ink;
    for (let y = Math.max(0, point.y - bound); y < Math.min(h, point.y + bound); y++) {
      for (let x = Math.max(0, point.x - bound); x < Math.min(w, point.x + bound); x++) {
        const d = Math.sqrt((x - point.x) ** 2 + (y - point.y) ** 2);
        const intensity = fade(1 - Math.abs(d - dist) / width) * (1 - age);
        if (intensity * calm[y * w + x] * 0.45 > threshold(x, y)) ctx.fillRect(x, y, 1, 1);
      }
    }
    if (wave) {
      if (age >= 1) wave = null;
      frame = requestAnimationFrame(draw);
    }
  }

  function touch(e) {
    if (!sheet || motion.matches) return;
    const box = canvas.getBoundingClientRect();
    const x = Math.floor((e.clientX - box.left) * sheet.w / box.width);
    const y = Math.floor((e.clientY - box.top) * sheet.h / box.height);
    const open = x >= 0 && y >= 0 && x < sheet.w && y < sheet.h &&
      sheet.calm[y * sheet.w + x] && !e.target.closest("a, button, .specimen");
    if (!open && !pointer) return;
    pointer = open && e.pointerType !== "touch" ? { x, y } : null;
    if (open && e.type === "pointerdown") wave = { x, y, start: performance.now() };
    if (!frame) frame = requestAnimationFrame(draw);
  }

  const size = new ResizeObserver(print);
  size.observe(canvas);
  size.observe(copy);
  const theme = new MutationObserver(print);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", print, options);
  motion.addEventListener("change", print, options);
  document.addEventListener("pointermove", touch, options);
  document.addEventListener("pointerdown", touch, options);
  window.addEventListener("pagehide", e => {
    if (e.persisted) return;
    life.abort();
    size.disconnect();
    theme.disconnect();
    cancelAnimationFrame(frame);
  }, options);
})();

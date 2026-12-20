// Print the same grayscale image the page uses without script, in one ink.
(() => {
  const root = document.documentElement;
  root.dataset.print ||= 'fine';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const active = new Map();
  const clamp = x => Math.max(0, Math.min(1, x));
  const tau = Math.PI * 2;

  function engrave(ctx, image, w, h, scale, color, texture, animate) {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    ctx.clearRect(0, 0, 1, 1);
    ctx.drawImage(image, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h);
    const data = pixels.data;

    // A diagonal screen with a whole-pixel repeat keeps the print stable
    // at 1x. Continuous tone preserves the finest engraved lines.
    const pitch = Math.max(3, Math.round(scale * (texture === 'fine' ? 3 : texture === 'coarse' ? 8 : 4)));
    const wave = Float32Array.from({length: pitch}, (_, i) => Math.cos(i * tau / pitch));
    const groups = Array.from({length: 64}, () => []);
    for (let y = 0; y < h; y++) {
      const v = wave[y % pitch];
      for (let x = 0, i = 4 * y * w; x < w; x++, i += 4) {
        const tone = clamp((242 - data[i]) / 205) * (data[i + 3] / 255);
        if (!tone) {
          data[i + 3] = 0;
          continue;
        }
        const threshold = .5 - .49 * v * wave[x % pitch];
        const screened = clamp(.5 + (tone - threshold) * pitch * .52);
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255 * (.46 * tone + .54 * screened);

        // The two diagonals identify the actual dot. Give a sparse subset
        // a fixed phase. Only its screened ink varies, never its position,
        // the underlying lines, the paper, or the deepest shadows.
        if (!animate || !screened || tone >= .9) continue;
        const u = Math.round((x + y) / pitch);
        const t = Math.round((x - y) / pitch);
        const hash = Math.imul(u, 73856093) ^ Math.imul(t, 19349663);
        const phase = (hash ^ (hash >>> 16)) & 255;
        if (phase < groups.length) {
          groups[phase].push(i + 3, data[i + 3], 60 * screened * clamp((.9 - tone) * 3));
        }
      }
    }
    ctx.putImageData(pixels, 0, 0);
    if (!groups.some(group => group.length)) return;

    return function paint(time) {
      groups.forEach((group, phase) => {
        // Stagger slow fades like Cantrip's motes. Each particle is a
        // point of ink in the illustration, including the valley below.
        const angle = phase * tau / groups.length + time * (.00072 + phase % 7 * .00012);
        const amount = time === null ? 0 : (.5 + .5 * Math.cos(angle)) ** 6;
        for (let i = 0; i < group.length; i += 3) {
          data[group[i]] = group[i + 1] - group[i + 2] * amount;
        }
      });
      ctx.putImageData(pixels, 0, 0);
    };
  }

  function mount(canvas, image) {
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    let visible = false, key, paint, timer;

    function tick() {
      if (!canvas.isConnected || document.hidden || !visible) return;
      paint(performance.now());
      timer = setTimeout(tick, 100);
    }

    function update() {
      clearTimeout(timer);
      if (!ctx || !visible || document.hidden || !canvas.isConnected) return;
      const width = canvas.clientWidth;
      if (!width || !image.complete || !image.naturalWidth || !image.naturalHeight) return;

      // Resolve light-dark(), inherited inks and custom properties in CSS.
      const color = getComputedStyle(canvas).color;
      const texture = root.dataset.print;
      const ratio = image.naturalHeight / image.naturalWidth;
      const size = Math.round(Math.min(2400, Math.sqrt(2400000 / ratio), width * Math.min(devicePixelRatio, 2)));
      // Image or display metrics can collapse during a navigation. Keep the
      // last good print until a load, visibility or resize supplies a real area.
      const height = Math.round(size * ratio);
      if (!(size > 0 && height > 0)) return;
      const fixed = canvas.hasAttribute('data-fixed');
      const next = [canvas.dataset.plate, image.currentSrc, size, height, width, color, texture, fixed].join('/');
      if (key !== next) {
        canvas.width = size;
        canvas.height = height;
        paint = engrave(ctx, image, size, height, size / width, color, texture, !fixed);
        key = next;
        canvas.classList.add('printed');
      }
      if (!paint) return;
      if (reduce.matches || root.hasAttribute('data-still')) paint(null);
      else timer = setTimeout(tick, 100);
    }

    const resize = new ResizeObserver(update);
    const view = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    image.addEventListener('load', update);
    resize.observe(canvas);
    view.observe(canvas);
    return {
      image, update,
      dispose() {
        image.removeEventListener('load', update);
        view.disconnect();
        resize.disconnect();
        clearTimeout(timer);
      }
    };
  }

  window.printPlates = () => {
    for (const [canvas, item] of active) {
      if (!canvas.isConnected || item.image !== canvas.parentElement.querySelector('img')) {
        item.dispose();
        canvas.classList.remove('printed');
        active.delete(canvas);
      } else item.update();
    }
    for (const canvas of document.querySelectorAll('canvas[data-plate]')) {
      if (active.has(canvas)) continue;
      const image = canvas.parentElement.querySelector('img');
      if (image) active.set(canvas, mount(canvas, image));
    }
  };
  new MutationObserver(window.printPlates).observe(root, {
    attributeFilter: ['data-print', 'data-still', 'data-theme', 'data-mb-theme']
  });
  reduce.addEventListener('change', window.printPlates);
  dark.addEventListener('change', window.printPlates);
  document.addEventListener('visibilitychange', window.printPlates);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', window.printPlates);
  else window.printPlates();
})();

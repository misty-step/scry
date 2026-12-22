// Print the same grayscale image the page uses without script, in one ink.
(() => {
  const root = document.documentElement;
  root.dataset.print ||= 'fine';
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const active = new Map();
  const clamp = x => Math.max(0, Math.min(1, x));
  const tau = Math.PI * 2;

  function engrave(ctx, image, w, h, scale, color, texture) {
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
      }
    }
    ctx.putImageData(pixels, 0, 0);
  }

  function mount(canvas, image) {
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    let visible = false, key;

    function update() {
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
      const next = [canvas.dataset.plate, image.currentSrc, size, height, width, color, texture].join('/');
      if (key !== next) {
        canvas.width = size;
        canvas.height = height;
        engrave(ctx, image, size, height, size / width, color, texture);
        key = next;
        canvas.classList.add('printed');
      }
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
    attributeFilter: ['data-print', 'data-theme', 'data-mb-theme']
  });
  dark.addEventListener('change', window.printPlates);
  document.addEventListener('visibilitychange', window.printPlates);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', window.printPlates);
  else window.printPlates();
})();

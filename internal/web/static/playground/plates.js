// Print the grayscale plates in a single ink. Paper and slate show through
// the highlights. The large, idle engravings only need one raster per size.
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const active = new Map();
  const clamp = x => Math.max(0, Math.min(1, x));
  const tau = Math.PI * 2;

  // Open the engraving into a stream of dots behind Mnemosyne's ear.
  function edge(y) {
    return .69 + .04 * Math.sin(y * 18) - .18 * Math.max(0, y - .42);
  }

  function scatter(data, w, h, step) {
    let seed = 1818;
    const random = () => (seed = Math.imul(16807, seed) >>> 0) / 4294967296;
    const dots = [];
    for (let y = 0; y < h; y += step) {
      const start = edge(y / h);
      for (let x = w * (start - .1); x < w; x += step) {
        const ink = 1 - data[(Math.floor(y) * w + Math.floor(x)) * 4] / 255;
        const depth = clamp((x / w - start + .1) * 4);
        if (ink < .07 || random() > depth * 1.3) continue;
        const shift = depth * random() ** 2;
        const dx = shift * w * .27;
        const dy = shift * h * (.14 * Math.sin(y / h * 22) - .10 + (random() - .5) * .18);
        const px = x + dx;
        if (px > w * .98 || y + dy < h * .04) continue;
        dots.push({
          x: px, y: y + dy, phase: random() * tau,
          radius: step * Math.sqrt(ink) * (.39 + random() * .36) * clamp((1 - px / w) * 9),
          drift: shift * w * .024
        });
      }
    }
    return dots;
  }

  function engrave(image, w, h, scale, color, portrait, texture) {
    const plate = document.createElement('canvas');
    plate.width = w;
    plate.height = h;
    const ctx = plate.getContext('2d');
    ctx.drawImage(image, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h);
    const data = pixels.data;

    // A diagonal screen with a whole-pixel repeat keeps the print stable
    // at 1x. A little continuous tone preserves the finest engraved lines.
    const pitch = Math.max(3, Math.round(scale * (texture === 'fine' ? 3 : texture === 'coarse' ? 8 : 5)));
    const wave = Float32Array.from({length: pitch}, (_, i) => Math.cos(i * tau / pitch));
    const dots = portrait ? scatter(data, w, h, Math.max(.94 * pitch, w / 175)) : [];
    const detail = portrait ? .26 : .46;
    for (let y = 0; y < h; y++) {
      const v = wave[y % pitch];
      const start = portrait ? edge(y / h) : 1;
      for (let x = 0, i = 4 * y * w; x < w; x++, i += 4) {
        const tone = clamp((242 - data[i]) / 205);
        if (!tone) {
          data[i + 3] = 0;
          continue;
        }
        const threshold = .5 - .49 * v * wave[x % pitch];
        const screened = clamp(.5 + (tone - threshold) * pitch * .52);
        const density = portrait ? clamp(.64 + (start - x / w) * 5) : 1;
        data[i + 3] = 255 * density * (detail * tone + (1 - detail) * screened);
      }
    }
    ctx.putImageData(pixels, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    return {plate, dots};
  }

  function mount(canvas) {
    const name = canvas.dataset.plate;
    const image = new Image();
    const ctx = canvas.getContext('2d');
    const abort = new AbortController();
    let visible = false, still = true, key, print, scale, frame, last = 0, poke, pointer;

    // Re-ink only the moving cut of the portrait and any recent touch.
    function restore(x, y, width, height) {
      ctx.clearRect(x, y, width, height);
      ctx.drawImage(print.plate, x, y, width, height, x, y, width, height);
    }

    function paint(time) {
      const left = Math.max(0, Math.floor(canvas.width * .39 - 20 * scale));
      if (print.dots.length) restore(left, 0, canvas.width - left, canvas.height);
      if (poke) {
        const r = Math.ceil(84 * scale);
        restore(poke.x - r, poke.y - r, 2 * r, 2 * r);
        const t = clamp((time - poke.start) / 850);
        if (t === 1) poke = null;
        else {
          ctx.beginPath();
          for (let i = 0; i < 48; i++) {
            const a = tau * i / 48;
            const ring = (10 + (1 - (1 - t) ** 2) * (69 - (i % 2) * 12)) * scale;
            const x = poke.x + ring * Math.cos(a);
            const y = poke.y + ring * Math.sin(a);
            const radius = (1 - t) * scale * 2.2;
            ctx.moveTo(x + radius, y);
            ctx.arc(x, y, radius, 0, tau);
          }
          ctx.fill();
        }
      }
      if (print.dots.length) {
        ctx.beginPath();
        for (const dot of print.dots) {
          const phase = dot.phase + time * .0011;
          let x = dot.x + Math.sin(phase) * dot.drift;
          let y = dot.y + Math.cos(phase * .87) * dot.drift;
          if (pointer) {
            const dx = x - pointer.x, dy = y - pointer.y;
            const push = .66 * clamp(1 - (dx * dx + dy * dy) / (scale * scale * 9600)) ** 2;
            x += dx * push;
            y += dy * push;
          }
          ctx.moveTo(x + dot.radius, y);
          ctx.arc(x, y, dot.radius, 0, tau);
        }
        ctx.fill();
      }
    }

    function tick(now) {
      if (now - last > 32) {
        last = now;
        paint(now);
      }
      frame = poke || print.dots.length ? requestAnimationFrame(tick) : 0;
    }

    function update() {
      cancelAnimationFrame(frame);
      frame = 0;
      const width = canvas.clientWidth;
      if (!visible || !width || !image.complete || !image.naturalWidth || document.hidden) return;
      const {dataset} = document.documentElement;
      const color = getComputedStyle(canvas).color;
      const size = Math.min(2400, Math.round(width * Math.min(devicePixelRatio, 2)));
      const next = [size, width, color, dataset.print].join('/');
      if (key !== next) {
        key = next;
        canvas.width = size;
        canvas.height = Math.round(size * image.naturalHeight / image.naturalWidth);
        scale = size / width;
        print = engrave(image, size, canvas.height, scale, color, name === 'memory', dataset.print);
        ctx.fillStyle = color;
      }
      still = reduce.matches || dataset.still !== undefined;
      poke = pointer = null;
      restore(0, 0, canvas.width, canvas.height);
      if (print.dots.length) {
        paint(still ? 0 : performance.now());
        if (!still) frame = requestAnimationFrame(tick);
      }
    }

    function point(event) {
      const box = canvas.getBoundingClientRect();
      return {
        x: Math.round((event.clientX - box.left) * canvas.width / box.width),
        y: Math.round((event.clientY - box.top) * canvas.height / box.height)
      };
    }
    const options = {signal: abort.signal, passive: true};
    canvas.addEventListener('pointermove', event => {
      if (!still && print?.dots.length && event.pointerType === 'mouse') pointer = point(event);
    }, options);
    canvas.addEventListener('pointerleave', () => { pointer = null; }, options);
    canvas.addEventListener('pointerdown', event => {
      if (still || !visible || !print) return;
      if (poke) restore(0, 0, canvas.width, canvas.height);
      poke = {...point(event), start: performance.now()};
      if (!frame) frame = requestAnimationFrame(tick);
    }, options);
    const resize = new ResizeObserver(update);
    const view = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    resize.observe(canvas);
    view.observe(canvas);
    image.onload = update;
    image.src = '/static/playground/' + name + '.jpg';
    return {
      update,
      dispose() {
        image.onload = null;
        abort.abort();
        view.disconnect();
        resize.disconnect();
        cancelAnimationFrame(frame);
      }
    };
  }

  window.printPlates = () => {
    for (const [canvas, item] of active) {
      if (canvas.isConnected) item.update();
      else {
        item.dispose();
        active.delete(canvas);
      }
    }
    for (const canvas of document.querySelectorAll('canvas[data-plate]')) {
      if (!active.has(canvas)) active.set(canvas, mount(canvas));
    }
  };
  reduce.addEventListener('change', window.printPlates);
  document.addEventListener('visibilitychange', window.printPlates);
})();

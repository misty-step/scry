// Runs inside the sandboxed frame, before the plaything. It is the only thing there that talks to the app, through one private channel,
// and it gives a plaything what every plaything needs: a canvas the right size, our paints, our controls, a sentence, and a clock.
(() => {
  const root = document.documentElement, calm = matchMedia('(prefers-reduced-motion: reduce)'), waiting = [];
  let port = null, failed = false, ready = false;
  const tell = (m) => { if (port) port.postMessage(m); else waiting.push(m); };
  const fail = (why) => { if (failed || /ResizeObserver loop/.test(why)) return; failed = true; tell({ error: String(why).slice(0, 400) }); };
  const begin = () => { if (!ready && !failed) { ready = true; tell({ ready: true }); } };
  // On an iPhone this frame shares its thread with the app, so nothing here may hold on to it. One go is the code that runs until it comes to rest, which is when a microtask runs.
  let going = false, since = 0, turns = 0, drawn = 0; const go = () => { if (going) return; going = true; since = performance.now(); drawn = 0; queueMicrotask(() => { going = false; }); };
  // Asked by every loop before it goes round again (bounded.ts). Nothing worth playing with needs a second and a half at one go.
  window.__on = () => { go(); if (!(++turns & 255) && performance.now() - since > 1500) throw new Error('A loop never ended.'); return true; };
  // And what is drawn is counted: strokes by the hundred thousand hold up a phone long after the code that asked for them has ended.
  for (const k of ['fill', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'drawImage']) { const its = CanvasRenderingContext2D.prototype, own = its[k]; its[k] = function (...a) { go(); if (++drawn > 20000) throw new Error('It draws too much at once.'); return own.apply(this, a); }; }
  addEventListener('error', (e) => fail(`${e.message}${e.lineno ? ` at line ${e.lineno}` : ''}`)); addEventListener('unhandledrejection', (e) => fail(e.reason?.message ?? e.reason));
  // The first message with a port is the channel. Nothing after it is listened to, and the plaything never sees it.
  addEventListener('message', function first(e) { if (e.source !== parent || !e.ports[0]) return; e.stopImmediatePropagation(); removeEventListener('message', first, true); port = e.ports[0]; port.onmessage = (m) => { for (const [k, v] of Object.entries(m.data.paint)) root.style.setProperty(k, v); root.style.colorScheme = m.data.dark ? 'dark' : 'light'; look = null; dirty = true; dispatchEvent(new Event('resize')); }; for (const m of waiting.splice(0)) port.postMessage(m); }, true);

  let look = null, dirty = true, scene = null;
  const dpr = () => Math.min(3, devicePixelRatio || 1);
  /** The paints as they are now. `soft` and `tint` are the engraved tone, in ink and in the accent. */
  function paints() {
    if (look) return look; const s = getComputedStyle(root), v = (n) => s.getPropertyValue(n).trim(), d = dpr(), { tile, dots } = window.__tone;
    const tone = (colour) => { const t = document.createElement('canvas'); t.width = t.height = Math.round(tile * d); const c = t.getContext('2d'); c.scale(t.width / tile, t.width / tile); c.fillStyle = v('--paper'); c.fillRect(0, 0, tile, tile); c.strokeStyle = colour; c.lineCap = 'round'; for (const x of dots) { c.lineWidth = x.size; c.stroke(new Path2D(x.d.replace(/h0/g, 'h.01'))); } const p = c.createPattern(t, 'repeat'); p.setTransform(new DOMMatrix().scale(tile / t.width)); return p; };
    return (look = { ink: v('--ink'), paper: v('--paper'), line: v('--line'), spot: v('--spot'), soft: tone(v('--ink')), tint: tone(v('--spot')) });
  }
  const el = (tag, cls, inside) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...[inside ?? []].flat()); return e; };
  let page = null;
  /** The page is laid out by the first thing asked for: the scene on top, the sentence under it, the controls within reach of a thumb. */
  const laid = () => { if (page) return page; const canvas = el('canvas'), said = el('p', 'said'), controls = el('div', 'controls'), all = el('main', 'kit', [el('div', 'scene', canvas), said, controls]); said.setAttribute('aria-live', 'polite'); canvas.setAttribute('role', 'img'); document.body.classList.add('whole'); (document.getElementById('play') ?? document.body).append(all); return (page = { canvas, said, controls }); };
  const touched = () => { dirty = true; };

  const FACE = '500 14px Geist, system-ui, sans-serif', aside = new Map();
  let words = '', shown = 0, soon = 0, names = [];
  window.scry = {
    /** Called for every frame with { c, w, h, t, dt } and the paints. The canvas is clear, in CSS pixels, with round lines. */
    scene(draw) {
      const { canvas } = laid(), c = canvas.getContext('2d'); let w = 0, h = 0, t = 0, last = 0;
      const once = (dt) => { t += dt; drawn = 0; const d = dpr(); c.setTransform(d, 0, 0, d, 0, 0); c.globalAlpha = 1; c.setLineDash([]); c.clearRect(0, 0, w, h); const p = paints(); c.lineCap = c.lineJoin = 'round'; c.lineWidth = 2.5; c.strokeStyle = c.fillStyle = p.ink; c.font = FACE; c.textAlign = 'center'; c.textBaseline = 'middle'; names = []; c.save(); draw({ c, w, h, t, dt, ...p }); c.restore(); };
      const fit = () => { const b = canvas.parentElement.getBoundingClientRect(), d = dpr(); if (b.width < 1 || b.height < 1 || (Math.round(b.width) === w && Math.round(b.height) === h)) return; w = Math.round(b.width); h = Math.round(b.height); canvas.width = w * d; canvas.height = h * d; canvas.style.width = `${w}px`; canvas.style.height = `${h}px`; dirty = true; };
      new ResizeObserver(fit).observe(canvas.parentElement); fit(); scene = { canvas, at: (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; } };
      let slow = 0, stuck = 0; const frame = (now) => {
        // Frames that keep taking a third of a second or more: nobody can play with that, and on an iPhone the app is as slow as this is. One long frame alone only means that the page was out of sight.
        const gap = now - last; if (gap > 300 && gap < 9000) { slow++; stuck += gap; } else slow = stuck = 0; if (slow > 3 && stuck > 3000) fail('It runs too slowly to play with.');
        if (failed) return; const dt = Math.min(0.05, gap / 1000 || 0); last = now;
        try {
          if (w && !calm.matches) once(dt);
          // Someone who asked for less motion sees where a change leads, not the way there.
          else if (w && dirty) for (let i = 0; i < 40 && performance.now() - now < 900; i++) once(1 / 30);
          dirty = false; if (w) begin();
        } catch (e) { fail(e.message); return; }
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
    slider({ name, min = 0, max = 100, step = 1, value = min, show = String }) {
      const input = el('input'), out = el('output'), label = el('label', 'slider', [el('span', '', name), out, input]); Object.assign(input, { type: 'range', min, max, step, value });
      const tidy = () => { out.textContent = show(Number(input.value)); input.setAttribute('aria-valuetext', out.textContent); }; input.addEventListener('input', () => { tidy(); touched(); }); laid().controls.append(label); tidy(); filled(input);
      return { get value() { return Number(input.value); }, set value(v) { input.value = v; tidy(); filled(input); touched(); } };
    },
    pick({ name, options, value = options[0] }) {
      let now = value; const row = el('div', 'pick'); row.setAttribute('role', 'radiogroup'); row.setAttribute('aria-label', name ?? '');
      const mark = () => [...row.children].forEach((b, i) => b.setAttribute('aria-checked', options[i] === now));
      for (const o of options) { const b = el('button', '', o); b.type = 'button'; b.setAttribute('role', 'radio'); b.onclick = () => { now = o; mark(); touched(); }; row.append(b); } mark(); laid().controls.append(row);
      return { get value() { return now; }, set value(v) { now = v; mark(); touched(); } };
    },
    button(name, run) { const b = el('button', '', name); b.type = 'button'; b.onclick = () => { try { run(); } catch (e) { fail(e.message); } touched(); }; laid().controls.append(b); return b; },
    /** What is happening now, in one sentence. Say it as often as you like: it changes at most four times a second, and never makes the scene jump. */
    say(text) {
      if (text === words) return; words = text; const put = () => { soon = 0; shown = performance.now(); const p = laid().said; p.textContent = words; laid().canvas.setAttribute('aria-label', words); if (p.offsetHeight > (Number.parseFloat(p.style.minHeight) || 0)) p.style.minHeight = `${p.offsetHeight}px`; };
      if (!soon) { const left = 250 - (performance.now() - shown); if (shown === 0 || left <= 0) put(); else soon = setTimeout(put, left); }
    },
    /** Move the thing itself: called with x, y and 'down', 'move' or 'up'. Return false from 'down' to leave the finger alone. */
    drag(on) {
      const { canvas } = laid(); let held = false; canvas.style.touchAction = 'none'; canvas.style.cursor = 'grab'; const at = (e) => { const b = canvas.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
      const run = (e, how) => { try { const r = on(...at(e), how); touched(); return r; } catch (x) { fail(x.message); } };
      canvas.addEventListener('pointerdown', (e) => { if (run(e, 'down') === false) return; held = true; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; });
      canvas.addEventListener('pointermove', (e) => { if (held) run(e, 'move'); });
      for (const k of ['pointerup', 'pointercancel']) canvas.addEventListener(k, (e) => { if (held) { held = false; canvas.style.cursor = 'grab'; run(e, 'up'); } });
    },
    /** A short name beside something: upright, readable over anything, inside the scene, and clear of the names already there. */
    label(c, text, x, y, colour) {
      const p = paints(), d = dpr(), m = c.getTransform(), size = c.canvas, wide = size.width / d, high = size.height / d; c.save(); c.setTransform(d, 0, 0, d, 0, 0); c.font = FACE; c.textBaseline = 'middle';
      const half = c.measureText(text).width / 2, by = { left: half, start: half, right: -half, end: -half }[c.textAlign] ?? 0, px = Math.max(half + 8, Math.min(wide - half - 8, (m.a * x + m.c * y + m.e) / d + by)), py = Math.max(12, Math.min(high - 12, (m.b * x + m.d * y + m.f) / d));
      const free = (dy) => py + dy >= 12 && py + dy <= high - 12 && !names.some((n) => Math.abs(n.x - px) < n.half + half + 6 && Math.abs(n.y - py - dy) < 19), was = aside.get(text) ?? 0;
      // It stays where it went before for as long as that is free, so a name does not hop from side to side.
      const dy = [was, 0, 19, -19, 38, -38, 57, -57].find(free) ?? 0; aside.set(text, dy); names.push({ x: px, y: py + dy, half });
      c.textAlign = 'center'; c.lineWidth = 5; c.setLineDash([]); c.globalAlpha = 1; c.strokeStyle = p.paper; c.strokeText(text, px, py + dy); c.fillStyle = colour ?? p.ink; c.fillText(text, px, py + dy); c.restore();
    },
    get calm() { return calm.matches; },
  };

  // Native controls, whoever made them: the filled part of a slider follows its thumb.
  const filled = (i) => i.style.setProperty('--at', `${((Number(i.value) - Number(i.min || 0)) / ((Number(i.max || 100) - Number(i.min || 0)) || 1)) * 100}%`);
  addEventListener('input', (e) => { if (e.target?.type === 'range') filled(e.target); }, true);
  addEventListener('load', () => {
    for (const i of document.querySelectorAll('input[type=range]')) filled(i);
    if (page) return; const it = document.getElementById('play'), size = () => tell({ size: Math.ceil(it.scrollHeight) }); new ResizeObserver(size).observe(it); size();
    requestAnimationFrame(() => requestAnimationFrame(() => { if (it.scrollHeight > 40) begin(); else fail('Nothing was drawn.'); }));
  });
})();

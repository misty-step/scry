/**
 * A picture of the screen, made by the browser from the page itself: a copy of what is on it goes into one image, with its styles, typefaces and drawings inside.
 * No library, and no question about sharing the screen.
 */
export interface Shot { w: number; h: number; /** Ready a moment later. Null where this browser cannot. */ picture: Promise<HTMLCanvasElement | null> }

const frame = () => new Promise(requestAnimationFrame), pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const XHTML = 'http://www.w3.org/1999/xhtml';
/** What an animation may have changed. A copy starts its animations again, so where they had got to goes along as plain style. */
const MOVED = ['opacity', 'transform', 'translate', 'scale', 'rotate', 'filter', 'clip-path', 'visibility', 'stroke-dashoffset'];

/** Takes the page as it stands, in one frame. What opens after this is not in it. */
export async function shoot(): Promise<Shot> {
  const w = innerWidth, h = innerHeight, sharp = Math.min(2, devicePixelRatio);
  // A large picture forgets what it drew once it is on the screen. Told that someone has come back, it draws again, and before that frame shows there is a moment to read it.
  document.dispatchEvent(new Event('visibilitychange')); await frame();
  const seen = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < h && r.right > 0 && r.left < w; };
  const flat = (el: HTMLCanvasElement | HTMLImageElement | HTMLVideoElement) => {
    const r = el.getBoundingClientRect(), c = document.createElement('canvas'); c.width = Math.ceil(r.width * sharp); c.height = Math.ceil(r.height * sharp);
    try { c.getContext('2d')!.drawImage(el, 0, 0, c.width, c.height); return c.toDataURL(); } catch { return ''; }             // someone else's picture may not be read
  };
  const page = document.body, copy = page.cloneNode(true) as HTMLElement, from = [page, ...page.querySelectorAll<HTMLElement>('*')], to = [copy, ...copy.querySelectorAll<HTMLElement>('*')];
  const moving = new Set(document.getAnimations().flatMap((a) => (a.effect instanceof KeyframeEffect && !a.effect.pseudoElement && a.effect.target ? [a.effect.target] : [])));
  from.forEach((el, i) => {
    const twin = to[i]!;
    if (el instanceof HTMLInputElement) { twin.setAttribute('value', el.type === 'password' ? '' : el.value); return; }
    if (el instanceof HTMLTextAreaElement) { twin.textContent = el.value; return; }
    if (moving.has(el)) { const now = getComputedStyle(el); for (const p of MOVED) twin.style.setProperty(p, now.getPropertyValue(p)); }
    if ((el.scrollTop || el.scrollLeft) && el !== page) for (const child of twin.children) (child as HTMLElement).style.translate = `${-el.scrollLeft}px ${-el.scrollTop}px`;
    if (!(el instanceof HTMLCanvasElement || el instanceof HTMLImageElement || el instanceof HTMLVideoElement)) return;
    const still = document.createElement('img'), { width, height, objectFit } = getComputedStyle(el); still.className = el.className; still.style.cssText = el.style.cssText + `;width:${width};height:${height};object-fit:${objectFit}`;
    if (seen(el)) still.src = flat(el);
    twin.replaceWith(still);
  });
  for (const el of copy.querySelectorAll('script, iframe, noscript, [data-closed], [data-ending-style]')) el.remove();
  copy.style.position = 'relative'; copy.style.top = `${-scrollY}px`;
  const root = document.documentElement, now = getComputedStyle(root), html = root.cloneNode(false) as HTMLElement, dark = now.colorScheme.includes('dark');
  for (const edge of ['--safe-t', '--safe-b']) html.style.setProperty(edge, now.getPropertyValue(edge));
  html.appendChild(copy);
  return { w, h, picture: develop(html, w, h, sharp, dark).catch(() => null) };
}

/** The app's styles as text, and the typefaces in use as part of it. An image may not fetch anything. */
async function styles(): Promise<string> {
  const sheets = await Promise.all([...document.styleSheets].map(async (s) => ({ from: s.href ?? document.baseURI, css: s.href ? await (await fetch(s.href)).text() : (s.ownerNode?.textContent ?? '') })));
  const parts = await Promise.all(sheets.map(async ({ from, css }) => {
    const faces = await Promise.all([...css.matchAll(/@font-face\s*\{[^}]*\}/g)].map(async ([face]) => {
      const say = (p: string) => new RegExp(`${p}:\\s*([^;}]+)`).exec(face)?.[1]?.trim() ?? '', url = /url\(["']?([^"')]+\.woff2)["']?\)/.exec(face)?.[1];
      if (!url || !/-latin-(?!ext)/.test(url) || !document.fonts.check(`${say('font-style') || 'normal'} ${say('font-weight').split(' ')[0] || 400} 16px ${say('font-family')}`)) return '';
      const bytes = await (await fetch(new URL(url, from))).blob(), data = await new Promise<string>((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsDataURL(bytes); });
      return face.replace(/src:[^;}]+/, `src:url(${data}) format("woff2")`);
    }));
    return css.replace(/@font-face\s*\{[^}]*\}/g, '') + faces.join('');
  }));
  return parts.join('\n') + '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}';
}

async function develop(html: HTMLElement, w: number, h: number, sharp: number, dark: boolean): Promise<HTMLCanvasElement> {
  const style = document.createElementNS(XHTML, 'style'); style.textContent = await styles(); html.insertBefore(style, html.firstChild);
  // The class on the outside is what `:root` in our colours sees.
  const page = new XMLSerializer().serializeToString(html).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ''), image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" class="${dark ? 'dark' : 'light'}"><foreignObject width="${w}" height="${h}">${page}</foreignObject></svg>`);
  await image.decode();
  const canvas = document.createElement('canvas'); canvas.width = Math.round(w * sharp); canvas.height = Math.round(h * sharp); const pen = canvas.getContext('2d')!;
  // Safari says an image is ready before the typefaces and pictures inside it are, so it is drawn once more.
  pen.drawImage(image, 0, 0, canvas.width, canvas.height); await pause(120); pen.clearRect(0, 0, canvas.width, canvas.height); pen.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** One line someone drew, as an SVG path in the page's own pixels. */
export type Line = string;
/** The picture with what they drew on it, small enough to send. */
export async function finish(picture: HTMLCanvasElement, { w, h }: Pick<Shot, 'w' | 'h'>, lines: Line[], ink: { line: string; halo: string }, most = 512 * 1024): Promise<string | null> {
  for (let scale = picture.width / w; scale > 0.3; scale *= 0.8) {
    const c = document.createElement('canvas'); c.width = Math.round(w * scale); c.height = Math.round(h * scale);
    const pen = c.getContext('2d')!; pen.drawImage(picture, 0, 0, c.width, c.height); pen.scale(scale, scale); pen.lineCap = pen.lineJoin = 'round';
    for (const [colour, wide] of [[ink.halo, thick(w, h) * 1.7], [ink.line, thick(w, h)]] as const) { pen.strokeStyle = colour; pen.lineWidth = wide; for (const l of lines) pen.stroke(new Path2D(l)); }
    const blob = await new Promise<Blob | null>((done) => c.toBlob(done, 'image/png')); if (!blob || blob.size > most) continue;
    return new Promise((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsDataURL(blob); });
  }
  return null;
}
/** How thick a drawn line is, for a screen this size. */
export const thick = (w: number, h: number) => Math.max(w, h) * 0.0075;

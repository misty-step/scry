import { toScreen, type Box, type View } from './camera';

export interface Region { id: string; title: string; x: number; y: number; w: number; h: number; r: number; /** How wide a line of its name may be. */ wide: number; font: string; pale: boolean }
export interface Named { id: string; title: string; x: number; y: number }
interface Name { it: Region; el: HTMLElement | null; size: number; words: string[]; /** Widths at a type size of one. */ long: number[]; gap: number; said: string; seen: boolean }
type Spot = [left: number, top: number, right: number, bottom: number];

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** No more names than this at once: past it, a screen full of words says less than the pictures do. */
const MOST = 44, FAR = 9;

/**
 * The names on the map. They are real text over the canvas, moved by hand on every frame. Larger topics are named first,
 * the rest as you come closer; idea titles appear once there is room to read them. From very far out, where pictures are
 * only specks, a few names lie across them as they do on any atlas.
 */
export class Words {
  private regions: Name[] = [];
  private ideas = new Map<string, HTMLElement>();
  private pen = document.createElement('canvas').getContext('2d')!;
  private room: HTMLElement;
  constructor(room: HTMLElement) { this.room = room; }

  topics(list: Region[]) {
    const had = new Map(this.regions.map((r) => [r.it.id, r])), fonts = new Map<string, string>(), sheet = getComputedStyle(this.room);
    const real = (font: string) => { let f = fonts.get(font); if (!f) fonts.set(font, (f = sheet.getPropertyValue(font.replace(/^var\((.*)\)$/, '$1')) || font)); return f; };
    this.regions = [...list].sort((a, b) => b.r - a.r).map((it) => {
      const old = had.get(it.id), words = it.title.split(/\s+/); had.delete(it.id); this.pen.font = `100px ${real(it.font)}`; this.pen.letterSpacing = '-1px';
      if (old?.el) { old.el.style.fontFamily = it.font; old.el.dataset.pale = String(it.pale); }
      return { it, el: old?.el ?? null, size: old?.size ?? 0, words, long: words.map((w) => this.pen.measureText(w).width / 100), gap: this.pen.measureText(' ').width / 100, said: old?.said ?? '', seen: old?.seen ?? false };
    });
    for (const r of had.values()) r.el?.remove();
  }

  /** Break a name into as few lines as fit, then even them out. Measured here, so that a name never lands on a picture. */
  private lines(r: Name, size: number, wide: number): { text: string; w: number; n: number } {
    const flow = (limit: number) => { const out: { text: string; w: number }[] = []; r.words.forEach((word, k) => { const w = r.long[k]! * size, last = out.at(-1); if (last && last.w + r.gap * size + w <= limit) { last.text += ' ' + word; last.w += r.gap * size + w; } else out.push({ text: word, w }); }); return out; };
    let best = flow(wide), lo = 0, hi = wide; const n = best.length;
    if (n > 1) for (let k = 0; k < 7; k++) { const mid = (lo + hi) / 2, now = flow(mid); if (now.length > n) lo = mid; else { hi = mid; best = now; } }
    return { text: best.map((l) => l.text).join('\n'), w: Math.max(...best.map((l) => l.w)), n };
  }

  /** `top` is how much of the screen is covered above. `lift` names one idea even when there is no room for all. */
  place(view: View, box: Box, ideas: Named[], top: number, lift: string | null, quiet: boolean) {
    const { scale } = view, far = scale < FAR, room = far ? 30 : 6, taken: Spot[] = [], size = far ? 17 : Math.round(Math.min(31, Math.max(13, scale * 0.62)));
    const near = this.regions.filter(({ it }) => Math.abs(it.x - view.x) < box.w / 2 / scale + it.w + 4 && Math.abs(it.y - view.y) < box.h / 2 / scale + it.h + 3), shown = new Set<Name>();
    const crossing = (s: Spot, except: Name) => near.some((o) => { if (o === except) return false; const [x, y] = toScreen(view, box, o.it.x, o.it.y), w = o.it.w * scale, h = o.it.h * scale; return Math.min(s[2], x + w) - Math.max(s[0], x - w) > scale * 0.3 && Math.min(s[3], y + h) - Math.max(s[1], y - h) > scale * 0.2; });
    for (const r of near) {
      if (taken.length >= (far ? 14 : MOST)) break;
      const { it } = r, [x, y] = toScreen(view, box, it.x, it.y), high = it.h * scale, { text, w, n } = this.lines(r, size, Math.min(box.w - 40, Math.max(it.wide * scale, far ? 130 : 110))), tall = n * size * 1.12;
      // Once you are inside a topic its name waits at the top of the screen, unless one idea has your attention.
      const head = far ? y - tall / 2 : y - high - tall - Math.min(8, scale * 0.16), within = !quiet && Math.abs(it.x - view.x) < it.w && Math.abs(it.y - view.y) < it.h && high > box.h * 0.3, at = within ? Math.max(head, top) : head;
      const slack = Math.max(Math.abs(it.w * scale - w / 2), scale), cx = Math.min(x + slack, Math.max(x - slack, Math.min(box.w - w / 2 - 14, Math.max(w / 2 + 14, x))));
      const spot: Spot = [cx - w / 2 - room, at - room / 2, cx + w / 2 + room, at + tall + room / 2];
      if (spot[2] < 0 || spot[0] > box.w || at < top - 6 || spot[1] > box.h || taken.some((t) => t[0] < spot[2] && t[2] > spot[0] && t[1] < spot[3] && t[3] > spot[1])) continue;
      if (!far && scale < 34 && crossing([cx - w / 2, at, cx + w / 2, at + tall], r)) continue;                                                     // far out, a name may not lie across somebody else's pictures
      taken.push(spot); shown.add(r);
      if (!r.el) { r.el = this.room.appendChild(document.createElement('h2')); r.el.style.fontFamily = it.font; r.el.dataset.pale = String(it.pale); r.size = 0; r.said = ''; }
      if (r.size !== size) { r.size = size; r.el.style.fontSize = size + 'px'; } if (r.said !== text) r.el.textContent = r.said = text;
      r.el.style.transform = `translate(${cx.toFixed(1)}px, ${at.toFixed(1)}px) translateX(-50%)`; r.el.style.opacity = quiet ? '.25' : '1'; r.seen = true;
    }
    for (const r of this.regions) if (r.seen && !shown.has(r)) { r.seen = false; r.el!.style.opacity = '0'; }

    const clear = smooth(66, 84, scale), keep = new Set<string>();
    if (clear >= 0.02 || lift) for (const i of ideas) {
      const only = i.id === lift; if (!only && clear < 0.02) continue;
      const [x, y] = toScreen(view, box, i.x, i.y + 0.5); if (x < -80 || x > box.w + 80 || y < top || y > box.h + 40) continue;
      let el = this.ideas.get(i.id); if (!el) { el = this.room.appendChild(document.createElement('p')); el.textContent = i.title; this.ideas.set(i.id, el); }
      keep.add(i.id); el.style.width = Math.max(96, scale * 1.32) + 'px'; el.style.opacity = String(only ? 1 : quiet ? clear * 0.3 : clear); el.style.transform = `translate(${x.toFixed(1)}px, ${(y + 2).toFixed(1)}px) translateX(-50%)`;
    }
    for (const [id, el] of this.ideas) if (!keep.has(id)) { el.remove(); this.ideas.delete(id); }
  }
}

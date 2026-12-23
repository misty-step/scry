/**
 * Where things sit on the map. One unit is the width of one idea's picture.
 * A place is worth nothing unless it stays put, so what is already seated never moves for something new.
 */
export interface Seat { id: string; x: number; y: number }
type Point = [number, number];
export interface Plot {
  /** Each idea, from the middle of its topic. */
  at: Map<string, Point>;
  /** Half its size, and how far it reaches. */
  w: number; h: number; r: number;
  /** The room its name needs above it, and how wide a line may be. */
  name: { wide: number; tall: number };
  /** Every place it takes up, its name included. */
  foot: Point[];
}

const APART = 1.4, ROOT3 = Math.sqrt(3);
/** A letter of a name is about this wide, and a line this tall, when pictures are large enough to read. */
const LETTER = 0.285, LINE = 0.7;
/** How much more a step sideways costs than one up or down. The whole grows a little taller than wide: a phone is held upright, and a desktop has room to spare. */
const UPRIGHT = 1.4;

/** A honeycomb, counted from the middle outwards and clockwise from the top: what everything else rests on sits in the centre. */
export function comb(n: number): Point[] {
  const out: Point[] = [[0, 0]], walk = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]] as const;
  for (let ring = 1; out.length < n; ring++) {
    let q = 0, r = -ring;
    for (const [dq, dr] of walk) for (let k = 0; k < ring && out.length < n; k++) { out.push([q, r]); q += dq; r += dr; }
  }
  return out.slice(0, n).map(([q, r]) => [APART * (q + r / 2), APART * (ROOT3 / 2) * r]);
}

/** Which places are taken. */
class Ground {
  private cells = new Map<number, Point[]>();
  private apart: number;
  constructor(apart: number) { this.apart = apart; }
  private key(x: number, y: number) { return (Math.floor(x / this.apart) + 30_000) * 60_000 + Math.floor(y / this.apart) + 30_000; }
  take(foot: Point[], dx: number, dy: number) { for (const [x, y] of foot) { const k = this.key(x + dx, y + dy), c = this.cells.get(k); if (c) c.push([x + dx, y + dy]); else this.cells.set(k, [[x + dx, y + dy]]); } }
  free(foot: Point[], dx: number, dy: number) {
    const near = this.apart ** 2, a = this.apart;
    for (const [x, y] of foot) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [u, v] of this.cells.get(this.key(x + dx + i * a, y + dy + j * a)) ?? []) if ((u - x - dx) ** 2 + (v - y - dy) ** 2 < near) return false;
    return true;
  }
  /** How far around a point everything was already taken, for something this small. Ground only ever fills up. */
  private full = new Map<string, { size: number; d: number }>();
  /** The free place closest to `want`, leaning towards the middle so that the whole stays together. */
  place(foot: Point[], want: Point): Point {
    if (this.free(foot, ...want)) return want;
    const spot = `${Math.round(want[0] / 2)},${Math.round(want[1] / 2)}`, known = this.full.get(spot), smaller = !known || foot.length < known.size;
    let best = want, cost = Infinity;
    for (let d = smaller ? 0.6 : Math.max(0.6, known.d - 3); d < 20_000 && d < cost; d += Math.max(0.6, d * 0.04)) {
      const turns = Math.max(10, Math.ceil(d * 5));
      for (let k = 0; k < turns; k++) {
        const a = (k / turns) * Math.PI * 2 + d, x = want[0] + Math.cos(a) * d, y = want[1] + Math.sin(a) * d, c = Math.hypot((x - want[0]) * UPRIGHT, y - want[1]) + 0.4 * Math.hypot(x * UPRIGHT, y);
        if (c < cost && this.free(foot, x, y)) { if (cost === Infinity && smaller) this.full.set(spot, { size: foot.length, d }); else if (cost === Infinity && foot.length === known!.size) known!.d = d; cost = c; best = [x, y]; }
      }
    }
    return best;
  }
}

/** The ideas of one topic. Sets and texts read like a page; the rest is a honeycomb, or one for each chapter. */
export function inside(kind: string, ideas: { id: string; section: string }[], title = ''): Plot {
  const at = new Map<string, Point>(), chapters = [...Map.groupBy(ideas, (i) => i.section).values()];
  if (kind === 'text' || kind === 'set') { const wide = Math.max(1, Math.ceil(Math.sqrt(ideas.length * 1.15))); ideas.forEach((i, k) => at.set(i.id, [(k % wide) * APART, Math.floor(k / wide) * APART])); }
  else if (chapters.length < 2) comb(ideas.length).forEach((p, k) => { if (ideas[k]) at.set(ideas[k]!.id, p); });
  else {
    const ground = new Ground(2.05); let last: Point = [0, 0];
    for (const list of chapters) { const cells = comb(list.length); last = ground.place(cells, last); ground.take(cells, ...last); list.forEach((i, k) => at.set(i.id, [cells[k]![0] + last[0], cells[k]![1] + last[1]])); }
  }
  const all = [...at.values()], xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), low = (v: number[]) => v.reduce((a, b) => Math.min(a, b), Infinity), high = (v: number[]) => v.reduce((a, b) => Math.max(a, b), -Infinity);
  if (!all.length) return { at, w: 0.5, h: 0.5, r: 1, name: { wide: 3.6, tall: LINE }, foot: [[0, 0]] };
  const cx = (low(xs) + high(xs)) / 2, cy = (low(ys) + high(ys)) / 2; for (const p of all) { p[0] -= cx; p[1] -= cy; }
  const w = (high(xs) - low(xs)) / 2 + 0.5, h = (high(ys) - low(ys)) / 2 + 0.5, wide = Math.max(3.8, w * 2.1), long = title.length * LETTER, lines = Math.min(3, Math.max(1, Math.ceil(long / wide))), tall = lines * LINE + 0.2, foot: Point[] = [...all], half = Math.min(wide, long) / 2;
  for (let y = 0.3; y <= tall; y += LINE) for (let x = 0; x <= half; x += 1) { foot.push([x, -h - y]); if (x) foot.push([-x, -h - y]); }
  return { at, w, h, r: all.reduce((d, [x, y]) => Math.max(d, Math.hypot(x, y)), 0) + 0.6, name: { wide, tall }, foot };
}

export interface Fresh { id: string; /** Which others it resembles, and how strongly. Without it, a topic goes by the middle. */ near?: { id: string; weight: number }[]; /** Where it used to be. */ was?: Point }
/** Seat topics one after another, each beside what it resembles. */
export function settle(plots: Map<string, Plot>, seated: Seat[], fresh: Fresh[]): Seat[] {
  const ground = new Ground(2.05), out = [...seated], byId = new Map(out.map((s) => [s.id, s]));
  for (const s of seated) ground.take(plots.get(s.id)!.foot, s.x, s.y);
  for (const it of fresh) {
    let x = 0, y = 0, w = 0;
    for (const n of it.near ?? []) { const s = byId.get(n.id); if (s) { x += s.x * n.weight; y += s.y * n.weight; w += n.weight; } }
    const foot = plots.get(it.id)!.foot, [px, py] = ground.place(foot, it.was ?? (w ? [x / w, y / w] : [0, 0])), s = { id: it.id, x: px, y: py };
    ground.take(foot, px, py); out.push(s); byId.set(s.id, s);
  }
  return out;
}
/** Those that no longer fit where they are, because they have grown. */
export function crowded(plots: Map<string, Plot>, seated: Seat[]): string[] {
  const ground = new Ground(2.0), out: string[] = [];
  for (const s of seated) { const foot = plots.get(s.id)!.foot; if (ground.free(foot, s.x, s.y)) ground.take(foot, s.x, s.y); else out.push(s.id); }
  return out;
}

import { apply, matrixOf, points, runs, type Part, type Point, type Run, type Turn } from '../../shared/lesson';

/**
 * Where a part is: its transforms, its middle, and its outline about that middle. `n` holds all of it as one row of numbers, so a move is one blend.
 * The outline is kept apart from the middle so that the engraved tone, which is laid from the middle, travels with the shape instead of sliding under it.
 */
export interface Pose { how: string; ops: string; n: number[] }
const SPAN: Record<string, number> = { move: 2, turn: 3 };
/** How many numbers come before the middle. */
export const lead = (how: string) => (how ? how.split(' ').reduce((n, h) => n + SPAN[h]!, 0) : 0);

function centred(ops: string, nums: ArrayLike<number>): number[] {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  points(ops, (i) => { l = Math.min(l, nums[i]!); r = Math.max(r, nums[i]!); t = Math.min(t, nums[i + 1]!); b = Math.max(b, nums[i + 1]!); });
  const x = (l + r) / 2, y = (t + b) / 2, out = [x, y, ...Array.from(nums)];
  points(ops, (i) => { out[i + 2]! -= x; out[i + 3]! -= y; });
  return out;
}
export const pose = (p: Part): Pose => ({ how: p.turns.map((t) => t.how).join(' '), ops: p.ops, n: [...p.turns.flatMap((t) => t.n), ...centred(p.ops, p.nums)] });

export function turnsOf({ how, n }: Pose): Turn[] { let i = 0; return how ? how.split(' ').map((h) => ({ how: h as Turn['how'], n: n.slice(i, (i += SPAN[h]!)) })) : []; }
/** The transforms of `like`, doing nothing. A turn keeps its pivot, so what starts to turn swings about the right point. */
function still(like: Pose): number[] { return turnsOf(like).flatMap(({ how, n }) => (how === 'move' ? [0, 0] : [0, n[1]!, n[2]!])); }
const outlineOf = (p: Pose): Run[] => { const i = lead(p.how), x = p.n[i]!, y = p.n[i + 1]!, m = matrixOf(turnsOf(p)); return runs(p.ops, p.n.slice(i + 2), 14).map((r) => ({ ...r, at: r.at.map(([a, b]) => apply(m, [a + x, b + y])) })); };

export interface Meeting { how: string; ops: string; from: number[]; to: number[] }
/** Two poses as two rows of the same length, or null when one cannot become the other and they should fade across instead. */
export function meet(a: Pose, b: Pose): Meeting | null {
  if ((a.ops === 'T') !== (b.ops === 'T')) return null;
  if (a.how === b.how || !a.how || !b.how) {
    const how = a.how || b.how, i = lead(a.how), j = lead(b.how), from = [...(a.how ? a.n.slice(0, i) : still(b))], to = [...(b.how ? b.n.slice(0, j) : still(a))], x = a.n.slice(i), y = b.n.slice(j);
    if (a.ops === b.ops) return { how, ops: a.ops, from: [...from, ...x], to: [...to, ...y] };
    const same = raised(a.ops, x, b.ops, y); if (same) return { how, ops: same.ops, from: [...from, ...same.x], to: [...to, ...same.y] };
  }
  if (a.ops === 'T') { const at = (p: Pose) => { const i = lead(p.how); return apply(matrixOf(turnsOf(p)), [p.n[i]!, p.n[i + 1]!]); }; return { how: '', ops: 'T', from: [...at(a), 0, 0], to: [...at(b), 0, 0] }; }
  return traced(outlineOf(a), outlineOf(b));
}

/** Straight lines and simple curves said as full curves, when the two outlines have the same number of strokes. */
function raised(p: string, x: number[], q: string, y: number[]): { ops: string; x: number[]; y: number[] } | null {
  if (p.length !== q.length || /[ABDE]/.test(p + q)) return null;
  for (let i = 0; i < p.length; i++) if ('MZ'.includes(p[i]!) !== 'MZ'.includes(q[i]!) || ('MZ'.includes(p[i]!) && p[i] !== q[i])) return null;
  const lift = (ops: string, n: number[]) => {
    const out = [n[0]!, n[1]!]; let i = 2, px = 0, py = 0, sx = 0, sy = 0;
    for (const op of ops) {
      if (op === 'M') { px = sx = n[i]!; py = sy = n[i + 1]!; out.push(px, py); i += 2; }
      else if (op === 'Z') { px = sx; py = sy; }
      else if (op === 'L') { const ex = n[i]!, ey = n[i + 1]!; out.push(px + (ex - px) / 3, py + (ey - py) / 3, px + ((ex - px) * 2) / 3, py + ((ey - py) * 2) / 3, ex, ey); px = ex; py = ey; i += 2; }
      else if (op === 'Q') { const cx = n[i]!, cy = n[i + 1]!, ex = n[i + 2]!, ey = n[i + 3]!; out.push(px + ((cx - px) * 2) / 3, py + ((cy - py) * 2) / 3, ex + ((cx - ex) * 2) / 3, ey + ((cy - ey) * 2) / 3, ex, ey); px = ex; py = ey; i += 4; }
      else { out.push(...n.slice(i, i + 6)); px = n[i + 4]!; py = n[i + 5]!; i += 6; }
    }
    return out;
  };
  return { ops: p.replace(/[LQ]/g, 'C'), x: lift(p, x), y: lift(q, y) };
}

const POINTS = 64;
const corner = ([ax, ay]: Point, [bx, by]: Point, [cx, cy]: Point) => (bx - ax) * (cx - bx) + (by - ay) * (cy - by) < 0.9 * Math.hypot(bx - ax, by - ay) * Math.hypot(cx - bx, cy - by);
/** Points evenly spaced along a run, but for its corners: those keep a point of their own, or they would be cut off the moment it began to change. */
function even({ at, closed }: Run): Point[] {
  const p = closed ? [...at, at[0]!] : at, far = [0], gaps = closed ? POINTS : POINTS - 1; for (let i = 1; i < p.length; i++) far.push(far[i - 1]! + Math.hypot(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]));
  const all = far.at(-1)!, out: Point[] = []; let i = 1;
  for (let k = 0; k < POINTS; k++) { const d = (all * k) / gaps; while (i < p.length - 1 && far[i]! < d) i++; const a = p[i - 1]!, b = p[i] ?? a, span = (far[i] ?? 0) - far[i - 1]!, t = span ? Math.min(1, (d - far[i - 1]!) / span) : 0; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  if (all) for (let c = closed ? 0 : 1; c < p.length - 1; c++) if (corner(p[c - 1] ?? p.at(-2)!, p[c]!, p[c + 1]!)) out[Math.round((far[c]! / all) * gaps) % POINTS] = p[c]!;
  return out;
}
const middle = (p: Point[]): Point => [p.reduce((n, q) => n + q[0], 0) / p.length, p.reduce((n, q) => n + q[1], 0) / p.length];
/** Outlines drawn with different strokes, traced as the same number of points and paired so that nothing twists on the way. */
function traced(a: Run[], b: Run[]): Meeting | null {
  if (!a.length || a.length !== b.length || a.some((r, i) => r.closed !== b[i]!.closed)) return null;
  let ops = ''; const x: number[] = [], y: number[] = [];
  a.forEach((run, i) => {
    const p = even(run), q = even(b[i]!), [px, py] = middle(p), [qx, qy] = middle(q); let best = q, least = Infinity;
    for (const way of [q, [...q].reverse()]) for (let s = 0; s < (run.closed ? POINTS : 1); s++) { let sum = 0; for (let k = 0; k < POINTS && sum < least; k += 2) { const e = way[(k + s) % POINTS]!, f = p[k]!; sum += (e[0] - qx - f[0] + px) ** 2 + (e[1] - qy - f[1] + py) ** 2; } if (sum < least) { least = sum; best = [...way.slice(s), ...way.slice(0, s)]; } }
    ops += 'M' + 'L'.repeat(POINTS - 1) + (run.closed ? 'Z' : ''); x.push(...p.flat()); y.push(...best.flat());
  });
  return { how: '', ops, from: centred(ops, x), to: centred(ops, y) };
}

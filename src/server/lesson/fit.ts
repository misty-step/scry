import { ARCS, box, SIDE, TAKES, type Part } from '../../shared/lesson.ts';

/** Clear paper around the scene, and how much a small one may be enlarged. */
const EDGE = 14, GROW = 1.3;

/** Brings a scene inside the square and lets it fill it. One shift and one scale for every step, so nothing seems to move that does not. */
export function fit(steps: Part[][]): Part[][] {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  // What has sailed right off the sheet in one step, and is on it in another, was meant to leave. The rest is not made small to keep it.
  const off = (at: ReturnType<typeof box>) => at.r <= 0 || at.l >= SIDE || at.b <= 0 || at.t >= SIDE, seen = new Set(steps.flat().filter((p) => !off(box(p))).map((p) => p.key));
  for (const p of steps.flat()) {
    const at = box(p), text = p.ops === 'T' && !p.big; if (off(at) && seen.has(p.key)) continue;
    // A ground or a sea that runs from edge to edge is meant to be cut off there. Labels find their own place, but what they need is not taken from them.
    if (!(at.l <= 8 && at.r >= SIDE - 8)) { l = Math.min(l, text ? Math.max(at.l, EDGE) : at.l); r = Math.max(r, text ? Math.min(at.r, SIDE - EDGE) : at.r); }
    if (!(at.t <= 8 && at.b >= SIDE - 8)) { t = Math.min(t, text ? Math.max(at.t, EDGE) : at.t); b = Math.max(b, text ? Math.min(at.b, SIDE - EDGE) : at.b); }
  }
  if (!Number.isFinite(l)) { l = 0; r = SIDE; } if (!Number.isFinite(t)) { t = 0; b = SIDE; }
  const room = SIDE - 2 * EDGE, full = Math.min(room / Math.max(1, r - l), room / Math.max(1, b - t), GROW), k = full >= 1 && full < 1.07 ? 1 : full;
  // Kept where it was drawn when that will do, and in the middle once it has changed size.
  const shift = (from: number, to: number) => (k !== 1 ? (SIDE - (from + to) * k) / 2 : from < EDGE ? EDGE - from : to > SIDE - EDGE ? SIDE - EDGE - to : 0), x = shift(l, r), y = shift(t, b);
  return k === 1 && !x && !y ? steps : steps.map((parts) => parts.map((p) => placed(p, k, x, y)));
}

function placed(p: Part, k: number, x: number, y: number): Part {
  const nums = [...p.nums]; let i = 0;
  for (const op of p.ops) {
    if (ARCS.includes(op)) { nums[i]! *= k; nums[i + 1]! *= k; nums[i + 3] = nums[i + 3]! * k + x; nums[i + 4] = nums[i + 4]! * k + y; }
    else for (let n = 0; n < TAKES[op]!; n += 2) { nums[i + n] = nums[i + n]! * k + x; nums[i + n + 1] = nums[i + n + 1]! * k + y; }
    i += TAKES[op]!;
  }
  return { ...p, nums, turns: p.turns.map(({ how, n }) => (how === 'move' ? { how, n: n.map((v) => v * k) } : { how, n: [n[0]!, n[1]! * k + x, n[2]! * k + y] })) };
}

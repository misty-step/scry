/**
 * The engraved tone: a scatter of small dots, none too near another, that repeats without a seam. The same idea as the grains of an idea's picture,
 * so a drawing and a picture look like one hand made them.
 */
export const TILE = 60;
/** Three sizes of dot, each as path data of zero-length strokes: round ends make them dots. */
let made: { d: string; size: number }[] | null = null;
export function tone(): { d: string; size: number }[] {
  if (made) return made;
  let seed = 7; const next = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const at: [number, number][] = [], gap = (a: number) => Math.min(Math.abs(a), TILE - Math.abs(a));
  for (let i = 0; i < 225; i++) {
    let best: [number, number] = [0, 0], far = -1;
    for (let k = 0; k < 60; k++) { const x = next() * TILE, y = next() * TILE; let near = Infinity; for (const [a, b] of at) near = Math.min(near, gap(a - x) ** 2 + gap(b - y) ** 2); if (near > far) { far = near; best = [x, y]; } }
    at.push(best);
  }
  const sizes = [1.2, 1.5, 1.85], d = ['', '', ''], n = (v: number) => v.toFixed(1);
  // A dot that lies over the edge of the tile is drawn again on the other side.
  at.forEach(([x, y], i) => { for (const ox of [0, TILE, -TILE]) for (const oy of [0, TILE, -TILE]) if (x + ox > -2 && x + ox < TILE + 2 && y + oy > -2 && y + oy < TILE + 2) d[i % 3] += `M${n(x + ox)} ${n(y + oy)}h0`; });
  return (made = d.map((path, i) => ({ d: path, size: sizes[i]! })));
}

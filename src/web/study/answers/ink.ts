/** Lines drawn with a finger, kept as points from 0 to 1 so they fit any size of square. */
export type Stroke = [x: number, y: number][];
const WIDTH = 0.0125;

/** Smooth through the middle of every two points, so a quick hand still draws curves. */
export function trace(g: CanvasRenderingContext2D, stroke: Stroke, side: number) {
  if (!stroke.length) return; const at = (p: Stroke[number]) => [p[0] * side, p[1] * side] as const, [x0, y0] = at(stroke[0]!);
  g.lineWidth = side * WIDTH; g.lineCap = g.lineJoin = 'round'; g.beginPath(); g.moveTo(x0, y0); if (stroke.length < 3) { const [x, y] = at(stroke.at(-1)!); g.lineTo(x + 0.01, y); }
  for (let i = 1; i < stroke.length - 1; i++) { const [x, y] = at(stroke[i]!), [u, v] = at(stroke[i + 1]!); if (i < stroke.length - 2) g.quadraticCurveTo(x, y, (x + u) / 2, (y + v) / 2); else g.quadraticCurveTo(x, y, u, v); }
  g.stroke();
}
/** What is sent: dark ink on white, whatever the page looks like. */
export function sheet(strokes: Stroke[], side = 800): string {
  const el = document.createElement('canvas'); el.width = el.height = side; const g = el.getContext('2d') as CanvasRenderingContext2D; g.fillStyle = '#fff'; g.fillRect(0, 0, side, side); g.strokeStyle = '#111'; for (const s of strokes) trace(g, s, side);
  const png = el.toDataURL('image/png'); return png.length < 1_900_000 ? png : el.toDataURL('image/jpeg', 0.8);
}

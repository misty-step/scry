/** What part of the map is on screen: its centre in map units, and how many pixels a unit takes. */
export interface View { x: number; y: number; scale: number }
export interface Box { w: number; h: number }

export const toScreen = (v: View, b: Box, x: number, y: number): [number, number] => [(x - v.x) * v.scale + b.w / 2, (y - v.y) * v.scale + b.h / 2];
export const toMap = (v: View, b: Box, sx: number, sy: number): [number, number] => [(sx - b.w / 2) / v.scale + v.x, (sy - b.h / 2) / v.scale + v.y];

/** Zoom while the point under the fingers stays where it is. */
export function zoomAt(v: View, b: Box, sx: number, sy: number, scale: number): View {
  const [x, y] = toMap(v, b, sx, sy);
  return { x: x - (sx - b.w / 2) / scale, y: y - (sy - b.h / 2) / scale, scale };
}

/** The closest view that shows a circle, inside the room left by what lies over the map. */
export function around(it: { x: number; y: number; r: number }, b: Box, room: { top: number; bottom: number; side: number; left?: number }, most = Infinity): View {
  const left = room.left ?? room.side, w = b.w - left - room.side, h = b.h - room.top - room.bottom, scale = Math.min(most, w / (2 * it.r), h / (2 * it.r));
  return { x: it.x + (b.w / 2 - left - w / 2) / scale, y: it.y + (b.h / 2 - room.top - h / 2) / scale, scale };
}

/** The way a camera flies: out, across and in again, so that you always see where you are going (van Wijk and Nuij, 2003). */
export function flight(a: View, b: View, width: number): { long: number; at(t: number): View } {
  const R = 1.35, w0 = width / a.scale, w1 = width / b.scale, dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy, d = Math.sqrt(d2);
  if (d < w0 * 1e-4) { const s = Math.log(w1 / w0) / R; return { long: Math.abs(s), at: (t) => ({ x: a.x + dx * t, y: a.y + dy * t, scale: width / (w0 * Math.exp(R * t * s)) }) }; }
  const b0 = (w1 * w1 - w0 * w0 + R ** 4 * d2) / (2 * w0 * R * R * d), b1 = (w1 * w1 - w0 * w0 - R ** 4 * d2) / (2 * w1 * R * R * d);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1), s = (r1 - r0) / R, c = Math.cosh(r0);
  return { long: s, at: (t) => { if (t >= 1) return b; const p = R * t * s + r0, u = (w0 / (R * R * d)) * (c * Math.tanh(p) - Math.sinh(r0)); return { x: a.x + u * dx, y: a.y + u * dy, scale: (width * Math.cosh(p)) / (w0 * c) }; } };
}

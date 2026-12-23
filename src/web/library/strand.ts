/** A line made of grains. It is whole where the idea was remembered and comes apart where it was fading: the share of grains in it is the chance of recall, as in every picture. */
import type { Past } from './past';

const PER_PX = 8, SIZE = 1, HALF = 1.9;
/** Always the same dust for the same idea. */
function dice(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export interface Grain { x: number; y: number; /** Where it drifts to when it lets go. */ dx: number; dy: number; loose: boolean; ahead: boolean }
/** Every grain of a line `wide` pixels long. */
export function strand(past: Past, wide: number, seed: number): Grain[] {
  const roll = dice(seed), n = Math.round(wide * PER_PX), out: Grain[] = [];
  for (let k = 0; k < n; k++) {
    const x = (k + roll()) / n, over = roll() - past.recall(x), y = (roll() + roll() - 1) * HALF, up = roll() < 0.5 ? -1 : 1, turn = (roll() - 0.5) * 2.2, d = roll();
    // Those that have only just let go stay close.
    const far = (4 + d * d * 28) * (0.35 + 0.65 * Math.min(1, Math.max(0, over) / 0.35));
    out.push({ x: x * wide, y, dx: Math.sin(turn) * far * 0.8, dy: Math.cos(turn) * far * up, loose: over > 0, ahead: x > past.today });
  }
  return out;
}

/** `gone`: how far the grains that belong are from home, 1 to 0, while the line gathers. */
export function drawStrand(canvas: HTMLCanvasElement, grains: Grain[], { edge, middle, ink, later, gone = 0 }: { edge: number; middle: number; ink: string; /** For what has not happened yet. */ later: string; gone?: number }) {
  const dpr = Math.min(devicePixelRatio || 1, 3), w = canvas.clientWidth, h = canvas.clientHeight, c = canvas.getContext('2d')!; if (!w) return;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
  for (const ahead of [false, true]) { c.fillStyle = ahead ? later : ink; for (const g of grains) if (g.ahead === ahead) { const out = g.loose ? 1 : gone; c.fillRect(edge + g.x + g.dx * out - SIZE / 2, middle + g.y + g.dy * out - SIZE / 2, SIZE, SIZE); } }
}

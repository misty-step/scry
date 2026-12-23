import { compile, load, unload, type Loaded, type Program } from './shader';
import { rgba, type Inks } from './field';
import type { GrainSet } from './set';

export interface Tile { canvas: HTMLCanvasElement; set: GrainSet; hold: number; inks: Inks; seed: number }

/** Small pictures share one hidden context, because a browser allows only a few. Everything asked for in a frame is drawn in one pass. */
let program: Program | null | undefined;
let sheet: HTMLCanvasElement;
const loaded = new Map<GrainSet, Loaded>();
const waiting = new Map<HTMLCanvasElement, Tile>();
let frame = 0;

function begin(): Program | null {
  if (program !== undefined) return program;
  sheet = document.createElement('canvas');
  const gl = sheet.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: true });
  sheet.addEventListener('webglcontextlost', () => { program = undefined; loaded.clear(); });
  return (program = gl ? compile(gl) : null);
}

export function paint(tile: Tile) { waiting.set(tile.canvas, tile); frame ||= requestAnimationFrame(flush); }
export function forget(canvas: HTMLCanvasElement) { waiting.delete(canvas); }
export function release(set: GrainSet) { const l = loaded.get(set); if (l && program) unload(program.gl, l); loaded.delete(set); }

function flush() {
  frame = 0;
  const tiles = [...waiting.values()]; waiting.clear();
  const p = begin(), dpr = Math.min(devicePixelRatio || 1, 3);
  const cells = tiles.map((t) => { const px = Math.max(1, Math.round((t.canvas.clientWidth || 64) * dpr)); if (t.canvas.width !== px) { t.canvas.width = px; t.canvas.height = px; } return px; });
  if (!p) { tiles.forEach((t, i) => plain(t, cells[i]!)); return; }
  const { gl, use } = p, wide = 2048;
  let x = 0, y = 0, row = 0;
  const spots = cells.map((px) => { if (x + px > wide) { x = 0; y += row; row = 0; } const s = { x, y, px }; x += px; row = Math.max(row, px); return s; });
  const tall = Math.min(4096, y + row);
  if (sheet.width !== wide || sheet.height < tall) { sheet.width = wide; sheet.height = Math.max(tall, sheet.height); }
  gl.viewport(0, 0, sheet.width, sheet.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  tiles.forEach((t, i) => {
    const s = spots[i]!;
    if (s.y + s.px > sheet.height) { paint(t); return; }
    let l = loaded.get(t.set); if (!l) loaded.set(t.set, (l = load(gl, t.set)));
    gl.viewport(s.x, sheet.height - s.y - s.px, s.px, s.px);
    const [r, g, b, a] = rgba(t.inks.ink), [sr, sg, sb, sa] = rgba(t.inks.spot);
    gl.uniform1f(use.u_hold, t.hold); gl.uniform1f(use.u_soft, 0.04); gl.uniform1f(use.u_time, 0); gl.uniform1f(use.u_swirl, 0); gl.uniform1f(use.u_seed, t.seed);
    gl.uniform1f(use.u_dot, (s.px / Math.sqrt(t.set.count)) * 0.62); gl.uniform1f(use.u_air, 0.9);
    gl.uniform2f(use.u_scale, 0.94, 0.94); gl.uniform2f(use.u_shift, 0, 0); gl.uniform2f(use.u_room, 0.9, 0.9);
    gl.uniform3f(use.u_touch, 0, 0, 0); gl.uniform3f(use.u_view, 0.5, 0.5, 1); gl.uniform4f(use.u_ink, r, g, b, a); gl.uniform4f(use.u_spot, sr, sg, sb, sa);
    gl.bindVertexArray(l.vao); gl.drawArrays(gl.POINTS, 0, l.count);
  });
  tiles.forEach((t, i) => { const s = spots[i]!; if (s.y + s.px > sheet.height) return; const c = t.canvas.getContext('2d')!; c.clearRect(0, 0, s.px, s.px); c.drawImage(sheet, s.x, s.y, s.px, s.px, 0, 0, s.px, s.px); });
}

/** Without WebGL the picture is still drawn, one dot at a time. */
function plain(t: Tile, px: number) {
  const c = t.canvas.getContext('2d')!; c.clearRect(0, 0, px, px);
  const dot = (px / Math.sqrt(t.set.count)) * 0.55;
  for (let i = 0; i < t.set.count; i++) { if (t.set.letsGo[i]! > t.hold) continue; c.fillStyle = t.set.look[i * 2 + 1]! > 0.4 ? t.inks.spot : t.inks.ink; const d = dot * (0.62 + 0.93 * t.set.look[i * 2]!); c.fillRect(t.set.at[i * 2]! * px * 0.94 + px * 0.03, t.set.at[i * 2 + 1]! * px * 0.94 + px * 0.03, d, d); }
}

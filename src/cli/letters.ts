/** Letters drawn large, straight from the outlines in the titles' font. An idea without a picture shows its letter, number or short word this way. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { inflateSync } from 'node:zlib';

type Point = [x: number, y: number, on: boolean];
interface Font { glyph(code: number): { outline: Point[][]; wide: number } | null; tall: number }

/** A web font is a list of tables, each squeezed on its own. These are the few that hold shapes. */
function open(file: string): Font {
  const b = readFileSync(createRequire(import.meta.url).resolve(file)), table = new Map<string, Buffer>();
  for (let i = 0, o = 44; i < b.readUInt16BE(12); i++, o += 20) { const at = b.readUInt32BE(o + 4), packed = b.readUInt32BE(o + 8), whole = b.readUInt32BE(o + 12), part = b.subarray(at, at + packed); table.set(b.toString('latin1', o, o + 4), packed < whole ? inflateSync(part) : part); }
  const [head, hhea, hmtx, loca, glyf, cmap] = ['head', 'hhea', 'hmtx', 'loca', 'glyf', 'cmap'].map((n) => table.get(n)!) as [Buffer, Buffer, Buffer, Buffer, Buffer, Buffer];
  const long = head.readInt16BE(50) === 1, where = (g: number) => (long ? loca.readUInt32BE(g * 4) : loca.readUInt16BE(g * 2) * 2), widths = hhea.readUInt16BE(34), index = codes(cmap);
  const shape = (g: number, depth = 0): Point[][] => {
    const from = where(g), to = where(g + 1); if (to <= from || depth > 4) return []; const count = glyf.readInt16BE(from);
    return count < 0 ? joined(glyf, from + 10, (h) => shape(h, depth + 1)) : simple(glyf, from + 10, count);
  };
  return { tall: head.readUInt16BE(18), glyph(code) { const g = index(code); return g ? { outline: shape(g), wide: hmtx.readUInt16BE(Math.min(g, widths - 1) * 4) } : null; } };
}
/** Which shape a character has: the table every font with letters carries. */
function codes(b: Buffer): (code: number) => number {
  let at = 0; for (let i = 0; i < b.readUInt16BE(2); i++) { const o = b.readUInt32BE(4 + i * 8 + 4); if (b.readUInt16BE(o) === 4) at = o; }
  const n = b.readUInt16BE(at + 6) / 2, end = at + 14, start = end + n * 2 + 2, delta = start + n * 2, range = delta + n * 2;
  return (code) => {
    for (let i = 0; i < n; i++) if (code <= b.readUInt16BE(end + i * 2)) {
      const first = b.readUInt16BE(start + i * 2); if (code < first) return 0;
      const far = b.readUInt16BE(range + i * 2), d = b.readUInt16BE(delta + i * 2); if (!far) return (code + d) & 0xffff;
      const g = b.readUInt16BE(range + i * 2 + far + (code - first) * 2); return g ? (g + d) & 0xffff : 0;
    }
    return 0;
  };
}
function simple(b: Buffer, p: number, count: number): Point[][] {
  const ends = Array.from({ length: count }, (_, i) => b.readUInt16BE(p + i * 2)), n = (ends.at(-1) ?? -1) + 1; p += count * 2; p += 2 + b.readUInt16BE(p);
  const flags: number[] = []; while (flags.length < n) { const f = b[p++]!; flags.push(f); if (f & 8) for (let k = b[p++]!; k > 0; k--) flags.push(f); }
  const read = (short: number, same: number) => { let v = 0; return flags.map((f) => { if (f & short) v += (f & same ? 1 : -1) * b[p++]!; else if (!(f & same)) { v += b.readInt16BE(p); p += 2; } return v; }); };
  const xs = read(2, 16), ys = read(4, 32); let from = 0;
  return ends.map((end) => { const line = Array.from({ length: end + 1 - from }, (_, i): Point => [xs[from + i]!, ys[from + i]!, !!(flags[from + i]! & 1)]); from = end + 1; return line; });
}
/** An accented letter is other shapes, moved. */
function joined(b: Buffer, p: number, shape: (g: number) => Point[][]): Point[][] {
  const out: Point[][] = [];
  for (let more = true; more;) {
    const f = b.readUInt16BE(p), g = b.readUInt16BE(p + 2); p += 4; let dx = 0, dy = 0;
    if (f & 1) { dx = b.readInt16BE(p); dy = b.readInt16BE(p + 2); p += 4; } else { dx = b.readInt8(p); dy = b.readInt8(p + 1); p += 2; }
    let xx = 1, yy = 1; if (f & 8) { xx = yy = b.readInt16BE(p) / 16384; p += 2; } else if (f & 64) { xx = b.readInt16BE(p) / 16384; yy = b.readInt16BE(p + 2) / 16384; p += 4; } else if (f & 128) p += 8;
    for (const line of shape(g)) out.push(line.map(([x, y, on]) => [x * xx + dx, y * yy + dy, on])); more = !!(f & 32);
  }
  return out;
}

/** Curves as short straight lines. */
function flat(line: Point[]): [number, number][] {
  const n = line.length, out: [number, number][] = [], mid = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, true]; if (n < 2) return out;
  const pts: Point[] = line.flatMap((a, i) => { const b = line[(i + 1) % n]!; return a[2] || b[2] ? [a] : [a, mid(a, b)]; }), first = pts.findIndex((q) => q[2]), at = (i: number) => pts[(first + i) % pts.length]!;
  for (let i = 0; i < pts.length; i++) { const a = at(i); if (!a[2]) continue; out.push([a[0], a[1]]); const c = at(i + 1); if (c[2]) continue; const b = at(i + 2); for (let k = 1; k < 8; k++) { const t = k / 8, u = 1 - t; out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]); } }
  return out;
}

const FILES = ['@fontsource/redaction/files/redaction-latin-700-normal.woff', '@fontsource/redaction/files/redaction-latin-ext-700-normal.woff'];
let fonts: (Font | null)[] | undefined;
/** How much of each dot the words cover, 0 to 1, as large as fits. Null when the font lacks a letter. */
export function letters(text: string, w: number, h: number): Float32Array | null {
  fonts ??= FILES.map((f) => { try { return open(f); } catch { return null; } });
  let x = 0; const lines: [number, number][][] = [];
  for (const c of text.normalize('NFC')) {
    if (c === ' ') { x += 0.25; continue; }
    const code = c.codePointAt(0)!, font = fonts.find((f) => f?.glyph(code)), g = font?.glyph(code); if (!font || !g) return null;
    for (const line of g.outline) lines.push(flat(line).map(([px, py]) => [x + px / font.tall, -py / font.tall])); x += g.wide / font.tall;
  }
  const all = lines.flat(); if (!all.length) return null;
  const x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0])), y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1])), scale = Math.min((w - 1) / (x1 - x0), (h - 1) / (y1 - y0)), dx = (w - (x1 - x0) * scale) / 2 - x0 * scale, dy = (h - (y1 - y0) * scale) / 2 - y0 * scale;
  const out = new Float32Array(w * h), FINE = 4;
  for (let r = 0; r < h * FINE; r++) {
    const y = (r + 0.5) / FINE, hits: [number, number][] = [];
    for (const line of lines) line.forEach((a, i) => { const b = line[(i + 1) % line.length]!, ay = a[1] * scale + dy, by = b[1] * scale + dy; if (ay <= y === by <= y) return; hits.push([a[0] * scale + dx + ((y - ay) / (by - ay)) * (b[0] - a[0]) * scale, ay < by ? 1 : -1]); });
    hits.sort((a, b) => a[0] - b[0]); let turns = 0;
    hits.forEach(([from, way], i) => { turns += way; const to = hits[i + 1]?.[0]; if (!turns || to === undefined) return; for (let c = Math.max(0, Math.floor(from)); c < Math.min(w, Math.ceil(to)); c++) out[Math.floor(r / FINE) * w + c]! += Math.max(0, Math.min(to, c + 1) - Math.max(from, c)) / FINE; });
  }
  return out;
}

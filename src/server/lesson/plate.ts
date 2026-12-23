import { encodeIndexed, type Pixels } from '../make/png.ts';

/**
 * An engraving as it is kept. What the model sends is a megabyte or two; it is black lines on paper with one red, so two dozen colours say all of it,
 * and at 800 pixels it is a sixth of the size and still sharper than a phone shows it. It is also where cream paper becomes white and dark paper black: in the app the paper is the page.
 */
const WIDE = 800;
const GREYS = 16, REDS = [[64, 13, 4], [120, 26, 9], [172, 38, 14], [217, 51, 15], [232, 104, 76], [241, 158, 139], [249, 211, 201]] as const;
const COLOURS = new Uint8Array([...Array.from({ length: GREYS }, (_, i) => Array(3).fill(Math.round((i * 255) / (GREYS - 1))) as number[]).flat(), ...REDS.flat()]);
const light = (r: number, g: number, b: number) => r * 0.3 + g * 0.59 + b * 0.11, REDNESS = REDS.map(([r, g, b]) => light(r, g, b));

/** How much of each colour the paper takes away: the mean of a small square near the corner. */
function paper({ width, data }: Pixels, x0: number, y0: number, side: number): [number, number, number] {
  const from = Math.round(side * 0.01) + 1, n = Math.max(1, Math.round(side * 0.05)), sum: [number, number, number] = [0, 0, 0];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const o = ((y0 + from + y) * width + x0 + from + x) * 4; for (let c = 0; c < 3; c++) sum[c]! += data[o + c]!; }
  return sum.map((v) => v / (n * n)) as [number, number, number];
}

/** One square of a picture, made ready to keep. `dark` when its paper is black. */
export async function plate(px: Pixels, dark = false, [x0, y0, side]: [number, number, number] = [0, 0, Math.min(px.width, px.height)], wide = Math.min(WIDE, side)): Promise<Uint8Array> {
  const step = side / wide, out = new Uint8Array(wide * wide), low = dark ? 18 : 0, high = paper(px, x0, y0, side).map((v) => (dark ? 255 : Math.max(204, v * 0.93))), rows = new Float32Array(side * 3);
  for (let y = 0; y < wide; y++) {
    // Every new pixel is the mean of the old ones it covers, counted by how much of each: first down, then across.
    const top = y * step, end = Math.min(side, top + step); rows.fill(0);
    for (let j = Math.floor(top); j < end; j++) { const w = Math.min(j + 1, end) - Math.max(j, top); let o = ((y0 + j) * px.width + x0) * 4; for (let i = 0, k = 0; i < side; i++, o += 4) { const a = px.data[o + 3]! / 255, clear = (1 - a) * (dark ? 0 : 255); rows[k++]! += (px.data[o]! * a + clear) * w; rows[k++]! += (px.data[o + 1]! * a + clear) * w; rows[k++]! += (px.data[o + 2]! * a + clear) * w; } }
    for (let x = 0; x < wide; x++) {
      const left = x * step, right = Math.min(side, left + step), all = (end - top) * (right - left); let r = 0, g = 0, b = 0;
      for (let i = Math.floor(left); i < right; i++) { const w = Math.min(i + 1, right) - Math.max(i, left); r += rows[i * 3]! * w; g += rows[i * 3 + 1]! * w; b += rows[i * 3 + 2]! * w; }
      r = Math.min(255, Math.max(0, ((r / all - low) * 255) / (high[0]! - low))); g = Math.min(255, Math.max(0, ((g / all - low) * 255) / (high[1]! - low))); b = Math.min(255, Math.max(0, ((b / all - low) * 255) / (high[2]! - low)));
      const l = light(r, g, b);
      if (r - Math.max(g, b) > 28 + r * 0.12) { let best = 0; for (let k = 1; k < REDNESS.length; k++) if (Math.abs(REDNESS[k]! - l) < Math.abs(REDNESS[best]! - l)) best = k; out[y * wide + x] = GREYS + best; }
      else out[y * wide + x] = Math.round((l * (GREYS - 1)) / 255);
    }
  }
  return encodeIndexed(out, wide, wide, COLOURS);
}

/** Four pictures as the quarters of one square sheet, for a night drawn in one go. A missing one is white paper. */
export function sheet(four: (Pixels | undefined)[], half = 512): Pixels {
  const size = half * 2, data = new Uint8Array(size * size * 4).fill(255);
  four.slice(0, 4).forEach((p, n) => {
    if (!p) return; const x0 = (n % 2) * half, y0 = (n >> 1) * half, k = p.width / half;
    for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
      const o = ((y0 + y) * size + x0 + x) * 4, a = Math.floor(x * k), b = Math.max(a + 1, Math.floor((x + 1) * k)), c = Math.floor(y * k), d = Math.max(c + 1, Math.floor((y + 1) * k)); let r = 0, g = 0, bl = 0;
      for (let j = c; j < d; j++) for (let i = a; i < b; i++) { const q = (j * p.width + i) * 4; r += p.data[q]!; g += p.data[q + 1]!; bl += p.data[q + 2]!; }
      const count = (b - a) * (d - c); data[o] = r / count; data[o + 1] = g / count; data[o + 2] = bl / count;
    }
  });
  return { width: size, height: size, data };
}

import { plate } from '../../src/server/lesson/plate.ts';
import { decode } from '../../src/server/make/png.ts';

/** More than this and it was not made small. */
export const MIN = 40_000;
/** A black bar and a red one on cream paper, as large as the model sends them, through the press. */
export async function plateOf() {
  const S = 1024, data = new Uint8Array(S * S * 4); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) data.set(x > 200 && x < 800 && y > 200 && y < 320 ? [20, 18, 16, 255] : x > 200 && x < 800 && y > 700 && y < 820 ? [224, 58, 28, 255] : [247, 242, 230, 255], (y * S + x) * 4);
  const png = await plate({ width: S, height: S, data }); return { kept: await decode(png), bytes: png.length };
}

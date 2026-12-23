/** How far a point on the globe is from something that may be larger than a point. */
import { km } from './judge.ts';

type Point = readonly [longitude: number, latitude: number];
/** The world is cut open at 180° and closed along the bottom. Those edges are not coasts. */
const cut = (a: Point, b: Point) => (Math.abs(a[0]) > 179.98 && Math.abs(b[0]) > 179.98) || (a[1] < -84.9 && b[1] < -84.9);

/** Kilometres from a point to a country: 0 inside it, otherwise to the nearest of its coasts and borders. Its outline may come in any number of lines, in any order. */
export function offshore(lines: readonly (readonly Point[])[], [x, lat]: Point): number {
  const y = Math.max(-84, lat);                                           // the outlines end about there, and nothing else is so far south
  let inside = false, least = Infinity; const thin = Math.cos((y * Math.PI) / 180), side = (lon: number) => ((((lon - x) % 360) + 540) % 360) - 180;
  for (const line of lines) for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!; if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    if (cut(a, b)) continue;
    // The nearest point of this stretch, on a map that is flat around where they pointed.
    const u = side(a[0]) * thin, v = a[1] - y, du = side(b[0]) * thin - u, dv = b[1] - a[1], long = du * du + dv * dv, t = long && Math.abs(du) < 180 * thin ? Math.min(1, Math.max(0, -(u * du + v * dv) / long)) : 0;
    least = Math.min(least, km([x, y], [a[0] + t * (side(b[0]) - side(a[0])), a[1] + t * dv]));
  }
  return inside ? 0 : least;
}

/** Kilometres from where someone pointed to what was asked for. Nowhere in a country is off it, and a river is as near as the nearest part of it. */
export const away = ({ at, along = [], land }: { at: Point; along?: readonly Point[]; land?: readonly (readonly Point[])[] }, tap: Point): number => (land?.length ? offshore(land, tap) : Math.min(...[at, ...along].map((p) => km(tap, p))));

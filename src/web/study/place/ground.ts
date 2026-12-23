/** What a question is answered on, ready to draw: the world, an engraving or a photograph. */
import type { Body } from '../../../shared/types';
import { grains } from '../../grains/load';
import type { GrainSet } from '../../grains/set';
import { mediaUrl, WORLD } from '../../lib/offline';
import type { Extent } from './board';
import { countryAt, project, readOutline, unproject, widthOf, type Outline } from './outline';

type On = Extract<Body, { kind: 'place' }>;
let world: Promise<Outline> | undefined;
const outline = () => (world ??= mediaUrl(WORLD).then(fetch).then(async (r) => { if (!r.ok) throw new Error('map ' + r.status); return readOutline(await r.arrayBuffer()); }).catch((e: unknown) => { world = undefined; throw e; }));

export interface Ground {
  extent: Extent; outline?: Outline; picture?: GrainSet; photo?: string; /** Height as a share of width. */ tall: number;
  /** From the question's own numbers to a point on the ground, and back. */ to(at: readonly [number, number]): [number, number]; from(p: readonly [number, number]): [number, number];
  /** Half the width of the accepted area at a point. */ reach(within: number, at: [number, number]): number;
  /** What was pointed at, in words, for the record. */ says(p: [number, number]): string;
}
const degrees = (n: number, plus: string, minus: string) => `${Math.abs(n).toFixed(1)}° ${n < 0 ? minus : plus}`;
export async function groundOf(body: On, mode: 'ink' | 'glow'): Promise<Ground> {
  if (body.on === 'world') {
    const o = await outline(), south = project(body.at)[1] > 0.7;
    return { outline: o, tall: 1, extent: { x0: 0, x1: 1, y0: 0.08, y1: south ? 0.99 : 0.718, round: true, most: 44 }, to: project, from: unproject, reach: (within, at) => widthOf(within, at[1]), says: (p) => { const [lon, lat] = unproject(p), c = countryAt(o, p[0] - Math.floor(p[0]), p[1]); return `${c === undefined ? 'At sea' : o.countries[c]!.name}, ${degrees(lat, 'N', 'S')} ${degrees(lon, 'E', 'W')}`; } };
  }
  let photo: string | undefined, tall = 1, picture: GrainSet | undefined;
  if (body.on.startsWith('p_')) picture = (await grains(body.on, mode)) ?? undefined;
  else { photo = await mediaUrl('media/file/' + body.on); const img = new Image(); img.src = photo; await img.decode(); tall = img.naturalHeight / img.naturalWidth; }
  if (!picture && !photo) throw new Error('no picture');
  return { picture, photo, tall, extent: { x0: -0.02, y0: -0.02 * tall, x1: 1.02, y1: 1.02 * tall, most: 6 }, to: ([x, y]) => [x, y * tall], from: ([x, y]) => [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y / tall))], reach: (within) => within, says: () => '' };
}

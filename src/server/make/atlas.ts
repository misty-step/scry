/** Where countries are: to catch a place put in the wrong one, and to know when someone has pointed at one. The outlines are those the map is drawn from. */
import { offshore } from '../../shared/earth.ts';
import { km, plain } from '../../shared/judge.ts';
import type { Body } from '../../shared/types.ts';
import { readOutline, unproject, type Outline } from '../../web/study/place/outline.ts';
import world from '../../web/study/place/world.bin';

type Point = [longitude: number, latitude: number];
/** Other names for what the atlas shortens or calls something else. */
const ALSO: Record<string, string> = {
  usa: 'united states of america', 'united states': 'united states of america', us: 'united states of america', uk: 'united kingdom', 'great britain': 'united kingdom', 'czech republic': 'czechia', turkiye: 'turkey', 'ivory coast': "cote d'ivoire", holland: 'netherlands', uae: 'united arab emirates', drc: 'dem rep congo', 'cape verde': 'cabo verde', swaziland: 'eswatini', burma: 'myanmar', 'east timor': 'timor leste',
  'democratic republic of the congo': 'dem rep congo', 'dr congo': 'dem rep congo', 'republic of the congo': 'congo', 'north macedonia': 'macedonia', 'bosnia and herzegovina': 'bosnia and herz', 'central african republic': 'central african rep', 'dominican republic': 'dominican rep', 'equatorial guinea': 'eq guinea', 'south sudan': 's sudan', 'western sahara': 'w sahara',
  'antigua and barbuda': 'antigua and barb', 'saint kitts and nevis': 'st kitts and nevis', 'saint vincent and the grenadines': 'st vin and gren', 'st lucia': 'saint lucia', 'solomon islands': 'solomon is', 'marshall islands': 'marshall is', 'faroe islands': 'faeroe is', 'falkland islands': 'falkland is', 'cayman islands': 'cayman is', 'cook islands': 'cook is', 'french polynesia': 'fr polynesia', macau: 'macao', 'vatican city': 'vatican',
};
/** Parts of a country that are asked about by themselves, but not drawn by themselves. */
const PART: Record<string, string> = { england: 'united kingdom', scotland: 'united kingdom', wales: 'united kingdom', 'northern ireland': 'united kingdom' };
/** Land that people rightly say lies in a country, which the atlas draws under a name of its own, or as a point where it draws nothing. */
const HOLDS: Record<string, (string | Point)[]> = {
  denmark: ['greenland', 'faeroe is'], finland: ['aland'], france: ['fr polynesia', 'new caledonia', 'st pierre and miquelon', 'wallis and futuna is', 'st martin', 'st barthelemy', 'fr s antarctic lands'], netherlands: ['aruba', 'curacao', 'sint maarten'], 'new zealand': ['cook is', 'niue'], australia: ['norfolk island', 'indian ocean ter', 'heard i and mcdonald is'], china: ['hong kong', 'macao'],
  'united kingdom': [[-5.35, 36.14], 'bermuda', 'falkland is', 'cayman is', 'british virgin is', 'turks and caicos is', 'anguilla', 'montserrat', 'saint helena', 'pitcairn is', 's geo and the is', 'br indian ocean ter', 'isle of man', 'jersey', 'guernsey'], 'united states of america': ['puerto rico', 'guam', 'u s virgin is', 'american samoa', 'n mariana is'],
  somalia: ['somaliland'], cyprus: ['n cyprus'], morocco: ['w sahara'], ukraine: [[34.1, 45]],
};

let outline: Outline | null = null, found: Map<string, { name: string; lines: Point[][] }> | null = null;
function all() {
  if (found) return found;
  const o = (outline ??= readOutline(world.buffer.slice(world.byteOffset, world.byteOffset + world.byteLength)));
  return (found = new Map(o.countries.map((c) => [plain(c.name), { name: c.name, get lines() { return Array.from(c.lines, (l) => Array.from({ length: o.from[l + 1]! - o.from[l]! }, (_, i) => unproject([o.at[(o.from[l]! + i) * 2]!, o.at[(o.from[l]! + i) * 2 + 1]!]))); } }])));
}
const keyOf = (name: string) => { const p = plain(name).replace(/^the /, ''); return ALSO[p] ?? p; };

/** The atlas's own name for a country, or '' when it does not draw one that small. */
export const countryOf = (name: string): string => { const k = keyOf(name); return all().get(PART[k] ?? k)?.name ?? ''; };
/** Does this point lie in that country, or close enough to its coast or border for a coarse outline? Null when the atlas does not know the country. */
export function lies(at: Point, country: string): boolean | null {
  const k = keyOf(country), key = PART[k] ?? k, own = all().get(key); if (!own) return null; if (at[1] < -84) return key === 'antarctica';       // the outlines end here
  return [own, ...(HOLDS[key] ?? []).map((h) => (typeof h === 'string' ? all().get(h)! : { lines: [[h, h]] }))].some((c) => offshore(c.lines, at) < 120);
}

/** Every place that counts as one: where it is, what country that is in, and whether it is a whole country, or longer or wider than a city. */
export interface Spot { longitude: number; latitude: number; country: string; is?: 'spot' | 'country' | 'wide' | undefined; /** Points on it, for what is wide */ along?: number[][] | undefined; /** How many km from the nearest of them is still on it */ within?: number | undefined }
const onEarth = (p: number[]): p is Point => p.length === 2 && Math.abs(p[0]!) <= 180 && Math.abs(p[1]!) <= 90;
/** Where someone may point for this to be right: anywhere in a country, near any part of a river or a desert, or else within `near` km of the one point. */
export function target(name: string, s: Spot, near: number): Extract<Body, { kind: 'place' }> {
  const at: Point = [s.longitude, s.latitude], body = { kind: 'place' as const, on: 'world', at, within: near, name, shape: countryOf(s.country) };
  if (s.is === 'country' && !PART[keyOf(name)]) { const own = all().get(keyOf(name)) ?? all().get(keyOf(s.country)); if (own) return { ...body, shape: own.name, ...sketch(own.lines, at) }; }
  const along = s.is === 'wide' ? (s.along ?? []).filter(onEarth).slice(0, 12) : []; return along.length > 1 ? { ...body, within: Math.min(2000, Math.max(LEAST, Math.round(s.within || near))), along } : body;
}
/** How far off is still right, at the least, in km: about a finger's width once the map has come closer. Less beside a border, so that Amsterdam is not in Belgium. */
const LEAST = 150, EDGE = 60;
const span = (l: Point[]) => { const x = l.map((p) => p[0]), y = l.map((p) => p[1]); return km([Math.min(...x), Math.min(...y)], [Math.max(...x), Math.max(...y)]); }, closed = (l: Point[]) => l[0]![0] === l.at(-1)![0] && l[0]![1] === l.at(-1)![1];
/** An outline small enough to keep with a question, and how far past its edge is still right. */
function sketch(lines: Point[][], at: Point): { land: Point[][]; within: number } {
  const size = Math.max(...lines.map(span)), fine = Math.min(size / 15, Math.max(10, size / 250)), kept: Point[][] = [], isles = lines.filter((l) => l.length > 1).map((l) => ({ l: thin(l, fine), own: span(l), whole: closed(l) })).sort((a, b) => Number(a.whole) - Number(b.whole) || b.own - a.own);
  // An island counts when it is large, or when nothing else of the country is near enough to stand in for it.
  for (const { l, own, whole } of isles) if (!whole || own > Math.max(EDGE, size / 40) || !kept.length || offshore(kept, l[0]!) > EDGE / 2) kept.push(l);
  return { land: kept.map((l) => l.map(([x, y]): Point => [Math.round(x * 100) / 100, Math.round(y * 100) / 100])), within: Math.round(Math.min(100, Math.max(EDGE, size * 0.05))) };
}
/** Where the world is cut open the outline goes down to the bottom of the map and up on the other side. Nothing there may be left out, or land and sea change places. */
const atCut = ([x, y]: Point) => Math.abs(x) > 179.98 || y < -84.9;
/** Leave out the points that move a line by less than so many km (Ramer, Douglas, Peucker). A closed one keeps the point farthest from where it begins. */
function thin(l: Point[], by: number): Point[] {
  const far = (a: number, b: number) => { let at = 0, most = by; for (let i = a + 1; i < b; i++) { if (atCut(l[i]!)) return i; const d = l[a]![0] === l[b]![0] && l[a]![1] === l[b]![1] ? km(l[i]!, l[a]!) + by : offshore([[l[a]!, l[b]!]], l[i]!); if (d > most) { most = d; at = i; } } return at; };
  const keep = (a: number, b: number): Point[] => { const m = far(a, b); return m ? [...keep(a, m), ...keep(m, b)] : [l[a]!]; }; return [...keep(0, l.length - 1), l.at(-1)!];
}

// node scripts/land.mjs <us-atlas states-10m.json>
// Writes src/web/public/land.json: the outline of every country and US state as an SVG path in a 1000-unit square, each with the same amount of detail however large it is.
// After the path come five numbers that put a longitude and latitude into that square (src/web/grains/land.ts).
// Countries come from Natural Earth (world-atlas), states from the US Census Bureau (us-atlas). Both are in the public domain.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { feature } from 'topojson-client';
import { root } from './host.mjs';

/** Names people use, where the atlas shortens them or says something else. */
const NAME = {
  'S. Sudan': 'South Sudan', 'W. Sahara': 'Western Sahara', 'Dem. Rep. Congo': 'Democratic Republic of the Congo', Congo: 'Republic of the Congo', 'Central African Rep.': 'Central African Republic', 'Dominican Rep.': 'Dominican Republic', 'Bosnia and Herz.': 'Bosnia and Herzegovina', 'Eq. Guinea': 'Equatorial Guinea',
  Macedonia: 'North Macedonia', eSwatini: 'Eswatini', 'United States of America': 'United States', 'Antigua and Barb.': 'Antigua and Barbuda', 'St. Kitts and Nevis': 'Saint Kitts and Nevis', 'St. Vin. and Gren.': 'Saint Vincent and the Grenadines', 'São Tomé and Principe': 'São Tomé and Príncipe', 'Marshall Is.': 'Marshall Islands', 'Solomon Is.': 'Solomon Islands',
  'Faeroe Is.': 'Faroe Islands', 'Falkland Is.': 'Falkland Islands', 'Cayman Is.': 'Cayman Islands', 'Cook Is.': 'Cook Islands', 'Fr. Polynesia': 'French Polynesia', Macao: 'Macau',
};
const ALSO = {
  usa: 'united states', us: 'united states', america: 'united states', 'united states of america': 'united states', uk: 'united kingdom', 'great britain': 'united kingdom', britain: 'united kingdom', 'czech republic': 'czechia', 'ivory coast': "côte d'ivoire", "cote d'ivoire": "côte d'ivoire", 'cape verde': 'cabo verde', swaziland: 'eswatini', burma: 'myanmar', macedonia: 'north macedonia', 'east timor': 'timor-leste', turkiye: 'turkey', türkiye: 'turkey',
  'dr congo': 'democratic republic of the congo', drc: 'democratic republic of the congo', congo: 'republic of the congo', 'congo-brazzaville': 'republic of the congo', 'congo-kinshasa': 'democratic republic of the congo', bosnia: 'bosnia and herzegovina', uae: 'united arab emirates', 'sao tome and principe': 'são tomé and príncipe', holland: 'netherlands', 'st. lucia': 'saint lucia', 'st lucia': 'saint lucia',
};
/** Bases, reefs, buffer zones, pieces of a country already in the list, and Vatican City, which the atlas draws as a sliver. */
const SKIP = /vatican|guantanamo|buffer zone|glacier|baikonur|akrotiri|dhekelia|minor outlying|coral sea|spratly|clipperton|ashmore|bajo nuevo|serranilla|scarborough|heard i\.|fr\. s\. antarctic|indian ocean ter|s\. geo\.|n\. cyprus|somaliland|pitcairn|wallis|st-martin|sint maarten|st-barth|n\. mariana|br\. indian/i;

const RAD = Math.PI / 180, KM = 6371;
const steady = (ring) => { let turn = 0; return ring.map(([lon, lat], i) => { if (i) { const d = lon - ring[i - 1][0]; if (d > 180) turn -= 360; else if (d < -180) turn += 360; } return [lon + turn, lat]; }); };     // a ring that crosses the date line, in one piece
const area = (r) => { let a = 0; for (let i = 0; i < r.length - 1; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return a / 2; };
const middle = (r) => { let x = 0, y = 0; const a = area(r); for (let i = 0; i < r.length - 1; i++) { const c = r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; x += (r[i][0] + r[i + 1][0]) * c; y += (r[i][1] + r[i + 1][1]) * c; } return a ? [x / (6 * a), y / (6 * a)] : r[0]; };
const box = (rings) => { const xs = rings.flatMap((r) => r.map((p) => p[0])), ys = rings.flatMap((r) => r.map((p) => p[1])), least = (v) => v.reduce((a, b) => Math.min(a, b)), most = (v) => v.reduce((a, b) => Math.max(a, b)), x0 = least(xs), x1 = most(xs), y0 = least(ys), y1 = most(ys); return { x0, x1, y0, y1, w: x1 - x0, h: y1 - y0 }; };
/** Lambert's equal-area projection around a point: true proportions wherever the country lies. In km, y down. */
const flat = ([lon0, lat0]) => { const s0 = Math.sin(lat0 * RAD), c0 = Math.cos(lat0 * RAD); return ([lon, lat]) => { const s = Math.sin(lat * RAD), c = Math.cos(lat * RAD), l = (lon - lon0) * RAD, k = KM * Math.sqrt(2 / Math.max(1e-6, 1 + s0 * s + c0 * c * Math.cos(l))); return [k * c * Math.sin(l), -k * (c0 * s - s0 * c * Math.cos(l))]; }; };
/** Douglas and Peucker: drop every point that moves the line by less than `t`. */
function simple(r, t) {
  const keep = new Uint8Array(r.length), todo = [[0, r.length - 1]]; keep[0] = keep[r.length - 1] = 1;
  if (r.length > 3) { let far = 0, at = 1; for (let i = 1; i < r.length - 1; i++) { const d = Math.hypot(r[i][0] - r[0][0], r[i][1] - r[0][1]); if (d > far) { far = d; at = i; } } keep[at] = 1; todo.splice(0, 1, [0, at], [at, r.length - 1]); }     // a closed ring starts where it ends
  while (todo.length) { const [a, b] = todo.pop(), dx = r[b][0] - r[a][0], dy = r[b][1] - r[a][1], len = Math.hypot(dx, dy); let far = 0, at = 0; for (let i = a + 1; i < b; i++) { const d = len ? Math.abs((r[i][0] - r[a][0]) * dy - (r[i][1] - r[a][1]) * dx) / len : Math.hypot(r[i][0] - r[a][0], r[i][1] - r[a][1]); if (d > far) { far = d; at = i; } } if (far > t) { keep[at] = 1; todo.push([a, at], [at, b]); } }
  return r.filter((_, i) => keep[i]);
}

function outline(name, geometry) {
  const polygons = (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates).map((p) => p.map(steady)), main = polygons.reduce((a, b) => (size(a) > size(b) ? a : b)), around = name === 'Antarctica' ? [0, -90] : middle(main[0]).map((v) => Math.round(v * 100) / 100), to = flat(around);
  const land = polygons.map((p) => p.map((r) => r.map(to))), of = land.map((p) => Math.abs(area(p[0]))), most = Math.max(...of), total = of.reduce((a, b) => a + b, 0), home = box([land[of.indexOf(most)][0]]), reach = Math.max(250, Math.hypot(home.w, home.h) * 0.25);
  const near = (p) => { const b = box([p[0]]); return Math.hypot(Math.max(0, b.x0 - home.x1, home.x0 - b.x1), Math.max(0, b.y0 - home.y1, home.y0 - b.y1)) < reach; };
  const own = land.filter((p, i) => most < total * 0.55 || of[i] > most * 0.3 || near(p)), all = box(own.map((p) => p[0])), wide = Math.max(all.w, all.h), k = 1000 / wide;
  // An island too small to see is left out, unless there is nothing but such islands: then it is a dot.
  const seen = own.flatMap((p) => { const b = box([p[0]]), dot = Math.max(b.w, b.h) * k < (most < total * 0.55 ? 5 : 13); if (!dot) return p.filter((r, i) => !i || Math.abs(area(r)) * k * k > 60); return most < total * 0.55 && Math.max(b.w, b.h) * k > 0.4 ? [[[b.x0, b.y0], [b.x0 + 4 / k, b.y0], [b.x0 + 4 / k, b.y0 + 4 / k], [b.x0, b.y0 + 4 / k], [b.x0, b.y0]]] : []; });
  const put = ([x, y]) => [Math.round((x - (all.x0 + all.x1) / 2) * k + 500), Math.round((y - (all.y0 + all.y1) / 2) * k + 500)], n = (v, first) => (v < 0 || first ? String(v) : ' ' + v);
  const path = seen.map((r) => { const p = simple(r, 2.6 / k).map(put).filter((q, i, a) => !i || q[0] !== a[i - 1][0] || q[1] !== a[i - 1][1]); if (p.length > 2) p.pop(); return 'M' + p[0].join(' ') + 'l' + p.slice(1).map(([x, y], i) => n(x - p[i][0], !i) + n(y - p[i][1])).join('') + 'z'; }).join('');
  return [path, ...around, Number(k.toPrecision(5)), Math.round((all.x0 + all.x1) / 2), Math.round((all.y0 + all.y1) / 2)];
}
const size = (p) => { const [, lat] = middle(p[0]); return Math.abs(area(p[0])) * Math.cos(lat * RAD); };

const read = (file, layer) => { const t = JSON.parse(readFileSync(file, 'utf8')); return feature(t, t.objects[layer]).features.map((f) => [f.properties.name, f.geometry]); }, out = {};
for (const [name, geometry] of read(join(root, 'node_modules/world-atlas/countries-10m.json'), 'countries')) if (!SKIP.test(name)) out[(NAME[name] ?? name).toLowerCase()] = outline(name, geometry);
// Georgia is a country first.
if (process.argv[2]) for (const [name, geometry] of read(process.argv[2], 'states')) out[(name.toLowerCase() in out ? name + ', USA' : name).toLowerCase()] ??= outline(name, geometry);
for (const to of Object.values(ALSO)) if (!out[to]) throw new Error('No outline for ' + to);
writeFileSync(join(root, 'src/web/public/land.json'), JSON.stringify({ also: ALSO, land: Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1))) }));
const all = Object.values(out).map(([d]) => d.length).sort((a, b) => a - b); console.log(`${all.length} outlines, ${all[all.length >> 1]} characters each, at most ${all.at(-1)}`);

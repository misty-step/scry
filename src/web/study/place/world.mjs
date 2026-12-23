// Makes world.bin, the outlines the map is drawn from: every country of Natural Earth's 1:50 million map (public domain), as packaged by
// world-atlas, in a square Mercator projection of 65,536 steps a side. One step is about 600 metres at the equator.
//   node src/web/study/place/world.mjs
// Layout, all numbers as varints: how many lines; for each its point count and its points as steps from the one before (the first from 0, 0);
// how many countries; for each its name, how many rings, and for each ring its lines (a line used backwards is written as -1 - n).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';

const SIDE = 65535, SLACK = 2.6;      // how far, in steps, a point may be from the line before it is worth keeping
const atlas = JSON.parse(readFileSync(createRequire(import.meta.url).resolve('world-atlas/countries-50m.json'), 'utf8')), { scale: [kx, ky], translate: [tx, ty] } = atlas.transform;
const place = (lon, lat) => { const f = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180; return [Math.round(Math.min(1, Math.max(0, lon / 360 + 0.5)) * SIDE), Math.round(Math.min(1, Math.max(0, 0.5 - Math.log(Math.tan(Math.PI / 4 + f / 2)) / (2 * Math.PI))) * SIDE)]; };

/** Leave out points that make no difference (Ramer, Douglas, Peucker). */
function thin(p) {
  const keep = new Uint8Array(p.length), stack = [[0, p.length - 1]]; keep[0] = keep[p.length - 1] = 1;
  // A closed ring would shrink to nothing, so hold on to the point farthest from where it begins.
  if (p.length > 3 && p[0][0] === p.at(-1)[0] && p[0][1] === p.at(-1)[1]) { let far = 0, d = -1; p.forEach(([x, y], i) => { const e = Math.hypot(x - p[0][0], y - p[0][1]); if (e > d) { d = e; far = i; } }); keep[far] = 1; stack.splice(0, 1, [0, far], [far, p.length - 1]); }
  while (stack.length) {
    const [a, b] = stack.pop(), [x0, y0] = p[a], [x1, y1] = p[b], long = Math.hypot(x1 - x0, y1 - y0); let far = 0, d = SLACK;
    for (let i = a + 1; i < b; i++) { const [x, y] = p[i], t = long ? Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / long ** 2)) : 0, e = Math.hypot(x - x0 - t * (x1 - x0), y - y0 - t * (y1 - y0)); if (e > d) { d = e; far = i; } }
    if (far) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

/** A line that runs over 180° is cut there. Each end goes down its own edge of the map to the bottom, so that counting crossings along any row still tells land from sea. */
function flat(points) {
  const pieces = [[]]; let was = null;
  for (const [lon, lat] of points) {
    if (was && Math.abs(lon - was[0]) > 180) {
      const west = was[0] < 0, far = lon + (west ? -360 : 360), edge = west ? -180 : 180, at = was[1] + ((lat - was[1]) * (edge - was[0])) / (far - was[0] || 1);
      pieces.at(-1).push(place(edge, at)); pieces.push([place(edge, -90), place(-edge, -90)], [place(-edge, at)]);
    }
    pieces.at(-1).push(place(lon, lat)); was = [lon, lat];
  }
  const same = (p, q) => p[0] === q[0] && p[1] === q[1];
  return pieces.flatMap((p) => { const real = p.filter((q, i) => !i || i === p.length - 1 || !same(q, p[i - 1])); return real.length > 2 ? thin(real) : real; });
}
const lines = atlas.arcs.map((arc) => { let x = 0, y = 0; return flat(arc.map(([dx, dy]) => [(x += dx) * kx + tx, (y += dy) * ky + ty])); });
const out = [], num = (n) => { while (n > 127) { out.push((n & 127) | 128); n = Math.floor(n / 128); } out.push(n); }, both = (n) => num(n < 0 ? -2 * n - 1 : 2 * n), text = (t) => { const b = Buffer.from(t); num(b.length); out.push(...b); };
num(lines.length); for (const l of lines) { num(l.length); let x = 0, y = 0; for (const [u, v] of l) { both(u - x); both(v - y); x = u; y = v; } }
const countries = atlas.objects.countries.geometries.filter((g) => g.arcs?.length);
num(countries.length); for (const c of countries) { const rings = c.type === 'Polygon' ? c.arcs : c.arcs.flat(); text(c.properties.name); num(rings.length); for (const r of rings) { num(r.length); r.forEach(both); } }
const file = new URL('world.bin', import.meta.url), bytes = Buffer.from(out); writeFileSync(file, bytes);
console.log(`${countries.length} countries, ${lines.length} lines, ${lines.reduce((n, l) => n + l.length, 0)} points (of ${atlas.arcs.reduce((n, l) => n + l.length, 0)}), ${bytes.length} bytes, ${gzipSync(bytes).length} compressed`);

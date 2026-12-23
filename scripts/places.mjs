// So that an error in what is served names a file and a line of Scry's source: a small table made from the source maps, put inside the Worker (src/server/places.ts).
// The maps themselves go to dist/maps. They are never served and never part of what is uploaded.
import { decode } from '@jridgewell/sourcemap-codec';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { root } from './host.mjs';

const TOP = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s*\*?|const|let|class)\s+([\w$]+)/, b36 = (n) => (n ? n.toString(36) : '');

export function table() {
  const files = [], tops = {}, chunks = {}, seen = new Map();
  /** Ours by its path, with where its functions begin. Anyone else's by the name of the package. */
  const number = (path, text) => {
    const at = path.startsWith(root + 'src/') ? path.slice(root.length) : 'node_modules/' + (/node_modules\/(?!.*node_modules\/)((?:@[^/]+\/)?[^/]+)/.exec(path)?.[1] ?? 'other'), ours = at.startsWith('src/');
    if (!seen.has(at)) { seen.set(at, files.push(at) - 1); if (ours) tops[files.length - 1] = text.split('\n').flatMap((l, n) => { const m = TOP.exec(l); return m ? [[n + 1, m[1]]] : []; }); }
    return { n: seen.get(at), ours };
  };
  return {
    /** `folder`: where the map says its sources are counted from. */
    add(chunk, map, folder) {
      const from = map.sources.map((s, i) => number(resolve(folder, map.sourceRoot ?? '', s ?? ''), map.sourcesContent?.[i] ?? '')), out = []; let line = 0, col = 0, file = 0, source = 0, last = '';
      decode(map.mappings).forEach((places, l) => { for (const [c, s, sl] of places) {
        if (s === undefined) continue; const { n, ours } = from[s], src = ours ? sl + 1 : 0, key = `${n}:${src}`; if (key === last) continue; last = key;
        if (l + 1 !== line) { out.push([l + 1 - line, c + 1, n - file, src - source]); } else out.push([0, c + 1 - col, n - file, src - source]);
        line = l + 1; col = c + 1; file = n; source = src;
      } });
      chunks[chunk] = out.map((p) => p.map(b36).join('.').replace(/\.+$/, '')).join(',');
    },
    text: () => JSON.stringify({ files, tops, chunks }),
  };
}

const INLINE = /\n\/\/# sourceMappingURL=data:application\/json;base64,([\w+/=]+)\s*$/;
/** The built server without its map and with the table in it. `dist` holds the built app in web/, whose maps are moved out of the way of being served. */
export function place(server, dist) {
  const t = table(), maps = join(dist, 'maps'), web = join(dist, 'web'), inline = INLINE.exec(server); if (!inline) throw new Error('The server was built without a source map.');
  rmSync(maps, { recursive: true, force: true }); mkdirSync(maps, { recursive: true });
  for (const f of readdirSync(web, { recursive: true }).filter((f) => f.endsWith('.map'))) { const at = join(web, f), map = JSON.parse(readFileSync(at, 'utf8')); t.add(basename(f, '.map'), map, dirname(at)); renameSync(at, join(maps, basename(f))); }
  const map = Buffer.from(inline[1], 'base64').toString(); writeFileSync(join(maps, 'server.js.map'), map); t.add('server', JSON.parse(map), root);
  const [before, after, ...more] = server.slice(0, inline.index + 1).split('"__PLACES__"'); if (after === undefined || more.length) throw new Error('There is no one place for the table in the built server.');
  // One line for one line, or every place after it would be wrong.
  return before + JSON.stringify(t.text()) + after;
}

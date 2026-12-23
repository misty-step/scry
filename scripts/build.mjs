// npm run build: server.js and web/ in dist, or in SCRY_DIST. Source maps go to maps/ beside them and are for us alone.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';
import { bundleServer } from './bundle.mjs';
import { dist, root } from './host.mjs';
import { place } from './places.mjs';

const [code] = await Promise.all([bundleServer(), build({ configFile: root + 'vite.config.ts', logLevel: 'warn', build: { sourcemap: 'hidden' } })]);
mkdirSync(dist(), { recursive: true }); writeFileSync(join(dist(), 'server.js'), place(code, dist()));
console.log('built ' + dist());

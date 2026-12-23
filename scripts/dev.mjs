// npm run dev — the app with live reload on PORT, the server beside it on PORT+1.
import './key.mjs';
import { createServer } from 'vite';
import { watchServer } from './bundle.mjs';
import { host, root } from './host.mjs';

const port = Number(process.env.PORT ?? 4748), mounts = process.env.SCRY_MOUNTS ?? `http://localhost:${port}/,http://127.0.0.1:${port}/`;
let running, first;
const ready = new Promise((r) => { first = r; });
await watchServer(async (code) => { try { if (running) { await running.reload(code); console.log('server reloaded'); } else { running = await host({ port: port + 1, script: code, mounts }); first(); } } catch (e) { console.error(e.message); } });
await ready;
const proxy = Object.fromEntries(['/api', '/mcp', '/webhooks', '/media', '/speech', '/share', '/billing', '/privacy', '/terms', '/LICENSE', '/robots.txt', '/sitemap.xml', '/healthz', '/llms.txt', '/openapi.json', '/skill.md', '/agents.md', '/.well-known'].map((p) => [p, { target: `http://127.0.0.1:${port + 1}`, changeOrigin: false }]));
const vite = await createServer({ configFile: root + 'vite.config.ts', server: { port, strictPort: true, host: '127.0.0.1', proxy } });
await vite.listen(); console.log(`Scry is at http://localhost:${port}/`);

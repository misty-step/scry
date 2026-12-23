// npm start — the built app on this machine. Data lives in ~/.local/share/scry-next unless SCRY_STATE says otherwise.
import './key.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dist, host, stateDir } from './host.mjs';

if (!existsSync(join(dist(), 'server.js'))) await import('./build.mjs');
const port = Number(process.env.PORT ?? 4747), mounts = process.env.SCRY_MOUNTS ?? `http://localhost:${port}/`;
const running = await host({ port, script: readFileSync(join(dist(), 'server.js'), 'utf8'), assets: join(dist(), 'web'), mounts }).catch((e) => {
  if (e.code !== 'ERR_ADDRESS_IN_USE') throw e;
  console.error(`Port ${port} is taken, perhaps by a Scry that is already running. For another one: PORT=${port + 1} npm start`); process.exit(1);
});
console.log(`Scry is at ${mounts.split(',').join(' and ')}\nData: ${stateDir()}${process.env.OPENROUTER_API_KEY ? '' : '\nNo OPENROUTER_API_KEY: studying works, making new material does not.'}`);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { await running.stop(); process.exit(0); });

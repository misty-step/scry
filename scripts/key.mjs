// Starts this same command again with the model key from pass, if it is not already here. Nothing is written down.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { root } from './host.mjs';

/** Which entry holds the key: one line, OPENROUTER_API_KEY=<name of the entry>. Kept out of the repository, for one checkout or for all of them. */
const file = [root + '.env.pass', join(homedir(), '.config/scry/env.pass')].find(existsSync);

if (!process.env.OPENROUTER_API_KEY && !process.env.SCRY_KEYED && file && spawnSync('sh', ['-c', 'command -v pass-env'], { stdio: 'ignore' }).status === 0) {
  const r = spawnSync('pass-env', ['run', '-f', file, '--', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, SCRY_KEYED: '1' } });
  if (r.error || r.status === 127) console.error('No model key: studying works, making new material does not.'); else process.exit(r.status ?? 0);
}

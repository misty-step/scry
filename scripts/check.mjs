// npm run check: everything that must hold before work is done. Types, tests and the build run side by side.
import { spawn } from 'node:child_process';
import { root } from './host.mjs';

const run = (name, command, ...args) => new Promise((done) => {
  const at = Date.now(), p = spawn(command, args, { cwd: root, env: { ...process.env, FORCE_COLOR: '0' } }); let out = '';
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  p.on('close', (code) => { console.log(`${code ? 'FAIL' : 'ok  '} ${name} ${((Date.now() - at) / 1000).toFixed(1)}s`); if (code) console.log(out.trim().split('\n').slice(-60).join('\n')); done(!code); });
});
const good = await Promise.all([run('types', 'npx', 'tsc', '--noEmit'), run('tests', 'npx', 'vitest', 'run'), run('build', 'node', 'scripts/build.mjs')]);
process.exit(good.every(Boolean) ? 0 : 1);

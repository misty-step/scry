// A copy of Scry that is yours alone: built from the source as it is this moment, with its own data and port. Nobody else's edits can disturb it.
//   node test/mine.mjs <name>            build and (re)start it with stand-in models, which cost nothing. Prints the address.
//   node test/mine.mjs <name> --real     the same with real models. --allow 0.5 is the most it may spend, in dollars, for a new account.
//   node test/mine.mjs <name> --fresh    throw its data away first
//   node test/mine.mjs <name> --stop
// It starts with learner@example.test signed up and one of everything in the library (test/everything.ts). Then look at it:
//   SCRY_URL=<address> node test/eyes.mjs /library --phone --out ~/.cache/tmp/x.png
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';

const a = process.argv.slice(2), name = a[0], has = (f) => a.includes(f), val = (f, d) => (has(f) ? a[a.indexOf(f) + 1] : d);
if (!/^[a-z0-9-]+$/.test(name ?? '')) { console.error('node test/mine.mjs <name> [--real] [--allow dollars] [--fresh] [--stop]'); process.exit(2); }
const home = join(homedir(), '.cache/tmp/scry-mine', name), file = (n) => join(home, n), EMAIL = 'learner@example.test';
mkdirSync(home, { recursive: true });

if (has('--serve')) await serve(); else {
  stop();
  if (has('--stop')) process.exit(0);
  if (has('--fresh') && existsSync(file('state'))) { mkdirSync(file('old'), { recursive: true }); renameSync(file('state'), join(file('old'), String(Date.now()))); }
  const port = await portOf(), env = { ...process.env, SCRY_DIST: file('dist'), SCRY_STATE: file('state'), PORT: String(port), ...(has('--allow') ? { ALLOWANCE_MICROS: String(Math.round(Number(val('--allow')) * 1e6)) } : {}) };
  const built = spawnSync(process.execPath, ['scripts/build.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  if (built.status) { console.error(built.stderr || built.stdout, '\nThe build failed. If the file is not yours, someone is in the middle of an edit: try again in a few seconds.'); process.exit(1); }
  const log = openSync(file('log'), 'w'), child = spawn(process.execPath, ['test/mine.mjs', name, '--serve', ...(has('--real') ? ['--real'] : [])], { env, detached: true, stdio: ['ignore', log, log] });
  writeFileSync(file('pid'), String(child.pid)); child.unref();
  for (let i = 0; i < 120; i++) { await new Promise((r) => setTimeout(r, 250)); if (/READY/.test(readFileSync(file('log'), 'utf8'))) { console.log(`http://localhost:${port}/`); process.exit(0); } }
  console.error(readFileSync(file('log'), 'utf8').slice(-3000)); process.exit(1);
}

/** Stop exactly the process this name started, and nothing else. */
function stop() { if (!existsSync(file('pid'))) return; const pid = Number(readFileSync(file('pid'), 'utf8')); const args = spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).stdout; if (args.includes('test/mine.mjs')) { try { process.kill(-pid, 'SIGTERM'); } catch { /* gone */ } spawnSync('sleep', ['0.6']); } rmSync(file('pid')); }
async function portOf() {
  if (existsSync(file('port'))) return Number(readFileSync(file('port'), 'utf8'));
  for (let port = 4800 + ([...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 150); ; port++) if (await new Promise((r) => { const s = createServer().once('error', () => r(false)).once('listening', () => s.close(() => r(true))).listen(port, '127.0.0.1'); })) { writeFileSync(file('port'), String(port)); return port; }
}

async function serve() {
  if (has('--real')) await import('../scripts/key.mjs');
  const { host, dist } = await import('../scripts/host.mjs'), { models } = await import('./models.ts'), { everything } = await import('./everything.ts');
  const port = Number(process.env.PORT), url = `http://localhost:${port}/`, stand = has('--real') ? null : await models();
  const h = await host({ port, script: readFileSync(join(dist(), 'server.js'), 'utf8'), assets: join(dist(), 'web'), mounts: url, env: stand ? { MODEL_API: stand.url, OPENROUTER_API_KEY: 'test' } : {} });
  const db = await h.db(), post = (path, body, cookie = '') => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: url.slice(0, -1), cookie }, body: JSON.stringify(body) });
  if (!(await db.prepare('SELECT id FROM users WHERE email=?').bind(EMAIL).first())) {
    await post('api/auth/email-otp/send-verification-otp', { email: EMAIL, type: 'sign-in' });
    const { code } = await (await fetch(url + 'api/local/code?email=' + encodeURIComponent(EMAIL))).json(), r = await post('api/auth/sign-in/email-otp', { email: EMAIL, otp: code });
    await post('api/v2/me', {}, r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '));
    await everything(db, await db.prepare('SELECT id FROM users WHERE email=?').bind(EMAIL).first('id'), Date.now());
  }
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { await h.stop(); await stand?.stop(); process.exit(0); });
  console.log('READY ' + url);
}

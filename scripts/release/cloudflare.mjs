// Talks to Cloudflare through its own tool, for one of the two places Scry runs. Whoever calls needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID set, or to be signed in with `wrangler login`.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { root } from '../host.mjs';

/** Pinned, so that what was tried is what is run. SCRY_WRANGLER names a copy that is here already. */
const WRANGLER = process.env.SCRY_WRANGLER ? [process.env.SCRY_WRANGLER] : ['npx', '--yes', 'wrangler@4.177.0'];
export const PLACES = ['preview', 'production'];
/** Backups and notes about what was deployed: outside the repository, readable by nobody else. */
export const kept = (...path) => { const dir = process.env.SCRY_RELEASES ?? join(homedir(), '.local/share/scry-release'); mkdirSync(dir, { recursive: true, mode: 0o700 }); return join(dir, ...path); };
export class Stop extends Error {}
export const stop = (say) => { throw new Stop(say); };
/** Runs a script's work, and says plainly why it stopped. */
export async function main(work) { try { await work(); } catch (e) { if (!(e instanceof Stop)) throw e; console.error('\nStopped. ' + e.message); process.exitCode = 1; } }

/**
 * One place, ready to be asked things. `local` is a folder: then its database is the one wrangler keeps there, nothing leaves this machine, and there is
 * no worker to deploy. That is how a takeover is practised.
 */
export function place(name, { local } = {}) {
  if (!PLACES.includes(name)) stop(`Say which: ${PLACES.join(' or ')}.`);
  const config = JSON.parse(readFileSync(join(root, `wrangler.${name}.jsonc`), 'utf8').replace(/^\s*\/\/.*$/gm, '')), db = config.d1_databases[0]; let file = '';
  const raw = (args, { input } = {}) => {
    // What Node hands a child is a socket, which cannot be opened again as /dev/stdin. Through `cat` it is a pipe, which can, so secrets never touch a disk.
    const [run, ...rest] = [...(input === undefined ? [] : ['sh', '-c', 'cat | "$@"', 'sh']), ...WRANGLER, ...args], r = spawnSync(run, rest, { cwd: root, input, encoding: 'utf8', maxBuffer: 1 << 30, timeout: 600_000, env: { ...process.env, CI: '1', WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1', FORCE_COLOR: '0' } });
    if (r.error) stop(`${WRANGLER.join(' ')} would not start: ${r.error.message}`);
    return { ok: r.status === 0, out: r.stdout, err: r.stderr };
  };
  /** What a command says when asked for JSON. It may talk before that. */
  const json = (args) => { const r = raw(args); if (!r.ok) stop(`wrangler ${args.slice(0, 3).join(' ')} failed:\n${(r.err + r.out).trim().slice(-1500)}`); const at = r.out.search(/^\s*[[{]/m); return JSON.parse(at < 0 ? 'null' : r.out.slice(at)); };
  /** The file wrangler is given: ours, with every path spelled out and the database's id filled in. */
  const written = () => {
    if (file) return file;
    if (local) db.database_id ??= name; else db.database_id ??= json(['d1', 'list', '--json']).find((d) => d.name === db.database_name)?.uuid ?? stop(`There is no database called ${db.database_name} yet. Run: node scripts/release/setup.mjs ${name}`);
    mkdirSync(join(root, 'dist/release'), { recursive: true });
    file = join(root, `dist/release/wrangler.${name}.json`);
    if (local) { mkdirSync(resolve(local), { recursive: true }); file = join(resolve(local), 'wrangler.json'); }        // its database is kept beside the file it is given
    writeFileSync(file, JSON.stringify({ ...config, main: join(root, config.main), assets: { ...config.assets, directory: join(root, config.assets.directory) } }, null, 1)); return file;
  };
  const wrangler = (args, o) => { const r = raw([...args, '-c', written()], o); if (!r.ok) stop(`wrangler ${args.slice(0, 3).join(' ')} failed:\n${(r.err + r.out).trim().slice(-2500)}`); return r.out; };
  const where = () => [local ? '--local' : '--remote'];
  return {
    name, config, local, json, raw, wrangler, config_file: written, home: config.vars.MOUNTS.split(',')[0], worker: config.name,
    /** Rows. Only for reading, or for one small statement. */
    ask(sql) { const out = wrangler(['d1', 'execute', db.database_name, ...where(), '--json', '--yes', '--command', sql]), at = out.search(/^\s*\[/m); return JSON.parse(out.slice(at)).at(-1).results; },
    /** All of a file or none of it. */
    apply(path) { return wrangler(['d1', 'execute', db.database_name, ...where(), '--yes', '--file', path]); },
    /** The whole database as SQL. While it is being read, D1 answers nobody else: about a second for a small one. */
    export(path) { rmSync(path, { force: true }); wrangler(['d1', 'export', db.database_name, ...where(), '--output', path, '--skip-confirmation']); },
    /** A moment that D1 can go back to, for thirty days. */
    bookmark() { return local ? 'none: this is practice' : JSON.parse(wrangler(['d1', 'time-travel', 'info', db.database_name, '--json']).replace(/^[^{]*/s, '')).bookmark; },
    /** The version people are getting now. */
    serving() { if (local) return null; const now = json(['deployments', 'status', '--name', config.name, '--json']), [v] = (now?.versions ?? []).toSorted((a, b) => b.percentage - a.percentage); return v?.version_id ?? null; },
    /** Names only. Null when there is no such worker yet. */
    secrets() { const r = raw(['secret', 'list', '--name', config.name, '--format', 'json']); if (!r.ok && !/10007|does not exist|not found/i.test(r.err + r.out)) stop(`The secrets of ${config.name} could not be listed:\n${(r.err + r.out).trim().slice(-800)}`); return r.ok ? JSON.parse(r.out.slice(r.out.indexOf('['))).map((s) => s.name) : null; },
  };
}
export const read = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
export const write = (path, what) => writeFileSync(path, JSON.stringify(what, null, 1), { mode: 0o600 });
/**
 * The deploys there have been, each with what people had `before` and `after` it. The last one may have been cut off before it could say what came after: if
 * people still have what they had, it never went through and is no step to go back over. Otherwise what they have now is what it made.
 */
export const closed = (deploys, now) => { const last = deploys.at(-1); return !last || last.after ? deploys : [...deploys.slice(0, -1), ...(last.before === now ? [] : [{ ...last, after: now }])]; };
export const option = (args, name) => { const at = args.indexOf(name); return at < 0 ? undefined : args.splice(at, 2)[1]; };
export const flag = (args, name) => { const at = args.indexOf(name); if (at >= 0) args.splice(at, 1); return at >= 0; };

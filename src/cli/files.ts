/** What the command remembers between two runs, each thing in its usual place. Nobody else on this computer can read any of it. */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Io } from './terminal.ts';

type Env = Io['env'];
const place = (env: Env, name: string, otherwise: string) => join(env[name] || join(env.HOME || homedir(), otherwise), 'scry');
export const configDir = (env: Env) => place(env, 'XDG_CONFIG_HOME', '.config'), stateDir = (env: Env) => place(env, 'XDG_STATE_HOME', '.local/state'), cacheDir = (env: Env) => place(env, 'XDG_CACHE_HOME', '.cache');

export function readJson<T>(dir: string, name: string): T | null { try { return JSON.parse(readFileSync(join(dir, name), 'utf8')) as T; } catch { return null; } }
/** All of it or nothing: another run may be reading. */
export function writeJson(dir: string, name: string, value: unknown) {
  mkdirSync(dir, { recursive: true, mode: 0o700 }); const file = join(dir, name), half = `${file}.${process.pid}`;
  writeFileSync(half, JSON.stringify(value, null, name === 'config.json' ? 2 : 0) + '\n', { mode: 0o600 }); chmodSync(half, 0o600); renameSync(half, file);
}

/** Which Scry, and the token for each one this computer has been let in to. A token is only ever sent to the address that gave it. */
export interface Config { url?: string; accounts?: Record<string, { token: string; email?: string; /** Given to this computer, so it is given back when it signs out. One that was pasted in may be in use elsewhere. */ own?: boolean }> }
export const config = (env: Env) => readJson<Config>(configDir(env), 'config.json') ?? {};
export const keepConfig = (env: Env, c: Config) => writeJson(configDir(env), 'config.json', c);

/** Where someone was. Losing it costs nothing. */
export interface State { /** The question they were on when they left, and what they had typed. */ open?: { question: string; draft: string; at: number }; /** The last changes made from here, newest last. */ did?: number[]; /** The conversation `ask` was in. */ thread?: { id: string; at: number } }
export const state = (env: Env, url: string): State => readJson<Record<string, State>>(stateDir(env), 'state.json')?.[url] ?? {};
export function keepState(env: Env, url: string, change: Partial<State>) { try { const all = readJson<Record<string, State>>(stateDir(env), 'state.json') ?? {}; writeJson(stateDir(env), 'state.json', { ...all, [url]: { ...all[url], ...change } }); } catch { /* a home that cannot be written to */ } }

/** `scry`: one word for what to do, then what it needs. Everything a Scry can do can be done from here by the same name; a few things have more to them, and those are listed first. */
import { connect, type Api } from './api.ts';
import { cacheDir, keepState, readJson, state } from './files.ts';
import type { Own } from './help.ts';
import { Names } from './names.ts';
import { Terminal, type Io } from './terminal.ts';
import { EXIT, Trouble } from './trouble.ts';

export interface Run { t: Terminal; api: Api; names: Names; /** What --url said */ url: string | undefined; /** Print what Scry answered */ json: boolean; /** Ask nothing */ yes: boolean }
interface Command extends Own { run(run: Run, args: string[]): Promise<number> }

export const commands: Record<string, Command> = {
  study: {
    summary: 'A session: what is due today, then something new', usage: ['scry study', 'scry study <topic>', 'scry study --more'], run: async (r, a) => (await import('./commands/study.ts')).study(r, a),
    more: 'Type your answer and press Enter. ? on an empty line gives a hint, Enter on an empty line says that you don’t know. Afterwards r says that you were right, a asks about it, l opens the lesson and q stops. Leave whenever you like: the same question is there when you come back.\n\nWithout a terminal it reads one answer a line and prints plain text. An empty line says that you don’t know.',
  },
  add: {
    summary: 'Say what you want to know. Scry makes the lessons, questions and pictures.', usage: ['scry add “how storms work”', 'scry add paper.pdf', 'cat notes.md | scry add', 'scry add “the electrical side” --topic storms'], run: async (r, a) => (await import('./commands/add.ts')).add(r, a),
    more: 'A word, a question, a subject, a link, a file, or any of them together. It shows the ideas as they are written; leave whenever you like, it goes on by itself.\n\n--topic <name>  add to something you have\n--start         learn this before anything already waiting\n--no-wait       do not stay to watch',
  },
  ask: { summary: 'Ask about anything, or say what should change', usage: ['scry ask “why is thunder late?”', 'scry ask -c “and in winter?”', 'scry ask'], run: async (r, a) => (await import('./commands/ask.ts')).ask(r, a), more: 'It knows what you are learning, and can change it for you. -c goes on from the last thing you asked. Without a question it is a conversation, until you leave a line empty.' },
  pull: { summary: 'Everything you want to know as one Markdown file, to read and edit', usage: ['scry pull [file]', 'scry pull --topic storms storms.md', 'scry pull -'], run: async (r, a) => (await import('./commands/document.ts')).pull(r, a), more: 'Writes scry.md, or the file you name; - prints it. A file with edits that are not applied yet is left alone unless you add --force.' },
  plan: { summary: 'What would change if the file became true. Changes nothing.', usage: ['scry plan [file]'], run: async (r, a) => (await import('./commands/document.ts')).plan(r, a), more: 'Reads scry.md, or the file you name; - reads what is piped in.' },
  apply: { summary: 'Make the file true. One undo takes it all back.', usage: ['scry apply [file]'], run: async (r, a) => (await import('./commands/document.ts')).apply(r, a), more: 'Shows the plan and asks first; --yes does not ask. A line without an ID is new, and “- [ ] something” is a wish that Scry will write. What is missing from a whole file is put away, never deleted; if that is more than half of everything, add --sure. The file is then written again with an ID on every line.' },
  edit: { summary: 'Open it in your editor, then apply what you changed', usage: ['scry edit [topic]', 'scry edit <idea or topic> --title “…” --claim “…”'], run: async (r, a) => (await import('./commands/document.ts')).edit(r, a), flags: true, more: 'With flags it changes just those words of an idea, a question, a lesson or a topic. What you remember is kept.' },
  undo: { summary: 'Take back the last change made from here, or one by its number', usage: ['scry undo [event]'], run: async (r, a) => (await import('./commands/undo.ts')).undo(r, a) },
  login: { summary: 'Let this computer in', usage: ['scry login', 'scry login --url https://scry.example.com', 'scry login --with-token < token.txt'], run: async (r, a) => (await import('./commands/login.ts')).login(r, a), more: 'Shows a short code and opens your browser, where you say yes. SCRY_TOKEN works as well, and SCRY_URL says which Scry.' },
  logout: { summary: 'Forget the token on this computer', usage: ['scry logout'], run: async (r) => (await import('./commands/login.ts')).logout(r) },
  mcp: { summary: 'Speak MCP over standard input and output, for agents that start a command', usage: ['scry mcp', 'claude mcp add scry -- scry mcp'], run: async (r) => (await import('./commands/mcp.ts')).mcp(r), more: 'An agent that can reach an address needs none of this: claude mcp add --transport http scry <address>/mcp' },
};
/** What people type when they mean another word. */
export const MEANT: Record<string, string> = { quiz: 'study', learn: 'study', review: 'study', ls: 'library', list: 'library', signin: 'login', signout: 'logout', whoami: 'me', find: 'search', open: 'idea', show: 'idea' };

export async function main(argv: string[], io: Io = { env: process.env, in: process.stdin, out: process.stdout, err: process.stderr }): Promise<number> {
  const t = new Terminal(io); let api: Api | undefined, json = false;
  // `scry library | head` stops reading early, and that is fine.
  io.out.on?.('error', (e: NodeJS.ErrnoException) => { if (e.code !== 'EPIPE') throw e; process.exit(EXIT.fine); });
  try {
    const args: string[] = []; let url: string | undefined, yes = false, help = false, whole = false, version = false;
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i]!; if (a === '--') { args.push(...argv.slice(i)); break; }
      if (a === '--json') json = true; else if (a === '--url') url = argv[++i] ?? ''; else if (a.startsWith('--url=')) url = a.slice(6); else if (a === '--yes' || a === '-y') yes = true; else if (a === '--help' || a === '-h') help = true; else if (a === '--version' || a === '-V') version = true; else if (a === '--all' && (help || !args.length || args[0] === 'help')) whole = help = true; else args.push(a);
    }
    if (version) { t.line((await import('../shared/agents.ts')).VERSION); return EXIT.fine; }
    api = connect(io, url); const run: Run = { t, api, names: new Names(api), url, json, yes }; let [name = '', ...rest] = args;
    if (name === 'operations') { name = ''; whole = help = true; } if (name === 'help') { help = true; [name = '', ...rest] = rest; } name = MEANT[name] ?? name;
    if (help) return await explain(run, name, whole); if (!name) return await (await import('./commands/home.ts')).home(run);
    const own = commands[name]; return own ? await own.run(run, rest) : await (await import('./commands/operation.ts')).operation(run, name, rest);
  } catch (e) {
    const { Stopped } = await import('./keys.ts'); if (e instanceof Stopped) return EXIT.stopped;
    if (!(e instanceof Trouble)) { t.note(`This command broke: ${(e as Error)?.message ?? e}`); if (io.env.SCRY_DEBUG) t.note((e as Error)?.stack ?? ''); return EXIT.broken; }
    // For a program the same as Scry itself would say it; for a person the message, then what to do.
    if (json) t.line(JSON.stringify({ error: { code: e.code || Object.entries(EXIT).find(([, n]) => n === e.exit)?.[0] || 'broken', message: e.message, fix: e.fix } })); else t.note(e.fix ? `${e.message}\n${here(io, api, e.fix)}` : e.message); return e.exit;
  }
}
async function explain(run: Run, name: string, whole: boolean): Promise<number> {
  const { helpFor, overview } = await import('./help.ts'), { operations } = await import('./ops.ts'), own = commands[name];
  if (!name) { const ops = await operations(run.t.io, run.api).catch(() => []); overview(run.t, ops, commands, whole); return EXIT.fine; }
  const op = own ? (await operations(run.t.io, run.api).catch(() => [])).find((o) => o.name === name) : await (await import('./commands/operation.ts')).opCalled(run, name); helpFor(run.t, op, own ? name : op!.name, own); return EXIT.fine;
}
/** Scry says `topic`; here that is `scry topic`. */
function here(io: Io, api: Api | undefined, fix: string): string {
  const all = api && readJson<{ ops: { name: string }[] }>(cacheDir(io.env), `operations-${new URL(api.url).host.replace(/[^\w.-]/g, '_')}.json`)?.ops; return all ? fix.replace(/`([a-z_]+)`/g, (whole, name) => (all.some((o) => o.name === name) ? `\`scry ${name}\`` : whole)) : fix;
}
/** The last few changes made from here, so that `scry undo` needs no number. */
export function remember({ t, api }: Run, answer: unknown) { const event = (answer as { did?: { event?: number } } | null)?.did?.event; if (event) keepState(t.io.env, api.url, { did: [...(state(t.io.env, api.url).did ?? []).slice(-19), event] }); }

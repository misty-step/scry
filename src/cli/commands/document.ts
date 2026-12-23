/** Everything someone wants to know as one Markdown file: `pull` writes it, `plan` says what an edited one would change, `apply` makes it so. */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cacheDir } from '../files.ts';
import { agreed, allOf, piped } from '../input.ts';
import { remember, type Run } from '../main.ts';
import * as show from '../show.ts';
import { EXIT, Trouble } from '../trouble.ts';

type Plan = Parameters<typeof show.plan>[1]; type Applied = Plan & { did: { event: number; say: string }; doubts: { idea: string; say: string }[] };
const FILE = 'scry.md', flag = (args: string[], name: string) => args.includes(name), words = (args: string[]) => args.filter((a, i) => !/^--/.test(a) && args[i - 1] !== '--topic');
/** What a file is of: everything, or the one topic it was pulled for. A file with no mark of its own was written by hand. */
const about = (text: string): { all: true } | { topic: string } | null => { const mark = /^<!-- (Everything|“)[^\n]*\(d_[0-9a-z]+\)/m.exec(text); return !mark ? null : mark[1] === 'Everything' ? { all: true } : { topic: /^# .*\^(t_[0-9a-z]+)\s*$/m.exec(text)?.[1] ?? '' }; };
/** All of it or nothing, so that a full disk does not cost anyone their file. */
const write = (file: string, text: string) => { const half = `${file}.${process.pid}~`; writeFileSync(half, text); renameSync(half, file); };
/** They want to read and edit it, so nothing is kept back: this is their own copy. */
const fresh = (run: Run, topic?: string) => run.api.call<{ markdown: string }>('declaration', { peek: true, ...(topic ? { topic } : {}) }).then((d) => d.markdown);
async function text(run: Run, file: string | undefined): Promise<string> {
  const { io } = run.t; if (file === '-') return (await allOf(io)).toString('utf8');
  if (!file && piped(io)) { const given = (await allOf(io, existsSync(FILE) ? 200 : 0)).toString('utf8'); if (given.trim()) return given; }
  try { return readFileSync(file ?? FILE, 'utf8'); } catch { throw new Trouble(EXIT.usage, `There is no ${file ?? FILE} here.`, 'Run `scry pull` to write it, or name the file.'); }
}

export async function pull(run: Run, args: string[]): Promise<number> {
  const { t, api, names, json } = run, at = args.indexOf('--topic'), name = at >= 0 ? args[at + 1] : args.find((a) => a.startsWith('--topic='))?.slice(8), topic = name ? await names.id(name, 'topic') : undefined, file = words(args)[0] ?? (t.io.out.isTTY ? FILE : '-'), markdown = await fresh(run, topic);
  if (json) { t.line(JSON.stringify({ markdown })); return EXIT.fine; } if (file === '-') { t.write(markdown); return EXIT.fine; }
  if (existsSync(file) && !flag(args, '--force')) {
    const had = readFileSync(file, 'utf8'); if (had.trim() && had !== markdown) { const p = about(had) ? await api.call<Plan>('plan', { markdown: had }) : null; if (!p) throw new Trouble(EXIT.refused, `${file} is something else, so it was left alone.`, 'Name another file, or add --force to write over it.'); if (p.changes.length || p.problems.length) throw new Trouble(EXIT.refused, `${file} has edits that are not applied yet: ${p.say}`, '`scry plan` shows them and `scry apply` applies them. `scry pull --force` throws them away.'); }
  }
  write(file, markdown); const n = markdown.match(/^# /gm)?.length ?? 0, ideas = markdown.match(/^- /gm)?.length ?? 0; t.line(`${file}: ${n} topic${n === 1 ? '' : 's'}, ${ideas} idea${ideas === 1 ? '' : 's'}`); t.line(t.dim('Edit it, then scry plan and scry apply')); return EXIT.fine;
}

export async function plan(run: Run, args: string[]): Promise<number> {
  const p = await run.api.call<Plan>('plan', { markdown: await text(run, words(args)[0]) }); if (run.json) run.t.line(JSON.stringify(p)); else show.plan(run.t, p); return p.problems.some((x) => x.stops) ? EXIT.usage : EXIT.fine;
}

export async function apply(run: Run, args: string[]): Promise<number> {
  const file = words(args)[0], from = await text(run, file), done = await make(run, from, flag(args, '--sure')); if (!done) return EXIT.fine; if (typeof done === 'number') return done;
  const where = file === '-' ? undefined : file ?? (existsSync(FILE) ? FILE : undefined); if (where && !run.json) await again(run, where, from); return EXIT.fine;
}
/** Shows the plan, asks, and applies it. Null when there was nothing to do, a number when it was not done. */
async function make(run: Run, markdown: string, sure: boolean): Promise<Applied | number | null> {
  const { t, api, json, yes } = run; if (!json) { const p = await api.call<Plan>('plan', { markdown }); show.plan(t, p); if (p.problems.some((x) => x.stops)) return EXIT.usage; if (!p.changes.length) return null; if (!yes && t.io.in.isTTY && t.io.out.isTTY) { t.line(); if (!(await agreed(t.io, 'Apply this?'))) { t.line('Nothing was changed.'); return EXIT.refused; } } }
  const a = await api.call<Applied>('apply', { markdown, ...(sure ? { sure } : {}) }); remember(run, a); if (json) { t.line(JSON.stringify(a)); return a; }
  t.line(); t.line(`Done. ${t.dim('scry undo takes it back')}`); if (a.doubts.length) { t.line(); for (const d of a.doubts) t.fit(`${d.idea}  ${d.say}`, t.measure - 2).forEach((l, i) => t.line((i ? '  ' : '! ') + l)); } return a;
}
/** The file again, with an ID on every line, so that the next edit starts from what is true. One written by hand becomes the topic it made. */
async function again(run: Run, file: string, from: string) {
  const of = about(from), titles = [...from.matchAll(/^# +(.+?)(?: \^(t_[0-9a-z]+))?\s*$/gm)]; let topic: string | undefined;
  if (!of) { if (titles.length !== 1) { run.t.line(run.t.dim(`${file} still has no IDs, so applying it twice would add the new lines twice. scry pull writes everything with them.`)); return; } topic = titles[0]![2] ?? (await run.names.id(titles[0]![1]!, 'topic').catch(() => undefined)); if (!topic) return; } else if ('topic' in of) topic = of.topic || undefined;
  write(file, await fresh(run, topic)); run.t.line(run.t.dim(`${file} has an ID on every line now.`));
}

export async function edit(run: Run, args: string[]): Promise<number> {
  const { t, names } = run, { operation } = await import('./operation.ts'); if (args.some((a) => a.startsWith('--'))) return operation(run, 'edit', args);
  if (!t.live) throw new Trouble(EXIT.usage, 'Say what to change.', 'scry edit <idea> --claim “…”, or scry pull, edit the file, and scry apply'); const topic = args.length ? await names.id(args.join(' '), 'topic') : undefined, editor = t.io.env.VISUAL || t.io.env.EDITOR || 'vi', home = cacheDir(t.io.env); mkdirSync(home, { recursive: true, mode: 0o700 }); const dir = mkdtempSync(join(home, 'edit-')), file = join(dir, FILE), before = await fresh(run, topic); write(file, before);
  // An editor may be a command with words of its own, like “code --wait”, so the shell reads it.
  const { status, error } = process.platform === 'win32' ? spawnSync(`${editor} "${file}"`, { stdio: 'inherit', shell: true }) : spawnSync('/bin/sh', ['-c', `${editor} "$1"`, 'scry', file], { stdio: 'inherit' }), after = existsSync(file) ? readFileSync(file, 'utf8') : before;
  if (after === before) rmSync(dir, { recursive: true }); if (error || status) throw new Trouble(EXIT.broken, `${editor} did not work, so nothing was changed.`, after === before ? 'Set EDITOR to the editor you use.' : `What you wrote is in ${file}. Go on with scry apply ${file}`); if (after === before) { t.line('Nothing to change.'); return EXIT.fine; }
  try { const done = await make(run, after, false); if (typeof done === 'number') throw new Trouble(done, 'Your edits are kept.'); } catch (e) { const e2 = e as Trouble; if (!(e2 instanceof Trouble)) throw e; throw new Trouble(e2.exit, e2.message, [e2.fix, `What you wrote is in ${file}. Go on with scry apply ${file}`].filter(Boolean).join('\n')); }
  rmSync(dir, { recursive: true }); return EXIT.fine;
}

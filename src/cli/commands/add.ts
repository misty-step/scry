/** `scry add`: words, files, or whatever is piped in; then the ideas, as they are written. */
import { readFileSync } from 'node:fs';
import { answered, bytes } from '../api.ts';
import { allOf, piped } from '../input.ts';
import { Live } from '../live.ts';
import { remember, type Run } from '../main.ts';
import { fileAt, sent } from '../names.ts';
import { painted, Scene } from '../picture.ts';
import { cut, pad } from '../terminal.ts';
import { EXIT, Trouble } from '../trouble.ts';
import type { Ink } from '../../shared/ink.ts';

interface Topic { id: string; title: string; ink: Ink; state: string; note: string; making: { done: number; of: number; doing: string } | null; ideas: { id: string; title: string; picture: string | null; glyph: string; createdAt?: number }[] }
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), LONG = 15 * 60_000;

export async function add(run: Run, args: string[]): Promise<number> {
  const { t, api, names, json } = run, { io } = t, words: string[] = [], files: string[] = []; let topic: string | undefined, start = false, wait = !json;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!, value = () => { const v = /=/.test(a) ? a.slice(a.indexOf('=') + 1) : args[++i]; if (v === undefined) throw new Trouble(EXIT.usage, `${a} needs a value.`); return v; };
    if (/^--topic(=|$)/.test(a)) topic = await names.id(value(), 'topic'); else if (/^--file(=|$)/.test(a)) files.push(value()); else if (/^--wish(=|$)/.test(a)) words.push(value()); else if (a === '--start') start = true; else if (a === '--no-wait') wait = false; else if (a === '--') words.push(...args.slice(i + 1).splice(0, (i = args.length))); else if (/^--?[a-z]/i.test(a)) throw new Trouble(EXIT.usage, `add has no ${a}.`, 'See scry add --help'); else if (a !== '-' && /[./\\]/.test(a) && fileAt(a)) files.push(a); else if (a !== '-') words.push(a);
  }
  const ids: string[] = []; let wish = words.join(' ');
  if (args.includes('-') || piped(io)) {
    const given = await allOf(io, !args.includes('-') && (wish || files.length || topic) ? 200 : 0), text = given.toString('utf8');
    // Anything that is not text, or is a whole book of it, goes the way a file does.
    if (given.includes(0) || given.subarray(0, 5).toString() === '%PDF-' || text.length + wish.length > 190_000) { const r = await api.send('POST', 'api/v2/files?name=piped', given, { 'content-type': 'application/octet-stream' }); ids.push(answered<{ id: string }>(r, (await bytes(r)).toString('utf8'), !!api.token).id); } else if (text.trim()) wish = [wish, text.trim()].filter(Boolean).join('\n\n');
  }
  // A text file is read here, so that its words are as good as typed ones.
  for (const f of files) ids.push(await sent(api, f)); if (!wish && !ids.length && !topic) throw new Trouble(EXIT.usage, 'Say what you want to know.', 'scry add “how storms work”');
  const had = topic ? new Set((await api.call<Topic>('topic', { id: topic })).ideas.map((i) => i.id)) : new Set<string>(), made = await api.call<{ topic: string; did: { event: number; say: string } }>('add', { wish, files: ids, ...(topic ? { topic } : {}), ...(start ? { start } : {}) }); remember(run, made);
  if (json) { t.line(JSON.stringify(made)); return EXIT.fine; } if (!wait) { t.line(`${made.did.say}.`); t.line(t.dim('It is being made. scry library shows how far it is.')); return EXIT.fine; }
  return watch(run, made.topic, had);
}

/** Shows each idea as it arrives. Leaving does not stop anything. */
async function watch({ t, api }: Run, id: string, had: Set<string>): Promise<number> {
  const live = t.live ? new Live(t) : null, dust = new Scene(10, 3, id), from = Date.now(), shown = new Set<string>(); let titled = '', now: Topic | undefined, quiet = 0;
  const leave = () => { live?.leave(); live?.end(); t.line(t.dim(`${live ? '  ' : ''}It goes on by itself. scry library shows how far it is.`)); process.exit(EXIT.fine); }; process.once('SIGINT', leave);
  const fresh = () => (now?.ideas ?? []).filter((i) => !had.has(i.id)), doing = () => { const m = now?.making; return m ? `${m.doing || 'Making it'}${m.of ? `, ${m.done} of ${m.of}` : ''}` : 'Making it'; };
  const say = () => { if (now && now.title && now.title !== titled) { titled = now.title; if (!live) t.line(titled); } for (const i of fresh()) if (!shown.has(i.id) && i.title) { shown.add(i.id); if (!live) t.line(`  ${i.title}`); } };
  const draw = (over: boolean) => { if (!live) return; const s = (Date.now() - from) / 420, art = over ? [] : painted(dust.at({ turn: s }), t, now?.ink), ideas = fresh().filter((i) => i.title), room = Math.max(3, t.height - 9), wide = t.width - 6; live.draw([...(titled ? ['  ' + t.bold(cut(titled, t.width - 4))] : []), ...(ideas.length > room ? [t.dim(`  ${ideas.length - room} before these`)] : []), ...ideas.slice(-room).map((i) => `  ${t.tint(now!.ink, '●')} ${cut(i.title, wide)}`), ...(over ? [] : ['', ...art.map((l, n) => ` ${pad(l, 10)}  ${n === 1 ? t.dim(cut(doing(), t.width - 16)) : ''}`.trimEnd())])]); };
  try {
    for (let next = 0; Date.now() - from < LONG;) {
      if (Date.now() >= next) { try { now = await api.call<Topic>('topic', { id }); quiet = 0; } catch (e) { if ((e as Trouble).code === 'not_found' || quiet++ > 20) throw e; } next = Date.now() + 1000; say(); if (now && now.state !== 'making' && !now.making && (fresh().length || now.state === 'failed' || Date.now() - from > 20_000)) break; }
      draw(false); await pause(live ? 60 : 500);
    }
  } finally { process.off('SIGINT', leave); }
  if (now?.state === 'failed') { live?.clear(); live?.end(); throw new Trouble(EXIT.unavailable, now.note || 'It could not be made.', `Try again with scry retry ${id}`); }
  draw(true); live?.leave(); live?.end(); const ideas = fresh(); if (live) await gallery(api, t, now!, ideas); t.line(); t.line(`${live ? '  ' : ''}${ideas.length === 1 ? 'One idea' : `${ideas.length} ideas`}${had.size ? ' more' : ''}. ${t.dim(ideas.length === 1 ? 'scry study asks you about it, scry undo takes it back' : 'scry study asks you about them, scry undo takes them back')}`); return EXIT.fine;
}
/** The first few pictures, small and side by side. */
async function gallery(api: Run['api'], t: Run['t'], topic: Topic, ideas: Topic['ideas']) {
  const { Pictures } = await import('../study/pictures.ts'), pictures = new Pictures(api, t), some = ideas.filter((i) => i.picture).slice(0, Math.max(1, Math.min(5, Math.floor((t.width - 2) / 20)))), all = (await Promise.all(some.map((i) => pictures.dots(i, 36, 32)))).flatMap((d) => (d ? [painted(d, t, topic.ink)] : [])); if (!all.length) return;
  const rows = Array.from({ length: 8 }, (_, row) => ('  ' + all.map((p) => pad(p[row] ?? '', 18)).join('  ')).trimEnd()), full = rows.map((r) => !!r.trim()); t.line(); rows.slice(full.indexOf(true), full.lastIndexOf(true) + 1).forEach((r) => t.line(r));
}

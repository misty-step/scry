/** A command line, read by an operation's own description: which words are its values, which flags it knows, and what each may be. */
import type { Op, Schema } from './ops.ts';
import { EXIT, Trouble } from './trouble.ts';

const same = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
/** One thing that can be given: `reply.text` can be called `--text` when nothing else is. */
export interface Slot { path: string[]; name: string; schema: Schema; required: boolean }
export function slots(input: Schema): Slot[] {
  const top = Object.entries(input.properties ?? {}).map(([name, schema]): Slot => ({ path: [name], name, schema, required: !!input.required?.includes(name) }));
  const within = top.flatMap((s) => (s.schema.type === 'object' ? Object.entries(s.schema.properties ?? {}).map(([name, schema]): Slot => ({ path: [...s.path, name], name, schema, required: false })) : []));
  return [...top, ...within.map((s) => ([...top, ...within].filter((o) => same(o.name) === same(s.name)).length > 1 ? { ...s, name: s.path.join('.') } : s))];
}
export const isTime = (s: Schema, name: string) => s.type === 'integer' && (/Unix ms/i.test(s.description ?? '') || ['at', 'by', 'before', 'after'].includes(name));
const isClock = (s: Schema) => /minutes after midnight/i.test(s.description ?? '');

const SPAN: Record<string, number> = { hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000, month: 30.4375 * 86_400_000, year: 365.25 * 86_400_000 };
/** "tomorrow", "in 3 weeks", "1 March 2027" */
export function moment(text: string, now = Date.now()): number | null {
  const s = text.trim().toLowerCase(), span = /^(?:in )?(\d+|an?) ?(hour|day|week|month|year)s?( ago)?$/.exec(s); if (/^\d{9,}$/.test(s)) return Number(s); if (/^(0|never|none)$/.test(s)) return 0;
  if (span) return Math.round(now + (span[3] ? -1 : 1) * (Number(span[1]) || 1) * SPAN[span[2]!]!); if (s === 'now' || s === 'today') return now; if (s === 'tomorrow') return now + SPAN.day!; if (s === 'yesterday') return now - SPAN.day!;
  // A date without a time is that day where they are, not in Greenwich.
  const day = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s), at = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime() : Date.parse(text); return Number.isFinite(at) ? at : null;
}

/** 95% is 0.95. */
const number = (text: string) => (!text.trim() ? NaN : /%$/.test(text) ? Number(text.slice(0, -1)) / 100 : Number(text));
const bad = (flag: string, wants: string) => new Trouble(EXIT.usage, `${flag} ${wants}`);
/** One word or flag as the kind of value it has to be. */
function value(text: string, s: Schema, name: string, flag: string): unknown {
  if (s.enum) { const all = s.enum.map(String), like = all.filter((v) => text && same(v).startsWith(same(text))), at = s.enum.indexOf(number(text)), hit = at >= 0 ? at : all.findIndex((v) => same(v) === same(text) || (like.length === 1 && v === like[0])); if (hit < 0) throw bad(flag, `is one of ${all.join(', ')}.`); return s.enum[hit]; }
  if (isTime(s, name)) { const at = moment(text); if (at === null) throw bad(flag, 'is a date, like “1 March 2027” or “in 3 weeks”.'); return at; }
  if (isClock(s)) { const m = /^(\d{1,2})[:.h](\d\d)$/.exec(text.trim()); if (m) return Number(m[1]) * 60 + Number(m[2]); }
  switch (s.type) {
    case 'string': return text;
    case 'number': case 'integer': { const n = number(text); if (!Number.isFinite(n)) throw bad(flag, 'is a number.'); return n; }
    case 'boolean': if (/^(true|yes|on|1)$/i.test(text)) return true; if (/^(false|no|off|0)$/i.test(text)) return false; throw bad(flag, 'is yes or no.');
    case 'null': if (/^(null|none)$/i.test(text)) return null; throw bad(flag, 'can only be none.');
    case 'array': case 'object': try { return JSON.parse(text); } catch { throw bad(flag, 'is JSON.'); }
  }
  for (const one of s.anyOf ?? s.oneOf ?? []) try { return value(text, one, name, flag); } catch { /* perhaps the next */ }
  try { return JSON.parse(text); } catch { return text; }
}
const put = (input: Record<string, any>, path: string[], v: unknown) => { let at = input; for (const p of path.slice(0, -1)) at = at[p] ??= {}; at[path.at(-1)!] = v; };
/** A list grows with every value. IDs may also come with commas between them. */
function grow(input: Record<string, any>, slot: Slot, text: string, flag: string) {
  let at: any = input; for (const p of slot.path.slice(0, -1)) at = at[p] ??= {}; const list = (at[slot.path.at(-1)!] ??= []) as unknown[], item = slot.schema.items ?? {};
  if (/^\s*\[/.test(text)) { list.push(...(value(text, { type: 'array' }, slot.name, flag) as unknown[])); return; }
  for (const one of (item.type === 'string' ? /^[a-z]_\w+(,\s*[a-z]_\w+)+$/ : /^[-\d.]+(,\s*[-\d.]+)+$/).test(text) ? text.split(/,\s*/) : [text]) list.push(value(one, item, slot.name, flag));
}

export interface Files { /** A file's text, or everything on standard input for "-" */ read(name: string): Promise<string> }
/** Everything after the operation's name, as its input. */
export async function inputFrom(op: Op, args: string[], files: Files): Promise<Record<string, unknown>> {
  const all = slots(op.input), input: Record<string, any> = {}, words: string[] = [], find = (name: string) => all.find((s) => s.path.join('.') === name) ?? all.find((s) => same(s.name) === same(name));
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!; if (a === '--') { words.push(...args.slice(i + 1)); break; } if (!/^--?[A-Za-z]/.test(a)) { words.push(a); continue; }
    const [, raw, given] = /^--?([^=]+)(?:=([\s\S]*))?$/.exec(a)!, name = raw!; let slot = find(name), no = false; if (!slot && /^no-/.test(name)) { slot = find(name.slice(3)); no = slot?.schema.type === 'boolean'; if (!no) slot = undefined; }
    if (!slot && name === 'input') { Object.assign(input, value(await textOf(given ?? args[++i] ?? '-', files), { type: 'object' }, 'input', '--input') as object); continue; }
    if (!slot) throw new Trouble(EXIT.usage, `${op.name} has no --${name}.`, `It takes ${all.map((s) => '--' + s.name).join(', ') || 'nothing'}. See scry ${op.name} --help`, 'flag');
    if (slot.schema.type === 'boolean') { const next = args[i + 1]; put(input, slot.path, no ? false : given !== undefined ? value(given, slot.schema, slot.name, '--' + name) : /^(true|false|yes|no|on|off)$/i.test(next ?? '') ? value(args[++i]!, slot.schema, slot.name, '--' + name) : true); continue; }
    const text = given ?? args[++i]; if (text === undefined) throw bad('--' + name, 'needs a value.'); const said = /^@./.test(text) ? await files.read(text.slice(1)) : text;
    if (slot.schema.type === 'array') grow(input, slot, said, '--' + name); else put(input, slot.path, value(said, slot.schema, slot.name, '--' + name));
  }
  place(op, all, input, words); return input;
}
const textOf = async (given: string, files: Files) => (/^\s*[{[]/.test(given) ? given : files.read(given.replace(/^@/, '')));

/** Words without a flag go to what is needed, in the order it is described; then to the first thing that is text. */
function place(op: Op, all: Slot[], input: Record<string, any>, words: string[]) {
  // What has parts of its own is only filled once its words are there.
  const said = (s: Slot) => all.find((x) => x.path.length === 2 && x.path[0] === s.name && x.schema.type === 'string'), top = all.filter((s) => s.path.length === 1 && (input[s.name] === undefined || (s.schema.type === 'object' && said(s) && typeof input[s.name] === 'object' && input[s.name][said(s)!.path[1]!] === undefined))), wants = [...top.filter((s) => s.required), ...top.filter((s) => !s.required && s.schema.type === 'string').slice(0, 1)];
  for (const s of wants) {
    if (!words.length) break; const last = s === wants.at(-1) || !wants.slice(wants.indexOf(s) + 1).some((x) => x.required);
    if (s.schema.type === 'array') { for (const w of words.splice(0)) grow(input, s, w, s.name); }
    else if (s.schema.type === 'object') { const inner = said(s); if (inner) put(input, inner.path, words.splice(0).join(' ')); else put(input, s.path, value(words.shift()!, s.schema, s.name, s.name)); }
    else put(input, s.path, value(last && s.schema.type === 'string' && !s.schema.enum ? words.splice(0).join(' ') : words.shift()!, s.schema, s.name, s.name));
  }
  if (words.length) throw new Trouble(EXIT.usage, `${op.name} does not know what to do with “${words.join(' ')}”.`, `See scry ${op.name} --help`);
  const missing = all.find((s) => s.required && s.path.length === 1 && input[s.path[0]!] === undefined);
  if (missing) throw new Trouble(EXIT.usage, `${op.name} needs ${missing.name}${missing.schema.description ? `: ${missing.schema.description.charAt(0).toLowerCase()}${missing.schema.description.slice(1)}` : ''}.`.replace(/\.\.$/, '.'), `See scry ${op.name} --help`);
}

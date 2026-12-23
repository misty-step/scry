/** Help, written from what this Scry says about itself. The command only describes what it adds: signing in, and the work it does in between. */
import { isTime, slots, type Slot } from './flags.ts';
import type { Op, Schema } from './ops.ts';
import { pad, widthOf, type Terminal } from './terminal.ts';

/** What the command does itself, or does more of than the operation of the same name. */
export interface Own { summary: string; usage: string[]; more?: string; /** It takes everything the operation takes, too. */ flags?: boolean }

const NAMED = /^(topic|idea|id|ids|into)$/;
const kind = (s: Schema, name: string): string => s.enum ? s.enum.join('|') : isTime(s, name) ? 'date' : s.anyOf?.every((o) => o.const !== undefined) ? s.anyOf.map((o) => o.const).join('|') : s.type === 'array' ? `${kind(s.items ?? {}, name)}…` : s.type === 'integer' || s.type === 'number' ? 'number' : s.type === 'string' ? 'text' : s.type === 'boolean' ? '' : s.anyOf ? s.anyOf.map((o) => kind(o, name)).join('|') : s.type === 'null' ? 'none' : 'json';
const dashed = (name: string) => name.replace(/_/g, '-').replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase(), capital = (text: string) => text.replace(/^[a-z]/, (c) => c.toUpperCase());
/** What it is for, what it may be, and what it is when nothing is said. */
function about({ name, schema }: Slot): string {
  const { default: d, minimum, maximum } = schema, description = (schema.description ?? '').replace(/,? ?\(?Unix ms\)?/i, ''), usual = d === true ? `usually yes, --no-${dashed(name)} for no` : d !== undefined && d !== '' && d !== false && !(Array.isArray(d) && !d.length) ? `usually ${d}` : '';
  const range = minimum !== undefined && maximum !== undefined && maximum < 1e9 && !schema.enum ? `${minimum} to ${maximum}` : '', more = [range, usual].filter(Boolean).join(', ');
  return [capital(description), capital(more)].filter(Boolean).join(description && !/[.?!]$/.test(description) ? '. ' : ' ');
}

function table(t: Terminal, rows: [string, string][]) {
  const wide = Math.min(Math.max(...rows.map(([a]) => widthOf(a)), 0), Math.max(14, Math.floor(t.width * 0.36)));
  for (const [a, b] of rows) { const lines = t.fit(b, Math.max(20, t.measure - wide - 4)); if (widthOf(a) > wide || !b) { t.line('  ' + a); if (b) lines.forEach((l) => t.line(' '.repeat(wide + 4) + t.dim(l))); } else lines.forEach((l, i) => t.line(`  ${pad(i ? '' : a, wide)}  ${t.dim(l)}`)); }
}

export function helpFor(t: Terminal, op: Op | undefined, name: string, own: Own | undefined) {
  t.fit(own?.summary ?? op!.summary).forEach((l) => t.line(t.bold(l))); t.line();
  const all = op && (!own || own.flags) ? slots(op.input) : [], needs = all.filter((s) => s.required), first = all.find((s) => !s.required && s.path.length === 1 && s.schema.type === 'string' && !s.schema.enum);
  const usage = own?.usage ?? [`scry ${name}${needs.map((s) => ` <${s.name}>`).join('')}${!needs.length && first ? ` [${first.name}]` : ''}${all.length > needs.length ? ' [options]' : ''}`];
  usage.forEach((u) => t.line('  ' + u)); const more = own?.more ?? op?.detail; if (more) { t.line(); t.fit(more).forEach((l) => t.line(l)); }
  const listed = all.filter((s) => s.path.length === 1 || all.find((p) => p.path.length === 1 && p.name === s.path[0])?.schema.type === 'object').filter((s) => !(s.schema.type === 'object' && s.schema.properties));
  if (listed.length) { t.line(); table(t, listed.map((s) => [`--${dashed(s.name)}${kind(s.schema, s.name) ? ` <${NAMED.test(s.name) ? 'name or ID' : kind(s.schema, s.name)}>` : ''}`, `${about(s)}${s.required ? `${about(s) ? ' ' : ''}(needed)` : ''}`])); }
  t.line(); table(t, [...(op && !own ? [['--input <file>', 'All of it as JSON, from a file or - for what is piped in'] as [string, string]] : []), ['--json', 'Exactly what Scry answered, for a program to read']]);
}

export function overview(t: Terminal, ops: Op[], own: Record<string, Own>, whole: boolean) {
  const rest = ops.filter((o) => !own[o.name]), row = (o: Op): [string, string] => [o.name, o.summary], mine = (names: string[]) => names.map((n): [string, string] => [n, own[n]!.summary]), looks = LOOK.flatMap((n) => rest.find((o) => o.name === n) ?? []), others = rest.filter((o) => !looks.includes(o));
  t.line(t.bold('Learn anything, and keep it.')); t.line();
  table(t, mine(['study', 'add', 'ask'])); t.line(); table(t, looks.map(row)); t.line(); table(t, mine(['pull', 'plan', 'apply', 'edit', 'undo'])); t.line(); table(t, mine(['login', 'logout', 'mcp'])); t.line();
  if (whole) { table(t, [...others].sort((a, b) => Number(b.core) - Number(a.core)).map(row)); t.line(); }
  table(t, [['scry <name> --help', 'What it takes'], ...(whole || !ops.length ? [] : [['scry help --all', `${others.length} more, each doing one thing`] as [string, string]]), ['--json', 'For programs: exactly what Scry answered'], ['--url <address>', 'Another Scry than the usual one']]);
}
/** What someone looks things up with, from what Scry says it can do. */
const LOOK = ['library', 'topic', 'idea', 'search', 'know', 'history'];

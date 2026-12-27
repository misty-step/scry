/** Any operation by its own name. What it takes comes from Scry's description of itself; how some answers look is in show.ts. */
import { readFile } from 'node:fs/promises';
import type { Result } from '../../shared/types.ts';
import { inputFrom, type Files } from '../flags.ts';
import { allOf } from '../input.ts';
import { remember, type Run } from '../main.ts';
import { fileAt } from '../names.ts';
import { operations, type Op } from '../ops.ts';
import * as show from '../show.ts';
import type { Put } from '../study/put.ts';
import type { Terminal } from '../terminal.ts';
import { EXIT, Trouble } from '../trouble.ts';

const same = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** The operation with this name. If there is none, Scry may have learned something new since yesterday. */
export async function opCalled(run: Run, name: string): Promise<Op> {
  const find = (all: Op[]) => all.find((o) => same(o.name) === same(name)), all = await operations(run.t.io, run.api), op = find(all) ?? find(await operations(run.t.io, run.api, true)); if (op) return op;
  const { commands, MEANT } = await import('../main.ts'), hit = nearest(name, [...Object.keys(commands), ...Object.keys(MEANT), ...all.map((o) => o.name)]), close = hit && (MEANT[hit] ?? hit); throw new Trouble(EXIT.usage, `Scry cannot “${name}”.`, close ? `Did you mean \`scry ${close}\`?` : 'See what it can do with `scry --help`.');
}
export async function operation(run: Run, name: string, args: string[]): Promise<number> {
  const { t, api, names, json } = run, files: Files = { read: async (from) => { if (from === '-') return (await allOf(t.io)).toString('utf8'); const path = fileAt(from); if (!path) throw new Trouble(EXIT.usage, `There is no file called ${from}.`); return readFile(path, 'utf8'); } };
  let op = await opCalled(run, name), input: Record<string, unknown>;
  try { input = await inputFrom(op, args, files); } catch (e) { if ((e as Trouble).code !== 'flag') throw e; op = (await operations(t.io, api, true)).find((o) => o.name === op.name) ?? op; input = await inputFrom(op, args, files); }
  const answer = await api.call<Record<string, any>>(op.name, await names.resolve(op.name, input)); remember(run, answer);
  if (json) t.line(JSON.stringify(answer)); else await shown(run, op.name, answer, input); return EXIT.fine;
}

async function shown(run: Run, name: string, a: Record<string, any>, input: Record<string, unknown>) {
  const { t, api } = run;
  switch (name) {
    case 'library': show.library(t, a.topics); break;
    case 'topic': show.topic(t, a as Parameters<typeof show.topic>[1]); break;
    case 'idea': {
      const idea = a as Parameters<typeof show.idea>[1];
      if (!input.practice || input.peek) {
        const { Pictures } = await import('../study/pictures.ts'), { painted } = await import('../picture.ts'), side = Math.min(17, Math.floor(t.width / 5));
        const dots = t.color || t.live ? await new Pictures(api, t).dots(idea, side * 4, side * 4) : null;
        show.idea(t, idea, dots ? painted(dots, t, idea.topicRef.ink) : []);
        if (input.practice) t.line();
      }
      if (input.practice) show.practice(t, idea);
      break;
    }
    case 'know': show.know(t, a as Parameters<typeof show.know>[1], (await api.call<{ topics: Parameters<typeof show.know>[2] }>('library', { brief: true, ...(input.topic ? { archived: true } : {}) })).topics); break;
    case 'search': show.search(t, a.found); break;
    case 'history': show.history(t, a.answers); break;
    case 'answer': case 'overrule': { const { told } = await import('../study/told.ts'); told(t, { result: a as Result, put: { kind: a.diff ? 'recite' : '' } as Put, said: '', gaveUp: true, ink: 'vermilion' }).forEach((l) => t.line(l)); break; }
    case 'me': show.me(t, a as Parameters<typeof show.me>[1]); break;
    case 'forecast': show.forecast(t, a as Parameters<typeof show.forecast>[1]); break;
    case 'calibration': show.calibration(t, a as Parameters<typeof show.calibration>[1]); break;
    case 'starters': show.starters(t, a.starters); break;
    case 'plan': show.plan(t, a as Parameters<typeof show.plan>[1]); break;
    case 'declaration': t.write(a.markdown); break;
    default: if (a.did?.say) said(t, a as Parameters<typeof said>[1]); else show.outline(t, a);
  }
}
/** What changed, what to look at, and that it can be taken back. */
export function said(t: Terminal, a: { did: { event: number; say: string }; doubts?: { idea: string; say: string }[] }) {
  t.fit(`${a.did.say}.`.replace(/([.!?…])\.$/, '$1')).forEach((l) => t.line(l));
  if (a.doubts?.length) { t.line(); for (const d of a.doubts) t.fit(`${d.idea}  ${d.say}`, t.measure - 2).forEach((l, i) => t.line((i ? '  ' : '! ') + l)); }
  if (a.did.event) t.line(t.dim('scry undo takes it back'));
}

/** The one someone probably meant. */
function nearest(name: string, among: string[]): string | null {
  const want = same(name), far = (a: string, b: string) => { let row = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))); row = next; } return row.at(-1)!; };
  const best = among.map((n) => ({ n, by: want.length > 2 && (same(n).startsWith(want) || want.startsWith(same(n))) ? 0.5 : far(want, same(n)) })).sort((a, b) => a.by - b.by)[0]; return best && best.by <= Math.max(1, want.length / 3) ? best.n : null;
}

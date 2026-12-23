/** Operations as MCP tools. The core ones each get a tool; `operations` describes the rest and `run` calls them, so that a client carries only what is used daily. */
import { run } from '../app.ts';
import { shuffled } from '../../shared/judge.ts';
import type { Study } from '../../shared/types.ts';
import { Fault, json, type Ctx } from '../env.ts';
import { mindOf } from '../learn/mind.ts';
import { report } from '../telemetry.ts';
import { catalog, entry, nearest, strangers, takes, type Entry, type Schema } from './catalog.ts';
import { VIEW } from './view.ts';
import { inData, inWords, order, spoken } from './words.ts';

export interface Tool { name: string; title: string; description: string; inputSchema: Schema; annotations: { title: string; readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: false }; _meta?: Record<string, unknown> }
export interface Called { content: { type: 'text'; text: string }[]; structuredContent: Record<string, unknown>; isError?: true }
export type Asking = Ctx & { writes: boolean; /** The person sees the page of view.ts beside what is said */ shows?: boolean };

const about = (e: Pick<Entry, 'summary' | 'detail'>) => [e.summary, e.detail].filter(Boolean).join('\n\n');
const tool = (e: Pick<Entry, 'name' | 'title' | 'summary' | 'detail' | 'writes' | 'destroys' | 'input'>): Tool => ({ name: e.name, title: e.title, description: about(e), inputSchema: e.input, annotations: { title: e.title, readOnlyHint: !e.writes, destructiveHint: e.destroys, idempotentHint: !e.writes, openWorldHint: false } });

const OPERATIONS = tool({ name: 'operations', title: 'Operations', summary: 'What else Scry can do, beyond the tools listed here. With a name, how to call it.', detail: 'Everything it lists is called through `run`.', writes: false, destroys: false, input: { type: 'object', properties: { name: { type: 'string', description: 'One operation, to see all it takes' } } } });
const RUN = tool({ name: 'run', title: 'Run', summary: 'Run one of the operations that `operations` lists.', detail: '', writes: true, destroys: true, input: { type: 'object', properties: { name: { type: 'string', description: 'The operation, like history' }, input: { type: 'object', description: 'What it takes, by name', additionalProperties: true } }, required: ['name'] } });
/** In the same order every time, so that a client can keep the list. Someone who may only look is not offered what they cannot do. */
export const tools = (writes = true): Tool[] => [...catalog().filter((e) => e.core && (writes || !e.writes)).map((e) => ({ ...tool(e), ...(e.name === 'study' ? { _meta: { ui: { resourceUri: VIEW } } } : {}) })), OPERATIONS, RUN];

const said = (text: string, data: Record<string, unknown>, isError = false): Called => ({ content: [{ type: 'text', text }], structuredContent: data, ...(isError ? { isError: true as const } : {}) });
/** What went wrong and what to do about it. The model reads it and tries again, so it has to say enough for that. */
const sorry = (code: string, message: string, fix: string): Called => said([message, fix].filter(Boolean).join(' '), { error: { code, message, ...(fix ? { fix } : {}) } }, true);

function list(name: string): Called {
  const rest = catalog().filter((e) => !e.core);
  if (!name) return said(rest.map((e) => `- ${e.name} (${e.writes ? 'changes something' : 'only reads'}): ${e.summary} Takes ${takes(e)}.`).join('\n'), { operations: rest.map((e) => ({ name: e.name, summary: e.summary, writes: e.writes, takes: takes(e) })) });
  const e = entry(name); if (!e) return unknown(name);
  return said(`${e.name}: ${about(e)}\n\nCall it with ${e.core ? `the tool \`${e.name}\`` : `\`run\`, name: "${e.name}"`}. It takes:\n${JSON.stringify(e.input, null, 1)}`, { name: e.name, summary: e.summary, detail: e.detail, writes: e.writes, input: e.input });
}
function unknown(name: string): Called { const close = nearest(name, catalog().map((e) => e.name)); return sorry('not_found', `There is no operation called ${name}.`, close ? `Did you mean ${close}?` : '`operations` lists them.'); }

/** Numbers as an agent saw them, turned into numbers as they are stored. Steps in order were mixed by `study`, and `answer` puts those right itself. */
async function inOrder(ctx: Ctx, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const reply = input.reply as { pick?: unknown } | undefined; if (typeof input.question !== 'string' || !Array.isArray(reply?.pick)) return input;
  const id = input.question, b = json<Record<string, any>>((await ctx.db.prepare('SELECT body FROM question WHERE id=? AND owner=?').bind(id, ctx.owner).first<string>('body')) ?? '', {});
  const by = b.kind === 'order' ? null : order(id, b); return by ? { ...input, reply: { ...reply, pick: reply.pick.map((n) => by[Number(n)] ?? -1) } } : input;
}

export const isTool = (name: string) => name === 'operations' || name === 'run' || !!entry(name);
export async function call(ctx: Asking, name: string, input: Record<string, unknown>): Promise<Called> {
  if (name === 'operations') return list(typeof input.name === 'string' ? input.name : '');
  if (name === 'run') {
    const { name: inner, input: given, ...loose } = input;
    if (typeof inner !== 'string' || !inner) return sorry('bad_input', 'Say which operation to run, as `name`.', '`operations` lists them.');
    // Some models put everything on one level, and some send the input as text.
    let use: unknown = given ?? loose; if (typeof use === 'string') try { use = JSON.parse(use); } catch { return sorry('bad_input', '`input` has to be an object, not text.', `For example { "name": "${inner}", "input": {} }.`); }
    return call(ctx, inner, (use ?? {}) as Record<string, unknown>);
  }
  const e = entry(name); if (!e) return unknown(name);
  const strange = strangers(e, input); if (strange.length) return sorry('bad_input', `\`${name}\` does not take ${strange.map((s) => `\`${s}\``).join(', ')}.`, `It takes: ${takes(e)}.`);
  try {
    let result = await run(ctx, name, name === 'answer' ? await inOrder(ctx, input) : input);
    // Whatever cannot be asked in words is passed over, so there has to be something behind it.
    if (name === 'study') { const { steps } = result as Study; if (steps.length && !steps.some(spoken)) result = await run(ctx, name, { ...input, n: 40 }); }
    const reader = { now: ctx.now, tz: ctx.tz, home: ctx.home, shows: ctx.shows, mind: await mindOf(ctx) }, { text, next } = inWords(result, reader);
    // Some clients show a model the words and some only the data, so what to do next is in both.
    return said([text, next].filter(Boolean).join('\n\n'), { ...(next ? { next } : {}), ...inData(result, reader) });
  } catch (x) {
    if (!(x instanceof Fault)) { console.error('mcp', name, (x as Error).stack ?? x); ctx.later(report(ctx.env, x, { route: '/mcp/' + e.name, part: 'request' })); return sorry('broken', 'Something broke on Scry’s side.', 'Try once more. If it happens again, tell the person.'); }
    return sorry(x.code, x.message, x.code === 'bad_input' && x.fix.startsWith('See /api/') ? `It takes: ${takes(e)}.` : x.fix);
  }
}

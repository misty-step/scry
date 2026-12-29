/** Scry's own operations, handed to the conversation as they are: same names, same words, same rights. */
import { z } from 'zod';
import type { Did } from '../../shared/types.ts';
import { run } from '../app.ts';
import { Fault, type Ctx } from '../env.ts';
import type { Op } from '../ops/define.ts';
import { ops } from '../ops/index.ts';
import { report } from '../telemetry.ts';

/** What a conversation has no use for: the app's own way of asking and judging, sound, files, bringing things in, drawing by hand, and whole documents. */
const ELSEWHERE = new Set(['study', 'answer', 'learned', 'hint', 'remark', 'hear', 'say', 'library', 'lesson', 'draw_lesson', 'map', 'write_topic', 'retry', 'declaration', 'plan', 'apply', 'import', 'preview', 'receipt', 'sync_overmind', 'connect_readwise', 'sync_readwise', 'disconnect_readwise', 'learn_highlights', 'starters', 'start_with', 'feedback']);
/** What to say while one runs. Anything not named here is a change, or quick. */
const DOING: Record<string, string> = { search: 'Looking through what you know', know: 'Looking at what you know', topic: 'Reading the topic', idea: 'Reading the idea', history: 'Looking back at your answers', forecast: 'Working out the minutes', calibration: 'Checking my predictions', highlights: 'Looking through your highlights', me: 'Checking your settings' };
/** Times are milliseconds everywhere else. A model gets those wrong, so here they are dates. */
const DATES = new Set(['by', 'at', 'before']);

/** What an ID looks like, for a parameter that does not say. Without it a model sends the title, or the words of the question. */
const IDS: Record<string, string> = { topic: 'Topic ID, like t_8k2m4x1q0z', idea: 'Idea ID, like i_3f9x2abc7d', question: 'Question ID, like q_7m1c5d9x2a', answer: 'Answer ID, like a_4h8s2k6w0t' };
/** Every tool is read again with every reply, so what says how long a text may be, and what only an agent with a plan would fill in, is left out. */
const NOISE = new Set(['minLength', 'maxLength', 'minItems', 'maxItems', 'pattern', 'format', 'default', 'additionalProperties']), RARE = new Set(['scene', 'section', 'cite', 'source']);

type Json = Record<string, unknown>;
export interface Tool { type: 'function'; function: { name: string; description: string; parameters: unknown } }

function takes(o: Op): Json {
  const schema = JSON.parse(JSON.stringify(z.toJSONSchema(o.input, { io: 'input' }), (k, v: unknown) => (NOISE.has(k) || k === '$schema' ? undefined : v))) as Json & { properties?: Record<string, Json>; required?: string[] };
  for (const [k, p] of Object.entries(schema.properties ?? {})) {
    if (DATES.has(k) && (p.type === 'integer' || p.type === 'number')) schema.properties![k] = { type: 'string', description: `${String(p.description ?? '').replace(/\s*\(?,?\s*Unix ms\)?/g, '').replace(/\s*0 clears it\.?/, ' "none" clears it').trim()}. A date, like 2027-03-01.`.replace(/^\. |\.(?=\.)/g, '') };
    else if (IDS[k] && p.type === 'string' && !p.description && !schema.properties!.prompt) p.description = IDS[k];
    // The full make-up of a question is more than a conversation needs, and it is long.
    else if ((RARE.has(k) && !schema.required?.includes(k)) || JSON.stringify(p).length > 1500) delete schema.properties![k];
  }
  return schema;
}
/** The first sentences of a description. The rest is for agents that work on a library for hours. */
const short = (s: string) => (s.length <= 320 ? s : s.slice(0, 320).replace(/(?<=[.!?]) [^.!?]*$/, ''));
let made: { reads: Tool[]; all: Tool[] } | undefined;
/** Everything an agent may use that is worth having here. `changes`: also what changes the library. */
export function tools(changes: boolean): Tool[] {
  made ??= (() => {
    const list = (Object.values(ops) as unknown as Op[]).filter((o) => o.reach !== 'app' && !ELSEWHERE.has(o.name)), tool = (o: Op): Tool => ({ type: 'function', function: { name: o.name, description: short([o.summary, o.detail].filter(Boolean).join(' ')), parameters: takes(o) } });
    return { reads: [SHOW, ...list.filter((o) => !o.writes).map(tool)], all: [SHOW, ...list.map(tool)] };
  })();
  return changes ? made.all : made.reads;
}
const SHOW: Tool = { type: 'function', function: { name: 'show', description: 'Put one idea or topic on their screen as a picture, when it is the very thing you are talking about.', parameters: { type: 'object', properties: { id: { type: 'string', description: 'i_… or t_…' } }, required: ['id'], additionalProperties: false } } };

/** The first moment of a day where they are. */
export function startOf(day: string, tz: string): number {
  const utc = Date.parse(day.slice(0, 10) + 'T00:00:00Z'); if (Number.isNaN(utc)) throw new Fault('bad_input', `${day} is not a date.`, 'Write it like 2027-03-01.');
  const local = (t: number) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(t).map((x) => [x.type, Number(x.value)])); return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute); };
  const guess = utc - (local(utc) - utc); return guess - (local(guess) - utc);
}

/** Not worth reading out: drawings, layout, and who made what. */
const SKIP = new Set(['svg', 'html', 'picture', 'alt', 'glyph', 'ink', 'position', 'lessons', 'scene', 'files', 'madeBy', 'made_by', 'createdAt', 'updatedAt', 'model', 'origin', 'email', 'key', 'topicRef']);
/** A result small enough to think about. Times become dates, and long lists say how much was left out. */
function brief(v: unknown, tz: string, key = ''): unknown {
  if (typeof v === 'string') return v.length > 700 ? v.slice(0, 700) + '…' : v;
  if (typeof v === 'number') return v > 1e12 && v < 1e13 ? new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(v) : Number.isInteger(v) ? v : Math.round(v * 100) / 100;
  if (Array.isArray(v)) { const most = key === 'answers' ? 12 : 60; return v.length > most ? [...v.slice(0, most).map((x) => brief(x, tz)), `and ${v.length - most} more`] : v.map((x) => brief(x, tz)); }
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k, x]) => !SKIP.has(k) && x !== null && x !== '' && !(Array.isArray(x) && !x.length)).map(([k, x]) => [k, brief(x, tz, k)]));
  return v;
}

export interface Used { /** For the model to read. */ says: string; did?: Did; topic?: string; /** It was to change something, and did not. */ failed?: boolean }
export const doing = (name: string) => DOING[name] ?? '';
/** Use one, as whoever is asking. Trouble comes back in words, so the conversation can go on. */
export async function use(ctx: Ctx, name: string, args: string): Promise<Used> {
  try {
    let input: Json; try { input = args.trim() ? (JSON.parse(args) as Json) : {}; } catch { throw new Fault('bad_input', 'That was not JSON.'); }
    // The line about a change often names only one thing. Unless the rest is told too, a careful model reports that it was lost.
    const saved = Object.fromEntries(Object.entries(input).filter(([k, v]) => !/^ids?$/.test(k) && !IDS[k] && JSON.stringify(v).length < 60));
    for (const k of DATES) if (typeof input[k] === 'string') input[k] = /^(none|0|)$/i.test(input[k]) ? 0 : startOf(input[k], ctx.tz);
    const out = (await run(ctx, name, input)) as Json & { did?: Did; topic?: unknown };
    const read = JSON.stringify({ ...(brief(out, ctx.tz) as Json), ...(out.did && Object.keys(saved).length ? { saved } : {}) }); return { says: read === '{}' ? 'There is nothing there.' : read, did: out.did ?? undefined, topic: name === 'add' && typeof out.topic === 'string' ? out.topic : undefined };
  } catch (e) {
    const failed = !!(ops as unknown as Record<string, Op>)[name]?.writes;
    if (!(e instanceof Fault)) { console.error('tool', name, e); ctx.later(report(ctx.env, e, { route: '/api/v2/ask', part: 'request' })); return { failed, says: 'This did not happen: something went wrong. Say so, or do it another way.' }; }
    return { failed, says: e.code === 'busy' ? 'This cannot be done at the moment.' : `This did not happen. ${e.message} ${e.fix}`.trim() };
  }
}

import { z } from 'zod';
import { Fault, type Ctx } from '../env.ts';
import { broke as tell } from '../telemetry.ts';
import { hold, release, settle } from './meter.ts';
import { privacy, ROUTES, type Route, type RouteName } from './routes.ts';

type Content = string | Record<string, unknown>[];
export interface Message { role: 'system' | 'user' | 'assistant' | 'tool'; content: Content | null; tool_calls?: unknown[]; tool_call_id?: string }

/** What one call may need beyond its route: a name for its shape, a way to stop it, or anything only the provider understands. */
export interface Extra { name?: string; stop?: AbortSignal; body?: object }
/** With why, in a word of ours, for whoever looks after Scry. */
const failed = (why: string | number, message: string, fix?: string) => new Fault('model', message, fix, String(why));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A file's bytes as letters, a little at a time. */
function* letters(file: Uint8Array) { for (let i = 0; i < file.length; i += 0x6000) yield btoa(String.fromCharCode(...file.subarray(i, i + 0x6000))); }
/**
 * A file inside a message. It is only written out as letters while it is being sent: put into the message beforehand it is copied until it takes
 * six times its size, and a worker has 128 MB for everything.
 */
export class Attached {
  constructor(readonly type: string, readonly bytes: Uint8Array, /** Just the letters, without the `data:` that says what they are. */ private bare = false) {}
  get head() { return this.bare ? '' : `data:${this.type};base64,`; }
  get length() { return this.head.length + Math.ceil(this.bytes.length / 3) * 4; }
}
interface Packed { letters: number; open(): BodyInit }
/** A request ready to go, as often as it takes: a file in it is written out afresh each time. */
function packed(body: object): Packed {
  const files: Attached[] = [], mark = crypto.randomUUID(), text = JSON.stringify(body, (_, v: unknown) => (v instanceof Attached ? mark + (files.push(v) - 1) + mark : v)); if (!files.length) return { letters: text.length, open: () => text };
  const utf8 = new TextEncoder(), parts = text.split(mark).map((s, n) => (n % 2 ? files[Number(s)]! : utf8.encode(s))), size = parts.reduce((n, p) => n + p.length, 0);
  const pour = async (to: WritableStreamDefaultWriter<Uint8Array>) => { for (const p of parts) if (p instanceof Attached) { if (p.head) await to.write(utf8.encode(p.head)); for (const some of letters(p.bytes)) await to.write(utf8.encode(some)); } else await to.write(p); await to.close(); };
  return { letters: text.length, open: () => { const { readable, writable } = new FixedLengthStream(size); pour(writable.getWriter()).catch(() => { /* nobody is listening any more, which whoever asked is told */ }); return readable; } };
}

/** Send it, and once more if the line drops or the provider is busy. */
async function send(ctx: Ctx, route: Route, path: string, sent: Packed, stop?: AbortSignal): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const late = AbortSignal.timeout(route.timeout); let response: Response;
    try { response = await fetch((ctx.env.MODEL_API ?? 'https://openrouter.ai/api') + path, { method: 'POST', headers: { Authorization: `Bearer ${ctx.env.OPENROUTER_API_KEY}`, 'content-type': 'application/json' }, body: sent.open(), signal: stop ? AbortSignal.any([late, stop]) : late }); }
    catch (e) { if (attempt < 1 && !late.aborted && !stop?.aborted) { await pause(600); continue; } throw e; }        // the line dropped
    if (response.ok) return response;
    const text = (await response.text()).slice(0, 400);
    if (attempt < 1 && (response.status === 429 || response.status >= 500)) { await pause(600); continue; }
    console.error('model', route.model, response.status);
    if (response.status === 400 && /moderation|safety|content policy/i.test(text)) throw new Fault('bad_input', 'The model will not draw that.', 'Ask for something else.');
    if (response.status === 402 || response.status === 403) throw failed(response.status, 'The model account has reached its limit.', 'Studying still works. New material needs more credit.');
    throw failed(response.status, 'The model did not answer.', 'Try again in a moment.');
  }
}

const broke = (ctx: Ctx, route: Route, e: unknown) => tell(ctx, e, { route: 'model/' + (Object.keys(ROUTES) as RouteName[]).find((n) => ROUTES[n] === route), part: 'model' });
/** Every model call goes through here: held, timed out, and settled to its real cost. */
async function call<T>(ctx: Ctx, route: Route, path: string, body: object, read: (r: Response, heard: (letters: number) => void) => Promise<{ value: T; cost: number; tokens?: { in: number; out: number } }>, stop?: AbortSignal, reserve = 0): Promise<T> {
  if (!ctx.env.OPENROUTER_API_KEY) throw new Fault('model', 'No model is connected.', 'Start Scry with OPENROUTER_API_KEY set.');
  // Keep the endpoint restriction for linked videos. A caller can never relax the privacy rules.
  const only = (body as { provider?: { only?: string[] } }).provider?.only;
  const held = await hold(ctx, Math.max(route.hold, reserve)), sent = packed({ ...body, provider: { ...(only && { only }), ...privacy(route.model) } });
  let settled = false, began = false, back = 0;
  try {
    const response = await send(ctx, route, path, sent, stop); began = true;
    const { value, cost, tokens } = await read(response, (n) => { back += n; });
    settled = true; await settle(ctx, held, route, cost, tokens);
    return value;
  } catch (e) {
    const cut = e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError'), out = cut ? failed('late', 'The model took too long.', 'Try again.') : e;
    if (!stop?.aborted) ctx.later(broke(ctx, route, out));                 // when nobody wanted the rest, nothing broke
    throw out;
  } finally {
    // A call cut short never says what it cost, so that is worked out from what went each way, four letters to a token.
    if (!settled && held) await (began && route.price ? settle(ctx, held, route, (sent.letters * route.price[0] + back * route.price[1]) / 4e6) : release(ctx, held));
  }
}

interface Usage { cost?: number; prompt_tokens?: number; completion_tokens?: number; /** What the judge calls them */ input_tokens?: number; output_tokens?: number }
interface Reply { choices?: { message: { content: string | null; annotations?: Note[] }; finish_reason?: string; native_finish_reason?: string }[]; usage?: Usage }
type Note = { type?: string; url_citation?: { url?: string; title?: string; content?: string }; file?: { content?: { type: string; text?: string }[] } };
/** The model declined. Asking again would not change that. */
const declined = (c: { finish_reason?: string | null; native_finish_reason?: string | null } | undefined) => { if (c?.finish_reason === 'content_filter' || c?.native_finish_reason === 'refusal') throw new Fault('bad_input', 'Scry will not write about that.', 'Ask for something else.'); };
const spent = (u: Usage | undefined) => ({ cost: u?.cost ?? 0, tokens: { in: u?.prompt_tokens ?? u?.input_tokens ?? 0, out: u?.completion_tokens ?? u?.output_tokens ?? 0 } });
/** Strict output needs every property required and nothing extra. */
const strict = (schema: z.ZodType) => {
  const walk = (n: unknown): unknown => Array.isArray(n) ? n.map(walk) : n && typeof n === 'object' ? (() => {
    const o = Object.fromEntries(Object.entries(n as Record<string, unknown>).filter(([k, v]) => !['$schema', 'default', 'minLength', 'maxLength', 'pattern', 'format'].includes(k) && !(['minimum', 'maximum'].includes(k) && Math.abs(v as number) >= Number.MAX_SAFE_INTEGER)).map(([k, v]) => [k, walk(v)]));
    return o.type === 'object' && o.properties ? { ...o, required: Object.keys(o.properties as object), additionalProperties: false } : o;
  })() : n;
  return walk(z.toJSONSchema(schema, { io: 'input' }));
};
const shape = (route: Route, messages: Message[], extra: object) => ({ model: route.model, max_tokens: route.max, usage: { include: true }, ...(route.effort ? { reasoning: { effort: route.effort } } : {}), messages, ...extra });
/** Ask for an answer of this shape and no other. */
const shaped = (name: string, schema: z.ZodType) => ({ response_format: { type: 'json_schema', json_schema: { name, strict: true, schema: strict(schema) } } });
const chat = (system: Content, user: Content): Message[] => [{ role: 'system', content: system }, { role: 'user', content: user }];

/** Ask for JSON of a known shape. Asks once more when what comes back is not that shape. */
export async function write<S extends z.ZodType>(ctx: Ctx, name: RouteName, system: Content, user: Content, schema: S, extra: Extra & { reserve?: number } = {}): Promise<z.output<S>> {
  const route: Route = ROUTES[name], called = extra.name ?? name, body = shape(route, chat(system, user), { ...shaped(called, schema), ...extra.body });
  for (let again = false; ; again = true) {
    const text = await call(ctx, route, '/v1/chat/completions', body, async (r) => { const j = await r.json<Reply>(); declined(j.choices?.[0]); return { value: j.choices?.[0]?.message.content ?? '', ...spent(j.usage) }; }, extra.stop, extra.reserve);
    const parsed = schema.safeParse(safe(text));
    if (parsed.success) return parsed.data;
    console.error('shape', called, parsed.error.issues.slice(0, 3).map((issue) => issue.code));
    if (again) { const e = failed('shape', 'The model returned something unusable.', 'Try again.'); ctx.later(broke(ctx, route, e)); throw e; }
  }
}
const safe = (text: string): unknown => { try { return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { return undefined; } };

/** Plain words back. */
export async function say(ctx: Ctx, name: RouteName, system: string, user: Content): Promise<string> {
  const route: Route = ROUTES[name];
  return call(ctx, route, '/v1/chat/completions', shape(route, chat(system, user), {}), async (r) => { const j = await r.json<Reply>(); return { value: (j.choices?.[0]?.message.content ?? '').trim(), ...spent(j.usage) }; });
}

/** What the provider attached to an answer: pages it found, or the text of a file it opened. */
const attached = (ctx: Ctx, route: Route, system: string, user: Content, body: object): Promise<{ said: string; notes: Note[] }> => call(ctx, route, '/v1/chat/completions', shape(route, chat(system, user), body), async (r) => { const j = await r.json<Reply>(), m = j.choices?.[0]?.message; return { value: { said: m?.content ?? '', notes: m?.annotations ?? [] }, ...spent(j.usage) }; });

export interface Hit { url: string; title: string; /** Pieces of the page that matched. */ says: string }
/** Pages worth opening. A small model words the search; the list is the search engine's own. */
export async function search(ctx: Ctx, wanted: string, max = 6): Promise<Hit[]> {
  const seen = new Set<string>(), hits: Hit[] = [];
  // Now and then it only says that it will. Told plainly, it does.
  for (const ask of [wanted, `Search the web for this now: ${wanted}`]) {
    const { notes } = await attached(ctx, ROUTES.skim, 'You find pages for an editor. Before you say anything, call the web search tool with the best few words for what is wanted, in the language it is wanted in. Search a second time only if the first finds nothing useful. Then reply: ok', ask,
      { tools: [{ type: 'openrouter:web_search', parameters: { engine: 'parallel', mode: 'fast', max_results: max, max_characters: 600, max_uses: 2 } }] });
    for (const { url_citation: c } of notes) if (c?.url && !seen.has(c.url)) { seen.add(c.url); hits.push({ url: c.url, title: c.title ?? '', says: c.content ?? '' }); }
    if (hits.length) break;
  }
  return hits;
}
const Named = z.object({ title: z.string(), author: z.string() });
/** The words inside a PDF, with `### Page 3` where each page starts. `scan` reads pages that are pictures, for $0.002 each; without it their text is missing. */
export async function pdf(ctx: Ctx, file: Attached, scan = false): Promise<{ title: string; author: string; text: string }> {
  const { said, notes } = await attached(ctx, ROUTES.read, 'You are shown a document. Copy out its title and the names of its authors. "" for either when the document does not say.', [{ type: 'text', text: 'What is this called, and who wrote it?' }, { type: 'file', file: { filename: 'given.pdf', file_data: file } }],
    { ...shaped('named', Named), plugins: [{ id: 'file-parser', pdf: { engine: scan ? 'mistral-ocr' : 'cloudflare-ai' } }] });
  const pieces = notes.flatMap((n) => n.file?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').filter((t) => !/^<\/?file\b[^>]*>$/.test(t.trim()));
  // Pages read from pictures come one to a piece, without a number.
  const all = scan ? pieces.map((p, n) => `### Page ${n + 1}\n${p.replace(/^#+ +/gm, '')}`).join('\n\n') : pieces.join('\n'), start = all.search(/^## Contents$/m), { title, author } = Named.catch({ title: '', author: '' }).parse(safe(said));
  return { title, author, text: (start < 0 ? all : all.slice(start + 11)).replace(/^<\/?file\b[^>]*>$/gm, '').trim() };
}

export interface Delta { text?: string; tools?: { index: number; id?: string; name?: string; args?: string }[] }
/** Words as they are written. `extra` may add tools or a response format. Stop reading and the call stops too. */
export async function* stream(ctx: Ctx, name: RouteName, messages: Message[], extra: Extra & { schema?: z.ZodType; tools?: unknown[] } = {}): AsyncGenerator<Delta> {
  const route: Route = ROUTES[name], pipe = new TransformStream<Delta, Delta>(), out = pipe.writable.getWriter(), cut = new AbortController(); let over = false;
  const body = shape(route, messages, { stream: true, ...(extra.schema ? shaped(extra.name ?? name, extra.schema) : {}), ...(extra.tools ? { tools: extra.tools } : {}), ...extra.body });
  const run = call(ctx, route, '/v1/chat/completions', body, async (r, heard) => {
    let usage: Usage | undefined, rest = '';
    const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      const lines = (rest + value).split('\n'); rest = lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith('data: ') || line.includes('[DONE]')) continue;
        const j = JSON.parse(line.slice(6)) as { usage?: Usage; error?: { message?: string }; choices?: { finish_reason?: string | null; native_finish_reason?: string | null; delta?: { content?: string; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] } }[] };
        if (j.usage) usage = j.usage;
        if (j.error) { console.error('model', route.model, 'midway'); throw failed('midway', 'The model stopped halfway.', 'Try again.'); }
        declined(j.choices?.[0]);
        const d = j.choices?.[0]?.delta;
        if (d?.content) { heard(d.content.length); await out.write({ text: d.content }); }
        if (d?.tool_calls) await out.write({ tools: d.tool_calls.map((t) => ({ index: t.index, id: t.id, name: t.function?.name, args: t.function?.arguments })) });
      }
    }
    return { value: null, ...spent(usage) };
  }, extra.stop ? AbortSignal.any([extra.stop, cut.signal]) : cut.signal).then(() => { over = true; return out.close(); }, (e) => { over = true; return out.abort(e); });
  const reader = pipe.readable.getReader();
  try { for (;;) { const { done, value } = await reader.read(); if (done) return; yield value; } } finally { if (!over) cut.abort(); reader.cancel().catch(() => {}); await run.catch(() => {}); }
}

export interface Decision { choice: string; confidence: number; probabilities?: Record<string, number> }
/** Small, fast, typed judgements about a state. Several questions fit in one call. */
export function decide<K extends string>(ctx: Ctx, name: 'judge' | 'sort', state: Record<string, unknown>, questions: Record<K, { instructions: string; criteria: Record<string, string> }>): Promise<Record<K, Decision>> {
  const route: Route = ROUTES[name];
  const asked = Object.fromEntries(Object.entries(questions).map(([k, q]) => [k, { type: 'choice', ...(q as object) }]));
  return call(ctx, route, '/alpha/decisions', { model: route.model, state, questions: asked }, async (r) => {
    const j = await r.json<{ answers?: Record<K, Decision>; usage?: Usage }>();
    if (!j.answers) throw failed('empty', 'The judge did not answer.');
    return { value: j.answers, ...spent(j.usage) };
  });
}

/** How sure the judge is, from 0 to 1, that each of these holds of what it is shown: words and pictures, in order. */
export function look<K extends string>(ctx: Ctx, seen: (string | Attached)[], questions: Record<K, { type: 'noul'; instructions: string }>): Promise<Record<K, number>> {
  const route: Route = ROUTES.look;
  return call(ctx, route, '/alpha/decisions', { model: route.model, state: seen.map((s) => (typeof s === 'string' ? s : { type: 'image_url', image_url: { url: s } })), questions }, async (r) => {
    const j = await r.json<{ answers?: Record<K, { noul: number }>; usage?: Usage }>(); if (!j.answers) throw new Fault('model', 'The judge did not answer.');
    return { value: Object.fromEntries(Object.entries<{ noul: number }>(j.answers).map(([k, v]) => [k, v.noul])) as Record<K, number>, ...spent(j.usage) };
  });
}

/** What each text means, as 768 numbers. Providers that keep nothing take one text at a time (December 2026), so they go six abreast, on one bill. */
export function alike(ctx: Ctx, texts: string[]): Promise<Float32Array[]> {
  const route = ROUTES.alike, path = '/v1/embeddings', about = (n: number) => ({ model: route.model, input: texts[n]!, dimensions: 768 });
  return call(ctx, route, path, about(0), async (first) => {
    const value: Float32Array[] = []; let next = 1, cost = 0, read = 0;
    const take = async (n: number, r: Response) => { const j = await r.json<{ data: { embedding: number[] }[]; usage?: Usage }>(); value[n] = Float32Array.from(j.data[0]!.embedding); cost += j.usage?.cost ?? 0; read += j.usage?.prompt_tokens ?? 0; };
    const more = async () => { while (next < texts.length) { const n = next++; await take(n, await send(ctx, route, path, packed({ ...about(n), provider: privacy(route.model) }))); } };
    await Promise.all([take(0, first).then(more), ...Array.from({ length: 5 }, more)]);
    return { value, cost, tokens: { in: read, out: 0 } };
  });
}

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
/** A small file as one long address. A large one for a model goes as `Attached`. */
export const dataUrl = (type: string, file: Uint8Array): string => `data:${type};base64,${[...letters(file)].join('')}`;
const painted = (ctx: Ctx, name: 'picture' | 'engrave', body: object): Promise<Uint8Array> => call(ctx, ROUTES[name], '/v1/images', { model: ROUTES[name].model, aspect_ratio: '1:1', ...body }, async (r) => {
  const j = await r.json<{ data?: { b64_json?: string; url?: string }[]; usage?: Usage }>(), d = j.data?.[0];
  if (d?.b64_json) return { value: bytes(d.b64_json), ...spent(j.usage) };
  if (d?.url) return { value: d.url.startsWith('data:') ? bytes(d.url.slice(d.url.indexOf(',') + 1)) : new Uint8Array(await (await fetch(d.url)).arrayBuffer()), ...spent(j.usage) };
  throw failed('empty', 'No picture came back.');
});
/** A transparent PNG. */
export const paint = (ctx: Ctx, prompt: string, size: '1K' | '2K' = '1K') => painted(ctx, 'picture', { prompt, resolution: size, background: 'transparent', output_format: 'png' });
/** An engraving, drawn from these pictures: 1024 by 1024, always a PNG. It takes no palette PNGs itself. */
export const engrave = (ctx: Ctx, prompt: string, from: Attached[]) => painted(ctx, 'engrave', { prompt, input_references: from.map((url) => ({ type: 'image_url', image_url: { url } })) });

/** MP3. Speech is billed by length and reports no cost, so it is estimated from the text. */
export const speak = (ctx: Ctx, text: string, voice: string): Promise<ArrayBuffer> => call(ctx, ROUTES.speak, '/v1/audio/speech', { model: ROUTES.speak.model, voice, input: text, response_format: 'mp3' }, async (r) => ({ value: await r.arrayBuffer(), cost: Math.max(0.00002, text.length * 0.000015) }));

export const hear = (ctx: Ctx, audio: string, format: string, hint = ''): Promise<string> => call(ctx, ROUTES.hear, '/v1/audio/transcriptions', { model: ROUTES.hear.model, input_audio: { data: audio, format }, ...(hint.trim() ? { keyterms: hint.split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean).slice(0, 100) } : {}) }, async (r) => {
  const j = await r.json<{ text?: string; usage?: Usage }>(); return { value: (j.text ?? '').trim(), ...spent(j.usage) };
});

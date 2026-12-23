/** Stands in for every model provider, so tests cost nothing and always say the same. Override any of the handlers in a test. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { encode } from '../src/server/make/png.ts';
import * as brought from './fixtures/bring/stand-in.ts';
import * as lesson from './fixtures/lesson.ts';
import * as talk from './judge/stand-in.ts';
import * as make from './make/stand-in.ts';

type Json = Record<string, unknown>;
export interface Models {
  url: string;
  /** Every call made, in order: the path and the parsed body. */
  calls: { path: string; body: Json }[];
  /** Answer a chat call: a string, or a value that will be sent as JSON. Return undefined to use the default. */
  chat: (body: Json & { messages: { role: string; content: unknown }[] }) => unknown;
  /** Answer one question of a decision call with the name of a choice, or [choice, confidence]. Of a question that is asked for a number, only the confidence counts. */
  decide: (id: string, question: Json, state: Json) => string | [string, number] | undefined;
  hear: (body: Json) => string;
  /** Hold back the answer to a call on this path, for so many ms. */
  slow: (path: string) => number;
  /** Make the next n calls fail with this status. */
  fail: { status: number; times: number } | null;
  /** For how many ms nobody has asked anything. */
  idle(): number;
  stop(): Promise<void>;
}

/** The smallest value a JSON schema allows, with readable words. */
export function sample(schema: Json, name = 'word', depth = 0): unknown {
  if (schema.const !== undefined) return schema.const;
  if (Array.isArray(schema.enum)) return schema.enum[0];
  if (Array.isArray(schema.anyOf)) return sample(schema.anyOf[0] as Json, name, depth);
  switch (schema.type) {
    case 'object': return Object.fromEntries(Object.entries((schema.properties ?? {}) as Record<string, Json>).map(([k, v]) => [k, sample(v, k, depth + 1)]));
    case 'array': return Array.from({ length: Math.max(1, Number(schema.minItems ?? 0)) }, (_, i) => sample(schema.items as Json, `${name} ${i + 1}`, depth + 1));
    case 'integer': case 'number': return 1;
    case 'boolean': return true;
    default: return `A ${name}.`;
  }
}

/** Nine dark shapes on nothing, cut apart by the picture maker like the real thing. */
let sheet: Promise<string>;
const drawn = () => (sheet ??= (async () => {
  const S = 300, data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const cx = x % 100, cy = y % 100, o = (y * S + x) * 4; if (Math.hypot(cx - 50, cy - 50) < 34) { data[o + 3] = 255; if (cy > 60) data[o] = 220; } }
  return Buffer.from(await encode({ width: S, height: S, data })).toString('base64');
})());

export async function models(): Promise<Models> {
  let open = 0, last = 0;
  const m: Models = { url: '', calls: [], chat: () => undefined, decide: () => undefined, hear: () => talk.heard, slow: () => 0, fail: null, idle: () => (open ? 0 : Date.now() - last), stop: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) };
  const server: Server = createServer((req, res) => {
    open++; res.on('close', () => { open--; last = Date.now(); });
    let text = ''; req.on('data', (c) => (text += c)); req.on('end', async () => {
      const path = req.url!, body = (text ? JSON.parse(text) : {}) as Json, reply = (v: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(v)); }, usage = { cost: 0.0001, prompt_tokens: 10, completion_tokens: 10 };
      m.calls.push({ path, body });
      // Nothing may leave Scry without saying that it must not be kept.
      if (/^\/(?:v1|alpha)\//.test(path) && (body.provider as Json | undefined)?.data_collection !== 'deny') { res.statusCode = 400; reply({ error: { message: 'Every call needs its privacy setting.' } }); return; }
      if (m.slow(path)) await new Promise((r) => setTimeout(r, m.slow(path)));
      if (m.fail && m.fail.times-- > 0) { res.statusCode = m.fail.status; reply({ error: { message: 'made to fail' } }); return; }
      if (path === '/alpha/decisions') {
        const state = (body.state ?? {}) as Json;
        reply({ usage, answers: Object.fromEntries(Object.entries(body.questions as Record<string, Json>).map(([id, q]) => {
          if (q.type === 'noul') { const said = m.decide(id, q, state); return [id, { type: 'noul', noul: Array.isArray(said) ? said[1] : 0.95 }]; }
          const said = m.decide(id, q, state) ?? (id === 'hand' ? 'diagram' : undefined) ?? talk.decide(id, q, state) ?? make.decide(id, state), first = Object.keys(q.criteria as object)[0]!, [choice, confidence] = Array.isArray(said) ? said : [said ?? first, 0.95];
          return [id, { type: 'choice', choice, confidence, probabilities: { [choice]: confidence } }];
        })) });
      } else if (path === '/v1/chat/completions') {
        const shape = ((body.response_format as Json | undefined)?.json_schema as Json | undefined)?.schema as Json | undefined, made = m.chat(body as never) ?? lesson.chat(body as never) ?? talk.chat(body as never) ?? make.chat(body as never) ?? brought.chat(body as never) ?? (shape ? sample(shape) : 'Something helpful.'), turn = (body.tools && typeof made === 'object' ? made : {}) as talk.Turn, content = typeof made === 'string' ? made : body.tools ? (turn.say ?? '') : JSON.stringify(made);
        if (!body.stream) { reply({ choices: [{ message: { content, annotations: make.notes(body as never) }, finish_reason: 'stop' }], usage }); return; }
        res.setHeader('content-type', 'text/event-stream');
        turn.use?.forEach(([name, args], index) => res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index, id: 'use_' + index, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] })}\n\n`));
        for (let i = 0; i < content.length; i += 40) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: content.slice(i, i + 40) } }] })}\n\n`);
        res.end(`data: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`);
      } else if (path === '/v1/embeddings') {
        // Alike when they share words: enough to test ranking.
        const input = [body.input].flat() as string[], size = Number(body.dimensions ?? 768);
        // As the real one does: a provider that keeps nothing takes no lists.
        if (Array.isArray(body.input) && (body.provider as Json).zdr) { res.statusCode = 404; reply({ error: { message: 'No endpoints found matching your data policy (Zero data retention).' } }); return; }
        reply({ usage, data: input.map((t, index) => { const v = new Array<number>(size).fill(0); for (const w of t.toLowerCase().match(/\w+/g) ?? []) { let h = 7; for (const c of w) h = (h * 31 + c.charCodeAt(0)) >>> 0; v[h % size]! += 1; } const n = Math.hypot(...v) || 1; return { index, embedding: v.map((x) => x / n) }; }) });
      } else if (path === '/v1/images') reply({ usage, data: [{ b64_json: await drawn() }] });
      else if (path === '/v1/audio/speech') { res.setHeader('content-type', 'audio/mpeg'); res.end(talk.speech(String(body.input))); }
      else if (path === '/v1/audio/transcriptions') reply({ text: m.hear(body), usage });
      else if (make.serve(path, res)) return;
      else { res.statusCode = 404; reply({ error: { message: 'no such model route ' + path } }); }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); m.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; return m;
}

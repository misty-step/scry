/** Scry described for programs that read before they call: an OpenAPI document and llms.txt, both written from the same catalogue as everything else. */
import { VERSION } from '../../shared/agents.ts';
import type { Web } from '../app.ts';
import { mountOf } from '../account/auth.ts';
import { catalog, type Entry } from './catalog.ts';
import { frontmatter, skill } from './skill.ts';

const FAULTS = { 400: ['bad_input', 'Something in it is wrong or missing. `message` names it.'], 401: ['signed_out', 'No token, or one that does not work.'], 402: ['plan', 'The plan has ended. Reading still works.'], 403: ['read_only', 'This token can read but not write.'], 404: ['not_found', 'There is no such thing here.'], 409: ['clash', 'Something else changed first.'], 413: ['too_much', 'More than fits in one go.'], 429: ['slow_down', 'Too often. Wait a little.'], 502: ['model', 'A model did not answer. Try again.'], 503: ['busy', 'Not possible right now. Try again soon.'] } as const;

export function openapi(c: Web) {
  const home = mountOf(c.env, c.req.raw).href, failed = Object.fromEntries(Object.entries(FAULTS).map(([status, [code, about]]) => [status, { description: `${code}: ${about}`, content: { 'application/json': { schema: { $ref: '#/components/schemas/Fault' } } } }]));
  const paths = Object.fromEntries(catalog().map((e) => {
    const post = { operationId: e.name, tags: [e.core ? 'core' : 'more'], summary: e.summary, ...(e.detail ? { description: e.detail } : {}), 'x-writes': e.writes, ...(e.destroys ? { 'x-destroys': true } : {}), requestBody: { required: (e.input.required?.length ?? 0) > 0, content: { 'application/json': { schema: e.input } } }, responses: { 200: { description: 'Done', content: { 'application/json': { schema: { type: 'object' } } } }, ...failed } };
    return [`/api/v2/${e.name}`, { post }];
  }));
  return c.json({
    openapi: '3.1.1', info: { title: 'Scry', version: VERSION, summary: 'Learn anything, and keep it.', description: `Every operation is one POST with a JSON body. Those that only read also answer GET with ?input=<json>. How to teach with it: ${home}skill.md` }, servers: [{ url: home.replace(/\/$/, '') }], security: [{ token: [] }], tags: [{ name: 'core', description: 'Studying, adding and looking things up' }, { name: 'more', description: 'Everything else' }], paths,
    components: {
      securitySchemes: { token: { type: 'http', scheme: 'bearer', description: 'A token from Settings, then Agents. It starts with scry_.' } },
      schemas: { Fault: { type: 'object', required: ['error'], properties: { error: { type: 'object', required: ['code', 'message', 'fix'], properties: { code: { type: 'string', enum: Object.values(FAULTS).map(([code]) => code) }, message: { type: 'string', description: 'What happened' }, fix: { type: 'string', description: 'What to do about it' } } } } } },
    },
  }, 200, { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600' });
}

export function llms(c: Web) {
  const home = mountOf(c.env, c.req.raw).href, line = (e: Entry) => `- [${e.name}](${home}api/v2/${e.name}?describe): ${e.summary}`, some = (title: string, list: Entry[]) => `## ${title}\n\n${list.map(line).join('\n')}`;
  const text = `# Scry

> Learn anything, and keep it. Scry holds what someone wants to know as ideas in topics, asks about each just before it would be forgotten, and judges the answer.

Connect with MCP at ${home}mcp (it opens the browser to sign in; for Claude Code: \`claude mcp add --transport http scry ${home}mcp\`), or send \`POST ${home}api/v2/<operation>\` with JSON and \`Authorization: Bearer scry_…\`, a token from Settings, then Agents. Errors say what happened and what to do: \`{ "error": { "code", "message", "fix" } }\`.

## Read first

- [The skill](${home}skill.md): ${frontmatter.description ?? 'How to quiz someone well and write material that lasts.'}
- [OpenAPI](${home}openapi.json): every operation with its input

${some('Studying and adding', catalog().filter((e) => e.core))}

${some('Everything else', catalog().filter((e) => !e.core))}
`;
  return c.body(text, 200, { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600' });
}
export const skillFile = (c: Web) => c.body(skill, 200, { 'content-type': 'text/markdown; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600' });

/** Scry for programs: MCP in both generations, connecting in the browser, and the pages a program reads first. */
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { everything } from './everything.ts';
import { BORN, shelf } from './learn.db.ts';
import { world, type Person, type World } from './world.ts';

let w: World, p: Person;
beforeAll(async () => { w = await world(); p = await w.person('someone@example.test'); }, 60_000);
afterAll(() => w.stop());

type Json = Record<string, any>;
const META = 'io.modelcontextprotocol/', VERSION = '2026-07-28';
interface Reply { status: number; headers: Headers; body: Json }
const post = async (token: string, body: unknown, headers: Record<string, string> = {}): Promise<Reply> => { const r = await fetch(w.url + 'mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }), text = await r.text(); return { status: r.status, headers: r.headers, body: text ? JSON.parse(text) : null }; };
let n = 0;
/** As a client of today sends it. */
const modern = (token: string, method: string, params: Json = {}, over: { headers?: Record<string, string>; meta?: Json } = {}) => {
  const name = params.name ?? params.uri;
  return post(token, { jsonrpc: '2.0', id: ++n, method, params: { ...params, _meta: { [META + 'protocolVersion']: VERSION, [META + 'clientInfo']: { name: 'test', version: '1' }, [META + 'clientCapabilities']: {}, ...over.meta } } }, { 'mcp-protocol-version': VERSION, 'mcp-method': method, ...(name && ['tools/call', 'prompts/get', 'resources/read'].includes(method) ? { 'mcp-name': name } : {}), ...over.headers });
};
const tool = async (token: string, name: string, args: Json = {}) => (await modern(token, 'tools/call', { name, arguments: args })).body.result as { content: { type: string; text: string }[]; structuredContent: Json; isError?: boolean };

describe('mcp', () => {
  test('a client of today finds out what there is without shaking hands', async () => {
    const { token } = await p.agent(), d = await modern(token, 'server/discover');
    expect(d.status).toBe(200); expect(d.body.result).toMatchObject({ resultType: 'complete', supportedVersions: expect.arrayContaining([VERSION, '2025-11-25']), cacheScope: 'public', capabilities: { tools: {}, prompts: {}, resources: {}, extensions: { [META + 'skills']: {} } }, _meta: { [META + 'serverInfo']: { name: 'scry' } } });
    expect(d.body.result.instructions.length).toBeLessThan(2000);
    const tools = (await modern(token, 'tools/list')).body.result, names = tools.tools.map((t: Json) => t.name);
    expect(names).toEqual(expect.arrayContaining(['study', 'answer', 'add', 'write_topic', 'library', 'operations', 'run'])); expect(new Set(names).size).toBe(names.length); expect(tools).toMatchObject({ resultType: 'complete', ttlMs: expect.any(Number), cacheScope: 'private' });
    for (const t of tools.tools) { expect(t.name).toMatch(/^[A-Za-z0-9_.-]{1,64}$/); expect(t.inputSchema.type).toBe('object'); expect(t.description.length, t.name).toBeLessThan(2000); expect(t.annotations).toMatchObject({ readOnlyHint: expect.any(Boolean), destructiveHint: expect.any(Boolean) }); }
    expect((await modern(token, 'tools/list')).body.result).toEqual(tools);
    const by = Object.fromEntries(tools.tools.map((t: Json) => [t.name, t.annotations])); expect(by.library.readOnlyHint).toBe(true); expect(by.answer.readOnlyHint).toBe(false);
  });

  test('headers that disagree with the request, old versions and unknown methods are refused as the specification says', async () => {
    const { token } = await p.agent(), code = (r: Reply) => [r.status, r.body.error.code];
    expect(code(await modern(token, 'tools/list', {}, { headers: { 'mcp-method': 'tools/call' } }))).toEqual([400, -32020]);
    expect(code(await modern(token, 'tools/call', { name: 'library' }, { headers: { 'mcp-name': 'remove' } }))).toEqual([400, -32020]);
    expect((await modern(token, 'tools/call', { name: 'library' }, { headers: { 'mcp-name': '=?base64?bGlicmFyeQ==?=' } })).status).toBe(200);
    expect(code(await modern(token, 'tools/list', {}, { headers: { 'mcp-protocol-version': '2025-11-25' } }))).toEqual([400, -32020]);
    const old = await modern(token, 'tools/list', {}, { meta: { [META + 'protocolVersion']: '1900-01-01' }, headers: { 'mcp-protocol-version': '1900-01-01' } }); expect(code(old)).toEqual([400, -32022]); expect(old.body.error.data).toMatchObject({ requested: '1900-01-01', supported: expect.arrayContaining([VERSION]) });
    expect(code(await modern(token, 'tools/list', {}, { meta: { [META + 'clientCapabilities']: undefined } }))).toEqual([400, -32602]);
    expect(code(await modern(token, 'logging/setLevel', { level: 'debug' }))).toEqual([404, -32601]);
    expect(code(await modern(token, 'tools/call', { name: 'nonsense' }))).toEqual([400, -32602]);
    expect(code(await modern(token, 'resources/read', { uri: 'skill://nothing/SKILL.md' }))).toEqual([400, -32602]);
    expect(code(await post(token, 'not json'))).toEqual([400, -32700]);
    for (const method of ['GET', 'DELETE']) expect((await fetch(w.url + 'mcp', { method, headers: { authorization: 'Bearer ' + token } })).status).toBe(405);
    expect((await post(token, { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } })).status).toBe(202);
  });

  test('a client from before shakes hands and goes on, with no session', async () => {
    const { token } = await p.agent();
    for (const [asked, given] of [['2025-06-18', '2025-06-18'], ['2025-11-25', '2025-11-25'], ['2031-01-01', '2025-11-25']]) {
      const hello = await post(token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: asked, capabilities: {}, clientInfo: { name: 'old', version: '1' } } });
      expect(hello.body.result).toMatchObject({ protocolVersion: given, serverInfo: { name: 'scry' }, instructions: expect.any(String) }); expect(hello.headers.get('mcp-session-id')).toBeNull(); expect(hello.body.result.resultType).toBeUndefined();
    }
    const h = { 'mcp-protocol-version': '2025-06-18' };
    expect((await post(token, { jsonrpc: '2.0', method: 'notifications/initialized' }, h)).status).toBe(202);
    expect((await post(token, { jsonrpc: '2.0', id: 2, method: 'ping' }, h)).body.result).toEqual({});
    expect((await post(token, { jsonrpc: '2.0', id: 3, method: 'tools/list' }, h)).body.result.tools.length).toBeGreaterThan(10);
    expect((await post(token, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'starters', arguments: {} } }, h)).body.result.isError).toBeUndefined();
    const both = await post(token, [{ jsonrpc: '2.0', id: 5, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 6, method: 'prompts/list' }]); expect(both.body.map((r: Json) => r.id)).toEqual([5, 6]);
    const unknown = await post(token, { jsonrpc: '2.0', id: 7, method: 'nothing/here' }, h); expect([unknown.status, unknown.body.error.code]).toEqual([200, -32601]);
  });

  test('the skill and two prompts', async () => {
    const { token } = await p.agent(), read = (await modern(token, 'resources/read', { uri: 'skill://scry/SKILL.md' })).body.result.contents[0], file = await (await fetch(w.url + 'skill.md')).text();
    expect(read).toMatchObject({ mimeType: 'text/markdown', text: file });
    const [s] = (await modern(token, 'skills/list')).body.result.skills; expect(s).toMatchObject({ uri: 'skill://scry/SKILL.md', frontmatter: { name: 'scry', description: expect.any(String) }, resources: [{ digest: 'sha256:' + createHash('sha256').update(file).digest('hex'), size: Buffer.byteLength(file) }] });
    expect((await modern(token, 'skills/get', { uri: s.uri })).body.result.skill).toEqual(s);
    expect((await modern(token, 'prompts/list')).body.result.prompts.map((x: Json) => x.name)).toEqual(['quiz', 'teach']);
    const quiz = (await modern(token, 'prompts/get', { name: 'quiz', arguments: { minutes: '5' } })).body.result.messages; expect(quiz[0].content.text).toContain('5 minutes'); expect(quiz[1].content.resource.text).toBe(file);
    expect((await modern(token, 'prompts/get', { name: 'teach' })).body.error.code).toBe(-32602);
  });

  test('everything that is not a tool is listed, described and run', async () => {
    const { token } = await p.agent(), all = await tool(token, 'operations'), names = all.structuredContent.operations.map((o: Json) => o.name) as string[];
    expect(names).toEqual(expect.arrayContaining(['history', 'write_question', 'remove'])); expect(names).not.toContain('study');
    const one = await tool(token, 'operations', { name: 'remove' }); expect(one.structuredContent.input.properties.ids).toBeTruthy(); expect(one.content[0]!.text).toContain('`run`, name: "remove"');
    const made = await tool(token, 'write_topic', { title: 'Tides', ideas: [{ title: 'The Moon pulls', claim: 'The Moon raises the sea on the side facing it.' }] }), idea = made.structuredContent.ideas[0]; expect(made.content[0]!.text).toMatch(/Change \d+: `undo` with event: \d+ takes it back/);
    const more = await tool(token, 'run', { name: 'write_question', input: { idea, prompt: 'What raises the sea?', answer: 'The Moon' } }); expect(more.structuredContent.question).toMatch(/^q_/);
    // Put flat, or as text: understood all the same.
    expect((await tool(token, 'run', { name: 'remove', ids: [more.structuredContent.question] })).isError).toBeUndefined(); expect((await tool(token, 'run', { name: 'remove', input: JSON.stringify({ ids: [idea] }) })).isError).toBeUndefined();
  });

  test('practice shows the latest recorded lesson in words and data without giving away the answer', async () => {
    const learner = await w.person(), { token } = await learner.agent(false), put = shelf(w.db, learner.id, BORN);
    const id = await put.idea('i_springs', await put.topic('t_springs'));
    await put.question('q_springs', id, { kind: 'recall', long: false, accept: ['seventeen'] }, { prompt: 'How many springs?', answer: 'seventeen' });
    const practice = () => tool(token, 'idea', { id, practice: true });
    const before = await practice();
    expect(before.content[0]!.text).not.toContain('Last lesson');
    expect(before.structuredContent).not.toHaveProperty('lastLessonAt');

    const latest = Date.UTC(2026, 0, 1, 12, 34, 56);
    for (const at of [BORN, latest]) await learner.call('learned', { idea: id, at });
    const result = await practice();
    expect(result.structuredContent.lastLessonAt).toBe('2026-01-01T12:34Z');
    expect(result.content[0]!.text).toContain('Last lesson on 2026-01-01T12:34Z');
    expect(result.content[0]!.text).toContain('How many springs?');
    expect(JSON.stringify(result)).not.toContain('seventeen');
    const ordinary = await tool(token, 'idea', { id });
    expect(ordinary.content[0]!.text).not.toContain('Last lesson');
    expect(ordinary.structuredContent).not.toHaveProperty('lastLessonAt');
  });

  test('choices and steps come mixed, and a number means what was shown', async () => {
    const { token } = await p.agent(), colours = ['Viridian', 'Ochre', 'Vermilion', 'Ultramarine', 'Magenta', 'Violet'], steps = ['Dig a hole', 'Lay the pipe', 'Fill it in', 'Sow the grass'];
    const made = await tool(token, 'write_topic', { title: 'Doors', ideas: [...colours.map((c, k) => ({ title: `Door ${k + 1}`, claim: `Door ${k + 1} is ${c}.`, questions: [{ prompt: `What colour is door ${k + 1}?`, answer: c, rung: 1, body: { kind: 'choose', right: 0, options: [c, `Not ${c}`, `Nearly ${c}`].map((text) => ({ text })) } }] })), { title: 'A drain', claim: 'It goes in before the grass.', questions: [{ prompt: 'Put them in order.', answer: steps.join(', '), body: { kind: 'order', items: steps } }] }] }), places: number[] = [];
    for (const [k, c] of colours.entries()) {
      const q = (await tool(token, 'idea', { id: made.structuredContent.ideas[k] })).structuredContent.questions[0], at = q.body.options.indexOf(c), pick = k % 2 ? at : (at + 1) % 3; places.push(at); expect(q.body).not.toHaveProperty('right');
      const a = await tool(token, 'answer', { question: q.id, reply: { pick: [pick], how: 'chosen' } }); expect(a.structuredContent.outcome).toBe(k % 2 ? 'right' : 'miss');
      // A miss is asked again today. The day it would come back otherwise is not what to tell them.
      expect(a.structuredContent.due).toMatch(k % 2 ? /^(tomorrow|in \d+ days)$/ : /^in a few minutes$/); expect(a.content[0]!.text).toContain(`It comes back ${a.structuredContent.due}.`);
      const open = (await tool(token, 'idea', { id: made.structuredContent.ideas[k] })).structuredContent.questions[0].body; expect(open.options[open.right].text).toBe(c); expect(open.right).toBe(at);
    }
    expect(new Set(places).size).toBeGreaterThan(1);
    const q = (await tool(token, 'idea', { id: made.structuredContent.ideas[6] })).structuredContent.questions[0]; expect(q.body.items).not.toEqual(steps);
    expect((await tool(token, 'answer', { question: q.id, reply: { pick: steps.map((s) => q.body.items.indexOf(s)), how: 'ordered' } })).structuredContent.outcome).toBe('right');
  });

  test('what can only be drawn or pointed at is passed over, and said when nothing else is left', async () => {
    const q = await w.person(), { token } = await q.agent(), made = await tool(token, 'write_topic', { title: 'Benzene', ideas: [{ title: 'The Ring', claim: 'It is six carbons in a ring.', questions: [{ prompt: 'Draw the ring.', answer: 'A hexagon', body: { kind: 'draw', expect: 'Six carbons in a hexagon' } }] }, { title: 'Its Smell', claim: 'It smells sweet.', questions: [{ prompt: 'How does benzene smell?', answer: 'Sweet' }] }] }), ideas = made.structuredContent.ideas as string[];
    const due = (id: string, days: number) => w.db.prepare('INSERT INTO memory(idea,owner,s,f,d,state,step,at,due,reps,rung) VALUES(?,?,3,1,5,2,0,?,?,2,3)').bind(id, q.id, Date.now() - 5 * 86_400_000, Date.now() - days * 86_400_000).run(); await w.db.prepare('UPDATE idea SET taught_at=1 WHERE owner=?').bind(q.id).run(); await due(ideas[0]!, 3); await due(ideas[1]!, 1);
    // Asked for a single step, which cannot be put in words, it looks further.
    expect((await tool(token, 'study', { n: 1 })).structuredContent.steps[0].question.prompt).toBe('How does benzene smell?');
    const one = await tool(token, 'study'); expect(one.structuredContent).toMatchObject({ steps: [{ question: { prompt: 'How does benzene smell?' } }], after: '1 more' }); expect(one.content[0]!.text).not.toMatch(/Draw/); await tool(token, 'answer', { question: one.structuredContent.steps[0].question.id, reply: { text: 'sweet' } });
    const left = await tool(token, 'study'); expect(left.structuredContent).toMatchObject({ steps: [], after: '1 in the app' }); expect(left.content[0]!.text).toContain(`one more waits for them at ${w.url}study`);
  });

  test('nothing to do is not the same as done', async () => {
    const q = await w.person(), { token } = await q.agent(), say = async () => (await tool(token, 'study')).content[0]!.text;
    expect(await say()).toBe('Nothing to go over right now.\n\nTell them so. If they want more, ask what they would like to know next, and `add` it.');
    const made = await tool(token, 'write_topic', { title: 'Benzene', ideas: [{ title: 'Its Smell', claim: 'It smells sweet.', questions: [{ prompt: 'How does benzene smell?', answer: 'Sweet' }] }] }), idea = made.structuredContent.ideas[0] as string;
    await tool(token, 'run', { name: 'learned', input: { idea } }); await tool(token, 'answer', { question: (await tool(token, 'idea', { id: idea })).structuredContent.questions[0].id, reply: { text: 'sweet' } });
    expect(await say()).toMatch(/^Done for today\. Today so far: 1 answer and 1 new idea\. The next question comes (tomorrow|in \d+ days)\.\n\nTell them what they kept, and stop\. If they want more, /);
  });

  test('a lesson to teach comes in words, without its drawings', async () => {
    const q = await w.person('drawn@example.test'), { token } = await q.agent(); await everything(w.db, q.id, Date.now());
    const first = (await tool(token, 'topic', { id: 't_everything0' })).structuredContent.ideas[0]; expect(first).not.toHaveProperty('topic'); expect(first.strength).toBe('not learned yet');
    const whole = JSON.stringify([await tool(token, 'topic', { id: 't_everything0' }), await tool(token, 'idea', { id: first.id }), await tool(token, 'study')]); expect(whole).not.toMatch(/<svg|<path|<g /); expect(whole.length).toBeLessThan(40_000);
    const l = (await tool(token, 'idea', { id: first.id })).structuredContent.lessons[0]; expect(l.body.steps[0].say).toBeTruthy(); expect(JSON.stringify((await tool(token, 'run', { name: 'lesson', input: { id: l.id } })).structuredContent)).toMatch(/<(g|path|circle)/);
  });

  test('a mistake says what to do instead', async () => {
    const { token } = await p.agent(), says = async (name: string, args: Json) => { const r = await tool(token, name, args); expect(r.isError).toBe(true); return r.content[0]!.text; };
    expect(await says('topic', { topic: 't_x' })).toMatch(/does not take `topic`.*It takes: id \(required\)/); expect(await says('topic', { id: 't_nothing' })).toMatch(/no topic t_nothing.*library/);
    expect(await says('run', { name: 'archve' })).toMatch(/no operation called archve/); expect(await says('run', { name: 'write-question' })).toMatch(/Did you mean write_question/); expect(await says('search', {})).toMatch(/It takes: q \(required\)/);
    const looker = await p.agent(false); expect((await tool(looker.token, 'add', { wish: 'Tides' })).content[0]!.text).toMatch(/can read but not write/);
    expect((await modern(looker.token, 'tools/list')).body.result.tools.map((t: Json) => t.name)).not.toContain('add');
  });
});

describe('a page inside the conversation', () => {
  const MIME = 'text/html;profile=mcp-app', shows = { [META + 'clientCapabilities']: { extensions: { [META + 'ui']: { mimeTypes: [MIME] } } } }, read = async (token: string, uri: string) => (await modern(token, 'resources/read', { uri })).body;
  const learning = async () => {
    const who = await w.person(), { token } = await who.agent(), made = await tool(token, 'write_topic', { title: 'Letters', kind: 'set', ideas: [{ title: 'T', claim: 'T is Tango.', text: 'T is Tango, like the dance.', kind: 'symbol', glyph: 'T', questions: [{ rung: 3, prompt: 'What is the word for T?', answer: 'Tango' }] }, { title: 'Radio', claim: 'Letters that sound alike are lost on a bad line.' }] }), [idea, drawn] = made.structuredContent.ideas as [string, string];
    await w.settled(); await w.db.prepare('UPDATE idea SET picture=NULL WHERE id=?').bind(idea).run(); await who.call('learned', { idea }); return { token, idea, drawn };
  };
  test('one page for everyone, with everything it needs written into it', async () => {
    const { token } = await p.agent(), study = (await modern(token, 'tools/list')).body.result.tools.find((t: Json) => t.name === 'study'), uri = study._meta.ui.resourceUri; expect(uri).toMatch(/^ui:\/\//);
    const { result } = await read(token, uri), page = result.contents[0]; expect(page).toMatchObject({ uri, mimeType: MIME, _meta: { ui: { prefersBorder: true } } }); expect(result.cacheScope).toBe('public');
    expect(page.text).toMatch(/^<!doctype html>/); expect(page.text).toContain('gl_Position'); expect(page.text).not.toContain('/*SCRY*/'); expect(page.text.length).toBeLessThan(60_000);
    // It may load nothing from anywhere, and both of its scripts have to be ones a browser can read.
    expect(page.text.match(/(?:src|href)=|@import|\burl\(/g)).toBeNull(); const scripts = [...page.text.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!); expect(scripts).toHaveLength(2); for (const s of scripts) await transform(s, { loader: 'js', format: 'esm' });
  });
  test('whoever can show it is told to leave the question to it, in both generations', async () => {
    const { token } = await learning(), text = (r: Reply) => r.body.result.content[0].text as string, call = { name: 'study', arguments: {} };
    expect(text(await modern(token, 'tools/call', call))).toMatch(/^Ask this/); expect(text(await modern(token, 'tools/call', call, { meta: shows }))).toMatch(/^They see this now[\s\S]*Do not ask it again/);
    const hello = await post(token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: shows[META + 'clientCapabilities'], clientInfo: { name: 'chat', version: '1' } } }), session = hello.headers.get('mcp-session-id')!; expect(session).toMatch(/^[\x21-\x7e]{20,}$/);
    const later = (headers: Json) => post(token, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: call }, { 'mcp-protocol-version': '2025-11-25', ...headers }); expect(text(await later({ 'mcp-session-id': session }))).toMatch(/^They see this now/); expect(text(await later({}))).toMatch(/^Ask this/);
  });
  test('a picture is brought in grains, and a letter only after the answer', async () => {
    const { token, idea, drawn } = await learning(), of = async (t: string, id: string, mode = 'ink') => { const r = await read(t, `scry://picture/${id}/${mode}`); return r.error ? r.error.code : { ...JSON.parse(r.result.contents[0].text), keep: r.result.cacheScope }; }, steps = (await tool(token, 'study')).structuredContent.steps;
    expect(steps[0].question.prompt).toBe('What is the word for T?'); expect(await of(token, idea)).toEqual({ ink: expect.any(String), keep: 'private' });
    await tool(token, 'answer', { question: steps[0].question.id, reply: { text: 'tango' } }); expect(await of(token, idea)).toMatchObject({ letter: 'T' });
    const { grains } = await of(token, drawn, 'glow'); expect(Buffer.from(grains, 'base64').length / 8).toBe(6000);
    const other = await (await w.person()).agent(); expect(await of(other.token, idea)).toBe(-32602); expect(await of(token, idea, 'anything')).toBe(-32602);
  });
});

describe('the skill', () => {
  const skill = readFileSync(new URL('../skills/scry/SKILL.md', import.meta.url), 'utf8');
  test('its example is taken without one doubt', async () => {
    const { token } = await (await w.person()).agent(), topic = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(skill)![1]!) as Json, made = await tool(token, 'write_topic', topic);
    expect(made.isError, made.content[0]?.text).toBeUndefined(); expect(made.structuredContent.doubts ?? []).toEqual([]); expect(made.structuredContent.ideas).toHaveLength(2);
    // By its own rules: 60 to 110 words a lesson, three to five questions, each on its own rung.
    for (const i of topic.ideas) { const n = i.text.split(/\s+/).length; expect(n, i.title).toBeGreaterThanOrEqual(60); expect(n, i.title).toBeLessThanOrEqual(110); const rungs = i.questions.map((q: Json) => q.rung); expect(rungs.length).toBeGreaterThanOrEqual(3); expect(new Set(rungs).size).toBe(rungs.length); }
  });
  test('everything it names exists', async () => {
    const api = (await (await fetch(w.url + 'openapi.json')).json()) as Json, ops = Object.keys(api.paths).map((k) => k.split('/').at(-1)!), names = new Set<string>();
    const dig = (v: unknown): void => { if (Array.isArray(v)) v.forEach(dig); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'properties') Object.keys(x as Json).forEach((n) => names.add(n)); dig(x); } }; dig(api);
    const said = [...new Set([...skill.replace(/```[\s\S]*?```/g, '').matchAll(/`([a-z_]+)`/g)].map((m) => m[1]!))], results = ['steps', 'prompt', 'media', 'fix', 'doubts', 'waiting', 'hidden', 'operations', 'run'];
    expect(said.length).toBeGreaterThan(20); expect(said.filter((s) => !ops.includes(s) && !names.has(s) && !results.includes(s))).toEqual([]);
  });
});

describe('connecting', () => {
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url'), home = 'http://127.0.0.1:51234/callback';
  const form = (path: string, body: Record<string, string>) => fetch(w.url + path, { method: 'POST', body: new URLSearchParams(body) });
  const register = async (redirects = ['http://127.0.0.1/callback']) => (await (await fetch(w.url + 'api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude Code', redirect_uris: redirects, token_endpoint_auth_method: 'none' }) })).json()) as Json;
  const ask = (client: string, over: Record<string, string> = {}) => 'api/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: home, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', scope: 'read write', resource: w.url + 'mcp', ...over });
  const say = (path: string, body: Record<string, string>) => p.raw(path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });
  const codeFrom = async (client: string, over: Record<string, string> = {}, yes = 'allow') => { const r = await say(ask(client, over), { do: yes }), to = new URL(r.headers.get('location')!); expect(r.status).toBe(303); expect(to.searchParams.get('iss')).toBe(w.url.slice(0, -1)); expect(to.searchParams.get('state')).toBe('xyz'); return to.searchParams; };
  const connect = async (yes = 'allow') => { const { client_id } = await register(), code = (await codeFrom(client_id, {}, yes)).get('code')!, r = await form('api/oauth/token', { grant_type: 'authorization_code', code, client_id, redirect_uri: home, code_verifier: verifier, resource: w.url + 'mcp' }); expect(r.status).toBe(200); return { client: client_id as string, code, ...((await r.json()) as Json) } as Json & { client: string; code: string }; };

  test('one tap from nothing to a working connection', async () => {
    const shut = await post('', { jsonrpc: '2.0', id: 1, method: 'tools/list' }), where = /resource_metadata="([^"]+)"/.exec(shut.headers.get('www-authenticate')!)![1]!; expect(shut.status).toBe(401);
    const about = (await (await fetch(where)).json()) as Json; expect(about).toMatchObject({ resource: w.url + 'mcp', authorization_servers: [w.url.slice(0, -1)] });
    for (const doc of ['oauth-authorization-server', 'openid-configuration']) expect(await (await fetch(`${about.authorization_servers[0]}/.well-known/${doc}`)).json()).toMatchObject({ issuer: about.authorization_servers[0], code_challenge_methods_supported: ['S256'], client_id_metadata_document_supported: true, registration_endpoint: expect.any(String) });
    const { client_id } = await register(), page = await p.raw(ask(client_id)), html = await page.text(); expect(html).toContain('Connect Claude Code?'); expect(html).toContain('a program on this computer'); expect(page.headers.get('x-frame-options')).toBe('DENY');
    const keys = await connect(); expect(keys).toMatchObject({ token_type: 'Bearer', scope: 'read write', expires_in: 28_800 });
    expect((await tool(keys.access_token, 'me')).structuredContent.email).toBe(p.email);
    expect((await p.call('me', {})).agents).toContainEqual(expect.objectContaining({ name: 'Claude Code', writes: true }));
    // Good for /mcp and nothing else.
    expect((await fetch(w.url + 'api/v2/library', { method: 'POST', headers: { authorization: 'Bearer ' + keys.access_token, 'content-type': 'application/json' }, body: '{}' })).status).toBe(401);
  });

  test('keys turn over, and a copied one closes the connection', async () => {
    const k = await connect(), again = (refresh_token: string) => form('api/oauth/token', { grant_type: 'refresh_token', refresh_token, client_id: k.client }), second = (await (await again(k.refresh_token)).json()) as Json;
    expect((await tool(second.access_token, 'starters')).isError).toBeUndefined();
    expect((await again(k.refresh_token)).status).toBe(200);                                                         // two windows at the same moment
    await w.db.prepare('UPDATE connection_key SET used=used-600000 WHERE used>0').run();
    const stolen = await again(k.refresh_token); expect([stolen.status, ((await stolen.json()) as Json).error]).toEqual([400, 'invalid_grant']);
    expect((await post(second.access_token, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401); expect((await again(second.refresh_token)).status).toBe(400);
  });

  test('a code works once, for the program it was given to', async () => {
    const { client_id } = await register(), take = (code: string, over: Record<string, string> = {}) => form('api/oauth/token', { grant_type: 'authorization_code', code, client_id, redirect_uri: home, code_verifier: verifier, ...over });
    const code = (await codeFrom(client_id)).get('code')!;
    expect((await take(code, { code_verifier: 'x'.repeat(43) })).status).toBe(400); expect((await take(code, { client_id: 'app_other' })).status).toBe(400); expect((await take(code, { redirect_uri: 'http://127.0.0.1:1/other' })).status).toBe(400); expect((await take(code, { resource: 'https://elsewhere.example/mcp' })).status).toBe(400);
    const keys = (await (await take(code)).json()) as Json; expect((await post(keys.access_token, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(200);
    expect((await take(code)).status).toBe(400); expect((await post(keys.access_token, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);
  });

  test('looking only, saying no, and taking it back in Settings', async () => {
    const look = await connect('look'); expect(look.scope).toBe('read'); expect((await tool(look.access_token, 'set_prefs', { minutes: 5 })).isError).toBe(true);
    const { client_id } = await register(); expect((await codeFrom(client_id, {}, 'no')).get('error')).toBe('access_denied');
    const k = await connect(), mine = (await p.call('me', {})).agents.at(-1)!; await p.call('revoke_token', { id: mine.id }); expect((await post(k.access_token, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);
    const out = await connect(); await form('api/oauth/revoke', { token: out.refresh_token }); expect((await post(out.access_token, { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);
  });

  test('what looks like a trick stays on the page', async () => {
    const { client_id } = await register(), at = async (path: string) => { const r = await p.raw(path); return [r.status, r.headers.get('location')] as const; };
    for (const bad of ['https://evil.example/callback', 'http://127.0.0.1:9/other', 'javascript:alert(1)', 'http://127.0.0.1.evil.example/callback']) expect(await at(ask(client_id, { redirect_uri: bad }))).toEqual([400, null]);
    expect((await fetch(w.url + 'api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'x', redirect_uris: ['http://example.com/cb'] }) })).status).toBe(400);
    for (const inside of ['https://localhost/x', 'https://10.0.0.1/x', 'https://printer.local/x', 'http://example.com/x', 'https://a.test/x']) expect(await at(ask(inside))).toEqual([400, null]);
    const [status, to] = await at(ask(client_id, { code_challenge_method: 'plain' })); expect(status).toBe(302); expect(new URL(to!).searchParams.get('error')).toBe('invalid_request');
    // Another page cannot press the button for them, and nothing on the web may call /mcp.
    expect((await p.raw(ask(client_id), { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, body: 'do=allow' })).headers.get('location')).toBeNull();
    const { token } = await p.agent(); expect((await post(token, { jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'https://evil.example' })).status).toBe(403); expect((await post(token, { jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'http://localhost:6274' })).status).toBe(200);
    const html = await (await p.raw('api/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id: (await register(['http://127.0.0.1/callback'])).client_id, redirect_uri: home, code_challenge: challenge, code_challenge_method: 'S256' }))).text(); expect(html).not.toContain('<script');
  });

  test('signed out, the same page signs them in first', async () => {
    const { client_id } = await register(), path = ask(client_id), email = 'new@example.test'; let cookie = '';
    const go = async (body?: Record<string, string>) => { const r = await fetch(w.url + path, { redirect: 'manual', method: body ? 'POST' : 'GET', headers: { ...(cookie ? { cookie } : {}), ...(body ? { origin: w.url.slice(0, -1), 'content-type': 'application/x-www-form-urlencoded' } : {}) }, ...(body ? { body: new URLSearchParams(body).toString() } : {}) }), set = r.headers.getSetCookie(); if (set.length) cookie = set.map((s) => s.split(';')[0]).join('; '); return { status: r.status, to: r.headers.get('location'), html: await r.text() }; };
    expect((await go()).html).toContain('Sign in to connect Claude Code');
    const sent = await go({ email }), code = /name="code"[^>]*value="(\d{6})"/.exec(sent.html)![1]!; expect((await go({ email, code: code === '000000' ? '000001' : '000000' })).html).toContain('did not work');
    const back = await go({ email, code }); expect(back.status).toBe(303); expect(back.to).toBe(w.url + path); expect((await go()).html).toContain('Signed in as new@example.test');
  });
});

test('the pages a program reads first are written from the operations', async () => {
  const open = (await (await fetch(w.url + 'openapi.json')).json()) as Json, all = ((await (await fetch(w.url + 'api/v2')).json()) as Json).operations.map((o: Json) => o.name) as string[];
  expect(Object.keys(open.paths).sort()).toEqual(all.map((o) => `/api/v2/${o}`).sort()); expect(open.paths['/api/v2/study'].post.requestBody.content['application/json'].schema.type).toBe('object');
  const idea = open.components.schemas.IdeaResponse;
  expect(idea.properties.lastLessonAt).toMatchObject({ type: 'integer' });
  expect(idea.required).not.toContain('lastLessonAt');
  const text = await (await fetch(w.url + 'llms.txt')).text(); for (const o of all) expect(text).toContain(`[${o}]`); expect(text).toContain('claude mcp add');
});

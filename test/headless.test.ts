/** Headless-by-Default contract tests: OpenAPI 3.1.0, /llms.txt, auth/ownership isolation, offline correction sync, and a zero-spend deterministic study lifecycle. */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { DAY } from '../src/shared/memory.ts';
import { world, type Person, type World } from './world.ts';

type Json = Record<string, any>;

let w: World;
let alice: Person;
let bob: Person;

beforeAll(async () => {
  // Empty OPENROUTER_API_KEY guarantees zero external/model spend even for background jobs.
  w = await world({ OPENROUTER_API_KEY: '' });
  alice = await w.person('alice-headless@example.test');
  bob = await w.person('bob-headless@example.test');
}, 60_000);

afterAll(() => w?.stop());

/** Call any HTTP endpoint directly with raw fetch (no test helper shortcuts). */
async function http(path: string, init: RequestInit = {}) {
  const r = await fetch(new URL(path.replace(/^\//, ''), w.url), { redirect: 'manual', ...init });
  const text = await r.text();
  let json: Json | null = null;
  try {
    json = text ? (JSON.parse(text) as Json) : null;
  } catch {
    json = null;
  }
  return { status: r.status, headers: r.headers, text, json };
}

/** Validate a live JSON object against a simplified OpenAPI 3.1.0 schema in components.schemas. */
function assertMatchesSchema(value: unknown, schema: Json, schemas: Record<string, Json>, at = '$') {
  if (schema.$ref) {
    const name = String(schema.$ref).replace('#/components/schemas/', '');
    expect(schemas[name], `${at}: missing $ref ${schema.$ref}`).toBeDefined();
    assertMatchesSchema(value, schemas[name]!, schemas, at);
    return;
  }
  if (schema.anyOf) {
    const ok = (schema.anyOf as Json[]).some((branch) => {
      try {
        assertMatchesSchema(value, branch, schemas, at);
        return true;
      } catch {
        return false;
      }
    });
    expect(ok, `${at}: value did not match anyOf`).toBe(true);
    return;
  }
  if (schema.oneOf) {
    const matches = (schema.oneOf as Json[]).filter((branch) => {
      try {
        assertMatchesSchema(value, branch, schemas, at);
        return true;
      } catch {
        return false;
      }
    });
    expect(matches.length, `${at}: expected exactly 1 oneOf branch match, got ${matches.length}`).toBe(1);
    return;
  }
  const types = Array.isArray(schema.type) ? (schema.type as string[]) : schema.type ? [schema.type as string] : [];
  if (types.length) {
    const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'number' && Number.isInteger(value) ? 'integer' : typeof value;
    const matches = types.includes(actual) || (actual === 'integer' && types.includes('number'));
    expect(matches, `${at}: expected ${types.join('|')}, got ${actual} (${JSON.stringify(value)})`).toBe(true);
  }
  if (schema.const !== undefined) expect(value, at).toBe(schema.const);
  if (schema.enum) expect(schema.enum, at).toContain(value);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const req of (schema.required ?? []) as string[]) {
      expect(Object.prototype.hasOwnProperty.call(obj, req), `${at}: missing required property "${req}"`).toBe(true);
    }
    for (const [k, propSchema] of Object.entries((schema.properties ?? {}) as Record<string, Json>)) {
      if (obj[k] !== undefined) assertMatchesSchema(obj[k], propSchema, schemas, `${at}.${k}`);
    }
  }
  if (Array.isArray(value) && schema.items) {
    for (let i = 0; i < value.length; i++) assertMatchesSchema(value[i], schema.items as Json, schemas, `${at}[${i}]`);
  }
}

describe('OpenAPI 3.1.0 contract (/openapi.json)', () => {
  test('serves a structurally valid OpenAPI 3.1.0 specification matching live route handlers', async () => {
    const res = await http('/openapi.json');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/application\/json/i);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');

    const doc = res.json!;
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info).toMatchObject({ title: 'Scry', version: expect.stringMatching(/^\d+\.\d+\.\d+/) });
    expect(doc.servers?.[0]?.url).toBe(w.url.replace(/\/$/, ''));
    expect(doc.components?.securitySchemes?.token).toMatchObject({ type: 'http', scheme: 'bearer' });
    expect(doc.components?.securitySchemes?.session).toMatchObject({ type: 'apiKey', in: 'cookie' });
    expect(doc.security).toEqual(expect.arrayContaining([{ token: [] }, { session: [] }]));

    const schemas = doc.components.schemas as Record<string, Json>;
    expect(schemas.Fault).toBeDefined();
    expect(schemas.HealthResponse).toBeDefined();
    expect(schemas.StudyResponse).toBeDefined();
    expect(schemas.AnswerResult).toBeDefined();
    expect(schemas.MeResponse).toBeDefined();

    // Every path matches GET /api/v2 live operation registry 1-to-1.
    const index = (await http('/api/v2')).json!;
    const liveOps = index.operations as { name: string; summary: string; writes: boolean }[];
    expect(Object.keys(doc.paths).sort()).toEqual(liveOps.map((o) => `/api/v2/${o.name}`).sort());

    const seenOpIds = new Set<string>();
    const expectedErrors = ['400', '401', '402', '403', '404', '409', '413', '429', '502', '503'];

    for (const op of liveOps) {
      const item = doc.paths[`/api/v2/${op.name}`] as Json;
      expect(item.post, op.name).toBeDefined();
      expect(item.post.operationId).toBe(op.name);
      expect(seenOpIds.has(item.post.operationId)).toBe(false);
      seenOpIds.add(item.post.operationId);
      expect(item.post.requestBody?.content?.['application/json']?.schema?.type).toBe('object');
      expect(item.post.responses?.['200']).toBeDefined();
      for (const code of expectedErrors) {
        expect(item.post.responses?.[code]?.content?.['application/json']?.schema?.$ref, `${op.name}:${code}`).toBe('#/components/schemas/Fault');
      }
      if (!op.writes) {
        expect(item.get, `${op.name} read op should document GET`).toBeDefined();
        expect(item.get.operationId).toBe(`${op.name}_get`);
        expect(seenOpIds.has(item.get.operationId)).toBe(false);
        seenOpIds.add(item.get.operationId);
        expect(item.get.parameters.map((p: Json) => p.name)).toEqual(['input']);
      } else {
        expect(item.get, `${op.name} write op should not expose GET execution`).toBeUndefined();
      }
    }

    // Recursively verify zero OpenAPI 3.0-only `nullable` keys, zero stray `$schema`, and every `$ref` resolves cleanly.
    const walk = (node: unknown, path: string) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach((x, i) => walk(x, `${path}[${i}]`));
        return;
      }
      for (const [k, v] of Object.entries(node as Json)) {
        expect(k, `${path} uses OpenAPI 3.0 nullable instead of 3.1 type array / anyOf`).not.toBe('nullable');
        expect(k, `${path} leaks JSON Schema $schema`).not.toBe('$schema');
        if (k === '$ref') {
          expect(String(v), path).toMatch(/^#\/components\/schemas\/[A-Za-z0-9_]+$/);
          const name = String(v).slice('#/components/schemas/'.length);
          expect(schemas[name], `${path} unresolved ref ${v}`).toBeDefined();
        }
        walk(v, `${path}.${k}`);
      }
    };
    walk(doc, '$');

    // Zero bare { type: "object" } placeholders anywhere inside components.schemas (ensures generated clients have full typed fields).
    const checkNoBareObject = (node: unknown, path: string) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach((x, i) => checkNoBareObject(x, `${path}[${i}]`));
        return;
      }
      const obj = node as Json;
      const isObjType = obj.type === 'object' || (Array.isArray(obj.type) && obj.type.includes('object'));
      if (isObjType) {
        expect(Boolean(obj.properties || obj.additionalProperties), `${path} is a bare object without properties`).toBe(true);
      }
      if (obj.discriminator?.mapping) {
        for (const [key, target] of Object.entries(obj.discriminator.mapping as Record<string, string>)) {
          expect(target, `${path}.discriminator.mapping.${key}`).toMatch(/^#\/components\/schemas\/[A-Za-z0-9_]+$/);
          const name = target.slice('#/components/schemas/'.length);
          expect(schemas[name], `${path} unresolved discriminator target ${target}`).toBeDefined();
        }
      }
      for (const [k, v] of Object.entries(obj)) checkNoBareObject(v, `${path}.${k}`);
    };
    checkNoBareObject(schemas, 'components.schemas');

    // Explicitly verify generated review client essentials: StudyResponse -> Step (AskStep | LearnStep) -> Question (id, prompt, rung, body).
    expect(schemas.Step?.oneOf).toEqual([{ $ref: '#/components/schemas/AskStep' }, { $ref: '#/components/schemas/LearnStep' }]);
    expect(schemas.AskStep?.required).toEqual(expect.arrayContaining(['do', 'because', 'idea', 'topic', 'question']));
    expect(schemas.AskStep?.properties?.question).toEqual({ $ref: '#/components/schemas/Question' });
    expect(schemas.Question?.required).toEqual(expect.arrayContaining(['id', 'rung', 'prompt', 'body']));
    expect(schemas.Question?.properties?.id?.type).toBe('string');
    expect(schemas.Question?.properties?.prompt?.type).toBe('string');
    expect(schemas.Question?.properties?.body).toEqual({ $ref: '#/components/schemas/QuestionBody' });

    // Auxiliary public endpoints in x-endpoints actually respond on the live server.
    const aux = doc['x-endpoints'] as { method: string; path: string; auth: string }[];
    expect(aux.length).toBeGreaterThan(10);
    for (const ep of aux.filter((e) => e.method === 'GET' && e.auth === 'none')) {
      const probePath = ep.path.replace('{op}', 'study');
      const probe = await http(probePath);
      expect(probe.status, ep.path).toBe(200);
    }
  });

  test('live health and error responses match OpenAPI schemas', async () => {
    const schemas = (await http('/openapi.json')).json!.components.schemas as Record<string, Json>;
    for (const path of ['/api/health', '/healthz']) {
      const h = await http(path);
      expect(h.status).toBe(200);
      expect(h.headers.get('cache-control')).toBe('no-store');
      assertMatchesSchema(h.json, schemas.HealthResponse!, schemas, path);
      expect(h.json!.ok).toBe(true);
    }
    const denied = await http('/api/v2/me', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(denied.status).toBe(401);
    assertMatchesSchema(denied.json, schemas.Fault!, schemas, 'POST /api/v2/me (401)');
    expect(denied.json!.error.code).toBe('signed_out');
  });

  test('GET /api/v2/study and other read ops return 401 Fault when unauthenticated or after sign-out', async () => {
    const schemas = (await http('/openapi.json')).json!.components.schemas as Record<string, Json>;

    // Unauthenticated GET on read ops MUST return 401 Fault (never 200 operation description).
    for (const op of ['study', 'me', 'library', 'know', 'history', 'forecast', 'calibration']) {
      const res = await http(`/api/v2/${op}`);
      expect(res.status, `unauthenticated GET /api/v2/${op}`).toBe(401);
      assertMatchesSchema(res.json, schemas.Fault!, schemas, `GET /api/v2/${op} (401)`);
      expect(res.json!.error.code).toBe('signed_out');
    }

    // Explicit ?describe still works without auth for schema discovery.
    const desc = await http('/api/v2/study?describe');
    expect(desc.status).toBe(200);
    expect(desc.json!.name).toBe('study');

    // Cookie sign-in -> GET /api/v2/study returns 200 StudyResponse -> sign-out -> GET /api/v2/study returns 401 Fault (with stale cookie OR no cookie).
    const email = 'signout-check@example.test';
    const origin = w.url.slice(0, -1);
    const otpSent = await http('/api/auth/email-otp/send-verification-otp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ email, type: 'sign-in' }),
    });
    expect(otpSent.status).toBe(200);
    const signedIn = await http('/api/auth/sign-in/email-otp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ email, otp: otpSent.json!.code }),
    });
    expect(signedIn.status).toBe(200);
    const cookie = signedIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    expect(cookie).toContain('better-auth.session_token=');

    const beforeSignOut = await http('/api/v2/study', { headers: { cookie, 'x-scry-tz': 'America/Chicago' } });
    expect(beforeSignOut.status).toBe(200);
    assertMatchesSchema(beforeSignOut.json, schemas.StudyResponse!, schemas, 'GET /api/v2/study (signed in)');

    const signedOut = await http('/api/auth/sign-out', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin },
      body: '{}',
    });
    expect(signedOut.status).toBe(200);

    // After sign-out with stale cookie -> 401 Fault
    const afterWithStaleCookie = await http('/api/v2/study', { headers: { cookie } });
    expect(afterWithStaleCookie.status).toBe(401);
    assertMatchesSchema(afterWithStaleCookie.json, schemas.Fault!, schemas, 'GET /api/v2/study (stale cookie)');
    expect(afterWithStaleCookie.json!.error.code).toBe('signed_out');

    // After sign-out with cookie jar cleared (no cookie, no auth header) -> 401 Fault
    const afterCleared = await http('/api/v2/study');
    expect(afterCleared.status).toBe(401);
    assertMatchesSchema(afterCleared.json, schemas.Fault!, schemas, 'GET /api/v2/study (cleared cookie)');
    expect(afterCleared.json!.error.code).toBe('signed_out');

    // Bearer token sign-out -> 401 Fault with revoked token and without token
    const tempAgent = await alice.agent(false);
    const agentBefore = await http('/api/v2/study', { headers: { authorization: `Bearer ${tempAgent.token}` } });
    expect(agentBefore.status).toBe(200);
    assertMatchesSchema(agentBefore.json, schemas.StudyResponse!, schemas, 'GET /api/v2/study (agent before sign-out)');

    const agentSignOut = await http('/api/auth/sign-out', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tempAgent.token}`, origin },
      body: '{}',
    });
    expect(agentSignOut.status).toBe(200);

    const agentAfter = await http('/api/v2/study', { headers: { authorization: `Bearer ${tempAgent.token}` } });
    expect(agentAfter.status).toBe(401);
    assertMatchesSchema(agentAfter.json, schemas.Fault!, schemas, 'GET /api/v2/study (revoked bearer)');
    expect(agentAfter.json!.error.code).toBe('signed_out');
  });
});

describe('/llms.txt discovery contract', () => {
  test('returns HTTP 200 with accurate endpoint, auth, error, and operation references', async () => {
    const res = await http('/llms.txt');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/plain;\s*charset=utf-8/i);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');

    const text = res.text;
    expect(text).toContain('# Scry');
    expect(text).toContain(`${w.url}openapi.json`);
    expect(text).toContain(`${w.url}skill.md`);
    expect(text).toContain(`${w.url}api/v2`);
    expect(text).toContain(`${w.url}api/health`);
    expect(text).toContain(`${w.url}healthz`);
    expect(text).toContain(`${w.url}mcp`);
    expect(text).toContain('Authorization: Bearer scry_');
    expect(text).toContain('/api/auth/email-otp/send-verification-otp');
    expect(text).toContain('/api/auth/sign-in/email-otp');
    expect(text).toContain('/api/auth/device/code');
    expect(text).toContain('X-Scry-Tz');
    expect(text).toContain('{ "error": { "code", "message", "fix" } }');
    expect(text).toContain('overrule');

    const liveOps = ((await http('/api/v2')).json!.operations as { name: string }[]).map((o) => o.name);
    for (const op of liveOps) expect(text, op).toContain(`[${op}](${w.url}api/v2/${op}?describe)`);

    // Alias /agents.md serves the exact same guide.
    const alias = await http('/agents.md');
    expect(alias.status).toBe(200);
    expect(alias.text).toBe(text);

    // Every discovery endpoint linked from /llms.txt returns HTTP 200.
    for (const path of ['/openapi.json', '/skill.md', '/api/v2', '/api/health', '/healthz', '/.well-known/oauth-authorization-server']) {
      expect((await http(path)).status, path).toBe(200);
    }
  });
});

describe('deterministic headless lifecycle (zero external spend)', () => {
  test('full create deck -> add/edit cards -> due queue -> review grade -> offline correction sync -> stats -> auth/ownership isolation', async () => {
    const schemas = (await http('/openapi.json')).json!.components.schemas as Record<string, Json>;
    const aliceWrite = await alice.agent(true);
    const aliceRead = await alice.agent(false);
    const bobWrite = await bob.agent(true);

    const api = (token: string, op: string, body: unknown = {}, extraHeaders: Record<string, string> = {}) =>
      http(`/api/v2/${op}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
          'x-scry-tz': 'America/Chicago',
          ...extraHeaders,
        },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });

    const beforeModelCalls = w.models.calls.length;

    // 1. Health & session info (POST and GET read forms)
    const health = await http('/api/health');
    expect(health.status).toBe(200);
    expect(health.json!.ok).toBe(true);

    const mePost = await api(aliceWrite.token, 'me', {});
    expect(mePost.status).toBe(200);
    assertMatchesSchema(mePost.json, schemas.MeResponse!, schemas, 'me');
    expect(mePost.json!.email).toBe('alice-headless@example.test');
    expect(mePost.json!.plan.open).toBe(true);

    const meGet = await http('/api/v2/me', { headers: { authorization: `Bearer ${aliceWrite.token}`, 'x-scry-tz': 'America/Chicago' } });
    expect(meGet.status).toBe(200);
    expect(meGet.json!.email).toBe('alice-headless@example.test');

    // Malformed JSON returns 400 bad_input (never 500) on both POST and GET ?input=...
    const badPost = await api(aliceWrite.token, 'me', '{not-json');
    expect(badPost.status).toBe(400);
    assertMatchesSchema(badPost.json, schemas.Fault!, schemas, 'badPost');
    expect(badPost.json!.error.code).toBe('bad_input');

    const badArray = await api(aliceWrite.token, 'me', '[1,2,3]');
    expect(badArray.status).toBe(400);
    expect(badArray.json!.error.code).toBe('bad_input');

    const badGet = await http('/api/v2/library?input=%7Bbroken', { headers: { authorization: `Bearer ${aliceWrite.token}` } });
    expect(badGet.status).toBe(400);
    assertMatchesSchema(badGet.json, schemas.Fault!, schemas, 'badGet');
    expect(badGet.json!.error.code).toBe('bad_input');

    // 2. Create deck (topic) with deterministic cards (kind: 'symbol' avoids background picture generation)
    const created = await api(aliceWrite.token, 'write_topic', {
      title: 'Greek Letters',
      about: 'Recognise and name Greek letters used in maths.',
      kind: 'set',
      keep: 0.9,
      start: true,
      ideas: [
        {
          title: 'Alpha',
          claim: 'α is the first letter of the Greek alphabet, called alpha.',
          text: 'The lowercase letter α (alpha) begins the Greek alphabet and often denotes angles or significance levels.',
          kind: 'symbol',
          glyph: 'α',
          questions: [
            {
              prompt: 'What is the name of the Greek letter α?',
              answer: 'alpha',
              parts: [{ says: 'alpha', core: true }],
              why: 'Alpha is the first letter of the Greek alphabet.',
              rung: 3,
              body: { kind: 'recall', accept: ['Alpha'], long: false },
            },
          ],
        },
        {
          title: 'Beta',
          claim: 'β is the second letter of the Greek alphabet, called beta.',
          text: 'The lowercase letter β (beta) follows alpha in the Greek alphabet.',
          kind: 'symbol',
          glyph: 'β',
          questions: [
            {
              prompt: 'Which letter is β?',
              answer: 'beta',
              parts: [{ says: 'beta', core: true }],
              why: 'Beta is the second letter of the Greek alphabet.',
              rung: 1,
              body: {
                kind: 'choose',
                options: [
                  { text: 'alpha', note: 'Alpha is α.' },
                  { text: 'beta', note: '' },
                  { text: 'gamma', note: 'Gamma is γ.' },
                ],
                right: 1,
              },
            },
          ],
        },
      ],
    });
    expect(created.status).toBe(200);
    assertMatchesSchema(created.json, schemas.WriteTopicResponse!, schemas, 'write_topic');
    const topicId = created.json!.topic as string;
    const [alphaId, betaId] = created.json!.ideas as [string, string];
    expect(topicId).toMatch(/^t_/);
    expect(alphaId).toMatch(/^i_/);
    expect(betaId).toMatch(/^i_/);

    // 3. Add a third card, add a question, edit a card, and update deck metadata
    const addedIdea = await api(aliceWrite.token, 'write_idea', {
      topic: topicId,
      title: 'Gamma',
      claim: 'γ is the third letter of the Greek alphabet, called gamma.',
      text: 'The lowercase letter γ (gamma) is the third letter of the Greek alphabet.',
      kind: 'symbol',
      glyph: 'γ',
      questions: [
        {
          prompt: 'What is the name of the Greek letter γ?',
          answer: 'gamma',
          parts: [{ says: 'gamma', core: true }],
          why: 'Gamma follows beta.',
          rung: 3,
          body: { kind: 'recall', accept: ['Gamma'], long: false },
        },
      ],
    });
    expect(addedIdea.status).toBe(200);
    assertMatchesSchema(addedIdea.json, schemas.WriteIdeaResponse!, schemas, 'write_idea');
    const gammaId = addedIdea.json!.idea as string;

    const addedQ = await api(aliceWrite.token, 'write_question', {
      idea: gammaId,
      prompt: 'Which Greek letter comes immediately after beta?',
      answer: 'gamma',
      parts: [{ says: 'gamma', core: true }],
      why: 'The order is alpha, beta, gamma.',
      rung: 4,
      body: { kind: 'recall', accept: ['γ'], long: false },
    });
    expect(addedQ.status).toBe(200);
    assertMatchesSchema(addedQ.json, schemas.WriteQuestionResponse!, schemas, 'write_question');

    const editedIdea = await api(aliceWrite.token, 'edit', { id: gammaId, why: 'Gamma appears in the gamma function.' });
    expect(editedIdea.status).toBe(200);
    assertMatchesSchema(editedIdea.json, schemas.EditResponse!, schemas, 'edit');

    const updatedTopic = await api(aliceWrite.token, 'set_topic', { id: topicId, keep: 0.95 });
    expect(updatedTopic.status).toBe(200);
    assertMatchesSchema(updatedTopic.json, schemas.DidResponse!, schemas, 'set_topic');

    // List library via GET ?input=...
    const lib = await http(`/api/v2/library?input=${encodeURIComponent(JSON.stringify({ archived: false }))}`, {
      headers: { authorization: `Bearer ${aliceWrite.token}`, 'x-scry-tz': 'America/Chicago' },
    });
    expect(lib.status).toBe(200);
    assertMatchesSchema(lib.json, schemas.LibraryResponse!, schemas, 'library');
    const deck = (lib.json!.topics as Json[]).find((t) => t.id === topicId);
    expect(deck).toBeDefined();
    expect(deck!.keep).toBe(0.95);
    expect(deck!.ideas).toHaveLength(3);

    // 4. Fetch due queue -> teach new ideas -> fetch ask queue -> verify anti-spoiler veil
    const firstQueue = await api(aliceWrite.token, 'study', { topic: topicId, n: 10 });
    expect(firstQueue.status).toBe(200);
    assertMatchesSchema(firstQueue.json, schemas.StudyResponse!, schemas, 'study(learn)');
    const learnSteps = (firstQueue.json!.steps as Json[]).filter((s) => s.do === 'learn');
    expect(learnSteps.length).toBeGreaterThanOrEqual(2);

    const t0 = Date.now();
    for (const step of learnSteps) {
      const done = await api(aliceWrite.token, 'learned', { idea: step.idea.id, took: 1500, at: t0 - 2000 });
      expect(done.status).toBe(200);
      assertMatchesSchema(done.json, schemas.OkResponse!, schemas, 'learned');
    }

    // Validate unveiled human session GET /api/v2/study against StudyResponse schema (full IdeaCard + full Question)
    const cookieStudyRes = await alice.raw(`api/v2/study?input=${encodeURIComponent(JSON.stringify({ topic: topicId, n: 10 }))}`);
    expect(cookieStudyRes.status).toBe(200);
    const cookieStudyJson = (await cookieStudyRes.json()) as Json;
    assertMatchesSchema(cookieStudyJson, schemas.StudyResponse!, schemas, 'GET /api/v2/study (cookie unveiled)');
    expect((cookieStudyJson.steps as Json[]).some((st) => st.do === 'ask' && typeof st.question?.id === 'string' && typeof st.question?.prompt === 'string')).toBe(true);

    const askQueue = await api(aliceWrite.token, 'study', { topic: topicId, n: 10 });
    expect(askQueue.status).toBe(200);
    assertMatchesSchema(askQueue.json, schemas.StudyResponse!, schemas, 'study(ask)');
    const askSteps = (askQueue.json!.steps as Json[]).filter((s) => s.do === 'ask');
    expect(askSteps.length).toBeGreaterThanOrEqual(2);

    // Anti-spoiler guarantee: agent NEVER sees answer, parts, why, accept, or right choice index before attempting!
    const alphaStep = askSteps.find((s) => s.idea.id === alphaId)!;
    const betaStep = askSteps.find((s) => s.idea.id === betaId)!;
    expect(alphaStep).toBeDefined();
    expect(betaStep).toBeDefined();
    expect(alphaStep.question.answer).toBeUndefined();
    expect(alphaStep.question.parts).toBeUndefined();
    expect(alphaStep.question.body.accept).toBeUndefined();
    expect(betaStep.question.body.right).toBeUndefined();

    // Even calling `idea` directly while alpha is unanswered hides its claim/text/answers from the agent!
    const veiledIdea = await api(aliceWrite.token, 'idea', { id: alphaId, peek: true });
    expect(veiledIdea.status).toBe(200);
    assertMatchesSchema(veiledIdea.json, schemas.IdeaResponse!, schemas, 'idea(veiled)');
    expect(veiledIdea.json!.claim).toBe('');
    expect(veiledIdea.json!.text).toBe('');
    expect(veiledIdea.json!.hidden).toBeTruthy();
    expect(veiledIdea.json!.questions[0].answer).toBe('');

    // 5. Submit exact grade with idempotency key & offline metadata -> verify scheduling update
    const exactKey = 'ios-offline-alpha-1';
    const gradedAlpha = await api(aliceWrite.token, 'answer', {
      question: alphaStep.question.id,
      reply: { text: 'alpha', how: 'typed' },
      took: 1200,
      at: t0 - 1000,
      via: 'offline',
      key: exactKey,
    });
    expect(gradedAlpha.status).toBe(200);
    assertMatchesSchema(gradedAlpha.json, schemas.AnswerResult!, schemas, 'answer(alpha)');
    expect(gradedAlpha.json!.outcome).toBe('right');
    expect(gradedAlpha.json!.by).toBe('exact');
    expect(gradedAlpha.json!.memory.reps).toBe(1);
    expect(gradedAlpha.json!.memory.s).toBeGreaterThan(0);
    expect(gradedAlpha.json!.due).toBeGreaterThan(t0);

    // Idempotent retry with same key returns identical answer ID without duplicating
    const replayedAlpha = await api(aliceWrite.token, 'answer', {
      question: alphaStep.question.id,
      reply: { text: 'alpha', how: 'typed' },
      took: 1200,
      at: t0 - 1000,
      via: 'offline',
      key: exactKey,
    });
    expect(replayedAlpha.status).toBe(200);
    expect(replayedAlpha.json!.id).toBe(gradedAlpha.json!.id);

    // 6. Offline correction sync: submit a wrong choice with client idempotency key, then overrule using that key!
    const betaKey = 'ios-offline-beta-miss-1';
    // Veiled choose questions expose plain option strings (never distractor notes or right index).
    expect(betaStep.question.body.options).toEqual(['alpha', 'beta', 'gamma']);
    const wrongIndex = (betaStep.question.body.options as string[]).indexOf('alpha');
    expect(wrongIndex).toBe(0);
    const missedBeta = await api(aliceWrite.token, 'answer', {
      question: betaStep.question.id,
      reply: { text: 'alpha', how: 'chosen', pick: [wrongIndex] },
      took: 900,
      at: t0 - 500,
      via: 'offline',
      key: betaKey,
    });
    expect(missedBeta.status).toBe(200);
    expect(missedBeta.json!.outcome).toBe('miss');
    expect(missedBeta.json!.by).toBe('exact');
    expect(missedBeta.json!.memory.misses).toBe(1);
    expect(missedBeta.json!.again).toBe(true);
    const stabilityAfterMiss = missedBeta.json!.memory.s as number;

    // Overrule by client offline idempotency key (even without knowing server answer ID a_...)
    const overruledBeta = await api(aliceWrite.token, 'overrule', { answer: betaKey, outcome: 'right' });
    expect(overruledBeta.status).toBe(200);
    assertMatchesSchema(overruledBeta.json, schemas.AnswerResult!, schemas, 'overrule(by key)');
    expect(overruledBeta.json!.id).toBe(missedBeta.json!.id);
    expect(overruledBeta.json!.outcome).toBe('right');
    expect(overruledBeta.json!.by).toBe('you');
    expect(overruledBeta.json!.memory.misses).toBe(0);
    expect(overruledBeta.json!.again).toBeUndefined();
    expect(overruledBeta.json!.memory.s).toBeGreaterThan(stabilityAfterMiss);

    // Idempotent repeat of offline correction succeeds cleanly with identical state
    const overruledAgain = await api(aliceWrite.token, 'overrule', { answer: betaKey, outcome: 'right' });
    expect(overruledAgain.status).toBe(200);
    expect(overruledAgain.json!.id).toBe(missedBeta.json!.id);
    expect(overruledAgain.json!.outcome).toBe('right');

    // 7. Verify study stats, recall predictions, history, forecast, and calibration
    const knowRes = await api(aliceWrite.token, 'know', { topic: topicId });
    expect(knowRes.status).toBe(200);
    assertMatchesSchema(knowRes.json, schemas.KnowResponse!, schemas, 'know');
    expect(knowRes.json!.of).toBe(3);
    const knownAlpha = (knowRes.json!.ideas as Json[]).find((i) => i.id === alphaId)!;
    const knownBeta = (knowRes.json!.ideas as Json[]).find((i) => i.id === betaId)!;
    expect(knownAlpha.learned).toBe(true);
    expect(knownAlpha.recall).toBeGreaterThan(0.9);
    expect(knownBeta.learned).toBe(true);
    expect(knownBeta.recall).toBeGreaterThan(0.9);

    const histRes = await api(aliceWrite.token, 'history', { topic: topicId });
    expect(histRes.status).toBe(200);
    assertMatchesSchema(histRes.json, schemas.HistoryResponse!, schemas, 'history');
    expect(histRes.json!.answers).toHaveLength(2);
    expect((histRes.json!.answers as Json[]).every((a) => a.outcome === 'right')).toBe(true);

    const forecastRes = await api(aliceWrite.token, 'forecast', { topic: topicId, keep: 0.9 });
    expect(forecastRes.status).toBe(200);
    assertMatchesSchema(forecastRes.json, schemas.ForecastResponse!, schemas, 'forecast');

    const calRes = await api(aliceWrite.token, 'calibration', {});
    expect(calRes.status).toBe(200);
    assertMatchesSchema(calRes.json, schemas.CalibrationResponse!, schemas, 'calibration');

    const meAfter = await api(aliceWrite.token, 'me', {});
    expect(meAfter.status).toBe(200);
    expect(meAfter.json!.counts).toEqual({ topics: 1, ideas: 3, answers: 2 });

    // Inspect topic, search, and offline doubt (voiding an answer via its offline idempotency key)
    const topicRes = await api(aliceWrite.token, 'topic', { id: topicId });
    expect(topicRes.status).toBe(200);
    assertMatchesSchema(topicRes.json, schemas.TopicResponse!, schemas, 'topic');

    const searchRes = await api(aliceWrite.token, 'search', { q: 'Gamma' });
    expect(searchRes.status).toBe(200);
    assertMatchesSchema(searchRes.json, schemas.SearchResponse!, schemas, 'search');
    expect((searchRes.json!.found as Json[]).some((f) => f.id === gammaId)).toBe(true);

    const gammaKey = 'ios-offline-gamma-doubt-1';
    const gammaAns = await api(aliceWrite.token, 'answer', {
      question: addedQ.json!.question,
      reply: { text: 'gamma', how: 'typed' },
      at: t0 - 200,
      via: 'offline',
      key: gammaKey,
    });
    expect(gammaAns.status).toBe(200);
    const doubted = await api(aliceWrite.token, 'doubt', {
      question: addedQ.json!.question,
      answer: gammaKey,
      why: 'Ambiguous wording',
    });
    expect(doubted.status).toBe(200);
    assertMatchesSchema(doubted.json, schemas.DidResponse!, schemas, 'doubt(by key)');
    // Voided answer no longer appears in history.
    const histAfterDoubt = await api(aliceWrite.token, 'history', { idea: gammaId });
    expect(histAfterDoubt.status).toBe(200);
    expect(histAfterDoubt.json!.answers).toEqual([]);

    // Archive, restore, remove, and undo round-trip
    const archived = await api(aliceWrite.token, 'archive', { ids: [gammaId] });
    expect(archived.status).toBe(200);
    const restored = await api(aliceWrite.token, 'restore', { ids: [gammaId] });
    expect(restored.status).toBe(200);
    const removed = await api(aliceWrite.token, 'remove', { ids: [gammaId] });
    expect(removed.status).toBe(200);
    const undone = await api(aliceWrite.token, 'undo', { event: removed.json!.did.event });
    expect(undone.status).toBe(200);
    assertMatchesSchema(undone.json, schemas.DidResponse!, schemas, 'undo');

    // Advance time by 2 days -> alpha becomes due -> submit review -> FSRS schedules days ahead & marks solid
    const laterNow = Date.now() + 2 * DAY;
    w.clock(laterNow);
    const laterQueue = await api(aliceWrite.token, 'study', { topic: topicId, n: 10 }, { 'x-scry-now': String(laterNow) });
    expect(laterQueue.status).toBe(200);
    const dueAlpha = (laterQueue.json!.steps as Json[]).find((st) => st.do === 'ask' && st.idea.id === alphaId)!;
    expect(dueAlpha).toBeDefined();
    const reviewedAlpha = await api(
      aliceWrite.token,
      'answer',
      { question: dueAlpha.question.id, reply: { text: 'alpha', how: 'typed' }, took: 800, key: 'ios-day2-alpha' },
      { 'x-scry-now': String(laterNow) },
    );
    expect(reviewedAlpha.status).toBe(200);
    expect(reviewedAlpha.json!.outcome).toBe('right');
    expect(reviewedAlpha.json!.by).toBe('exact');
    expect(reviewedAlpha.json!.memory.reps).toBe(2);
    expect(reviewedAlpha.json!.memory.solid).toBe(true);
    expect(reviewedAlpha.json!.due).toBeGreaterThan(laterNow + 2 * DAY);
    w.clock(0);

    // 8. Strict auth, permission, CSRF, ownership, and sample-privacy enforcement
    // 8a. Missing or invalid auth -> 401 signed_out
    for (const op of ['me', 'library', 'study', 'write_topic', 'answer', 'overrule', 'know', 'history']) {
      const noAuth = await http(`/api/v2/${op}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      expect(noAuth.status, `no auth ${op}`).toBe(401);
      expect(noAuth.json!.error.code).toBe('signed_out');

      const badToken = await api('scry_not_a_real_token', op, {});
      expect(badToken.status, `bad token ${op}`).toBe(401);
      expect(badToken.json!.error.code).toBe('signed_out');
    }
    expect((await http('/api/v2/export.zip')).status).toBe(401);

    // 8b. Read-only token -> 200 on reads, 403 read_only on writes
    expect((await api(aliceRead.token, 'me', {})).status).toBe(200);
    expect((await api(aliceRead.token, 'library', {})).status).toBe(200);
    expect((await api(aliceRead.token, 'know', { topic: topicId })).status).toBe(200);
    for (const [op, body] of [
      ['write_topic', { title: 'Nope', ideas: [{ title: 'X', claim: 'Y' }] }],
      ['set_topic', { id: topicId, title: 'Nope' }],
      ['edit', { id: alphaId, title: 'Nope' }],
      ['answer', { question: alphaStep.question.id, reply: { text: 'alpha', how: 'typed' } }],
      ['overrule', { answer: exactKey, outcome: 'miss' }],
      ['archive', { ids: [topicId] }],
    ] as const) {
      const ro = await api(aliceRead.token, op, body);
      expect(ro.status, `read-only ${op}`).toBe(403);
      expect(ro.json!.error.code).toBe('read_only');
    }

    // 8c. App-only operations reject agent tokens with 403 read_only
    for (const [op, body] of [
      ['create_token', { name: 'escalate' }],
      ['revoke_token', { id: 1 }],
      ['delete_account', { email: 'alice-headless@example.test' }],
    ] as const) {
      const appOnly = await api(aliceWrite.token, op, body);
      expect(appOnly.status, `app-only ${op}`).toBe(403);
      expect(appOnly.json!.error.code).toBe('read_only');
    }

    // 8d. Cross-user ownership isolation: Bob gets 404 not_found on every Alice resource (including offline idempotency keys)
    for (const [op, body] of [
      ['topic', { id: topicId }],
      ['idea', { id: alphaId }],
      ['set_topic', { id: topicId, title: 'Hijacked' }],
      ['edit', { id: alphaId, title: 'Hijacked' }],
      ['answer', { question: alphaStep.question.id, reply: { text: 'alpha', how: 'typed' } }],
      ['overrule', { answer: gradedAlpha.json!.id, outcome: 'miss' }],
      ['overrule', { answer: exactKey, outcome: 'miss' }],
      ['doubt', { question: alphaStep.question.id, answer: exactKey }],
      ['archive', { ids: [topicId] }],
      ['remove', { ids: [alphaId] }],
      ['undo', { event: created.json!.did.event }],
    ] as const) {
      const cross = await api(bobWrite.token, op, body);
      expect(cross.status, `cross-owner ${op}`).toBe(404);
      expect(cross.json!.error.code).toBe('not_found');
    }
    expect((await api(bobWrite.token, 'library', {})).json!.topics).toEqual([]);

    // 8e. Cookie CSRF protection rejects foreign Origin on mutating requests with 403 read_only
    const csrf = await alice.raw('api/v2/set_topic', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ id: topicId, title: 'CSRF' }),
    });
    expect(csrf.status).toBe(403);
    expect(((await csrf.json()) as Json).error.code).toBe('read_only');

    // 8f. Sample answer privacy: exact match works with zero model spend and visitor text is never stored in DB
    const exactSample = 'Light travels nearly a million times faster than sound, so the flash reaches you first.';
    const sampleOk = await http('/api/sample', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.77' },
      body: JSON.stringify({ answer: exactSample }),
    });
    expect(sampleOk.status).toBe(200);
    expect(sampleOk.json!.outcome).toBe('right');
    const secretPhrase = 'unique-visitor-sample-secret-phrase-918273';
    await http('/api/sample', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.78' },
      body: JSON.stringify({ answer: secretPhrase }),
    });
    const rateRows = JSON.stringify((await w.db.prepare('SELECT * FROM rateLimit').all()).results);
    const answerRows = JSON.stringify((await w.db.prepare('SELECT * FROM answer').all()).results);
    expect(rateRows).not.toContain(secretPhrase);
    expect(rateRows).not.toContain('million times faster');
    expect(answerRows).not.toContain(secretPhrase);

    // 9. Zero model calls & zero OpenRouter spend across the entire deterministic lifecycle!
    await w.settled();
    expect(w.models.calls.length).toBe(beforeModelCalls);
  }, 30_000);
});

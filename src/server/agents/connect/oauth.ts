/** What a program needs to connect by itself: where to ask, how to register, and how to swap a code for keys. OAuth 2.1 as the MCP specification wants it. */
import type { Hono } from 'hono';
import type { App, Web } from '../../app.ts';
import { mountOf } from '../../account/auth.ts';
import { register, Refused } from './clients.ts';
import { end, redeem, renew } from './grants.ts';
import { authorize, issuerOf, resourceOf } from './page.ts';

/** Any page may read these: nothing here looks at a cookie. */
export const open = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-max-age': '86400' };
const SCOPES = ['read', 'write'];

/** Tells a program without a key where to get one. */
export const challenge = (mount: URL) => `Bearer resource_metadata="${new URL('.well-known/oauth-protected-resource/mcp', mount).href}", scope="${SCOPES.join(' ')}"`;

const about = (mount: URL) => ({ resource: resourceOf(mount), authorization_servers: [issuerOf(mount)], scopes_supported: SCOPES, bearer_methods_supported: ['header'], resource_name: 'Scry', resource_documentation: new URL('skill.md', mount).href });
const server = (mount: URL) => {
  const at = (p: string) => new URL('api/oauth/' + p, mount).href;
  return {
    issuer: issuerOf(mount), authorization_endpoint: at('authorize'), token_endpoint: at('token'), registration_endpoint: at('register'), revocation_endpoint: at('revoke'), scopes_supported: SCOPES,
    response_types_supported: ['code'], response_modes_supported: ['query'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'], client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
    // Clients that look for the OpenID name of this document insist on these. Nobody is signed in with an ID token here.
    jwks_uri: at('keys'), subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'],
  };
};

async function fields(c: Web): Promise<Record<string, string>> {
  const body: Record<string, unknown> = /json/.test(c.req.header('content-type') ?? '') ? await c.req.json().catch(() => ({})) as Record<string, unknown> : await c.req.parseBody().catch(() => ({}));
  return Object.fromEntries(Object.entries(body).filter((e): e is [string, string] => typeof e[1] === 'string'));
}
async function token(c: Web): Promise<object> {
  const f = await fields(c), need = (k: string) => { if (!f[k]) throw new Refused('invalid_request', `Send ${k}.`); return f[k]; };
  if (f.grant_type === 'authorization_code') return redeem(c.env, { code: need('code'), client: need('client_id'), redirect: f.redirect_uri ?? '', verifier: need('code_verifier'), resource: f.resource?.replace(/\/$/, '') ?? '' });
  if (f.grant_type === 'refresh_token') return renew(c.env, need('refresh_token'), need('client_id'));
  throw new Refused('unsupported_grant_type', 'Use authorization_code or refresh_token.');
}

export function routes(app: Hono<App>) {
  const doc = (path: string, body: (mount: URL) => object) => app.get(path, (c) => c.json(body(mountOf(c.env, c.req.raw)), 200, { ...open, 'cache-control': 'public, max-age=3600' }));
  for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/*']) doc(p, about);
  for (const p of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/*', '/.well-known/openid-configuration', '/.well-known/openid-configuration/*']) doc(p, server);
  doc('/api/oauth/keys', () => ({ keys: [] }));
  app.on(['GET', 'POST'], '/api/oauth/authorize', authorize);
  const answer = (path: string, status: 200 | 201, work: (c: Web) => Promise<object>) => {
    app.options(path, (c) => c.body(null, 204, open));
    app.post(path, async (c) => {
      const headers = { ...open, 'cache-control': 'no-store', pragma: 'no-cache' };
      try { return c.json(await work(c), status, headers); } catch (e) { if (!(e instanceof Refused)) throw e; return c.json({ error: e.error, error_description: e.message }, e.status, headers); }
    });
  };
  answer('/api/oauth/register', 201, async (c) => register(await c.req.json().catch(() => null)));
  answer('/api/oauth/token', 200, token);
  answer('/api/oauth/revoke', 200, async (c) => { const f = await fields(c); if (f.token) await end(c.env, f.token); return {}; });
  app.options('/.well-known/*', (c) => c.body(null, 204, open));
}

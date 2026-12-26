import { same } from './account/signature.ts';
import type { Env } from './env.ts';

/** What has a lock of its own: Stripe signs what it sends, an agent brings a token that only someone inside could have made, and a deploy asks whether it is up. */
const OWN = (path: string, bearer: boolean) => path === '/webhooks/stripe' || path === '/healthz' || path === '/api/health' || (bearer && /^\/(mcp|openapi\.json|llms\.txt|api\/v[12])(\/|$)/.test(path));

/**
 * A preview is on the open internet and is nobody's business. With GATE set, a browser gets in once with ?gate=<the word> and stays in; a script sends the
 * word as `x-scry-gate`. Everything else is told nothing. Without GATE, as in production, this does nothing.
 */
export function shut(env: Env, request: Request, url: URL): Response | null {
  if (!env.GATE || OWN(url.pathname, /^Bearer scry_/i.test(request.headers.get('authorization') ?? ''))) return null;
  const right = (word: string | null | undefined) => !!word && same(word, env.GATE!), given = url.searchParams.get('gate');
  if (right(request.headers.get('x-scry-gate')) || right(/(?:^|;\s*)gate=([^;]+)/.exec(request.headers.get('cookie') ?? '')?.[1])) return null;
  if (!right(given)) return new Response('This is a preview, for the people making it.\n', { status: 401, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
  url.searchParams.delete('gate');
  return new Response(null, { status: 303, headers: { location: url.pathname + url.search, 'set-cookie': `gate=${env.GATE}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`, 'cache-control': 'no-store' } });
}

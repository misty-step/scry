import { VERSION } from '../shared/agents.ts';
import { stripeMode } from './account/stripe.ts';
import type { Env } from './env.ts';
import { ROUTES } from './models/routes.ts';
import { named } from './places.ts';
import { commit, counting, environment, reporting } from './telemetry.ts';

/** What nobody can study, sign in or pay without. */
const TABLES = ['users', 'identities', 'session', 'subscriptions', 'topic', 'idea', 'question', 'memory', 'answer', 'job'];
/**
 * Whether Scry works and what it runs with, for whatever watches it. Every field the first version had is here under its old name.
 * `ok` is false, and the reply a 503, only when nobody could study: no database, no tables, no files. What else is not connected is in `missing`.
 */
export async function health(env: Env): Promise<{ status: 200 | 503; body: Record<string, unknown> }> {
  const works = (p: Promise<unknown>) => p.then(() => 'ok', () => 'down'), local = env.LOCAL === '1', at = environment(env), stripe = stripeMode(env), mail = local || (!!env.SEND_EMAIL && !!env.FROM), ai = !!env.OPENROUTER_API_KEY, push = !!env.VAPID_PUBLIC && !!env.VAPID_PRIVATE, release = commit(env);
  const [database, files] = await Promise.all([works(env.DB.prepare('SELECT (SELECT counted FROM prefs LIMIT 1), ' + TABLES.map((t) => `(SELECT 1 FROM ${t} LIMIT 1)`).join(', ')).first()), works(env.FILES.head('health'))]), ok = database === 'ok' && files === 'ok' && !!env.AUTH_SECRET;
  const missing = Object.entries({ database: database === 'ok', files: files === 'ok', auth: !!env.AUTH_SECRET, mail, ai, stripe: stripe !== 'off', push, analytics: local || counting(env), errors: local || reporting(env), release: local || !!release }).filter(([, there]) => !there).map(([name]) => name);
  return { status: ok ? 200 : 503, body: {
    ok, status: ok ? 'ok' : 'down', database, files, missing, version: VERSION, commit: release, release, build: env.BUILD ?? release ?? 'dev', environment: at, preview: at === 'preview', mode: stripe === 'local' ? 'test' : stripe, stripe, local,
    auth: env.AUTH_SECRET ? 'better-auth' : 'off', clerk: false, test_routes: local, mailbox: local, mail: mail ? 'ready' : 'disabled', ai, push: push ? 'ready' : 'off', license: 'MIT',
    telemetry: { analytics: counting(env) ? 'posthog' : 'off', errors: reporting(env) ? 'sentry' : 'off', stacks: named() ? 'named' : 'raw' },
    models: { recall: ROUTES.judge.model, multimodal: ROUTES.see.model, drafting: ROUTES.write.model },
  } };
}

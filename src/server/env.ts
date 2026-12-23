import type { Where } from './telemetry.ts';

export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  JOBS: Queue<{ job: string }>;
  ASSETS?: Fetcher;
  /** Every address this library answers at, comma separated, each ending in "/". The first is the canonical one. */
  MOUNTS: string;
  AUTH_SECRET: string;
  /** "1" on someone's own machine: sign-in codes are shown on screen, payments go to the simulator. */
  LOCAL: string;
  OPENROUTER_API_KEY?: string;
  /** Where model calls go. Tests point it at a stand-in. */
  MODEL_API?: string;
  VAPID_PUBLIC?: string;
  VAPID_PRIVATE?: string;
  VAPID_SUBJECT?: string;
  STRIPE_API?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_PRICE_ID?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  /** "test" lets a live address use Stripe's test side. Anything else there needs a live key. */
  STRIPE_MODE?: string;
  /** Addresses of whoever runs this Scry, comma separated. They may read what people send. */
  OPERATORS?: string;
  /** Monthly model allowance for a paid plan, in millionths of a dollar. */
  ALLOWANCE_MICROS?: string;
  SEND_EMAIL?: { send(message: unknown): Promise<unknown> };
  FROM?: string;
  /** The only addresses that may be sent email, comma separated. For a preview, where everyone else is made up. */
  ONLY_TO?: string;
  /** A word without which nothing here opens (door.ts). For a preview. */
  GATE?: string;
  BUILD?: string;
  /** The commit this was built from, 40 letters. */
  RELEASE?: string;
  /** Without these nothing is counted and nothing that breaks is reported. */
  POSTHOG_API_KEY?: string;
  POSTHOG_HOST?: string;
  SENTRY_DSN?: string;
}

/** Who is asking, and with what rights. Every operation gets one. */
export interface Ctx {
  env: Env;
  db: D1Database;
  now: number;
  owner: number;
  email: string;
  tz: string;
  /** you · scry · agent:<token name> */
  actor: string;
  /** What the request said about itself, when one brought this about. */
  asked?: Headers;
  /** In a job that may be tried again: what broke so far. Told once it has ended, forgotten if it goes round again. See `broke` in telemetry.ts. */
  broken?: [e: unknown, at: Where][];
  /** Finish something after the reply has been sent. */
  later(work: Promise<unknown>): void;
  /** The address this request came in on, ending in "/". Build links from it: new URL('study', ctx.home). */
  home: string;
}

const CODES = { bad_input: 400, signed_out: 401, plan: 402, read_only: 403, not_found: 404, clash: 409, too_much: 413, slow_down: 429, model: 502, busy: 503 } as const;
export type FaultCode = keyof typeof CODES;

/** Something a person or agent can act on. `message` says what happened, `fix` what to do. */
export class Fault extends Error {
  readonly status: (typeof CODES)[FaultCode];
  /** `cause` is what broke underneath, or a word of ours for it. Only whoever looks after Scry hears of it. */
  constructor(readonly code: FaultCode, message: string, readonly fix = '', cause?: unknown) { super(message, cause === undefined ? undefined : { cause }); this.status = CODES[code]; }
}
/** Another service said no. Its name, status and own code are all this holds, never its words: they are passed on when this is reported. */
export class Declined extends Error { constructor(readonly by: string, readonly status: number, readonly why = '') { super([by, status, why].filter(Boolean).join(' ')); } }
export const isAgent = (ctx: Pick<Ctx, 'actor'>) => ctx.actor.startsWith('agent:');

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
export type IdKind = 't' | 'i' | 'q' | 'a' | 'l' | 'p' | 's' | 'j' | 'f' | 'k';
/** t_ topic, i_ idea, q_ question, a_ answer, l_ lesson, p_ picture, s_ source, j_ job, f_ file, k_ talk. */
export const newId = (kind: IdKind) => `${kind}_${Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => ALPHABET[b & 31]).join('')}`;

export const json = <T>(text: string | null | undefined, otherwise: T): T => { try { return text ? (JSON.parse(text) as T) : otherwise; } catch { return otherwise; } };

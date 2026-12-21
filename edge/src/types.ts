export type Bindings = {
  DB: D1Database;
  ASSETS: Fetcher;
  BUCKET: R2Bucket;
  SEND_EMAIL?: SendEmail;
  AI_KEY?: string;
  DECISIONS_KEY?: string;
  RELEASE?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_PRICE_ID?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_MODE?: string;
  AUTH_SECRET: string;
  ORIGIN: string;
  PREVIEW?: string;
  RESEND_API_KEY?: string;
  FROM?: string;
  POSTHOG_API_KEY?: string;
  POSTHOG_HOST?: string;
  SENTRY_DSN?: string;
};
export type App = {
  Bindings: Bindings;
  Variables: {
    uid: number;
    token: Record<string, any> | null;
  };
};

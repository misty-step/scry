export type Bindings = {
  DB: D1Database;
  ASSETS: Fetcher;
  BUCKET: R2Bucket;
  AI_KEY?: string;
  DECISIONS_KEY?: string;
  RELEASE?: string;
  STRIPE_TEST_KEY?: string;
  AUTH_SECRET: string;
  ORIGIN: string;
  PREVIEW?: string;
  RESEND_API_KEY?: string;
  FROM?: string;
};
export type App = {
  Bindings: Bindings;
  Variables: {
    uid: number;
    token: Record<string, any> | null;
  };
};

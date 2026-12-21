# Scry Edge Worker PostHog & Sentry Telemetry

## Why
Since Scry cut over to Cloudflare Workers (`edge/`, `scry-production`, v0.13.0), Overmind Vitals shows 0 PostHog events and the live edge runtime has no Sentry error reporting. Every active Misty Step product needs honest, privacy-first PostHog product telemetry and live Sentry error capture.

## Desired Behavior

### 1. First-Party Server-Side PostHog Telemetry in `edge/`
- Production Worker `scry-production` already has `POSTHOG_API_KEY` and `SENTRY_DSN` bound as Cloudflare secrets.
- Emit privacy-safe server-side PostHog events via `ctx.waitUntil` (zero third-party browser scripts, zero analytics cookies, `$process_person_profile: false`, `$geoip_disable: true`, anonymous hashed/ephemeral distinct ID—never raw emails, tokens, or card text):
  - `$pageview` on rendered HTML pages (landing, study, library, sign-in/sign-up).
  - Core product milestones: `study_started`, `card_reviewed`, `readwise_synced`, `signup_completed`.
- Stamp every event with `$host: "scry.mistystep.io"`, `project: "scry"`, `repo: "misty-step/scry"`, `environment: "production"`, and `release`.
- Suppress PostHog delivery on preview/local environments (`PREVIEW === "1"`, missing key, or localhost/`*.workers.dev` host).
- Detect `MistyStep-Simulacra` / `MistyStep-QA` in `User-Agent` and set `traffic_source: "simulacra"` or `"qa"`.

### 2. Live Sentry Error Reporting in `edge/`
- Forward uncaught Worker exceptions and 5xx responses to `env.SENTRY_DSN` via lightweight Sentry envelope POST (including `release`, `environment: "production"`, route tag, and sanitized error type/stack—never credentials, cookies, emails, or study card contents).
- Expose a tiny same-origin `POST /api/client-error` (rate/size bounded, closed-vocabulary sanitized fields) so fatal browser errors on `scry.mistystep.io` also reach Sentry cleanly without loading a heavy third-party SDK.
- No-op cleanly when `SENTRY_DSN` is unset or `PREVIEW === "1"`.

## Verification
- Automated tests in `edge/test/` verify PostHog payload scoping, preview/dev suppression, QA/Simulacra UA tagging, Sentry envelope formatting, and PII redaction against stubbed fetch sinks.
- After deploy to `https://scry.mistystep.io`, verify a live page visit appears in PostHog scoped to `scry.mistystep.io` / `project="scry"` and Overmind `/api/projects/misty-step/scry/vitals` shows non-zero PostHog activity and connected Sentry health.

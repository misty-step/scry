// First-party product telemetry and error reporting for the production Worker.
// No browser script, cookie or person profile: the Worker itself sends a few
// allowlisted PostHog events and Sentry envelopes after the response, via
// waitUntil. Emails, tokens, cookies, answers and card text never leave.
import type { Context } from "hono";
import type { App, Bindings } from "./types.ts";
import { VERSION } from "./version.ts";

type Ctx = Context<App>;
type Props = Record<string, string | number | boolean | undefined>;
export type Milestone =
  | "$pageview"
  | "study_started"
  | "card_reviewed"
  | "readwise_synced"
  | "signup_completed";

const HOST = "scry.mistystep.io";

export function release(env: Bindings) {
  return /^[0-9a-f]{40}$/.test(env.RELEASE ?? "") ? env.RELEASE! : VERSION;
}

export function trafficSource(ua = "") {
  if (/MistyStep-Simulacra/i.test(ua)) return "simulacra";
  if (/MistyStep-QA/i.test(ua)) return "qa";
  return undefined;
}

// Local runs and throwaway *.workers.dev / *.on.boat.dev previews never report.
function liveHost(url: string) {
  const host = URL.canParse(url) ? new URL(url).hostname : "";
  return !(
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.startsWith("127.") ||
    host === "0.0.0.0" ||
    host === "[::1]" ||
    host === "::1" ||
    host.endsWith(".workers.dev") ||
    host.endsWith(".on.boat.dev")
  );
}

export const analyticsOn = (env: Bindings, url: string) =>
  env.PREVIEW !== "1" && !!env.POSTHOG_API_KEY?.trim() && liveHost(url);
export const errorsOn = (env: Bindings, url: string) =>
  env.PREVIEW !== "1" && !!sentryTarget(env.SENTRY_DSN) && liveHost(url);

// /library/123 → /library/:id; emails, encoded text and opaque segments too.
export function route(path: string) {
  return (
    path
      .replace(/[?#].*/, "")
      .split("/")
      .map((s) =>
        s &&
        (/^\d+$|^[0-9a-f-]{16,}$|^[\w-]{24,}$/i.test(s) ||
          /[^a-zA-Z0-9_-]/.test(s))
          ? ":id"
          : s,
      )
      .join("/")
      .slice(0, 120) || "/"
  );
}

// Previews never send. They keep the most recent payloads that production
// would have sent, so the behavior can be inspected at /api/preview/telemetry.
// Signed-in sessions are isolated per learner account; signed-out requests use
// a cookie-free client fingerprint and never see any signed-in study activity.
type Sent = { at: string; to: "posthog" | "sentry"; payload: unknown };
const outbox: (Sent & { owner: string })[] = [];
async function outboxOwner(c: Ctx) {
  const uid = Number(c.get?.("uid")) || 0;
  if (uid) return distinctId(c);
  const secret = c.env.AUTH_SECRET || "";
  const day = new Date().toISOString().slice(0, 10);
  const who = [
    c.req.header("cf-connecting-ip") ?? "",
    c.req.header("user-agent") ?? "",
    c.req.header("accept-language") ?? "",
    c.req.header("sec-ch-ua") ?? "",
  ].join("|");
  return "anon_" + (await digest(secret, "outbox:" + day + ":" + who));
}
export async function suppressed(c: Ctx): Promise<Sent[]> {
  const me = await outboxOwner(c);
  return outbox.filter((e) => e.owner === me).map(({ owner, ...e }) => e);
}
async function remember(c: Ctx, to: Sent["to"], payload: unknown) {
  const owner = await outboxOwner(c);
  outbox.unshift({ at: new Date().toISOString(), to, payload, owner });
  outbox.length = Math.min(outbox.length, 500);
}

function defer(c: Ctx, work: Promise<unknown>) {
  const p = work.catch((err) => {
    console.warn("telemetry:error", err instanceof Error ? err.name : "Error");
  });
  try {
    c.executionCtx.waitUntil(p);
  } catch {
    // No execution context (unit tests): the promise still settles.
  }
  return p;
}

export async function digest(secret: string, text: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode("scry-telemetry:" + secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, enc.encode(text)),
  );
  return [...mac.slice(0, 16)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// A learner is a keyed hash of their numeric ID; a visitor is a keyed hash
// of address, browser and day, so it rotates daily and is never stored.
async function distinctId(c: Ctx) {
  const uid = Number(c.get?.("uid")) || 0;
  if (uid)
    return (
      "learner_" + (await digest(c.env.AUTH_SECRET || "", "learner:" + uid))
    );
  return visitor(c);
}
async function visitor(c: Ctx) {
  const secret = c.env.AUTH_SECRET || "";
  const day = new Date().toISOString().slice(0, 10);
  const who =
    (c.req.header("cf-connecting-ip") ?? "") +
    "|" +
    (c.req.header("user-agent") ?? "");
  return "visitor_" + (await digest(secret, "visitor:" + day + ":" + who));
}

export function track(c: Ctx, event: Milestone, props: Props = {}) {
  const env = c.env,
    preview = env.PREVIEW === "1";
  if (!preview && !analyticsOn(env, c.req.url)) return;
  const path = route(c.req.path);
  return defer(
    c,
    (async () => {
      const properties: Props = {
        $host: HOST,
        $lib: "scry-edge",
        $process_person_profile: false,
        $geoip_disable: true,
        project: "scry",
        repo: "misty-step/scry",
        environment: "production",
        release: release(env),
        version: VERSION,
        traffic_source: trafficSource(c.req.header("user-agent")),
        ...(event === "$pageview"
          ? { $current_url: "https://" + HOST + path, $pathname: path }
          : { route: path }),
        ...props,
      };
      const payload = {
        event,
        distinct_id: await distinctId(c),
        timestamp: new Date().toISOString(),
        properties,
      };
      if (preview) return remember(c, "posthog", payload);
      const key = env.POSTHOG_API_KEY?.trim();
      if (!key) return;
      const host = (
        env.POSTHOG_HOST?.trim() || "https://us.i.posthog.com"
      ).replace(/\/$/, "");
      const res = await fetch(host + "/i/v0/e/", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": `scry-edge/${VERSION}`,
        },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({ api_key: key, ...payload }),
      });
      if (!res.ok) console.warn("telemetry:posthog", res.status);
      await res.body?.cancel();
    })(),
  );
}

// ---- Sentry ----

export function sentryTarget(dsn?: string) {
  const raw = dsn?.trim();
  if (!raw || !URL.canParse(raw)) return null;
  const u = new URL(raw),
    parts = u.pathname.split("/").filter(Boolean),
    project = parts.pop();
  if (u.protocol !== "https:" || !u.username || !/^\d+$/.test(project ?? ""))
    return null;
  const prefix = parts.length ? "/" + parts.join("/") : "";
  return {
    key: u.username,
    dsn: `https://${u.username}@${u.host}${prefix}/${project}`,
    endpoint: `https://${u.host}${prefix}/api/${project}/envelope/`,
  };
}

// Remove anything that could carry personal data or study content: quoted
// text, addresses, URLs' queries, credentials and long opaque strings.
export function scrub(text: unknown, max = 240) {
  return String(text ?? "")
    .replace(/(["'`“‘«])[^]*?(["'`”’»])/g, "[text]")
    .replace(/[^\s@<>()"']+@[^\s@<>()"']+\.[a-z]{2,}/gi, "[email]")
    .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/gi, "$1")
    .replace(
      /\b(bearer|basic|token|api[_-]?key|secret|password|cookie|authorization|session)\b(?:\s*[:=]\s*|\s+)(?:(?:bearer|basic)\s+)?\S+/gi,
      "$1 [redacted]",
    )
    .replace(/[A-Za-z0-9+_=-]{24,}/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

type Frame = {
  function: string;
  filename: string;
  lineno?: number;
  colno?: number;
};
// V8 ("at fn (file:1:2)") and Firefox/Safari ("fn@file:1:2") stack lines.
export function frames(
  stack: unknown,
  file = (f: string) => f,
  keepFn = true,
): Frame[] {
  const out: Frame[] = [];
  for (const line of String(stack ?? "")
    .split("\n")
    .slice(0, 40)) {
    const m =
      /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/.exec(line) ||
      /^\s*([^@\s]*)@(.+?):(\d+):(\d+)\s*$/.exec(line);
    if (!m) continue;
    const fn = m[1] ?? "";
    const lineno = +m[3],
      colno = +m[4];
    if (lineno > 1_000_000 || colno > 1_000_000) continue;
    let name = m[2];
    if (URL.canParse(name)) name = new URL(name).pathname;
    out.push({
      function: keepFn && /^[\w$.<>[\] ]{1,80}$/.test(fn) ? fn : "?",
      filename: file(name.replace(/[?#].*/, "").slice(-120)),
      lineno,
      colno,
    });
  }
  return out.slice(0, 30).reverse();
}

export type Failure = {
  type: string;
  message: string;
  frames: Frame[];
  route: string;
  source: "worker" | "browser";
  status?: number;
};

export function sentryEvent(env: Bindings, f: Failure) {
  return {
    event_id: crypto.randomUUID().replaceAll("-", ""),
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level: "error",
    logger: "scry-edge",
    server_name: HOST,
    release: release(env),
    environment: "production",
    tags: {
      route: f.route,
      source: f.source,
      ...(f.status ? { status: String(f.status) } : {}),
    },
    fingerprint: f.frames.length
      ? undefined
      : [f.source, f.type, f.route, String(f.status ?? "")],
    exception: {
      values: [
        {
          type: f.type,
          value: f.message,
          stacktrace: f.frames.length ? { frames: f.frames } : undefined,
        },
      ],
    },
  };
}

export function envelope(dsn: string, event: { event_id: string }) {
  return [
    JSON.stringify({
      event_id: event.event_id,
      sent_at: new Date().toISOString(),
      dsn,
    }),
    JSON.stringify({ type: "event" }),
    JSON.stringify(event),
  ].join("\n");
}

const PREVIEW_DSN = "https://preview-redacted@sentry.invalid/0";

export function capture(c: Ctx, f: Failure) {
  const env = c.env,
    target = sentryTarget(env.SENTRY_DSN);
  if (env.PREVIEW === "1") {
    const event = sentryEvent(env, f);
    const raw = envelope(PREVIEW_DSN, event);
    const [header, item_header] = raw.split("\n").map((l) => JSON.parse(l));
    return defer(
      c,
      remember(c, "sentry", {
        content_type: "application/x-sentry-envelope",
        auth_header: `Sentry sentry_version=7, sentry_key=preview-redacted, sentry_client=scry-edge/${VERSION}`,
        envelope: raw,
        header,
        item_header,
        event,
      }),
    );
  }
  if (!target || !errorsOn(env, c.req.url)) return;
  const event = sentryEvent(env, f);
  return defer(
    c,
    (async () => {
      const res = await fetch(target.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-sentry-envelope",
          "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${target.key}, sentry_client=scry-edge/${VERSION}`,
          "user-agent": `scry-edge/${VERSION}`,
        },
        signal: AbortSignal.timeout(5000),
        body: envelope(target.dsn, event),
      });
      if (!res.ok) console.warn("telemetry:sentry", res.status);
      await res.body?.cancel();
    })(),
  );
}

// Strip err.message before scanning stack lines so multiline messages cannot
// spoof stack frames.
function stackWithoutMessage(err: Error) {
  const s = String(err.stack ?? ""),
    m = String(err.message ?? "");
  if (m) {
    const i = s.indexOf(m);
    if (i >= 0) return s.slice(i + m.length);
  }
  return s;
}

// Uncaught Worker exceptions (Hono keeps them on c.error) and any other 5xx.
export function reportFailure(c: Ctx) {
  const err = c.error,
    status = c.res.status,
    path = route(c.req.path);
  // Error text can quote learner input, so only type, route and code
  // location are reported, never the message itself.
  const type = scrub(err?.name || "Error", 60) || "Error";
  if (err)
    return capture(c, {
      type,
      message: `${type} in ${c.req.method} ${path}`,
      frames: frames(
        stackWithoutMessage(err),
        (f) => f.split("/").pop() || "?",
      ),
      route: path,
      source: "worker",
      status,
    });
  return capture(c, {
    type: "HttpError",
    message: `${c.req.method} ${path} answered ${status}`,
    frames: [],
    route: path,
    source: "worker",
    status,
  });
}

// ---- Browser errors (POST /api/client-error) ----

const TYPES = new Set([
  "Error",
  "TypeError",
  "ReferenceError",
  "SyntaxError",
  "RangeError",
  "URIError",
  "EvalError",
  "AggregateError",
  "DOMException",
  "SecurityError",
  "NotAllowedError",
  "AbortError",
  "NetworkError",
  "UnhandledRejection",
]);
const PAGES = new Set([
  "/",
  "/signin",
  "/signup",
  "/study",
  "/library",
  "/library/:id",
  "/library/ideas/:id",
  "/library/items/:id",
  "/topics",
  "/create",
  "/starter-sets",
  "/removed",
  "/settings",
  "/progress",
  "/billing",
  "/privacy",
  "/terms",
]);
const SCRIPTS = new Set([
  "/screen.js",
  "/theme.js",
  "/passkey.js",
  "/landing/plates.js",
]);

export function clientFailure(input: unknown): Failure {
  const o = (input && typeof input === "object" ? input : {}) as Record<
    string,
    unknown
  >;
  const page = route(typeof o.route === "string" ? o.route : ""),
    type = TYPES.has(o.type as string) ? (o.type as string) : "Error",
    where = PAGES.has(page) ? page : "other";
  // Any free text the browser sends (message, function names, unknown paths)
  // is dropped so browser reports remain strictly closed-vocabulary.
  return {
    type,
    message: `${type} on ${where}`,
    frames: frames(
      typeof o.stack === "string" ? o.stack.slice(0, 4000) : "",
      (f) => (SCRIPTS.has(f) ? f : "[other]"),
      false,
    ),
    route: where,
    source: "browser",
  };
}

// Per-isolate admission: 5 reports a minute per visitor, 60 in total.
const windows = new Map<string, { n: number; until: number }>();
export function admit(who: string, now = Date.now()) {
  if (windows.size > 2000) windows.clear();
  for (const key of [who, "*"]) {
    const w = windows.get(key);
    if (!w || w.until <= now) windows.set(key, { n: 0, until: now + 60_000 });
  }
  const mine = windows.get(who)!,
    all = windows.get("*")!;
  if (mine.n >= 5 || all.n >= 60) return false;
  mine.n++;
  all.n++;
  return true;
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        ch
      ]!,
  );
// Previews only: what the live site would have sent, for anyone to inspect.
export function outboxView(
  events: { at: string; to: string; payload: any }[],
  signedIn = false,
) {
  const items = events.map(({ at, to, payload: p }) => {
    const what =
      to === "posthog"
        ? p.event
        : p.event?.exception?.values?.[0]?.type ||
          p.exception?.values?.[0]?.type ||
          "Error report";
    return `<h2>${to === "posthog" ? "PostHog" : "Sentry"} · ${esc(String(what))}</h2>
   <p class="caption">${esc(at)}</p><pre>${esc(JSON.stringify(p, null, 2))}</pre>`;
  });
  const scope = signedIn
    ? "Below are the events the live site would have sent for your signed-in preview account today, newest first. Other preview accounts and signed-out requests cannot see them."
    : "Without cookies, signed-out dry-run receipts are scoped by client IP and browser headers and never include any signed-in study activity.";
  return `<article class="flow legal"><h1>Preview telemetry</h1>
   <p>This preview never sends anything to PostHog or Sentry. ${scope} Open a few pages, study or cause an error, then reload this page. The same list is at <a href="/api/preview/telemetry">/api/preview/telemetry</a>.</p>
   <p>To see what an unexpected server failure would report, open <a href="/preview/crash">a page that fails on purpose</a>, then come back here.</p>
   ${items.join("") || "<p>Nothing yet.</p>"}</article>`;
}

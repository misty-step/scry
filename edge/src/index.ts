import { models } from "./models.ts";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { bodyLimit } from "hono/body-limit";
import type { App } from "./types";
import { freshLibrary, identity, learner, mailReady } from "./auth";
import api, { bearer } from "./api";
import preview from "./preview";
import stripeFixture from "./stripe-fixture";
import { receive, stripeMode } from "./stripe";
import { VERSION } from "./version";
import study from "./study";
import sample, { spent } from "./sample";
import { notFound, page } from "./page";
import {
  admit,
  analyticsOn,
  capture,
  clientFailure,
  errorsOn,
  outboxView,
  reportFailure,
  suppressed,
  track,
} from "./telemetry";

const app = new Hono<App>();
app.use(
  secureHeaders({
    referrerPolicy: "no-referrer",
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
    },
  }),
);
app.use("*", bodyLimit({ maxSize: 1024 * 1024 }));
// After the response: page views for rendered HTML, Sentry for any 5xx.
app.use("*", async (c, next) => {
  await next();
  if (c.res.status >= 500) reportFailure(c);
  else if (
    c.req.method === "GET" &&
    c.res.status === 200 &&
    !c.req.path.startsWith("/preview/") &&
    c.res.headers.get("content-type")?.startsWith("text/html")
  )
    track(c, "$pageview");
});
// Production (anything but PREVIEW=1) has no test helpers at all: no test
// inbox, no instant library, no simulated Stripe.
const testOnly = (path: string) =>
  path === "/api/auth/try" ||
  path.startsWith("/api/preview/") ||
  path.startsWith("/preview/");
app.use("*", async (c, next) => {
  if (c.env.PREVIEW !== "1" && testOnly(c.req.path))
    return c.json({ error: "Not found." }, 404);
  await next();
});
// Stripe's signed events: authenticated by signature, not by cookie or origin.
app.post("/webhooks/stripe", async (c) => {
  const { status, receipt } = await receive(
    c.env,
    await c.req.text(),
    c.req.header("stripe-signature") ?? "",
  );
  return c.json({ received: status === 200, ...receipt }, status);
});
app.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  c.header("X-Robots-Tag", "noindex");
  const { req, env } = c;
  if (
    !["GET", "HEAD"].includes(req.method) &&
    (!req.header("authorization") ||
      req.path.startsWith("/api/auth/") ||
      req.path === "/api/client-error") &&
    req.header("origin") !== env.ORIGIN
  )
    return c.json({ error: "Use the same site to make changes." }, 403);
  await next();
});
app.route("/", preview);
app.get("/LICENSE", async (c) => {
  const file = await c.env.ASSETS.fetch(
    new URL("/static/LICENSE.txt", c.env.ORIGIN),
  );
  if (!file.ok) return c.notFound();
  // Paragraphs, not the file's 78-column lines, so it wraps on a phone.
  const paragraphs = (await file.text())
    .replace(/[&<>]/g, (ch) => `&#${ch.charCodeAt(0)};`)
    .trim()
    .split(/\n\s*\n/)
    .slice(1)
    .map((text) => `<p>${text.replace(/\s*\n\s*/g, " ")}</p>`);
  return c.html(
    page("/LICENSE", false, false, false, false, paragraphs.join("")),
  );
});
app.on("GET", ["/privacy", "/terms"], (c) =>
  c.html(page(c.req.path, false, false, false)),
);
app.route("/", sample);
app.on("GET", ["/healthz", "/api/health"], async (c) => {
  await c.env.DB.prepare("SELECT id FROM users LIMIT 1").first();
  await c.env.BUCKET.head("health");
  const preview = c.env.PREVIEW === "1",
    stripe = stripeMode(c.env),
    commit = /^[0-9a-f]{40}$/.test(c.env.RELEASE ?? "") ? c.env.RELEASE : null;
  return c.json({
    ok: true,
    status: "ok",
    database: "ok",
    version: VERSION,
    commit,
    release: commit,
    environment: preview ? "preview" : "production",
    preview,
    mode: stripe === "fixture" ? "test" : stripe,
    stripe,
    auth: "better-auth",
    clerk: false,
    test_routes: preview,
    mailbox: preview,
    mail: mailReady(c.env) ? "ready" : "disabled",
    ai: !!(c.env.AI_KEY && c.env.DECISIONS_KEY),
    license: "MIT",
    telemetry: {
      analytics: analyticsOn(c.env, c.req.url) ? "posthog" : "off",
      errors: errorsOn(c.env, c.req.url) ? "sentry" : "off",
      ...(preview ? { preview_outbox: "/api/preview/telemetry" } : {}),
    },
    models,
  });
});
app.post("/api/auth/try", async (c) => {
  if (c.env.PREVIEW !== "1") return c.notFound();
  const link = await freshLibrary(c.env, c.req.raw.headers);
  return c.json({ link });
});
app.on(["GET", "POST"], "/api/auth/*", async (c) => {
  const path = c.req.path.slice("/api/auth/".length);
  if (
    ![
      "sign-out",
      "sign-in/magic-link",
      "magic-link/verify",
      "passkey/generate-register-options",
      "passkey/verify-registration",
      "passkey/generate-authenticate-options",
      "passkey/verify-authentication",
      "passkey/list-user-passkeys",
      "passkey/delete-passkey",
    ].includes(path)
  )
    return c.notFound();
  if (path === "sign-in/magic-link" && !mailReady(c.env))
    return c.json(
      {
        error: "Email is unavailable. Try a saved passkey or come back later.",
      },
      503,
    );
  return identity(c.env).handler(c.req.raw);
});
app.use("*", async (c, next) => {
  const raw = c.req.header("authorization");
  let uid = 0,
    signup = false;
  c.set("token", null);
  if (raw !== undefined) {
    const key = /^Bearer (\S+)$/i.exec(raw)?.[1];
    const token = key && (await bearer(c.env.DB, key));
    if (!token) return c.json({ error: "Invalid API key." }, 401);
    c.set("token", token);
    uid = Number(token.user_id);
  } else if (c.req.header("cookie"))
    uid = await learner(c.env, c.req.raw.headers, () => (signup = true));
  c.set("uid", uid);
  if (signup) track(c, "signup_completed");
  await next();
});
// Fatal browser errors, same-origin only (checked above), small and bounded.
app.post(
  "/api/client-error",
  bodyLimit({ maxSize: 8 * 1024, onError: (c) => c.body(null, 413) }),
  async (c) => {
    if (!admit(c.req.header("cf-connecting-ip") ?? "unknown"))
      return c.body(null, 429);
    const report = await c.req.json().catch(() => null);
    if (!report || typeof report !== "object" || Array.isArray(report))
      return c.json({ error: "Send the error report as a JSON object." }, 400);
    capture(c, clientFailure(report));
    return c.body(null, 204);
  },
);
// Previews only (see testOnly): what production would have sent.
app.get("/preview/telemetry", async (c) =>
  c.html(
    page(
      c.req.path,
      true,
      false,
      false,
      false,
      outboxView(await suppressed(c), !!c.get("uid")),
    ),
  ),
);
// Previews only: an unexpected Worker exception, to show what Sentry gets.
app.get("/preview/crash", () => {
  throw new TypeError(
    "Simulated crash while showing 'The capital of Lydora is Amber Bay' to ada@example.com",
  );
});
app.get("/api/preview/telemetry", async (c) =>
  c.json({
    delivered: false,
    scope: c.get("uid") ? "session" : "anonymous",
    note: c.get("uid")
      ? "Previews never send telemetry. These are the events production would have sent for your signed-in preview account today, newest first; other accounts and signed-out requests cannot see them."
      : "Previews never send telemetry. Without cookies, signed-out dry-run receipts are scoped by client IP and browser headers and never include any signed-in study activity.",
    events: await suppressed(c),
  }),
);
app.route("/", stripeFixture);
app.route("/", study);
app.route("/", api);
// The learner's own pages (openPage in screen.js). Anything else is a 404.
const ours = (path: string) =>
  [
    "/study",
    "/library",
    "/topics",
    "/create",
    "/queue",
    "/starter-sets",
    "/shelf",
    "/removed",
    "/settings",
    "/progress",
    "/billing",
  ].includes(path) ||
  /^\/library\/(ideas|items)\/\d+$/.test(path) ||
  /^\/preview\/stripe\/(checkout|portal|webhook)$/.test(path);
app.get("*", async (c) => {
  const path = c.req.path;
  if (path.startsWith("/api/")) return c.json({ error: "Not found." }, 404);
  if (path.startsWith("/static/") || path.startsWith("/landing/"))
    return c.notFound();
  const open = ["/", "/signin", "/signup"].includes(path);
  const uid = c.get("uid");
  if (path === "/shelf" && uid) return c.redirect("/starter-sets");
  if (uid && open) return c.redirect("/study");
  const known = open || ours(path);
  const lost = !known || (!uid && !open);
  // Choose the first paint, not the study queue. Only /due decides what to show.
  const reader =
    open || !uid
      ? null
      : await c.env.DB.prepare(
          "SELECT theme,tz='UTC' newcomer,CASE WHEN ? = '/study' THEN NOT EXISTS (SELECT 1 FROM items WHERE user_id=users.id AND deleted_at=0) ELSE 0 END empty FROM users WHERE id=?",
        )
          .bind(path, c.get("uid"))
          .first<{ theme: string; empty: number; newcomer: number }>();
  return c.html(
    page(
      lost ? "/404" : path,
      c.env.PREVIEW === "1",
      !!(c.env.AI_KEY && c.env.DECISIONS_KEY),
      mailReady(c.env),
      path === "/signin" && c.req.query("error") === "INVALID_TOKEN",
      lost ? notFound(known, !!uid) : "",
      reader,
      path === "/" && (await spent(c)),
    ),
    lost ? 404 : 200,
  );
});
app.onError((_err, c) =>
  c.json(
    { error: "Scry could not complete that request. Please try again." },
    500,
  ),
);
export default app;

import { models } from "./models.ts";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { bodyLimit } from "hono/body-limit";
import type { App } from "./types";
import { freshLibrary, identity, learner } from "./auth";
import api, { bearer } from "./api";
import preview from "./preview";
import study from "./study";
import { page } from "./page";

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
app.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  c.header("X-Robots-Tag", "noindex");
  const { req, env } = c;
  if (
    !["GET", "HEAD"].includes(req.method) &&
    (!req.header("authorization") || req.path.startsWith("/api/auth/")) &&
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
  return c.text(await file.text());
});
app.on("GET", ["/privacy", "/terms"], (c) =>
  c.html(page(c.req.path, c.env.PREVIEW === "1", false, false)),
);
app.on("GET", ["/healthz", "/api/health"], async (c) => {
  await c.env.DB.prepare("SELECT id FROM users LIMIT 1").first();
  await c.env.BUCKET.head("health");
  return c.json({
    ok: true,
    status: "ok",
    database: "ok",
    mode: c.env.PREVIEW === "1" ? "test" : "live",
    preview: c.env.PREVIEW === "1",
    version: "0.10.0-preview.1",
    license: "MIT",
    models,
    release: c.env.RELEASE,
    stripe: c.env.PREVIEW === "1" ? "fixture" : "disabled",
    mailbox: c.env.PREVIEW === "1",
    mail: !!c.env.EMAIL,
    ai: !!(c.env.AI_KEY && c.env.DECISIONS_KEY),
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
  if (path === "sign-in/magic-link" && !c.env.EMAIL)
    return c.json(
      {
        error:
          "Email delivery is off for this preview. Try a private sample library instead.",
      },
      503,
    );
  return identity(c.env).handler(c.req.raw);
});
app.use("*", async (c, next) => {
  const raw = c.req.header("authorization");
  let uid = 0;
  c.set("token", null);
  if (raw !== undefined) {
    const key = /^Bearer (\S+)$/i.exec(raw)?.[1];
    const token = key && (await bearer(c.env.DB, key));
    if (!token) return c.json({ error: "Invalid API key." }, 401);
    c.set("token", token);
    uid = Number(token.user_id);
  } else if (c.req.header("cookie"))
    uid = await learner(c.env, c.req.raw.headers);
  c.set("uid", uid);
  await next();
});
app.route("/", study);
app.route("/", api);
app.get("*", (c) => {
  const path = c.req.path;
  if (path.startsWith("/api/")) return c.json({ error: "Not found." }, 404);
  const open = ["/", "/signin", "/signup"].includes(path);
  if (c.get("uid") && open) return c.redirect("/study");
  if (!c.get("uid") && !open) return c.redirect("/signin");
  return c.html(
    page(
      path,
      c.env.PREVIEW === "1",
      !!(c.env.AI_KEY && c.env.DECISIONS_KEY),
      !!c.env.EMAIL,
      path === "/signin" && c.req.query("error") === "INVALID_TOKEN",
    ),
  );
});
app.onError((_err, c) =>
  c.json(
    { error: "Scry could not complete that request. Please try again." },
    500,
  ),
);
export default app;

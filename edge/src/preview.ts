import { Hono } from "hono";
import { getSignedCookie, setSignedCookie, deleteCookie } from "hono/cookie";
import { z } from "zod";
import type { App } from "./types";
import { body } from "./api-common.ts";
import { identity } from "./auth.ts";

const app = new Hono<App>();
const options = {
  httpOnly: true,
  secure: true,
  sameSite: "Strict",
  path: "/",
  maxAge: 300,
} as const;

// A caller can reserve a new synthetic mailbox, never choose an existing
// address. The claim is atomic and never recycled, even on abandonment. A
// signed cookie lets the browser that claimed an imported library return to it.
app.use("*", async (c, next) => {
  if (
    !["/api/preview/mailbox", "/api/auth/sign-in/magic-link"].includes(
      c.req.path,
    )
  )
    return next();
  if (c.req.path === "/api/auth/sign-in/magic-link" && c.env.PREVIEW !== "1")
    return next();
  if (c.env.PREVIEW !== "1" || new URL(c.req.url).origin !== c.env.ORIGIN)
    return c.notFound();
  if (c.req.method === "POST" && c.req.header("origin") !== c.env.ORIGIN)
    return c.notFound();
  await next();
});
app.post("/api/preview/mailbox", (c) =>
  body(
    c,
    z.strictObject({ library: z.enum(["new", "active", "ended"]) }),
    async ({ library }) => {
      const kept = "__Host-scry-" + library;
      const mine =
        library !== "new" &&
        (await getSignedCookie(c, c.env.AUTH_SECRET, kept));
      const email = mine
        ? mine
        : library === "new"
          ? crypto.randomUUID() + "@preview.invalid"
          : await c.env.DB.prepare(
              `UPDATE users SET auth_subject='fixture:claimed:'||id WHERE id=(
 SELECT u.id FROM users u JOIN subscriptions s ON u.id=s.user_id
 WHERE u.auth_subject='fixture:available:'||u.id AND u.email LIKE '%@legacy.invalid' AND s.status=? ORDER BY u.id LIMIT 1)
 RETURNING email`,
            )
              .bind(library)
              .first<string>("email");
      if (!email)
        return c.json(
          { error: "All imported libraries are in use. Try a new library." },
          409,
        );
      if (library !== "new")
        await setSignedCookie(c, kept, email, c.env.AUTH_SECRET, {
          ...options,
          maxAge: 30 * 86400,
        });
      await setSignedCookie(
        c,
        "__Host-scry-address",
        email,
        c.env.AUTH_SECRET,
        options,
      );
      deleteCookie(c, "__Host-scry-inbox", options);
      return c.json({ email });
    },
  ),
);
app.post("/api/auth/sign-in/magic-link", async (c, next) => {
  if (c.env.PREVIEW !== "1") return next();
  const email = await getSignedCookie(
    c,
    c.env.AUTH_SECRET,
    "__Host-scry-address",
  );
  if (
    !email ||
    email !== (await c.req.json<{ email?: string }>().catch(() => null))?.email
  )
    return c.json({ error: "Choose a test mailbox first." }, 403);
  let link = "";
  await identity(c.env, (url) => {
    link = url;
  }).api.signInMagicLink({
    headers: c.req.raw.headers,
    body: { email, callbackURL: "/study", errorCallbackURL: "/signin" },
  });
  if (!link) return c.json({ error: "Could not deliver the link." }, 503);
  await setSignedCookie(
    c,
    "__Host-scry-inbox",
    link,
    c.env.AUTH_SECRET,
    options,
  );
  return c.json({ sent: true });
});
app.get("/api/preview/mailbox", async (c) => {
  const link = await getSignedCookie(c, c.env.AUTH_SECRET, "__Host-scry-inbox");
  if (!link)
    return c.json({ error: "No recent sign-in link in this browser." }, 404);
  deleteCookie(c, "__Host-scry-inbox", options);
  return c.json({ link });
});
export default app;

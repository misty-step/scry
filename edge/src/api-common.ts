import type { Context } from "hono";
import type { App } from "./types";
import { z } from "zod";

export type Ctx = Context<App>;
export type Row = Record<string, any>;
export const now = () => Math.floor(Date.now() / 1000);
// Archived cards are snoozed past the end of time: every due query already
// waits for max(due_at, snoozed_until), and the FSRS state is left untouched.
export const ARCHIVED = 253402214400;
export const iso = (t: number) =>
  t ? new Date(t * 1000).toISOString().replace(".000Z", "Z") : "";
export const missing = (c: Ctx) =>
  c.json({ error: "That isn't in your library." }, 404);
export const id = (c: Ctx) => {
  const raw = c.req.param("id")?.replace(/^scry#/, "");
  return raw && /^\d+$/.test(raw) && Number.isSafeInteger(+raw) ? +raw : 0;
};

export const stmt = (c: Ctx, sql: string, ...values: unknown[]) =>
  c.env.DB.prepare(sql).bind(c.get("uid"), ...values);
export const one = (c: Ctx, sql: string, ...args: unknown[]) =>
  stmt(c, sql, ...args).first<Row>();
export async function rows(c: Ctx, sql: string, ...args: unknown[]) {
  return (await stmt(c, sql, ...args).all<Row>()).results;
}

// Agent attribution and the writes it covers share one transaction.
export async function write(c: Ctx, statements: D1PreparedStatement[]) {
  const token = c.get("token");
  if (!token) return c.env.DB.batch<Row>(statements);
  const result = await c.env.DB.batch<Row>([
    stmt(
      c,
      "INSERT INTO interaction_context(owner,actor) VALUES(?,?)",
      "agent:" + token.name,
    ),
    ...statements,
    stmt(c, "DELETE FROM interaction_context WHERE owner=?"),
  ]);
  return result.slice(1, -1);
}

export async function body<T extends z.ZodType>(
  c: Ctx,
  schema: T,
  ok: (input: z.output<T>) => Promise<Response>,
) {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (parsed.success) return ok(parsed.data);
  const issue = parsed.error.issues[0];
  if (
    issue &&
    (issue.code === "too_small" ||
      issue.code === "too_big" ||
      issue.code === "custom")
  ) {
    return c.json({ error: issue.message, field: issue.path.at(-1) }, 422);
  }
  return c.json(
    {
      error:
        "Send a valid JSON object. Omit optional fields; null is not a value.",
    },
    400,
  );
}

export function dayBounds(tz: string, date = new Date()) {
  const display = new Intl.DateTimeFormat("sv-SE", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const day = display.format(date);
  // Binary search local day boundaries, including DST days with 23 or 25 hours.
  function boundary(next: boolean) {
    let lo = +date / 1000 - 172800,
      hi = +date / 1000 + 172800;
    lo = Math.floor(lo);
    hi = Math.floor(hi);
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2),
        label = display.format(mid * 1000);
      if (label < day || (next && label === day)) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  return { day, start: boundary(false), end: boundary(true) };
}

export async function tomorrow(c: Ctx) {
  const tz = await stmt(c, "SELECT tz FROM users WHERE id=?").first<string>(
    "tz",
  );
  return dayBounds(tz || "UTC").end;
}

import { recallRoutes } from "./recall-routes.ts";
import { access } from "./api-meter.ts";
import { Hono, type MiddlewareHandler, type Handler } from "hono";
import { z } from "zod";
import type { App } from "./types";
import {
  exact,
  judge,
  attachment,
  labels,
  type Verdict,
  type Memory,
} from "./study-engine.ts";
import { detail, schedule, store, type Study } from "./study-store.ts";
import { body, id, iso, missing, write, type Ctx } from "./api-common.ts";
import { track } from "./telemetry.ts";

const app = new Hono<App>().basePath("/api/v1");
export default app;
const auth: MiddlewareHandler<App> = async (c, next) => {
  if (!c.get("uid")) return c.json({ error: "Please sign in." }, 401);
  // Opening Study records exposure and may change an active session.
  const writes = c.req.method !== "GET" || /\/(due|next)$/.test(c.req.path);
  if (
    writes &&
    c.req.header("sec-fetch-site") === "cross-site" &&
    !c.get("token")
  )
    return c.json({ error: "Open Study directly." }, 403);
  if (writes && c.get("token") && c.get("token")?.can_add !== 1)
    return c.json({ error: "This key is read-only." }, 403);
  if (
    !(await c.env.DB.prepare(
      "SELECT 1 FROM subscriptions WHERE user_id=? AND " + access,
    )
      .bind(c.get("uid"))
      .first())
  )
    return c.json({ error: "Study requires an active plan." }, 402);
  await next();
};
const integer = z.number().int().positive();
function param(c: Ctx, key: string, fallback = 0) {
  const values = c.req.queries(key);
  if (!values) return fallback;
  return values.length === 1 &&
    /^\d+$/.test(values[0]) &&
    Number.isSafeInteger(+values[0])
    ? Number(values[0])
    : -1;
}
const conflict = (c: Ctx) =>
  c.json(
    {
      error:
        "That card has changed. Check which card is waiting before trying again.",
    },
    409,
  );

const due: Handler<App> = async (c) => {
  const db = await store(c),
    s = await db.session();
  const scope = param(c, "idea", s?.scope_idea_id || 0);
  if (scope < 0) return c.json({ error: "Use a non-negative idea ID." }, 400);
  if (
    scope &&
    !(await db
      .q(
        "SELECT id FROM ideas WHERE user_id=? AND id=? AND deleted_at=0",
        db.uid,
        scope,
      )
      .first())
  )
    return missing(c);
  let rows = s ? await db.entries(s.id) : [];
  if (s?.scope_idea_id === scope && rows.some((r) => !r.review_id))
    return c.json(await db.state(s, rows));
  const session = await db.open(scope, s);
  if (session && session.id !== s?.id)
    track(c, "study_started", {
      scoped: !!scope,
      via: c.get("token") ? "agent" : "app",
    });
  rows = session ? await db.entries(session.id) : [];
  return c.json(await db.state(session, rows));
};
app.on(
  "GET",
  ["/due", "/study/due", "/agent/study/due", "/agent/study/next"],
  auth,
  due,
);
app.post("/study/finish", auth, async (c) => {
  const db = await store(c),
    s = await db.session();
  if (s) await db.finish(s.id).run();
  return c.json({ done: true });
});

const text = z
  .string()
  .transform((s) =>
    s
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.trim().replace(/\s+/gu, " "))
      .join("\n")
      .trim()
      .replace(/\n{3,}/g, "\n\n"),
  )
  .refine(
    (s) => new TextEncoder().encode(s).length <= 2000,
    "Keep your answer within 2,000 bytes.",
  );
app.route("/recall", recallRoutes(auth, text));
const attempt = z.strictObject({
  item_id: integer.optional(),
  answer: text,
  file: attachment.optional(),
});
const interactive: Handler<App> = async (c) =>
  body(c, attempt, async (input) => {
    if (
      param(c, "prefetch") < 0 ||
      param(c, "idea") < 0 ||
      !["true", "false"].includes(c.req.query("include_next") ?? "false")
    )
      return c.json({ error: "Invalid review options." }, 400);
    const db = await store(c),
      s = await db.session();
    const practice = c.req.path.endsWith("/again");
    const item = practice ? id(c) : input.item_id;
    if (!item) return c.json({ error: "Send the waiting card ID." }, 422);
    if (!s) return conflict(c);
    const rows = await db.entries(s.id),
      t = rows.find((x) => x.id === item);
    if (!t) return conflict(c);
    if (practice) {
      if (!t.exact || !t.review_id || s.pending_review_id !== t.review_id)
        return conflict(c);
    } else if (!t.review_id && rows.find((x) => !x.review_id)?.id !== item)
      return conflict(c);
    if (t.exact && input.file)
      return c.json({ error: "Type word-for-word answers." }, 422);
    const replay = !practice && !!t.review_id;
    let rid = t.review_id;
    if (!replay) {
      const j = t.exact
        ? exact(t.answer, input.answer)
        : await judge(
            db.db,
            db.uid,
            c.env.DECISIONS_KEY,
            t.prompt,
            t.answer,
            input.answer,
            input.file,
            c.env.PREVIEW === "1" ? 100000 : undefined,
          );
      if (j === "allowance")
        return c.json(
          {
            error:
              "Not enough allowance to check this answer. Nothing has been graded.",
          },
          402,
        );
      if (!j)
        return c.json(
          {
            error:
              "Answer checking is unavailable. Your schedule hasn’t changed. Keep your answer and try again later.",
          },
          503,
        );
      try {
        const { statements } = db.write(
          t,
          j,
          input.file ? "[Attachment] " + input.answer : input.answer,
          s.id,
          practice,
        );
        const result = await write(c, statements);
        rid = Number(result[0].results[0].id);
        track(c, "card_reviewed", {
          via: c.get("token") ? "agent" : "app",
          exact: !!t.exact,
          practice,
        });
      } catch {
        return conflict(c);
      }
    }
    const r = await db.review(rid),
      card = await db.card(item);
    if (!r || !card) return missing(c);
    const state = await db.state(s, await db.entries(s.id));
    const extra = await prefetch(c, db, [item], 0, []);
    return c.json(
      {
        ...detail(r, card, db.end),
        ...extra,
        note: await db.note(item),
        pinned: !!card.pinned,
        misses: card.misses,
        already_reviewed: replay,
        next: state.current,
        due_today: state.due_today,
        session: state.session,
        again: card.exact ? { item_id: item, review_id: rid } : undefined,
      },
      replay ? 200 : 201,
    );
  });
app.on(
  "POST",
  ["/reviews", "/items/:id/again", "/agent/study/review"],
  auth,
  interactive,
);
app.get("/reviews/:id", auth, async (c) => {
  const db = await store(c),
    r = await db.review(id(c));
  const card = r && (await db.card(r.item_id));
  if (!card) return missing(c);
  return c.json(detail(r!, card, db.end));
});
app.post("/reviews/:id/explain", auth, async (c) => {
  const db = await store(c),
    r = await db.review(id(c));
  if (!r) return missing(c);
  const cached = await db
    .q(
      "SELECT body FROM review_explanations WHERE review_id=? AND user_id=?",
      r.id,
      db.uid,
    )
    .first<string>("body");
  return c.json({
    review_id: r.id,
    text: cached || r.reason,
    fallback: !cached,
  });
});

async function batch(
  db: Study,
  scope: number,
  limit: number,
  exclude: number[],
) {
  const start = Date.now();
  const items = await db.page(scope, Math.min(limit, 25), exclude);
  const total = items[0]?.total || 0,
    more = total > items.length;
  const cursor = more
    ? btoa(
        JSON.stringify([...new Set([...exclude, ...items.map((x) => x.id)])]),
      )
        .replaceAll("=", "")
        .replaceAll("+", "-")
        .replaceAll("/", "_")
    : "";
  const cards = items.map((t) => ({
    id: t.id,
    ref: "scry#" + t.id,
    question: t.prompt,
    answer: t.answer,
    exact: !!t.exact,
    idea: t.title,
    idea_id: t.idea_id,
    deck_id: t.deck_id,
    idea_summary: t.summary,
    source: t.source,
    created_by: t.created_by,
    created_at: iso(t.created_at),
    schedule: schedule(t, db.end),
    voice: { spoken_prompt: t.prompt, spoken_answer: t.answer, bridge_cue: "" },
  }));
  return {
    cards,
    total_due: total,
    batch_size: items.length,
    has_more: more,
    prefetch: {
      has_more: more,
      cursor,
      recommended_refill_at: more ? Math.min(items.length, 2) : 0,
    },
    latency_ms: Date.now() - start,
    server_time: iso(db.now),
  };
}
app.get("/study/batch", auth, async (c) => {
  const scope = param(c, "idea"),
    limit = param(c, "limit", 10);
  if (scope < 0 || limit < 1)
    return c.json(
      { error: "Use a positive limit and non-negative idea ID." },
      400,
    );
  const cursor = c.req.query("cursor");
  let excluded: number[];
  try {
    const prev = cursor
      ? z
          .array(integer)
          .parse(
            JSON.parse(atob(cursor.replaceAll("-", "+").replaceAll("_", "/"))),
          )
      : [];
    excluded = z
      .array(integer)
      .max(5000)
      .parse([
        ...prev,
        ...(c.req.queries("exclude_ids") || []).flatMap((x) =>
          x.split(",").map(Number),
        ),
      ]);
  } catch {
    return c.json({ error: "Invalid cursor or excluded card IDs." }, 400);
  }
  return c.json(await batch(await store(c), scope, limit, excluded));
});
async function prefetch(
  c: Ctx,
  db: Study,
  ids: number[],
  refill: number,
  buffer: number[],
) {
  const scope = param(c, "idea"),
    limit = param(
      c,
      "prefetch",
      c.req.query("include_next") === "true" ? 1 : 0,
    );
  return {
    prefetch: limit > 0 ? await batch(db, scope, limit, ids) : undefined,
    next_batch:
      refill > 0
        ? await batch(db, scope, Math.min(refill, 20), ids.concat(buffer))
        : undefined,
  };
}

const key = z
  .string()
  .refine(
    (k) => k.trim().length > 0 && new TextEncoder().encode(k).length <= 128,
    "Use a nonblank key up to 128 bytes.",
  );
const rating = z
  .union([
    z.enum([
      "correct",
      "good",
      "right",
      "almost",
      "hard",
      "close",
      "incorrect",
      "again",
      "missed",
    ]),
    z.literal([1, 2, 3]),
  ])
  .transform((r): Verdict =>
    [3, "right", "correct", "good"].includes(r)
      ? "right"
      : [2, "close", "almost", "hard"].includes(r)
        ? "close"
        : "missed",
  );
const agent = z
  .strictObject({
    card_id: integer,
    rating: rating.optional(),
    grade: rating.optional(),
    response_text: text.optional(),
    notes: text.optional(),
    duration_ms: z.number().int().nonnegative().optional(),
    reviewed_at: z.iso.datetime({ offset: true }).optional(),
    idempotency_key: key.optional(),
    client_review_id: key.optional(),
  })
  .refine(
    (r) =>
      (r.grade || r.rating) && (!r.grade || !r.rating || r.grade === r.rating),
    "Send a consistent rating.",
  );
const list = z.array(agent).min(1).max(25);
const many = z.strictObject({
  reviews: list,
  prefetch_limit: z.number().int().nonnegative().optional(),
  prefetch_next: z.boolean().optional(),
  exclude_card_ids: z.array(integer).optional(),
});
type Input = z.infer<typeof many>;

// Preserve Go's receipt fingerprint so existing clients can safely replay
// across a cutover, including escaped HTML characters and the zero date.
async function fingerprint(input: object) {
  const raw = JSON.stringify(input).replace(
    /[<>&\u2028\u2029]/g,
    (x) => "\\u" + x.charCodeAt(0).toString(16).padStart(4, "0"),
  );
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(raw),
  );
  return [...new Uint8Array(digest)]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}
function saved(m: Memory) {
  return JSON.stringify({
    Stability: m.stability,
    Difficulty: m.difficulty,
    Reps: m.reps,
    Lapses: m.lapses,
    Last: iso(m.last_review),
    Due: iso(m.due_at),
  });
}
function restore(raw: string): Memory {
  const s = JSON.parse(raw);
  return {
    stability: s.Stability,
    difficulty: s.Difficulty,
    reps: s.Reps,
    lapses: s.Lapses,
    last_review: Date.parse(s.Last) / 1000,
    due_at: Date.parse(s.Due) / 1000,
  };
}
async function submit(c: Ctx, input: Input, single: boolean) {
  if (!c.get("token"))
    return c.json(
      { error: "Use an agent key to record agent judgments." },
      403,
    );
  const db = await store(c),
    scope = param(c, "idea");
  const refill = param(c, "prefetch_limit", input.prefetch_limit || 0);
  if (
    scope < 0 ||
    refill < 0 ||
    param(c, "prefetch") < 0 ||
    !["true", "false"].includes(c.req.query("include_next") ?? "false")
  )
    return c.json({ error: "Invalid idea or prefetch limit." }, 400);
  const statements: D1PreparedStatement[] = [],
    ids: number[] = [];
  const results: {
    index: number;
    review_id: number;
    card_id: number;
    rating: string;
    reason: string;
    reviewed_at: string;
    duration_ms?: number;
    schedule: ReturnType<typeof schedule>;
    replayed: boolean;
    implicitCredits: never[];
  }[] = [];
  const items = await db.page(
    scope,
    25,
    [],
    input.reviews.map((r) => r.card_id),
  );
  for (const [index, row] of input.reviews.entries()) {
    const item = row.card_id,
      verdict = (row.grade || row.rating)!;
    const keys = [
      ...new Set(
        [row.idempotency_key, row.client_review_id].filter(
          (x): x is string => !!x,
        ),
      ),
    ];
    const at = row.reviewed_at
      ? Math.floor(Date.parse(row.reviewed_at) / 1000)
      : db.now;
    const notes = row.notes?.trim().replace(/\s+/g, " ") || "";
    if (at > db.now || at <= 0)
      return c.json(
        { error: "Use a past or current review time.", review_index: index },
        422,
      );
    const hash = await fingerprint({
      Scope: scope,
      ItemID: item,
      Verdict: verdict,
      ReviewedAt: row.reviewed_at ? iso(at) : "0001-01-01T00:00:00Z",
      Response: row.response_text ?? null,
      Notes: notes,
      DurationMS: row.duration_ms ?? null,
    });
    const rec = keys.length
      ? (
          await db
            .q(
              `SELECT a.*,r.reason,r.at FROM agent_review_receipts a JOIN reviews r ON r.id=a.review_id AND r.user_id=a.user_id WHERE a.user_id=? AND a.retry_key IN (SELECT value FROM json_each(?))`,
              db.uid,
              JSON.stringify(keys),
            )
            .all<{
              review_id: number;
              fingerprint: string;
              schedule: string;
              reason: string;
              at: number;
              retry_key: string;
            }>()
        ).results
      : [];
    if (
      rec.some(
        (r) => r.fingerprint !== hash || r.review_id !== rec[0].review_id,
      )
    )
      return conflict(c);
    const old = rec[0];
    const pos = statements.length;
    let m: Memory, reason: string;
    if (old) {
      m = restore(old.schedule);
      reason = old.reason;
    } else {
      if (ids.includes(item)) return conflict(c);
      const t = items.find((t) => t.id === item);
      if (!t) {
        const card = await db.card(item);
        if (
          !card ||
          (scope && card.idea_id !== scope && card.deck_id !== scope)
        )
          return missing(c);
        return conflict(c);
      }
      if (at < t.created_at || at <= t.last_review) return conflict(c);
      const answer = row.response_text || "";
      const j = t.exact
        ? exact(t.answer, answer)
        : {
            verdict,
            reason: notes || "Rating supplied by the agent.",
            judge: "agent",
          };
      if (t.exact && (row.response_text === undefined || j.verdict !== verdict))
        return c.json(
          {
            error:
              "Send the exact attempt and its matching word-for-word grade.",
            review_index: index,
          },
          422,
        );
      let plan;
      try {
        plan = db.write(t, j, answer, 0, false, at, row.duration_ms, notes);
      } catch {
        return conflict(c);
      }
      m = plan.n;
      reason = j.reason;
      statements.push(...plan.statements);
    }
    for (const k of keys)
      if (!rec.some((x) => x.retry_key === k)) {
        statements.push(
          db.q(
            `INSERT INTO agent_review_receipts (user_id,retry_key,review_id,fingerprint,schedule)
   VALUES(?,?,COALESCE(?,(SELECT max(id) FROM reviews WHERE user_id=? AND item_id=?)),?,?)`,
            db.uid,
            k,
            old?.review_id ?? null,
            db.uid,
            item,
            hash,
            saved(m),
          ),
        );
      }
    ids.push(item);
    results.push({
      index: pos,
      review_id: old?.review_id || 0,
      card_id: item,
      rating: labels[verdict],
      reason,
      reviewed_at: iso(old?.at || at),
      duration_ms: row.duration_ms,
      schedule: schedule(m, db.end),
      replayed: !!old,
      implicitCredits: [],
    });
  }
  if (statements.length) {
    try {
      const done = await write(c, statements);
      for (const r of results)
        if (!r.replayed) r.review_id = Number(done[r.index].results[0].id);
      const count = results.filter((r) => !r.replayed).length;
      if (count) track(c, "card_reviewed", { via: "agent", count });
    } catch {
      return conflict(c);
    }
  }
  const reviews = results.map(({ index, ...r }) => r);
  const extra = await prefetch(
    c,
    db,
    ids,
    refill || (input.prefetch_next ? 5 : 0),
    input.exclude_card_ids || [],
  );
  return c.json(
    { ...extra, ...(single ? { review: reviews[0] } : { reviews }) },
    single && !reviews[0].replayed ? 201 : 200,
  );
}
app.post("/study/reviews", auth, (c) =>
  body(c, agent, (r) => submit(c, { reviews: [r] }, true)),
);
app.post("/study/reviews/batch", auth, (c) =>
  body(c, z.union([list, many]), (data) =>
    submit(c, Array.isArray(data) ? { reviews: data } : data, false),
  ),
);

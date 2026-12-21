import { Hono } from "hono";
import { z } from "zod";
import type { App } from "./types";
import {
  ARCHIVED,
  body,
  id,
  iso,
  missing,
  now,
  one,
  rows,
  stmt,
  tomorrow,
  write,
  type Ctx,
  type Row,
} from "./api-common.ts";
import shelf from "./api-shelf.ts";
import triage, { snooze, replan } from "./triage.ts";

const app = new Hono<App>();
app.route("/", shelf);
app.route("/", triage);
const live = `FROM items i JOIN ideas d ON d.id=i.idea_id AND d.user_id=i.user_id
 WHERE i.user_id=? AND i.deleted_at=0 AND d.deleted_at=0`;
const select = "SELECT i.*,d.title idea " + live;
const lookup = (c: Ctx, item: number) => one(c, select + " AND i.id=?", item);

function card(i: Row, end: number) {
  const readwise = i.created_by === "readwise" ? JSON.parse(i.source) : null;
  const archived = i.snoozed_until >= ARCHIVED;
  const due = archived ? i.due_at : Math.max(i.due_at, i.snoozed_until);
  const days = 1 + Math.floor((due - end) / 86400);
  return {
    id: i.id,
    ref: "scry#" + i.id,
    idea: i.idea,
    idea_id: i.idea_id,
    question: i.prompt,
    answer: i.answer,
    exact: !!i.exact,
    archived,
    snoozed: !archived && i.snoozed_until >= end,
    source: readwise?.url ?? i.source,
    ...(readwise ? { readwise, external_id: readwise.external_id } : {}),
    created_by: i.created_by,
    created_at: iso(i.created_at),
    schedule: {
      new: !i.reps,
      state: i.reps ? "review" : "new",
      reps: i.reps,
      lapses: i.lapses,
      difficulty: i.difficulty,
      stability_days: i.stability,
      last_review_at: iso(i.last_review),
      due_at: iso(due),
      due: archived
        ? "archived"
        : days < 1
          ? "due today"
          : days === 1
            ? "due tomorrow"
            : "in " + days + " days",
    },
  };
}
// Mirror the direct-recall ladder in internal/app/learnstage.go. A
// diagnostic sample alone cannot promote a whole concept to Mastering.
const days =
  "(CASE WHEN i.verification_deadline>0 THEN i.direct_stability ELSE i.stability END)";
const level = `(CASE WHEN coalesce(i.reps,0)=0 THEN 0
 WHEN ${days}<2 THEN 1 WHEN ${days}<7 OR i.direct_verdict='missed' THEN 2
 WHEN ${days}<21 THEN 3 WHEN ${days}<60 THEN 4 ELSE 5 END)`;
const words = (s = "") => s.trim().split(/\s+/).filter(Boolean);
export async function outline(c: Ctx, end: number) {
  const list = await rows(
    c,
    `SELECT a.id,a.parent_id,a.title,a.summary,a.pinned,count(i.id) items,
 count(i.id) FILTER(WHERE max(i.due_at,i.snoozed_until)<?2) due,
 CASE WHEN coalesce(sum(i.reps),0)=0 THEN 0
 WHEN min(${level})>=4 THEN cast(avg(${level}) AS integer)
 ELSE max(1,min(3,cast(avg(${level}) AS integer))) END level,
 CASE WHEN coalesce(sum(i.reps),0)=0 THEN 'Queued' WHEN min(${level})>=4
 THEN 'Mastering' ELSE 'Learning' END state FROM ideas a
 LEFT JOIN ideas d ON d.user_id=a.user_id AND (d.id=a.id OR d.parent_id=a.id) AND d.deleted_at=0
 LEFT JOIN items i ON i.idea_id=d.id AND i.user_id=d.user_id AND i.deleted_at=0
 WHERE a.user_id=?1 AND a.deleted_at=0 GROUP BY a.id ORDER BY coalesce(a.parent_id,a.id),a.position,a.id`,
    end,
  );
  return list.map((i, n): Row => ({
    ...i,
    number: String(n + 1),
    pinned: !!i.pinned,
  }));
}

app.on("GET", ["/ideas", "/agent/decks"], async (c) => {
  const q = words(c.req.query("q")?.toLowerCase());
  return c.json({
    ideas: (await outline(c, await tomorrow(c))).filter((i) =>
      q.every((w) => (i.title + " " + i.summary).toLowerCase().includes(w)),
    ),
  });
});
app.get("/ideas/:id", async (c) => {
  const end = await tomorrow(c),
    idea = (await outline(c, end)).find((i) => i.id === id(c));
  if (!idea) return missing(c);
  const items = await rows(
    c,
    select + " AND (d.id=? OR d.parent_id=?) ORDER BY i.id",
    idea.id,
    idea.id,
  );
  const resources = await rows(
    c,
    "SELECT id,title,url,body,kind FROM learning_resources WHERE user_id=? AND idea_id=?",
    idea.id,
  );
  const related_ideas = await rows(
    c,
    `SELECT d.id,d.title FROM idea_links l JOIN ideas d ON d.id IN (l.a_id,l.b_id) AND d.user_id=l.user_id
 WHERE l.user_id=?1 AND ?2 IN (l.a_id,l.b_id) AND d.id<>?2 AND d.deleted_at=0`,
    idea.id,
  );
  return c.json({
    idea,
    items: items.map((i) => card(i, end)),
    resources,
    related_ideas,
  });
});
app.patch("/ideas/:id", (c) =>
  body(c, z.strictObject({ pinned: z.boolean() }), async (input) => {
    const [r] = await write(c, [
      stmt(
        c,
        "UPDATE ideas SET pinned=?2 WHERE user_id=?1 AND id=?3 AND deleted_at=0 RETURNING id",
        +input.pinned,
        id(c),
      ),
      // Plan the queue again so the new priority applies to the next card.
      replan(c),
    ]);
    return r.results.length ? c.json({ saved: true, ...input }) : missing(c);
  }),
);

app.on("GET", ["/items", "/agent/cards"], async (c) => {
  const q = c.req.query(),
    offset = Number(q.offset || 0),
    limit = Math.min(Number(q.limit || 50) || 50, 200),
    idea = Number(q.idea || 0);
  if (
    ![offset, limit, idea, Number(q.limit || 0)].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    !["", "true", "false", "1", "0"].includes(q.due || "")
  )
    return c.json({ error: "Check the card filters." }, 400);
  const end = await tomorrow(c),
    values: unknown[] = [];
  let filter = live;
  if (idea) {
    if (
      !(await one(
        c,
        "SELECT id FROM ideas WHERE user_id=? AND id=? AND deleted_at=0",
        idea,
      ))
    )
      return missing(c);
    filter += " AND (d.id=? OR d.parent_id=?)";
    values.push(idea, idea);
  }
  if (["1", "true"].includes(q.due || "")) {
    filter += " AND max(i.due_at,i.snoozed_until)<?";
    values.push(end);
  }
  const terms = words(q.q);
  if (terms.length > 64)
    return c.json({ error: "Search for fewer words." }, 400);
  for (const term of terms) {
    filter +=
      " AND instr(lower(i.prompt||' '||i.answer||' '||d.title),lower(?))>0";
    values.push(term);
  }
  const [count, page] = await c.env.DB.batch<Row>([
    stmt(c, "SELECT count(*) n " + filter, ...values),
    stmt(
      c,
      "SELECT i.*,d.title idea " + filter + " ORDER BY i.id LIMIT ? OFFSET ?",
      ...values,
      limit,
      offset,
    ),
  ]);
  return c.json({
    total: count.results[0].n,
    offset,
    limit,
    items: page.results.map((i) => card(i, end)),
  });
});

export const counts = `SELECT count(*) FILTER(WHERE practice=0) total,count(*) FILTER(WHERE practice=0 AND verdict='right') correct,
 count(*) FILTER(WHERE practice=0 AND verdict='close') almost,count(*) FILTER(WHERE practice=0 AND verdict='missed') incorrect,
 count(*) FILTER(WHERE practice=1) practice FROM reviews WHERE user_id=?`;
app.get("/items/:id", async (c) => {
  const item = await lookup(c, id(c));
  if (!item) return missing(c);
  const [history, reviews, related, resources, end] = await Promise.all([
    rows(
      c,
      `SELECT id,item_id,answer,at,reason,via,practice,CASE judge WHEN 'exact' THEN 'exact' ELSE 'model' END judged_by,
   CASE verdict WHEN 'right' THEN 'correct' WHEN 'close' THEN 'almost' ELSE 'incorrect' END verdict FROM reviews
   WHERE user_id=? AND item_id=? ORDER BY at DESC,id DESC`,
      item.id,
    ),
    one(c, counts + " AND item_id=?", item.id),
    rows(
      c,
      "SELECT i.id,i.prompt question,d.title idea " +
        live +
        " AND i.idea_id=? AND i.id<>? LIMIT 12",
      item.idea_id,
      item.id,
    ),
    rows(
      c,
      "SELECT id,title,url,body,kind FROM learning_resources WHERE user_id=? AND (item_id=? OR idea_id=?)",
      item.id,
      item.idea_id,
    ),
    tomorrow(c),
  ]);
  return c.json({
    item: card(item, end),
    reviews,
    related,
    resources,
    history: history.map((h) => ({
      ...h,
      at: iso(h.at),
      practice: h.practice ? true : undefined,
      explainable: h.judged_by === "model",
    })),
  });
});

const required = (field: string, n: number) =>
  z
    .string()
    .trim()
    .min(1, "A card needs " + field + ".")
    .refine(
      (v) => new TextEncoder().encode(v).byteLength <= n,
      "Keep this field within " + n + " bytes.",
    );
const fields = z.strictObject({
  question: required("a question", 1000),
  answer: required("an answer", 2000),
  idea: required("an idea", 120),
  exact: z.boolean().optional(),
});
const add = fields.extend({
  summary: z.string().max(300).optional(),
  relatedTags: z.array(z.string().trim().min(1).max(40)).max(8).optional(),
  relatedIdeas: z.array(required("an idea", 120)).max(8).optional(),
  source: z.string().max(200).optional(),
});
const batch = z.strictObject({
  source: z.string().max(200).optional(),
  items: z.array(add).min(1).max(50),
});
const ideaId =
  "(SELECT id FROM ideas WHERE user_id=?1 AND title=?2 COLLATE NOCASE AND deleted_at=0 ORDER BY id LIMIT 1)";
function ensureIdea(c: Ctx, title: string, summary = "") {
  return stmt(
    c,
    `INSERT INTO ideas(user_id,title,summary,created_at) SELECT ?1,?2,?3,unixepoch() WHERE ${ideaId} IS NULL`,
    title,
    summary,
  );
}

async function create(c: Ctx, input: z.output<typeof batch>, single = false) {
  const operations: D1PreparedStatement[] = [],
    indices: number[] = [];
  const creator = c.get("token") ? "agent:" + c.get("token")!.name : "learner";
  for (const row of input.items) {
    operations.push(ensureIdea(c, row.idea, row.summary));
    indices.push(operations.length);
    operations.push(
      stmt(
        c,
        `INSERT INTO items(user_id,idea_id,prompt,answer,exact,source,created_by,created_at,due_at)
   VALUES(?1,${ideaId},?3,?4,?5,?6,?7,unixepoch(),unixepoch()) RETURNING id`,
        row.idea,
        row.question,
        row.answer,
        Number(!!row.exact),
        row.source ?? input.source ?? "",
        creator,
      ),
    );
    if (row.relatedTags?.length)
      operations.push(
        stmt(
          c,
          `INSERT OR IGNORE INTO item_tags(user_id,item_id,tag)
   SELECT ?1,(SELECT max(id) FROM items WHERE user_id=?1),lower(value) FROM json_each(?2)`,
          JSON.stringify(row.relatedTags),
        ),
      );
  }
  for (const i of input.items)
    if (i.relatedIdeas?.length) {
      const names = JSON.stringify(i.relatedIdeas);
      operations.push(
        stmt(
          c,
          `INSERT OR IGNORE INTO idea_links(user_id,a_id,b_id)
   SELECT ?1,min(id,${ideaId}),max(id,${ideaId}) FROM ideas WHERE user_id=?1 AND id<>${ideaId} AND deleted_at=0 AND title COLLATE NOCASE IN (SELECT value FROM json_each(?3))`,
          i.idea,
          names,
        ),
      );
      operations.push(
        stmt(
          c,
          `INSERT OR IGNORE INTO idea_pending_links(user_id,idea_id,title)
   SELECT ?1,${ideaId},value FROM json_each(?3) WHERE NOT EXISTS(SELECT 1 FROM ideas d WHERE d.user_id=?1 AND d.title=value COLLATE NOCASE AND d.deleted_at=0)`,
          i.idea,
          names,
        ),
      );
    }
  const results = await write(c, operations);
  const warning =
    !c.env.DECISIONS_KEY && input.items.some((i) => !i.exact)
      ? "Saved for later. Checking meaning is unavailable; these cards cannot be graded yet."
      : undefined;
  const ids = indices.map((index) => results[index].results[0].id);
  if (single) {
    const item = await lookup(c, ids[0]);
    return item
      ? c.json({ item: card(item, await tomorrow(c)), warning }, 201)
      : missing(c);
  }
  return c.json(
    { added: ids.length, ids, status: "in the library", warning },
    201,
  );
}
app.on("POST", ["/items", "/suggestions"], (c) =>
  body(c, batch, (input) => create(c, input)),
);
app.post("/agent/cards", (c) =>
  body(c, add, (input) => create(c, { items: [input] }, true)),
);

app.on("PATCH", ["/items/:id", "/agent/cards/:id"], (c) =>
  body(c, fields.partial(), async (input) => {
    if (!Object.keys(input).length)
      return c.json({ error: "Choose what to change." }, 422);
    if (!(await lookup(c, id(c)))) return missing(c);
    const statements = input.idea ? [ensureIdea(c, input.idea)] : [];
    statements.push(
      stmt(
        c,
        `UPDATE items SET prompt=coalesce(?3,prompt),answer=coalesce(?4,answer),exact=coalesce(?5,exact),
  idea_id=CASE WHEN ?2 IS NULL THEN idea_id ELSE ${ideaId} END WHERE user_id=?1 AND id=?6 AND deleted_at=0`,
        input.idea ?? null,
        input.question ?? null,
        input.answer ?? null,
        input.exact === undefined ? null : +input.exact,
        id(c),
      ),
    );
    await write(c, statements);
    const item = await lookup(c, id(c));
    return item
      ? c.json({ saved: true, item: card(item, await tomorrow(c)) })
      : missing(c);
  }),
);
app.on("POST", ["/items/:id/snooze", "/agent/cards/:id/snooze"], async (c) => {
  const end = await tomorrow(c);
  await write(c, [snooze(c, [id(c)], end)]);
  const item = await lookup(c, id(c));
  return item ? c.json({ snoozed: true, item: card(item, end) }) : missing(c);
});

const windowSeconds = 30 * 86400;
app.get("/removed", async (c) => {
  const removed = await rows(
    c,
    `SELECT 'card' kind,i.id,i.prompt title,d.title detail,i.deleted_at removed_at FROM items i JOIN ideas d ON i.idea_id=d.id AND i.user_id=d.user_id
 WHERE i.user_id=?1 AND i.deleted_at>?2 AND d.deleted_at=0
 UNION ALL SELECT 'idea',a.id,a.title,a.summary,a.deleted_at FROM ideas a WHERE a.user_id=?1 AND a.deleted_at>?2
 AND NOT EXISTS(SELECT 1 FROM ideas p WHERE p.user_id=?1 AND p.id=a.parent_id AND p.deleted_at>0) ORDER BY removed_at DESC`,
    now() - windowSeconds,
  );
  return c.json({
    removed: removed.map((i) => ({ ...i, removed_at: iso(i.removed_at) })),
    restorable_days: 30,
  });
});
app.on("DELETE", ["/items/:id", "/agent/cards/:id"], async (c) => {
  const [r] = await write(c, [
    stmt(
      c,
      "UPDATE items SET deleted_at=unixepoch() WHERE user_id=? AND id=? AND deleted_at=0 RETURNING id",
      id(c),
    ),
  ]);
  return r.results.length
    ? c.json({ removed: true, id: id(c), restorable_days: 30 })
    : missing(c);
});
app.post("/items/:id/restore", async (c) => {
  await write(c, [
    stmt(
      c,
      `UPDATE items SET deleted_at=0 WHERE user_id=?1 AND id=?2 AND deleted_at>?3 AND EXISTS(
 SELECT 1 FROM ideas WHERE user_id=?1 AND id=items.idea_id AND deleted_at=0)`,
      id(c),
      now() - windowSeconds,
    ),
  ]);
  const item = await lookup(c, id(c));
  return item
    ? c.json({ restored: true, item: card(item, await tomorrow(c)) })
    : missing(c);
});
app.on(["DELETE", "POST"], ["/ideas/:id", "/ideas/:id/restore"], async (c) => {
  const restore = c.req.method === "POST";
  if (restore !== c.req.path.endsWith("/restore")) return missing(c);
  const idea = await one(
    c,
    `SELECT deleted_at FROM ideas a WHERE user_id=?1 AND id=?2 AND
 NOT EXISTS(SELECT 1 FROM ideas p WHERE p.id=a.parent_id AND p.user_id=?1 AND p.deleted_at>0)`,
    id(c),
  );
  if (
    !idea ||
    restore !== !!idea.deleted_at ||
    (restore && idea.deleted_at <= now() - windowSeconds)
  )
    return missing(c);
  const args = [id(c), idea.deleted_at, restore ? 0 : now()];
  const [r] = await write(c, [
    stmt(
      c,
      `UPDATE ideas SET deleted_at=?4 WHERE user_id=?1 AND deleted_at=?3 AND (id=?2 OR parent_id=?2) RETURNING id`,
      ...args,
    ),
    stmt(
      c,
      `UPDATE items SET deleted_at=?4 WHERE user_id=?1 AND deleted_at=?3 AND idea_id IN
  (SELECT id FROM ideas WHERE user_id=?1 AND deleted_at=?4 AND (id=?2 OR parent_id=?2))`,
      ...args,
    ),
  ]);
  return r.results.length
    ? c.json(
        restore
          ? { restored: true, id: id(c) }
          : { removed: true, id: id(c), restorable_days: 30 },
      )
    : missing(c);
});
export default app;

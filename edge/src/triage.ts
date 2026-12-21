import { Hono } from "hono";
import { z } from "zod";
import type { App } from "./types";
import {
  ARCHIVED,
  body,
  id,
  iso,
  missing,
  one,
  rows,
  stmt,
  tomorrow,
  write,
  type Ctx,
  type Row,
} from "./api-common.ts";
import { access } from "./api-meter.ts";
import { bridge } from "./recall.ts";
import { misses, priority } from "./study-store.ts";

// Sorting the queue only moves snoozed_until and pins. Reviews, stability,
// difficulty and due dates are never touched, so every step can be undone.
const app = new Hono<App>();
const owned = `user_id=?1 AND deleted_at=0 AND id IN (SELECT value FROM json_each(?2))`;

export const snooze = (c: Ctx, ids: number[], until: number) =>
  stmt(
    c,
    `UPDATE items SET snoozed_until=?3 WHERE ${owned}`,
    JSON.stringify(ids),
    until,
  );
// Close the planned session so the next card comes from the current priorities.
export const replan = (c: Ctx) =>
  stmt(
    c,
    "UPDATE study_sessions SET ended_at=unixepoch() WHERE user_id=? AND ended_at=0 AND study_mode=0",
  );

const item = z.number().int().positive();
const ids = z.array(item).min(1).max(500);
const action = z.union([
  z.strictObject({ ids, snooze_days: z.number().int().min(1).max(365) }),
  z.strictObject({ ids, archive: z.literal(true) }),
  z.strictObject({
    restore: z
      .array(
        z.strictObject({
          id: item,
          until: z.number().int().min(0).max(ARCHIVED),
        }),
      )
      .min(1)
      .max(500),
  }),
]);
app.post("/triage", (c) =>
  body(c, action, async (input) => {
    const list =
      "restore" in input ? input.restore.map((r) => r.id) : input.ids;
    // "Previous" is the whole undo receipt.
    const previous = await rows(
      c,
      `SELECT id,snoozed_until until FROM items WHERE ${owned}`,
      JSON.stringify(list),
    );
    if (!previous.length) return missing(c);
    if ("restore" in input)
      await write(c, [
        stmt(
          c,
          `UPDATE items SET snoozed_until=(SELECT j.value->>'until' FROM json_each(?2) j WHERE j.value->>'id'=items.id)
  WHERE user_id=?1 AND deleted_at=0 AND id IN (SELECT value->>'id' FROM json_each(?2))`,
          JSON.stringify(input.restore),
        ),
        replan(c),
      ]);
    else {
      const until =
        "archive" in input
          ? ARCHIVED
          : (await tomorrow(c)) + (input.snooze_days - 1) * 86400;
      await write(c, [snooze(c, input.ids, until)]);
    }
    return c.json({ changed: previous.length, previous });
  }),
);

const cards = `FROM items t JOIN ideas i ON i.id=t.idea_id AND i.user_id=t.user_id
 WHERE t.user_id=?1 AND t.deleted_at=0 AND i.deleted_at=0 AND t.topology_held=0`;
const paused = `EXISTS(SELECT 1 FROM paused_topics x WHERE x.user_id=t.user_id AND x.idea_id IN (i.id,i.parent_id))`;
app.get("/queue", async (c) => {
  const end = await tomorrow(c);
  const group = async (where: string, order: string) => {
    const list = await rows(
      c,
      `SELECT t.id,t.prompt question,t.idea_id,i.title idea,t.reps,i.pinned,${priority} priority,${misses} misses,
  max(t.due_at,t.snoozed_until) available,t.snoozed_until,count(*) OVER() total ${cards} AND ${where} ORDER BY ${order} LIMIT 200`,
      end,
    );
    return {
      total: list[0]?.total ?? 0,
      cards: list.map((x: Row) => ({
        id: x.id,
        question: x.question,
        idea: x.idea,
        idea_id: x.idea_id,
        new: !x.reps,
        pinned: !!x.pinned,
        priority: !!x.priority,
        misses: x.misses,
        back: x.snoozed_until >= ARCHIVED ? "" : iso(x.available),
      })),
    };
  };
  const [due, snoozed, archived] = await Promise.all([
    group(
      `max(t.due_at,t.snoozed_until)<?2 AND NOT ${paused}`,
      `priority DESC,(t.reps=0),CASE WHEN t.reps>0 AND t.stability>0 THEN (unixepoch()-t.last_review)/t.stability ELSE 0 END DESC,t.due_at,t.id`,
    ),
    group(
      `t.snoozed_until>=?2 AND t.snoozed_until<${ARCHIVED}`,
      "t.snoozed_until,t.id",
    ),
    group(`t.snoozed_until>=${ARCHIVED} AND ?2>0`, "t.id DESC"),
  ]);
  return c.json({ due, snoozed, archived });
});

const sorry = {
  allowance:
    "Your AI allowance is used up, so Scry can’t write a bridge. Your schedule hasn’t changed.",
  unavailable:
    "Scry can’t write a bridge right now. Your schedule hasn’t changed.",
};
app.post("/items/:id/bridge", async (c) => {
  const card = await one(
    c,
    `SELECT t.id,t.prompt question,t.answer,i.id idea_id,i.parent_id,i.title topic,max(t.due_at,t.snoozed_until) available ${cards} AND t.id=?2`,
    id(c),
  );
  if (!card) return missing(c);
  // Candidates only: nearest topics first. The model decides what connects.
  const library = (
    await rows(
      c,
      `SELECT t.id,i.title topic,substr(t.prompt,1,200) question,substr(t.answer,1,200) answer,t.reps,
  CASE WHEN i.id=?3 THEN 0
   WHEN EXISTS(SELECT 1 FROM idea_links l WHERE l.user_id=t.user_id AND ?3 IN (l.a_id,l.b_id) AND i.id IN (l.a_id,l.b_id)) THEN 1
   WHEN i.parent_id=?4 THEN 2 ELSE 3 END near
  ${cards} AND t.id<>?2 ORDER BY near,t.reps=0,t.last_review DESC,t.id DESC LIMIT 40`,
      card.id,
      card.idea_id,
      card.parent_id,
    )
  ).map((x: Row) => ({
    id: x.id as number,
    topic: x.topic as string,
    question: x.question as string,
    answer: x.answer as string,
    reviewed: x.reps > 0,
    near: x.near as number,
  }));
  const plan = await one(
    c,
    "SELECT 1 FROM subscriptions WHERE user_id=? AND " + access,
  );
  const result = plan
    ? await bridge(
        c.env,
        c.get("uid"),
        { topic: card.topic, question: card.question, answer: card.answer },
        library.map(({ near, ...known }) => known),
      )
    : "allowance";
  if (result && result !== "allowance") {
    // The explanation gives the answer away. A grade now would overstate
    // recall and push the next review out, so a due card waits for tomorrow.
    const end = await tomorrow(c);
    const held = card.available < end;
    if (held) await write(c, [snooze(c, [card.id], end)]);
    return c.json({
      available: true,
      question: card.question,
      answer: card.answer,
      held,
      ...result,
    });
  }
  // With no explanation there is no reason to reveal the answer.
  return c.json({
    available: false,
    question: card.question,
    message: sorry[result ?? "unavailable"],
    // Plain neighbours by topic, labelled as such; no claimed reasoning.
    links: library
      .filter((k) => k.near < 3)
      .slice(0, 3)
      .map(({ id, question }) => ({ id, question })),
  });
});
export default app;

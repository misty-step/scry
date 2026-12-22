import { Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import type { App } from "./types";
import { body, type Ctx } from "./api-common.ts";
import { track } from "./telemetry.ts";
import { coach, explain } from "./recall.ts";
import { placement, restoreDeferred } from "./placement.ts";
import { store, schedule, type Study } from "./study-store.ts";
import { labels } from "./study-engine.ts";

const positive = z.number().int().positive();
const stale = (c: Ctx) =>
  c.json(
    {
      error:
        "This question is no longer waiting. Open Study to see what’s next.",
    },
    409,
  );
// One judgment per card at a time. The lock sits on this one session item, so
// a double click cannot buy another.
function lock(db: Study, session: number, item: number) {
  const where =
    " WHERE user_id=? AND session_id=? AND item_id=? AND review_id=0";
  const args = [db.uid, session, item];
  return {
    read: () =>
      db
        .q("SELECT answer_draft FROM session_items" + where, ...args)
        .first<string>("answer_draft"),
    swap: async (before: string, after: string) =>
      !!(await db
        .q(
          "UPDATE session_items SET answer_draft=?" +
            where +
            " AND answer_draft=? AND EXISTS(SELECT 1 FROM study_sessions WHERE id=? AND user_id=? AND ended_at=0) RETURNING item_id",
          after,
          ...args,
          before,
          session,
          db.uid,
        )
        .first()),
  };
}
export function recallRoutes(
  auth: MiddlewareHandler<App>,
  text: z.ZodType<string>,
) {
  const app = new Hono<App>();
  app.use("*", auth, async (c, n) => {
    if (c.get("token"))
      return c.json({ error: "Open Study in your browser." }, 403);
    await n();
  });
  const sessionSchema = z.strictObject({
    session: positive,
    stop: z.boolean().optional(),
  });
  app.post("/restore", (c) =>
    body(c, z.strictObject({ session: positive }), async (input) => {
      const result = await restoreDeferred(await store(c), input.session);
      return c.json({ restored: result.results.length });
    }),
  );
  app.post("/placement", (c) =>
    body(
      c,
      z.union([
        z.strictObject({ idea: positive }),
        sessionSchema,
        z.strictObject({ idea: positive, results: positive }),
      ]),
      async (input) => {
        const db = await store(c);
        if ("results" in input) {
          const owned = await db
            .q(
              "SELECT 1 FROM study_sessions WHERE user_id=? AND id=? AND scope_idea_id=? AND ended_at>0 AND study_mode=6",
              db.uid,
              input.results,
              input.idea,
            )
            .first();
          if (!owned) return stale(c);
          const summary = await placement(
            c,
            db,
            input.idea,
            input.results,
            false,
            true,
          );
          return summary ? c.json(summary) : stale(c);
        }
        if ("idea" in input) {
          const start = await placement(c, db, input.idea);
          return start ? c.json(start) : stale(c);
        }
        const scope = await db
          .q(
            "SELECT scope_idea_id FROM study_sessions WHERE user_id=? AND id=? AND study_mode=6 AND ended_at=0",
            db.uid,
            input.session,
          )
          .first<number>("scope_idea_id");
        if (!scope) return stale(c);
        const result = await placement(c, db, scope, input.session, input.stop);
        return result ? c.json(result) : stale(c);
      },
    ),
  );
  const base = { session: positive, item_id: positive };
  app.post("/practice", (c) =>
    body(
      c,
      z.union([
        z.strictObject({ ...base, guide: z.literal(true) }),
        z.strictObject({
          ...base,
          reply: text.refine((t) => !!t, "Write your answer first."),
        }),
      ]),
      async (input) => {
        const { session, item_id } = input;
        const guide = "guide" in input;
        const reply = "reply" in input ? input.reply : undefined;
        const db = await store(c);
        // Help follows the answer just given, in Study or in a placement
        // check. The verdict and schedule are already saved.
        const row = await db
          .q(
            `SELECT si.review_id,si.help_draft FROM session_items si
      JOIN study_sessions s ON s.id=si.session_id AND s.user_id=si.user_id
      WHERE si.user_id=? AND si.session_id=? AND si.item_id=? AND s.ended_at=0 AND s.study_mode IN (0,6)
      AND si.review_id=s.pending_review_id AND si.review_id>0`,
            db.uid,
            session,
            item_id,
          )
          .first<{ review_id: number; help_draft: string | null }>();
        const review = row && (await db.review(row.review_id));
        if (!review || review.judge === "exact") return stale(c);
        const original = JSON.parse(review.detail).followup;
        const cached = row.help_draft?.startsWith("coach:")
          ? JSON.parse(row.help_draft.slice(6))
          : {};
        if (guide) {
          if (review.verdict === "right" || original) return stale(c);
          if (cached.guide) return c.json(cached.guide);
        } else if (cached.practice) return c.json(cached.practice);
        const followup = original ?? cached.guide?.followup;
        if (!guide && !followup) return stale(c);
        if (row.help_draft && !row.help_draft.startsWith("coach:"))
          return stale(c);
        const where =
          " WHERE user_id=? AND session_id=? AND item_id=? AND review_id=?";
        const args = [db.uid, session, item_id, row.review_id];
        const held_by = crypto.randomUUID();
        const held = await db
          .q(
            "UPDATE session_items SET help_draft=?" +
              where +
              " AND help_draft IS ? RETURNING item_id",
            held_by,
            ...args,
            row.help_draft,
          )
          .first();
        if (!held) return stale(c);
        const result = await coach(
          c.env,
          db.uid,
          {
            question: review.graded_prompt,
            reference: review.graded_expected,
            attempt: review.answer,
            followup,
            reply,
          },
          guide,
        );
        const data =
          result && result !== "allowance" ? { reply, ...result } : null;
        const released = await db
          .q(
            "UPDATE session_items SET help_draft=?" +
              where +
              " AND help_draft=? RETURNING item_id",
            data
              ? "coach:" +
                  JSON.stringify({
                    ...cached,
                    [guide ? "guide" : "practice"]: data,
                  })
              : row.help_draft,
            ...args,
            held_by,
          )
          .first();
        if (!released) return stale(c);
        if (!data)
          return result === "allowance"
            ? c.json({ error: "Not enough allowance for practice." }, 402)
            : c.json(
                { error: "Practice feedback is unavailable. Try again later." },
                503,
              );
        return c.json(data);
      },
    ),
  );
  // Placement answers. Scry judges each one and sets its next review.
  app.post("/check", (c) =>
    body(
      c,
      z.strictObject({
        ...base,
        answer: text.refine((a) => !!a, "Write a short answer first."),
      }),
      async ({ session, item_id, answer }) => {
        const db = await store(c);
        const scope = await db
          .q(
            "SELECT scope_idea_id FROM study_sessions WHERE user_id=? AND id=? AND ended_at=0 AND study_mode=6",
            db.uid,
            session,
          )
          .first<number>("scope_idea_id");
        const t = (await db.entries(session)).find((t) => !t.review_id);
        if (
          !scope ||
          !t ||
          t.exact ||
          t.reps ||
          t.id !== item_id ||
          ![t.idea_id, t.deck_id].includes(scope)
        )
          return stale(c);
        const slot = lock(db, session, t.id);
        const raw = await slot.read();
        if (raw === null) return stale(c);
        if (
          raw.startsWith("checking:") &&
          Number(raw.split(":")[1]) > db.now - 60
        )
          return c.json(
            { error: "That answer is already being checked." },
            409,
          );
        const mine = "checking:" + db.now + ":" + crypto.randomUUID();
        if (!(await slot.swap(raw, mine))) return stale(c);
        const j = await explain(c.env, db.uid, t.prompt, t.answer, answer);
        if (!j || j === "allowance") {
          await slot.swap(mine, "");
          return j
            ? c.json(
                {
                  error: "Not enough allowance. Your schedule hasn’t changed.",
                },
                402,
              )
            : c.json(
                {
                  error:
                    "Checking is unavailable. Your schedule hasn’t changed. Try again later.",
                },
                503,
              );
        }
        let after;
        try {
          const plan = db.write(t, { ...j, placement: true }, answer, session);
          await db.db.batch(plan.statements);
          after = plan.n;
        } catch {
          await slot.swap(mine, "");
          return stale(c);
        }
        track(c, "card_reviewed", { via: "app", placement: true });
        return c.json(
          {
            answer,
            expected: t.answer,
            verdict: labels[j.verdict],
            reason: j.reason,
            followup: j.followup,
            correction:
              j.verdict === "missed" &&
              j.judge.startsWith("google/gemini-decision-2"),
            schedule: schedule(after, db.end),
          },
          201,
        );
      },
    ),
  );
  return app;
}

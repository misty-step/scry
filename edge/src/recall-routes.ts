import { Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import type { App } from "./types";
import { body, type Ctx } from "./api-common.ts";
import { track } from "./telemetry.ts";
import { coach, explain } from "./recall.ts";
import { placement, restoreDeferred } from "./placement.ts";
import { store, schedule, type Card, type Study } from "./study-store.ts";
import {
  labels,
  ratings,
  next,
  type Rating,
  type Judgment,
} from "./study-engine.ts";

const positive = z.number().int().positive();
const stale = (c: Ctx) =>
  c.json(
    {
      error:
        "This question is no longer waiting. Open Study to see what’s next.",
    },
    409,
  );
type Check = {
  key: string;
  answer: string;
  prompt: string;
  reference: string;
  judgment: Judgment;
};

// A server-only pending grade. Keep it on this one session item so a
// double click cannot buy another judgment or confirm a different answer.
function draft(db: Study, session: number, t: Card) {
  const where =
    " WHERE user_id=? AND session_id=? AND item_id=? AND review_id=0";
  const args = [db.uid, session, t.id];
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
function feedback(t: Card, saved: Check, db: Study, rating?: Rating) {
  return {
    key: saved.key,
    answer: saved.answer,
    expected: t.answer,
    verdict: labels[saved.judgment.verdict],
    reason: saved.judgment.reason,
    followup: saved.judgment.followup,
    correction:
      saved.judgment.verdict === "missed" &&
      saved.judgment.judge.startsWith("google/gemini-decision-2"),
    schedule: schedule(next(t, saved.judgment.verdict, db.now, rating), db.end),
    ratings: (Object.keys(ratings) as Rating[]).map((name) => ({
      name,
      due: schedule(next(t, saved.judgment.verdict, db.now, name), db.end).due,
    })),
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
        // Use only the server-issued question from the waiting explanation
        // or the last completed probe. Never advance the diagnostic here.
        const row = await db
          .q(
            `SELECT si.answer_draft,si.review_id,si.help_draft FROM session_items si
      JOIN study_sessions s ON s.id=si.session_id AND s.user_id=si.user_id
      WHERE si.user_id=? AND si.session_id=? AND si.item_id=? AND s.ended_at=0 AND
      ((s.study_mode=0 AND si.review_id=0) OR (s.study_mode=6 AND si.review_id=s.pending_review_id AND si.review_id>0))`,
            db.uid,
            session,
            item_id,
          )
          .first<{
            answer_draft: string;
            review_id: number;
            help_draft: string | null;
          }>();
        if (!row) return stale(c);
        const review = row.review_id ? await db.review(row.review_id) : null;
        const check: Check | undefined = row.answer_draft.startsWith("explain:")
          ? JSON.parse(row.answer_draft.slice(8))
          : undefined;
        const original = review
          ? JSON.parse(review.detail).followup
          : check?.judgment.followup;
        const cached = row.help_draft?.startsWith("coach:")
          ? JSON.parse(row.help_draft.slice(6))
          : {};
        if (guide) {
          if (
            (review?.verdict ?? check?.judgment.verdict) !== "missed" ||
            original
          )
            return stale(c);
          if (cached.guide) return c.json(cached.guide);
        } else if (cached.practice) return c.json(cached.practice);
        const followup = original ?? cached.guide?.followup;
        if (!guide && !followup) return stale(c);
        if (row.help_draft && !row.help_draft.startsWith("coach:"))
          return stale(c);
        const where =
          " WHERE user_id=? AND session_id=? AND item_id=? AND review_id=? AND answer_draft=?";
        const args = [
          db.uid,
          session,
          item_id,
          row.review_id,
          row.answer_draft,
        ];
        const lock = crypto.randomUUID();
        const held = await db
          .q(
            "UPDATE session_items SET help_draft=?" +
              where +
              " AND help_draft IS ? RETURNING item_id",
            lock,
            ...args,
            row.help_draft,
          )
          .first();
        if (!held) return stale(c);
        const result = await coach(
          c.env,
          db.uid,
          {
            question: review?.graded_prompt ?? check?.prompt,
            reference: review?.graded_expected ?? check?.reference,
            attempt: review?.answer ?? check?.answer,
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
            lock,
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
  app.post("/check", (c) =>
    body(
      c,
      z.union([
        z.strictObject({
          ...base,
          answer: text.refine((a) => !!a, "Write a short explanation first."),
        }),
        z.strictObject({
          ...base,
          key: z.uuid(),
          rating: z.enum(["again", "hard", "good", "easy", "skip"]),
        }),
        z.strictObject({ ...base, resume: z.literal(true) }),
      ]),
      async (input) => {
        const db = await store(c);
        const s = await db
          .q(
            "SELECT study_mode,scope_idea_id FROM study_sessions WHERE user_id=? AND id=? AND ended_at=0 AND study_mode IN (0,6)",
            db.uid,
            input.session,
          )
          .first<{ study_mode: number; scope_idea_id: number }>();
        if (!s) return stale(c);
        const probe = s.study_mode === 6;
        const t = (await db.entries(input.session)).find((t) => !t.review_id);
        if (
          !t ||
          t.exact ||
          t.id !== input.item_id ||
          (probe &&
            (t.reps || ![t.idea_id, t.deck_id].includes(s.scope_idea_id)))
        )
          return stale(c);
        const slot = draft(db, input.session, t);
        const raw = await slot.read();
        if (raw === null) return stale(c);
        let saved: Check;
        if (raw.startsWith("explain:")) {
          saved = JSON.parse(raw.slice(8));
          if (saved.prompt !== t.prompt || saved.reference !== t.answer) {
            await slot.swap(raw, "");
            return stale(c);
          }
        } else {
          if (!("answer" in input)) return stale(c);
          if (
            raw.startsWith("checking:") &&
            Number(raw.split(":")[1]) > db.now - 60
          )
            return c.json(
              { error: "That answer is already being checked." },
              409,
            );
          const key = crypto.randomUUID(),
            lock = "checking:" + db.now + ":" + key;
          if (!(await slot.swap(raw, lock))) return stale(c);
          const j = await explain(
            c.env,
            db.uid,
            t.prompt,
            t.answer,
            input.answer,
          );
          if (!j || j === "allowance") {
            await slot.swap(lock, raw);
            return j
              ? c.json(
                  {
                    error:
                      "Not enough allowance. Your schedule hasn’t changed.",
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
          saved = {
            key,
            answer: input.answer,
            prompt: t.prompt,
            reference: t.answer,
            judgment: j,
          };
          if (!(await slot.swap(lock, "explain:" + JSON.stringify(saved))))
            return stale(c);
        }
        if (probe && !("answer" in input)) return stale(c);
        if (!probe && !("key" in input)) return c.json(feedback(t, saved, db));
        if ("key" in input && saved.key !== input.key) return stale(c);
        const rating = "rating" in input ? input.rating : undefined;
        if (rating === "skip") {
          // Remove only this pending entry, not the card, history or schedule.
          const skipped = await db
            .q(
              "DELETE FROM session_items WHERE user_id=? AND session_id=? AND item_id=? AND review_id=0 AND answer_draft=? RETURNING item_id",
              db.uid,
              input.session,
              t.id,
              raw,
            )
            .first();
          return skipped ? c.json({ skipped: true }) : stale(c);
        }
        const result = feedback(t, saved, db, rating);
        try {
          const plan = db.write(
            t,
            { ...saved.judgment, rating, placement: probe || undefined },
            saved.answer,
            input.session,
          );
          await db.db.batch(plan.statements);
        } catch {
          return stale(c);
        }
        track(c, "card_reviewed", {
          via: "app",
          explain_back: !probe,
          placement: probe,
        });
        return c.json({ ...result, saved: true }, 201);
      },
    ),
  );
  return app;
}

import { outline } from "./api-library.ts";
import type { Ctx } from "./api-common.ts";
import type { Study, Card } from "./study-store.ts";
import type { Verdict } from "./study-engine.ts";
import { track } from "./telemetry.ts";

const cap = 6;
type Probe = { idea_id: number; title: string; verdict: Verdict };

// Move across concepts on success. On a gap, sample a second example
// before moving on. Two consecutive misses send the learner back to Study.
export function choose(pool: Card[], probes: Probe[]) {
  const last = probes.at(-1),
    previous = probes.at(-2);
  if (
    probes.length >= cap ||
    (last?.verdict === "missed" && previous?.verdict === "missed")
  )
    return;
  if (last && last.verdict !== "right" && last.idea_id !== previous?.idea_id) {
    const related = pool.find((c) => c.idea_id === last.idea_id);
    if (related) return related;
  }
  const fresh = pool.find((c) => !probes.some((p) => p.idea_id === c.idea_id));
  if (fresh) return fresh;
  // Within a single concept, sample further into the set on success.
  return (
    pool.find((c) => c.idea_id !== last?.idea_id) ??
    (last?.verdict === "right" ? pool[Math.floor(pool.length / 2)] : pool[0])
  );
}

async function mastery(c: Ctx, db: Study, probes: Probe[]) {
  if (!probes.length) return [];
  const ideas = await outline(c, db.end);
  return ideas
    .filter((i) => probes.some((p) => p.idea_id === i.id))
    .map((i) => {
      const checked = probes.filter((p) => p.idea_id === i.id);
      return {
        title: i.title,
        // This score describes only the answers in this check. The
        // long-term state comes from Topics and includes untested cards.
        score: Math.round(
          checked.reduce(
            (sum, p) => sum + { right: 5, close: 2, missed: 0 }[p.verdict],
            0,
          ) / checked.length,
        ),
        level: i.level,
        state: i.state,
        tested: checked.length,
        correct: checked.filter((p) => p.verdict === "right").length,
      };
    });
}
// Space unseen siblings of fully correct samples without fabricating a
// review. Keep an exact receipt so undo never moves an unrelated card.
async function close(
  db: Study,
  session: number,
  probes: Probe[],
  ended: string,
) {
  const concepts = [...new Set(probes.map((p) => p.idea_id))].filter((id) =>
    probes.every((p) => p.idea_id !== id || p.verdict === "right"),
  );
  const due = db.now + 2 * 86400;
  const [receipt] = await db.db.batch<{ detail: string }>([
    db.q(
      `UPDATE reviews SET detail=json_set(detail,'$.check',json_object(
      'ended',?,'due',?,'cards',(SELECT json_group_array(id) FROM items t
        WHERE user_id=? AND idea_id IN (SELECT value FROM json_each(?))
          AND reps=0 AND exact=0 AND deleted_at=0 AND topology_held=0
          AND due_at<? AND snoozed_until<=?
          AND NOT EXISTS(SELECT 1 FROM first_presentations WHERE user_id=t.user_id AND item_id=t.id AND shown=1))))
      WHERE user_id=? AND session_id=? AND id=(SELECT pending_review_id FROM study_sessions
        WHERE user_id=? AND id=? AND ended_at=0) RETURNING detail`,
      ended,
      due,
      db.uid,
      JSON.stringify(concepts),
      db.end,
      db.now,
      db.uid,
      session,
      db.uid,
      session,
    ),
    db.q(
      `UPDATE items SET snoozed_until=?+(id%2)*86400
        WHERE user_id=? AND reps=0 AND id IN (
          SELECT j.value FROM study_sessions s JOIN reviews r ON r.id=s.pending_review_id AND r.user_id=s.user_id,
          json_each(r.detail,'$.check.cards') j WHERE s.user_id=? AND s.id=? AND s.ended_at=0)`,
      due,
      db.uid,
      db.uid,
      session,
    ),
    db.finish(session),
  ]);
  return receipt.results.length
    ? JSON.parse(receipt.results[0].detail).check.cards.length
    : 0;
}

export async function restoreDeferred(db: Study, session: number) {
  return db
    .q(
      `UPDATE items SET snoozed_until=0 WHERE user_id=? AND reps=0 AND deleted_at=0 AND snoozed_until>?
    AND EXISTS(SELECT 1 FROM study_sessions s JOIN reviews r ON r.id=s.pending_review_id AND r.user_id=s.user_id,
      json_each(r.detail,'$.check.cards') j WHERE s.user_id=? AND s.id=? AND s.study_mode=6 AND s.ended_at>0
      AND j.value=items.id AND items.snoozed_until=json_extract(r.detail,'$.check.due')+(items.id%2)*86400)
    RETURNING id`,
      db.uid,
      db.now,
      db.uid,
      session,
    )
    .all();
}
export async function placement(
  c: Ctx,
  db: Study,
  scope: number,
  session?: number,
  stop = false,
  finished = false,
) {
  if (!session) {
    const active =
      "SELECT id FROM study_sessions WHERE user_id=? AND scope_idea_id=? AND study_mode=6 AND ended_at=0";
    // The topic has a single active diagnostic, including after reload.
    const created = await db
      .q(
        `INSERT INTO study_sessions(user_id,started_at,scope_idea_id,study_mode)
      SELECT ?,?,?,6 WHERE EXISTS(SELECT 1 FROM ideas WHERE user_id=? AND id=? AND deleted_at=0)
      AND NOT EXISTS(${active})`,
        db.uid,
        db.now,
        scope,
        db.uid,
        scope,
        db.uid,
        scope,
      )
      .run();
    session =
      (await db.q(active, db.uid, scope).first<number>("id")) ?? undefined;
    if (!session) return null;
    if (created.meta.changes)
      track(c, "study_started", { scoped: true, via: "app", placement: true });
  }
  const probes = (
    await db
      .q(
        `SELECT t.idea_id,i.title,r.verdict FROM reviews r
    JOIN items t ON t.id=r.item_id AND t.user_id=r.user_id
    JOIN ideas i ON i.id=t.idea_id AND i.user_id=t.user_id
    WHERE r.user_id=? AND r.session_id=? ORDER BY r.id`,
        db.uid,
        session,
      )
      .all<Probe>()
  ).results;
  const pool =
    finished || stop || probes.length >= cap ? [] : await db.probes(scope);
  const summary = {
    session,
    cap,
    last_question: pool.length === 1 || probes.length === cap - 1,
    previous_miss: probes.at(-1)?.verdict === "missed",
    tested: probes.length,
    placed: probes.filter((p) => p.verdict === "right").length,
  };
  if (finished) {
    const row = await db
      .q(
        "SELECT r.detail FROM study_sessions s LEFT JOIN reviews r ON r.id=s.pending_review_id AND r.user_id=s.user_id WHERE s.user_id=? AND s.id=? AND s.study_mode=6 AND s.ended_at>0",
        db.uid,
        session,
      )
      .first<{ detail: string | null }>();
    if (!row) return null;
    const check = JSON.parse(row.detail || "{}").check;
    const deferred = await db
      .q(
        "SELECT count(*) n FROM items WHERE user_id=? AND reps=0 AND deleted_at=0 AND id IN(SELECT value FROM json_each(?)) AND snoozed_until>? AND snoozed_until=?+(id%2)*86400",
        db.uid,
        JSON.stringify(check?.cards || []),
        db.now,
        check?.due || 0,
      )
      .first<number>("n");
    return {
      ...summary,
      ended: check?.ended || "stopped",
      deferred,
      mastery: await mastery(c, db, probes),
    };
  }
  if (!stop) {
    const waiting = (await db.entries(session)).find((c) => !c.review_id);
    if (waiting && !waiting.exact && !waiting.reps)
      return {
        ...summary,
        current: { id: waiting.id, question: waiting.prompt },
      };
  }
  const next = stop || probes.length >= cap ? undefined : choose(pool, probes);
  if (!next) {
    const ended = stop
      ? "stopped"
      : probes.length >= cap
        ? "limit"
        : summary.previous_miss && probes.at(-2)?.verdict === "missed"
          ? "two_misses"
          : "complete";
    const deferred = await close(db, session, probes, ended);
    return {
      ...summary,
      ended,
      deferred,
      mastery: await mastery(c, db, probes),
    };
  }
  const pos = probes.length + 1;
  const added = await db
    .q(
      `INSERT INTO session_items(user_id,session_id,item_id,position)
      SELECT user_id,id,?,? FROM study_sessions WHERE user_id=? AND id=? AND study_mode=6 AND ended_at=0 AND ?<=?
      AND NOT EXISTS(SELECT 1 FROM session_items WHERE session_id=? AND review_id=0) RETURNING item_id`,
      next.id,
      pos,
      db.uid,
      session,
      pos,
      cap,
      session,
    )
    .first();
  if (!added) return null;

  return { ...summary, current: { id: next.id, question: next.prompt } };
}

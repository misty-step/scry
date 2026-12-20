import { outline } from "./api-library.ts";
import type { Ctx } from "./api-common.ts";
import type { Study, Card } from "./study-store.ts";
import type { Verdict } from "./study-engine.ts";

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
export async function placement(
  c: Ctx,
  db: Study,
  scope: number,
  session?: number,
  stop = false,
) {
  if (!session) {
    const [, created] = await db.db.batch<{ id: number }>([
      db.q(
        "UPDATE study_sessions SET ended_at=? WHERE user_id=? AND study_mode=6 AND ended_at=0",
        db.now,
        db.uid,
      ),
      db.q(
        `INSERT INTO study_sessions(user_id,started_at,scope_idea_id,study_mode)
        SELECT ?,?,?,6 WHERE EXISTS(SELECT 1 FROM ideas WHERE user_id=? AND id=? AND deleted_at=0) RETURNING id`,
        db.uid,
        db.now,
        scope,
        db.uid,
        scope,
      ),
    ]);
    session = Number(created.results[0]?.id);
    if (!session) return null;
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
  const pool = stop || probes.length >= cap ? [] : await db.probes(scope);
  const summary = {
    session,
    cap,
    last_question: pool.length === 1 || probes.length === cap - 1,
    previous_miss: probes.at(-1)?.verdict === "missed",
    tested: probes.length,
    placed: probes.filter((p) => p.verdict === "right").length,
  };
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
    await db.finish(session).run();
    const ended = stop
      ? "stopped"
      : probes.length >= cap
        ? "limit"
        : summary.previous_miss && probes.at(-2)?.verdict === "missed"
          ? "two_misses"
          : "complete";
    return { ...summary, ended, mastery: await mastery(c, db, probes) };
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

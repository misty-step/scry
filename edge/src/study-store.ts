import { receipt } from "./models.ts";
import {
  labels,
  next,
  type Verdict,
  type Judgment,
  type Memory,
} from "./study-engine.ts";
import { iso, dayBounds, ARCHIVED } from "./api-common.ts";
import type { Context } from "hono";
import type { App } from "./types";
export type Card = Memory & {
  id: number;
  prompt: string;
  answer: string;
  idea_id: number;
  exact: number;
  title: string;
  created_at: number;
  source: string;
  created_by: string;
  summary: string;
  deck_id: number;
  position: number;
  has_feedback: number;
  review_id: number;
  snoozed_until: number;
  total: number;
  pinned: number;
  misses: number;
};
export type Review = {
  id: number;
  item_id: number;
  session_id: number;
  at: number;
  answer: string;
  verdict: Verdict;
  reason: string;
  via: string;
  judge: string;
  practice: number;
  detail: string;
  graded_prompt: string;
  graded_expected: string;
  duration_ms: number | null;
};
export type Session = {
  id: number;
  scope_idea_id: number;
  pending_review_id: number;
};

export function schedule(m: Memory, end: number) {
  const days = Math.floor((m.due_at - end) / 86400) + 1;
  return {
    due_at: iso(m.due_at),
    due:
      days <= 0
        ? "due today"
        : days === 1
          ? "due tomorrow"
          : "in " + days + " days",
    new: !m.reps,
    state: m.reps ? "review" : "new",
    reps: m.reps,
    lapses: m.lapses,
    stability_days: m.stability,
    difficulty: m.difficulty,
    last_review_at: iso(m.last_review),
  };
}

const cards = "items t JOIN ideas i ON i.id=t.idea_id AND t.user_id=i.user_id";
// A pin on a concept or on its parent deck puts its due cards first. It changes
// only the order of study, never a card's schedule.
export const priority = `(i.pinned OR EXISTS(SELECT 1 FROM ideas p WHERE p.id=i.parent_id AND p.user_id=i.user_id AND p.pinned))`;
export const misses = `(SELECT count(*) FROM reviews m WHERE m.user_id=t.user_id AND m.item_id=t.id AND m.practice=0 AND m.verdict='missed')`;
const columns = `t.*,i.title,i.summary,COALESCE(i.parent_id,i.id) deck_id,${priority} pinned,${misses} misses`;
const live = `t.deleted_at=0 AND i.deleted_at=0 AND t.topology_held=0`;
const eligible = `WITH pool AS (
  SELECT t.id,t.reps,max(t.due_at,t.snoozed_until) due_at,t.stability,t.direct_verdict,${priority} pinned,
   CASE WHEN t.reps>0 AND t.stability>0 THEN (unixepoch()-t.last_review)/t.stability ELSE 0 END urgency,
   CASE WHEN t.exact THEN 30 ELSE 20 END seconds,coalesce(i.parent_id,i.id) deck,
   EXISTS(SELECT 1 FROM first_presentations WHERE user_id=t.user_id AND item_id=t.id AND shown=1) shown
  FROM ${cards} WHERE t.user_id=? AND ${live} AND t.snoozed_until<${ARCHIVED}
    AND (CASE WHEN ?=0 THEN NOT EXISTS (SELECT 1 FROM paused_topics WHERE user_id=t.user_id AND idea_id IN (i.id,i.parent_id)) ELSE ? IN (i.id,i.parent_id) END)
), room AS (
  SELECT max(0,min(
    10-(SELECT count(*) FROM first_presentations WHERE user_id=? AND day=? AND shown=1),
    ?-(SELECT count(*) FROM pool WHERE (reps>0 AND NOT(stability>=7 AND direct_verdict='right')
       AND NOT (reps=1 AND EXISTS(SELECT 1 FROM reviews r JOIN study_sessions ss ON ss.user_id=r.user_id AND ss.id=r.session_id
        WHERE r.item_id=pool.id AND ss.study_mode=6 AND r.practice=0))) OR (reps=0 AND shown))
  )) remaining
), due AS (
  SELECT * FROM pool WHERE due_at<?
), admitted AS (
  SELECT *,row_number() OVER (PARTITION BY deck,reps=0 ORDER BY urgency DESC,pinned DESC,due_at,id) AS slot FROM due
  WHERE reps>0 OR shown OR id IN (SELECT id FROM due WHERE reps=0 AND NOT shown ORDER BY pinned DESC,id LIMIT (SELECT remaining FROM room))
)`;
const order = "a.pinned DESC,(a.reps=0),a.slot,a.urgency DESC,a.due_at,a.id";

export async function store(c: Context<App>) {
  const uid = c.get("uid"),
    db = c.env.DB;
  const tz = await db
    .prepare("SELECT tz FROM users WHERE id=?")
    .bind(uid)
    .first<string>("tz");
  if (!uid || tz === null) throw Error("Missing learner");
  const now = Math.floor(Date.now() / 1000);
  const { day, end } = dayBounds(tz || "UTC", new Date(now * 1000));
  return new Study(db, uid, now, end, day);
}
export class Study {
  db: D1Database;
  uid: number;
  now: number;
  end: number;
  day: string;
  constructor(
    db: D1Database,
    uid: number,
    now: number,
    end: number,
    day: string,
  ) {
    this.db = db;
    this.uid = uid;
    this.now = now;
    this.end = end;
    this.day = day;
  }
  q(sql: string, ...values: unknown[]) {
    return this.db.prepare(sql).bind(...values);
  }
  args(scope: number) {
    return [
      this.uid,
      scope,
      scope,
      this.uid,
      this.day,
      scope ? 7 : 15,
      this.end,
    ];
  }
  async page(
    scope: number,
    limit: number,
    excluded: number[] = [],
    requested: number[] = [],
  ) {
    const rs = await this.q(
      eligible +
        ` SELECT ${columns},count(*) OVER() total FROM admitted a JOIN items t ON t.id=a.id JOIN ideas i ON i.id=t.idea_id AND t.user_id=i.user_id WHERE t.user_id=?
   AND t.id NOT IN (SELECT value FROM json_each(?))
   AND (? OR t.id IN (SELECT value FROM json_each(?)))
   ORDER BY ${order} LIMIT ?`,
      ...this.args(scope),
      this.uid,
      JSON.stringify(excluded),
      Number(!requested.length),
      JSON.stringify(requested),
      limit,
    ).all<Card>();
    return rs.results;
  }
  // Diagnostic probes have their own cap. Neither reserve nor consume
  // any of the ten standard introductions.
  async probes(scope: number) {
    return (
      await this.q(
        `SELECT ${columns},row_number() OVER(PARTITION BY t.idea_id ORDER BY t.id) sample
      FROM ${cards} WHERE t.user_id=? AND ${live} AND ? IN(i.id,i.parent_id)
      AND t.reps=0 AND t.exact=0 AND max(t.due_at,t.snoozed_until)<?
      ORDER BY sample,t.id LIMIT 48`,
        this.uid,
        scope,
        this.end,
      ).all<Card>()
    ).results;
  }
  async session() {
    return this.q(
      "SELECT * FROM study_sessions WHERE user_id=? AND ended_at=0 AND study_mode=0 ORDER BY id DESC LIMIT 1",
      this.uid,
    ).first<Session>();
  }
  async entries(id: number) {
    const res = await this.q(
      `SELECT ${columns},s.position,s.review_id,substr(s.answer_draft,1,8)='explain:' has_feedback FROM ${cards} JOIN session_items s ON s.item_id=t.id AND s.user_id=t.user_id WHERE t.user_id=? AND s.session_id=? AND ${live} AND (s.review_id<>0 OR max(t.due_at,t.snoozed_until)<?) ORDER BY s.position`,
      this.uid,
      id,
      this.end,
    ).all<Card>();
    return res.results;
  }
  async open(scope: number, previous: Session | null) {
    const uid = this.uid;
    const statements = [];
    if (previous) statements.push(this.finish(previous.id));
    const open =
      "SELECT id FROM study_sessions WHERE user_id=? AND ended_at=0 AND study_mode=0";
    statements.push(
      this.q(
        eligible +
          ` INSERT INTO study_sessions(user_id,started_at,scope_idea_id)
     SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM admitted) AND NOT EXISTS(${open})`,
        ...this.args(scope),
        uid,
        this.now,
        scope,
        uid,
      ),
    );
    statements.push(
      this.q(
        eligible +
          `, planned AS (
     SELECT a.id,row_number() OVER(ORDER BY ${order}) position,sum(a.seconds) OVER(ORDER BY ${order}) elapsed
     FROM admitted a
    ) INSERT INTO session_items(user_id,session_id,item_id,position)
    SELECT ?,s.id,a.id,a.position FROM planned a JOIN study_sessions s ON s.user_id=? AND s.ended_at=0 AND s.study_mode=0 AND s.scope_idea_id=?
    WHERE a.elapsed<=300 AND NOT EXISTS(SELECT 1 FROM session_items si WHERE si.session_id=s.id)
    ORDER BY a.position LIMIT 15`,
        ...this.args(scope),
        uid,
        uid,
        scope,
      ),
    );
    await this.db.batch(statements);
    return this.session();
  }
  finish(id: number) {
    return this.q(
      "UPDATE study_sessions SET ended_at=? WHERE user_id=? AND id=? AND ended_at=0",
      this.now,
      this.uid,
      id,
    );
  }
  async state(s: Session | null, rows: Card[]) {
    const counts = await this.q(
      `SELECT count(*) library,count(*) FILTER (WHERE max(t.due_at,t.snoozed_until)<? AND t.topology_held=0) due_today,min(max(t.due_at,t.snoozed_until)) FILTER(WHERE t.topology_held=0 AND t.snoozed_until<${ARCHIVED}) future FROM ${cards} WHERE t.user_id=? AND t.deleted_at=0 AND i.deleted_at=0`,
      this.end,
      this.uid,
    ).first<{ library: number; due_today: number; future: number }>();
    const waiting = rows.filter((t) => !t.review_id);
    const t = waiting[0];
    const reviewed = rows.length - waiting.length;
    const session = s
      ? {
          id: s.id,
          total: rows.length,
          reviewed,
          remaining: waiting.length,
          done: waiting.length === 0,
          focused_idea_id: s.scope_idea_id,
        }
      : null;
    if (s && t && !t.reps) await this.presentation(t.id, s.id).run();
    const current = t
      ? {
          id: t.id,
          question: t.prompt,
          position: reviewed + 1,
          idea_id: t.idea_id,
          deck_id: t.deck_id,
          feedback_ready: t.has_feedback && !t.exact ? true : undefined,
          exact: !!t.exact,
          new: !t.reps,
          idea: t.title,
          pinned: !!t.pinned,
          misses: t.misses,
          deck: t.title.toLowerCase().includes(t.answer.toLowerCase())
            ? ""
            : t.title,
        }
      : null;
    return {
      library: counts?.library || 0,
      due_today: counts?.due_today || 0,
      next_due_at: iso(
        counts?.future && counts.future > this.now ? counts.future : 0,
      ),
      current,
      session,
      queue: waiting.map((x, n) =>
        n ? { id: x.id, hidden: true, position: reviewed + n + 1 } : current,
      ),
      message: current
        ? undefined
        : counts?.library
          ? "Nothing else is due today."
          : "Add your first card to start studying.",
    };
  }
  presentation(item: number, session: number) {
    return this.q(
      `INSERT INTO first_presentations(user_id,item_id,day,session_id,at,shown)
   SELECT ?,?,?,?,?,1 WHERE NOT EXISTS(SELECT 1 FROM first_presentations WHERE user_id=? AND item_id=? AND shown=1)
   ON CONFLICT(user_id,day,item_id) DO UPDATE SET shown=1,at=excluded.at,session_id=excluded.session_id`,
      this.uid,
      item,
      this.day,
      session,
      this.now,
      this.uid,
      item,
    );
  }
  review(id: number) {
    return this.q(
      "SELECT * FROM reviews WHERE user_id=? AND id=?",
      this.uid,
      id,
    ).first<Review>();
  }
  // The memory aid saved with a card, shown once an answer has been checked.
  note(id: number) {
    return this.q(
      "SELECT body FROM learning_resources WHERE user_id=? AND item_id=? AND kind='explainer' LIMIT 1",
      this.uid,
      id,
    ).first<string>("body");
  }
  card(id: number) {
    return this.q(
      `SELECT ${columns} FROM ${cards} WHERE t.user_id=? AND t.id=? AND ${live}`,
      this.uid,
      id,
    ).first<Card>();
  }

  // D1 batch is transactional. A changed card or closed session makes the
  // NOT NULL guard fail, rolling back the whole batch including history.
  write(
    t: Card,
    j: Judgment,
    answer: string,
    session: number,
    practice = false,
    at = this.now,
    duration: number | null = null,
    notes = "",
  ) {
    const uid = this.uid,
      agent = !session,
      n = practice ? t : next(t, j.verdict, at, j.rating);
    const daily =
      t.reps || practice || j.placement
        ? ""
        : `AND (EXISTS(SELECT 1 FROM first_presentations WHERE user_id=t.user_id AND item_id=t.id AND shown=1)
    OR (SELECT COUNT(*) FROM first_presentations WHERE user_id=t.user_id AND day=? AND shown=1)<10)`;
    const guard = agent
      ? ""
      : `AND EXISTS(SELECT 1 FROM study_sessions s JOIN session_items si ON si.session_id=s.id AND si.user_id=s.user_id WHERE s.user_id=t.user_id AND s.id=? AND s.ended_at=0 AND si.item_id=t.id AND ${practice ? "s.pending_review_id=si.review_id AND si.review_id<>0" : "si.review_id=0"})`;
    const statements = [
      this.q(
        `INSERT INTO reviews(user_id,item_id,session_id,at,answer,verdict,reason,detail,via,judge,practice,introduction,graded_prompt,graded_expected,duration_ms,notes)
    VALUES(?,(SELECT t.id FROM ${cards} WHERE t.user_id=? AND t.id=? AND ${live}
      AND t.idea_id=? AND t.reps=? AND t.due_at=? AND t.snoozed_until=? AND t.prompt=? AND t.answer=? AND t.exact=? ${daily} ${guard}),
      ?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
        uid,
        uid,
        t.id,
        t.idea_id,
        t.reps,
        t.due_at,
        t.snoozed_until,
        t.prompt,
        t.answer,
        t.exact,
        ...(daily ? [this.day] : []),
        ...(agent ? [] : [session]),
        session,
        at,
        answer,
        j.verdict,
        j.reason,
        JSON.stringify({
          ops: j.ops,
          rating: j.rating,
          followup: j.followup,
          placement: j.placement,
        }),
        agent ? "spoken" : "typed",
        j.judge,
        +practice,
        +(!practice && !t.reps),
        t.prompt,
        t.answer,
        duration,
        notes,
      ),
    ];
    const rid = "(SELECT max(id) FROM reviews WHERE user_id=? AND item_id=?)";
    if (!practice) {
      if (!t.reps && !j.placement)
        statements.push(this.presentation(t.id, session));
      statements.push(
        this.q(
          `UPDATE items SET stability=?,difficulty=?,reps=?,lapses=?,last_review=?,due_at=?,direct_stability=?,direct_reviewed_at=?,direct_due_at=?,direct_verdict=?,verification_deadline=0,snoozed_until=0 WHERE user_id=? AND id=?`,
          n.stability,
          n.difficulty,
          n.reps,
          n.lapses,
          at,
          n.due_at,
          n.stability,
          at,
          n.due_at,
          j.verdict,
          uid,
          t.id,
        ),
        this.q(
          `INSERT INTO direct_transitions(user_id,review_id,stability,difficulty,reps,lapses,reviewed_at,due_at,retention) VALUES(?,${rid},?,?,?,?,?,?,0.9)`,
          uid,
          uid,
          t.id,
          n.stability,
          n.difficulty,
          n.reps,
          n.lapses,
          at,
          n.due_at,
        ),
        this.q(
          `INSERT INTO review_commits(user_id,review_id,agent,presentation_day,presentation_at) VALUES(?,${rid},?,?,?)`,
          uid,
          uid,
          t.id,
          +agent,
          t.reps || j.placement ? "" : this.day,
          t.reps || j.placement ? 0 : this.now,
        ),
        this.q(
          `UPDATE session_items SET review_id=${rid},answer_draft='',help_draft=NULL WHERE user_id=? AND item_id=? AND review_id=0 AND session_id IN(SELECT id FROM study_sessions WHERE user_id=? AND ended_at=0 AND (study_mode=0 OR id=?))`,
          uid,
          t.id,
          uid,
          t.id,
          uid,
          session,
        ),
      );
      if (session)
        statements.push(
          this.q(
            `UPDATE study_sessions SET pending_review_id=${rid} WHERE user_id=? AND id=?`,
            uid,
            t.id,
            uid,
            session,
          ),
        );
      if (j.verdict !== "missed")
        statements.push(
          this.q(
            "UPDATE item_bridges SET ended_at=?,end_reason='mastered' WHERE user_id=? AND bridge_item_id=? AND ended_at=0",
            this.now,
            uid,
            t.id,
          ),
        );
    }
    return { statements, n, rid };
  }
}

export function detail(r: Review, t: Card, end: number) {
  return {
    review: {
      id: r.id,
      item_id: r.item_id,
      at: iso(r.at),
      answer: r.answer,
      reason: r.reason,
      verdict: labels[r.verdict],
      via: r.via,
      practice: !!r.practice,
      judged_by: r.judge === "exact" ? "exact" : "model",
      ...receipt(r.judge),
      explainable: false,
    },
    expected: r.graded_expected || t.answer,
    question: r.graded_prompt || t.prompt,
    schedule: schedule(t, end),
    diff: r.judge === "exact" ? JSON.parse(r.detail).ops : undefined,
    implicitCredits: [],
  };
}

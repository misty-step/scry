import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { Hono } from "hono";
import { setup } from "./api-fixture.mts";
import { explain, fastVerdict } from "../src/recall.ts";
import { models } from "../src/models.ts";
import study from "../src/study.ts";
import gold from "./recall-gold.json" with { type: "json" };
import responses from "./recall-responses.json" with { type: "json" };

test("gold: replay actual provider responses through both graders and metering", async (t) => {
  const DB = await setup(t);
  const calls = [...responses];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const payload = JSON.parse(String(init.body));
    const reply = calls.shift()!;
    assert.equal(
      payload.model,
      reply.answers ? models.multimodal : models.drafting,
    );
    assert.ok(url.endsWith(reply.answers ? "decisions" : "chat/completions"));
    return Response.json(reply);
  });
  for (const [
    index,
    [question, reference, answer, expected],
  ] of gold.entries()) {
    const n = calls.length;
    const j = await explain(
      { DB, AI_KEY: "test", DECISIONS_KEY: "test" } as any,
      1,
      question,
      reference,
      answer,
    );
    assert.ok(j && j !== "allowance");
    assert.equal(j.verdict, expected);
    if (expected === "missed") assert.ok(j.reason.includes(reference));
    assert.equal(n - calls.length, [2, 1, 2, 1, 1, 2, 1, 1][index]);
    if (expected === "close") assert.match(j.followup!, /\?/);
  }
  assert.equal(calls.length, 0);
  assert.equal(await DB.prepare("SELECT count(*) n FROM usage").first("n"), 11);
});
test("threshold, inconsistent distribution and abstention never award uncertain credit", () => {
  const base = { type: "choice", choice: "right" };
  assert.equal(fastVerdict({ ...base, confidence: 0.899 }), null);
  assert.equal(fastVerdict({ ...base, confidence: 0.9 }), "right");
  assert.equal(
    fastVerdict({ ...base, choice: "abstain", confidence: 1 }),
    null,
  );
  assert.equal(
    fastVerdict({
      ...base,
      confidence: 1,
      probabilities: { right: 1, close: 1, missed: 0, abstain: 0 },
    }),
    null,
  );
  assert.equal(fastVerdict(base), null);
});
async function fixture(t: TestContext, model: string) {
  const events: string[] = [];
  if (process.env.RECALL_HISTORY)
    t.after(() =>
      writeFileSync(
        process.env.RECALL_HISTORY + "-" + model + ".json",
        JSON.stringify(
          { model, events, passed: t.passed, error: t.error?.message },
          null,
          2,
        ),
      ),
    );
  const DB = await setup(t);
  await DB.batch([
    DB.prepare(
      "INSERT INTO ideas(id,user_id,title,created_at,parent_id) VALUES(1,1,'Space',1,NULL),(2,1,'Solar',1,1),(3,1,'Sky',1,1),(4,2,'Private',1,NULL)",
    ),
    ...Array.from({ length: 13 }, (_, i) =>
      DB.prepare(
        "INSERT INTO items(id,user_id,idea_id,prompt,answer,exact,created_at,due_at) VALUES(?,1,?,'Question','Reference',?,1,1)",
      ).bind(i + 1, i < 7 ? 2 : 3, +!i),
    ),
  ]);
  let uid = 1,
    reply = responses[4],
    calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    if (reply === responses[0])
      return Response.json({
        model: models.drafting,
        usage: { cost: 0.0001 },
        choices: [
          {
            message: {
              content: JSON.stringify({
                feedback: "Explanation",
                followup: "What if?",
              }),
            },
          },
        ],
      });
    if (!reply)
      return Response.json({
        model: models.drafting,
        usage: { cost: 0.0001 },
        choices: [
          {
            message: {
              content: JSON.stringify({ feedback: "Practice response" }),
            },
          },
        ],
      });
    if (reply === responses[3]) {
      reply = responses[4];
      return Response.json(responses[3]);
    }
    return Response.json(reply);
  });
  const api = new Hono();
  api.use("*", async (c, n) => {
    c.set("uid", uid);
    await n();
  });
  api.route("/", study);
  async function call(path: string, data?: unknown, status = 200) {
    const res = await api.request(
      "/api/v1/" + path,
      data
        ? {
            method: "POST",
            body: JSON.stringify(data),
            headers: { "Content-Type": "application/json" },
          }
        : {},
      { DB, AI_KEY: "test", DECISIONS_KEY: "test" },
    );
    const body: any = await res.json();
    events.push(
      path +
        " " +
        res.status +
        " " +
        (body.verdict ?? body.current?.id ?? body.tested ?? body.error ?? ""),
    );
    assert.equal(res.status, status, JSON.stringify(body));
    return body;
  }
  return {
    DB,
    call,
    user: (n: number) => (uid = n),
    set: (i: number) => (reply = responses[i]),
    count: () => calls,
  };
}
test("placement: adapt, enforce ownership and cap, preserve untested and exact cards", async (t) => {
  const { call, DB, count, user, set } = await fixture(t, "placement");
  await call("recall/placement", { idea: 4 }, 409);
  let p = await call("recall/placement", { idea: 1 });
  assert.equal(p.current.id, 2);
  const session = p.session;
  user(2);
  await call("recall/placement", { session }, 409);
  user(1);
  for (let turn = 0; turn < 6; turn++) {
    const attempt = { session, item_id: p.current.id, answer: "Test" };
    if (turn === 0) set(2);
    else set(5);
    await call("recall/check", attempt, 201);
    await call("recall/check", attempt, 409);
    p = await call("recall/placement", { session });
    if (turn === 0) assert.equal(p.current.id, 3);
    if (turn === 1) assert.equal(p.current.id, 8);
  }
  assert.equal(p.current, undefined);
  assert.equal(p.tested, 6);
  assert.equal(p.placed, 5);
  assert.equal(p.mastery.length, 2);
  assert.equal(count(), 6);
  assert.equal(
    await DB.prepare(
      "SELECT count(*) n FROM first_presentations WHERE shown=1",
    ).first("n"),
    0,
  );
  assert.ok(p.deferred > 0);
  assert.equal((await call("due?idea=1")).session.remaining, 7 - p.deferred);
  assert.equal(
    (await call("recall/restore", { session })).restored,
    p.deferred,
  );
  await call("study/finish", {});
  assert.equal((await call("due?idea=1")).session.remaining, 7);
  await call("recall/placement", { session }, 409);
  assert.equal(
    await DB.prepare(
      "SELECT count(*) n FROM items WHERE reps=1 AND due_at=last_review+4*86400 AND exact=0",
    ).first("n"),
    5,
  );
  assert.equal(
    await DB.prepare("SELECT count(*) n FROM items WHERE reps=0").first("n"),
    7,
  );
});
test("Scry judges: no answer path accepts a learner's own rating", async (t) => {
  const { call, DB, count, set } = await fixture(t, "no-self-grading");
  await DB.prepare("UPDATE items SET deleted_at=1 WHERE exact=1").run();
  const { current, session } = await call("due?idea=1");
  assert.equal("ratings" in current, false);
  const card = { session: session.id, item_id: current.id };
  for (const rating of ["again", "hard", "good", "easy", "skip"]) {
    await call("recall/check", { ...card, answer: "Mine", rating }, 400);
    await call("reviews", { item_id: current.id, answer: "Mine", rating }, 400);
  }
  // Placement questions only; ordinary cards go through /reviews.
  await call("recall/check", { ...card, answer: "Mine" }, 409);
  set(5);
  let p = await call("recall/placement", { idea: 1 });
  const answer = { session: p.session, item_id: p.current.id, answer: "Mine" };
  const saved = await call("recall/check", answer, 201);
  assert.equal(saved.verdict, "correct");
  assert.equal(saved.ratings, undefined);
  assert.equal(count(), 1);
  assert.equal(
    await DB.prepare(
      "SELECT count(*) n FROM items WHERE stability=3.7145 AND direct_verdict='right'",
    ).first("n"),
    1,
  );
});

test("two misses finish placement early; unchanged standard due queue remains available", async (t) => {
  const { call, set } = await fixture(t, "early");
  set(2);
  let p = await call("recall/placement", { idea: 1 });
  for (let turn = 0; turn < 2; turn++) {
    const again = await call("recall/placement", { session: p.session });
    assert.equal(again.current.id, p.current.id);
    await call(
      "recall/check",
      { session: p.session, item_id: p.current.id, answer: "Test" },
      201,
    );
    p = await call("recall/placement", { session: p.session });
  }
  assert.equal(p.current, undefined);
  assert.equal(p.ended, "two_misses");
  assert.deepEqual(p.mastery, [
    {
      title: "Solar",
      score: 0,
      level: 1,
      state: "Learning",
      tested: 2,
      correct: 0,
    },
  ]);
  assert.equal((await call("due")).current.id, 1);
});
test("no model receipt, edits, double answers and an expired plan cannot move the schedule", async (t) => {
  const { call, set, DB } = await fixture(t, "unavailable");
  const p = await call("recall/placement", { idea: 1 });
  const card = { session: p.session, item_id: p.current.id, answer: "test" };
  set(1);
  await call("recall/check", card, 503);
  await DB.prepare("UPDATE session_items SET answer_draft=?")
    .bind("checking:" + Math.floor(Date.now() / 1000) + ":other")
    .run();
  await call("recall/check", card, 409);
  await DB.prepare("UPDATE subscriptions SET status='ended'").run();
  await call("recall/check", card, 402);
  assert.equal(
    await DB.prepare("SELECT count(*) n FROM reviews").first("n"),
    0,
  );
  await DB.prepare("UPDATE subscriptions SET status='active'").run();
  // An answer saved by the retired confirm step never blocks the card.
  await DB.prepare("UPDATE session_items SET answer_draft='explain:{}'").run();
  set(5);
  await call("recall/check", card, 201);
});
test("help after a saved answer: one explanation and one practice turn, grade unchanged", async (t) => {
  const { call, DB, count, user, set } = await fixture(t, "practice");
  await DB.prepare("UPDATE items SET deleted_at=1 WHERE exact=1").run();
  const { current, session } = await call("due");
  const input = { session: session.id, item_id: current.id };
  const coaching = { ...input, guide: true };
  const reply = { ...input, reply: "A solid." };
  // Nothing is explained before the card is answered.
  await call("recall/practice", coaching, 409);
  await call("recall/practice", reply, 409);
  const review = (verdict: string, judge = "typesafe/jev-1.16") =>
    DB.batch([
      DB.prepare(
        "INSERT INTO reviews(id,user_id,item_id,session_id,at,answer,verdict,reason,detail,judge,graded_prompt,graded_expected) VALUES(70,1,?,?,2,'Steam',?,'r','{}',?,'Question','Reference')",
      ).bind(current.id, session.id, verdict, judge),
      DB.prepare(
        "UPDATE session_items SET review_id=70 WHERE session_id=? AND item_id=?",
      ).bind(session.id, current.id),
      DB.prepare(
        "UPDATE study_sessions SET pending_review_id=70 WHERE id=?",
      ).bind(session.id),
    ]);
  await review("close");
  await call("recall/practice", reply, 409);
  user(2);
  await call("recall/practice", coaching, 409);
  user(1);
  set(0);
  const guide = await call("recall/practice", coaching);
  assert.equal(guide.followup, "What if?");
  assert.deepEqual(await call("recall/practice", coaching), guide);
  assert.equal(count(), 1);
  set(-1);
  const feedback = await call("recall/practice", reply);
  assert.equal(feedback.feedback, "Practice response");
  assert.deepEqual(await call("recall/practice", reply), feedback);
  assert.equal(count(), 2);
  assert.deepEqual(
    (await DB.prepare("SELECT verdict,answer FROM reviews").all()).results,
    [{ verdict: "close", answer: "Steam" }],
  );
  await DB.prepare("UPDATE session_items SET help_draft=NULL").run();
  for (const change of ["verdict='right'", "verdict='missed',judge='exact'"]) {
    await DB.prepare("UPDATE reviews SET " + change).run();
    await call("recall/practice", coaching, 409);
  }
});
test("placement scores distinguish new concepts even when both are Learning", async (t) => {
  const { call, set } = await fixture(t, "scores");
  let p = await call("recall/placement", { idea: 1 });
  for (const sample of [5, 2, 2]) {
    set(sample);
    await call(
      "recall/check",
      { session: p.session, item_id: p.current.id, answer: "Test" },
      201,
    );
    p = await call("recall/placement", { session: p.session });
  }
  assert.equal(p.ended, "two_misses");
  assert.deepEqual(
    p.mastery.map((m: any) => [m.state, m.score, m.tested]),
    [
      ["Learning", 5, 1],
      ["Learning", 0, 2],
    ],
  );
});
test("resume: reload never resets the cap; only unseen siblings of fully correct samples move, undo is scoped", async (t) => {
  const { call, DB, set, user } = await fixture(t, "resume");
  set(5);
  let p = await call("recall/placement", { idea: 1 });
  const session = p.session;
  for (let turn = 0; turn < 6; turn++) {
    const resumed = await call("recall/placement", { idea: 1 });
    assert.equal(resumed.session, session);
    assert.deepEqual(resumed.current, p.current);
    const attempt = { session, item_id: p.current.id, answer: "Test" };
    await call("recall/check", attempt, 201);
    p = await call("recall/placement", { idea: 1 });
    assert.equal(p.tested, turn + 1);
  }
  assert.equal(p.current, undefined);
  assert.equal(p.deferred, 6);
  assert.equal(
    (await call("recall/placement", { idea: 1, results: session })).deferred,
    6,
  );
  assert.equal(
    await DB.prepare(
      "SELECT count(*) n FROM items WHERE snoozed_until>unixepoch() AND reps=0 AND exact=0 AND stability=0",
    ).first("n"),
    6,
  );
  user(2);
  assert.equal((await call("recall/restore", { session })).restored, 0);
  await call("recall/placement", { idea: 1, results: session }, 409);
  user(1);
  assert.equal((await call("recall/restore", { session })).restored, 6);
  assert.equal((await call("recall/restore", { session })).restored, 0);
  assert.equal(
    await DB.prepare("SELECT count(*) n FROM reviews").first("n"),
    6,
  );
});

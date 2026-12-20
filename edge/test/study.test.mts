import { test, type TestContext } from "node:test";
import { writeFileSync } from "node:fs";
import { setup } from "./api-fixture.mts";
import assert from "node:assert/strict";
import { Hono } from "hono";
import study from "../src/study.ts";
import { next, exact, judge } from "../src/study-engine.ts";

function history(t: TestContext, model: string) {
  const events: string[] = [];
  const dest = process.env.STUDY_HISTORY;
  if (dest)
    t.after(() =>
      writeFileSync(
        dest + "-" + model + ".json",
        JSON.stringify(
          { model, events, passed: t.passed, error: t.error?.message },
          null,
          2,
        ),
      ),
    );
  return events;
}

test("word alignment is literal for symbols and preserves numeric punctuation", () => {
  assert.equal(exact("PÉTALS, two", "pétals two!").verdict, "right");
  assert.equal(exact("!!!", "!").verdict, "missed");
  assert.equal(exact("-3.14", "314").verdict, "missed");
  assert.deepEqual(exact("a b c d", "a c x").ops, [
    { kind: "same", word: "a" },
    { kind: "missing", word: "b" },
    { kind: "same", word: "c" },
    { kind: "wrong", word: "x", fix: "d" },
  ]);
});
test("FSRS transitions respect review counts, due date bounds and lapses", (t) => {
  const events = history(t, "fsrs");
  events.push("new → right");
  const first = next(
    {
      reps: 0,
      lapses: 0,
      stability: 0,
      difficulty: 0,
      due_at: 0,
      last_review: 0,
    },
    "right",
    100,
  );
  assert.deepEqual(first, {
    stability: 3.7145,
    difficulty: 5.1618,
    reps: 1,
    lapses: 0,
    last_review: 100,
    due_at: 100 + 4 * 86400,
  });
  assert.throws(() => next(first, "right", 100));
  assert.throws(() => next({ ...first, difficulty: NaN }, "missed", 200));
  let m = first;
  for (let i = 0; i < 200; i++) {
    const v = (["missed", "close", "right", "right"] as const)[i % 4];
    const n = next(m, v, m.due_at);
    events.push("review " + n.reps + " → " + v + "; lapses: " + n.lapses);
    assert.ok(n.stability >= 0.1 && n.stability <= 3650);
    assert.equal(n.lapses, m.lapses + Number(v === "missed"));
    assert.ok(
      n.due_at >= n.last_review + 86400 &&
        n.due_at <= n.last_review + 3650 * 86400,
    );
    if (v === "missed") assert.equal(n.due_at - n.last_review, 86400);
    m = n;
  }
});

test("D1 study history: answer, retry, practice, refusal, agent replay and cross-library access", async (t) => {
  const db = await setup(t);
  const env = { DB: db };
  const events = history(t, "study");
  await db.batch([
    db.prepare(
      "INSERT INTO ideas(id,user_id,title,created_at) VALUES(1,1,'Lines',1),(2,2,'Private',1)",
    ),
    db.prepare(
      "INSERT INTO items(id,user_id,idea_id,prompt,answer,exact,created_at,due_at) VALUES(1,1,1,'First line?','The long night',1,10,10),(2,1,1,'Why?','Because',0,10,10),(3,2,2,'Secret','Hidden',1,10,10),(4,1,1,'Second line?','Hope',1,10,10)",
    ),
  ]);
  let uid = 1,
    token: null | { name: string; can_add: number } = null;
  const api = new Hono();
  api.use("*", async (c, n) => {
    c.set("uid", uid);
    c.set("token", token);
    await n();
  });
  api.route("/", study);
  async function call(path: string, input?: unknown, expected = 200) {
    const res = await api.request(
      "/api/v1/" + path,
      input
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
          }
        : {},
      env,
    );
    const data = await res.text();
    events.push(path + " " + res.status);
    assert.equal(res.status, expected, path + " " + data);
    return JSON.parse(data);
  }
  const open = await call("due");
  assert.equal(open.current.id, 1);
  assert.equal(open.session.total, 3);
  assert.doesNotMatch(
    JSON.stringify(open),
    /Hidden|The long night|Because|Hope/,
  );
  assert.equal((await call("due")).session.id, open.session.id);
  events.push("open → resume; queue hides answers");
  await call("reviews", { item_id: 2, answer: "skip" }, 409);
  const req = { item_id: 1, answer: "The long night" };
  const result = await call("reviews", req, 201);
  assert.equal(result.review.verdict, "correct");
  assert.equal(result.schedule.reps, 1);
  assert.equal(result.next.id, 2);
  events.push("answer → one scored review");
  assert.equal((await call("reviews", req)).already_reviewed, true);
  const retry = await call("items/1/again", { answer: "The long" }, 201);
  assert.equal(retry.review.practice, true);
  assert.equal(retry.review.verdict, "incorrect");
  assert.deepEqual(
    retry.schedule,
    result.schedule,
    "practice must not move schedule",
  );
  events.push("retry → no duplicate; practice → unchanged schedule");
  await call("reviews", { item_id: 2, answer: "Because" }, 503);
  assert.equal((await call("due")).current.id, 2);
  events.push("model unavailable → still waiting");
  uid = 2;
  await call("reviews/" + result.review.id, undefined, 404);
  assert.equal((await call("study/batch")).cards.length, 1);
  uid = 1;
  const r = {
    card_id: 2,
    rating: "correct",
    client_review_id: "attempt",
    notes: "Recalled cause.",
  };
  await call("study/reviews", r, 403);
  token = { name: "speaker", can_add: 0 };
  await call("study/reviews", r, 403);
  await call("due?idea=1", undefined, 403);
  await call("agent/study/next", undefined, 403);
  await call("study/finish", {}, 403);
  assert.equal(
    await db.prepare("SELECT count(*) n FROM study_sessions").first("n"),
    1,
  );
  await db
    .prepare("UPDATE subscriptions SET status='ended' WHERE user_id=1")
    .run();
  await call("study/batch", undefined, 402);
  await db
    .prepare("UPDATE subscriptions SET status='active' WHERE user_id=1")
    .run();
  token.can_add = 1;
  events.push(
    "cross-library, learner self-grading and read-only writes denied",
  );
  await call(
    "study/reviews/batch",
    [r, { card_id: 4, rating: "correct", response_text: "wrong" }],
    422,
  );
  assert.equal(
    await db.prepare("SELECT count(*) n FROM reviews").first("n"),
    2,
  );
  const saved = await call("study/reviews?prefetch=2", r, 201);
  assert.equal(saved.prefetch.cards[0].id, 4);
  const repeat = await call("study/reviews", r);
  assert.equal(saved.review.review_id, repeat.review.review_id);
  assert.equal(repeat.review.replayed, true);
  await call("study/reviews", { ...r, rating: "incorrect" }, 409);
  assert.equal(
    await db.prepare("SELECT count(*) n FROM reviews").first("n"),
    3,
  );
  assert.equal(
    await db
      .prepare(
        "SELECT count(*) n FROM interactions WHERE review_id IS NOT NULL",
      )
      .first("n"),
    3,
  );
  events.push(
    "atomic rejection → agent commit → replay → changed payload rejected",
  );
  await call("study/finish", {});
  assert.equal((await call("due")).current.id, 4);
  events.push("finish → no answered card repeated");
  const final = { item_id: 4, answer: "Hope" };
  const submissions = await Promise.all(
    [1, 2].map(() =>
      api.request(
        "/api/v1/reviews",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(final),
        },
        env,
      ),
    ),
  );
  assert.equal(submissions.filter((r) => r.status === 201).length, 1);
  assert.ok(submissions.every((r) => [200, 201, 409].includes(r.status)));
  assert.equal(
    await db
      .prepare("SELECT count(*) n FROM reviews WHERE item_id=4")
      .first("n"),
    1,
  );
  events.push("two concurrent submissions → one record");
});

test("judge transport: abstention escalates, exhaustion does not turn into a grade", async (t) => {
  const db = await setup(t);
  const calls = history(t, "decision");
  // No credentials or external calls. Test the transport, not model intelligence.
  const dispatch = globalThis.fetch;
  let successful = true;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (String(url) !== "https://openrouter.ai/api/v1/decisions")
      return dispatch(url, init);
    const request = JSON.parse(String(init.body));
    calls.push(request.model);
    assert.equal(request.questions.recall.type, "choice");
    assert.equal(JSON.parse(request.state).question, "Why?");
    const choice =
      request.model === "google/gemini-decision-2" ? "close" : "abstain";
    return Response.json({
      model: request.model,
      usage: { cost: 0.0001, input_tokens: 22, output_tokens: 5 },
      answers: {
        recall: {
          type: "choice",
          choice,
          confidence: 0.85,
          probabilities:
            choice === "abstain"
              ? { right: 0, close: 0, missed: 0, abstain: 1 }
              : successful
                ? { right: 0.06, close: 0.91, missed: 0.03, abstain: 0 }
                : { right: 0.45, close: 0.55, missed: 0, abstain: 0 },
        },
      },
    });
  });
  const decision = await judge(
    db,
    1,
    "test",
    "Why?",
    "The condition",
    "My attempt",
  );
  assert.deepEqual(calls, ["typesafe/jev-1.16", "google/gemini-decision-2"]);
  assert.deepEqual(decision, {
    verdict: "close",
    reason: "The main idea is there, but an important detail is missing.",
    judge: "google/gemini-decision-2",
  });
  successful = false;
  assert.equal(
    await judge(db, 1, "test", "Why?", "The condition", "The condition"),
    null,
  );
  assert.equal(calls.length, 4);
  assert.equal(
    await db
      .prepare("SELECT count(*) n FROM usage WHERE user_id=1 AND kind='judge'")
      .first("n"),
    4,
  );
  await db
    .prepare("UPDATE subscriptions SET allowance_micros=0 WHERE user_id=1")
    .run();
  assert.equal(
    await judge(db, 1, "test", "Why?", "The condition", "The condition"),
    "allowance",
  );
  assert.equal(calls.length, 4);
  calls.push("exhausted allowance → no dispatch");
});

test("agent receipt: a conflicting replay cannot hide under a key alias", async (t) => {
  const db = await setup(t),
    events = history(t, "receipt");
  await db.batch([
    db.prepare(
      "INSERT INTO ideas(id,user_id,title,created_at) VALUES(1,1,'Physics',1)",
    ),
    db.prepare(
      "INSERT INTO items(id,user_id,idea_id,prompt,answer,created_at,due_at) VALUES(1,1,1,'Why?','Because',10,10),(2,1,1,'When?','Now',10,10)",
    ),
  ]);
  const api = new Hono();
  api.use("*", async (c, n) => {
    c.set("uid", 1);
    c.set("token", { name: "voice", can_add: 1 });
    await n();
  });
  api.route("/", study);
  async function send(batch: unknown[], expected = 200) {
    const res = await api.request(
      "/api/v1/study/reviews/batch",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(batch),
      },
      { DB: db },
    );
    events.push("review batch → " + res.status);
    assert.equal(res.status, expected);
    return res.json();
  }
  const a = { card_id: 1, rating: 3, client_review_id: "x" };
  const b = { card_id: 2, rating: 2, client_review_id: "y" };
  await send([a, { ...b, client_review_id: "x" }], 409);
  assert.equal(
    await db.prepare("SELECT count(*) n FROM reviews").first("n"),
    0,
  );
  events.push("duplicate key rollback → no reviews");
  const original = await send([a, b]);
  assert.equal(original.reviews.length, 2);
  const replay = await send([{ ...a, idempotency_key: "alias" }]);
  assert.equal(replay.reviews[0].review_id, original.reviews[0].review_id);
  assert.equal(replay.reviews[0].replayed, true);
  await send([{ ...a, client_review_id: "alias", rating: 1 }], 409);
  assert.equal(
    await db.prepare("SELECT count(*) n FROM reviews").first("n"),
    2,
  );
  events.push("changed rating rejected; review count stays 2");
});

test("day admission and study priority: reviews first, hidden decks excluded, new cards capped", async (t) => {
  const db = await setup(t);
  await db.batch([
    db.prepare(
      "INSERT INTO ideas(id,user_id,title,created_at) VALUES(1,1,'Lines',1),(2,1,'Paused',1),(3,1,'Numbers',1)",
    ),
    db.prepare(
      "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<14) INSERT INTO items(id,user_id,idea_id,prompt,answer,exact,created_at,due_at) SELECT i,1,1,'Question '||i,'Answer '||i,1,10,10 FROM n",
    ),
    db.prepare(
      "INSERT INTO items(id,user_id,idea_id,prompt,answer,exact,created_at,due_at) VALUES(15,1,2,'Paused','hidden',1,10,10),(16,1,3,'Earlier','Recall',1,10,86410)",
    ),
    db.prepare(
      "UPDATE items SET reps=1,last_review=10,stability=1,difficulty=5 WHERE id=16",
    ),
    db.prepare("UPDATE items SET snoozed_until=unixepoch()+172800 WHERE id=1"),
    db.prepare(
      "INSERT INTO paused_topics (user_id,idea_id,paused_at) VALUES (1,2,10)",
    ),
  ]);
  const api = new Hono();
  api.use("*", async (c, n) => {
    c.set("uid", 1);
    c.set("token", null);
    await n();
  });
  api.route("/", study);
  const get = async (path: string) => {
    const response = await api.request("/api/v1/" + path, {}, { DB: db });
    assert.equal(response.status, 200);
    return response.json();
  };
  const due = await get("due");
  assert.equal(due.current.id, 16);
  assert.equal(due.session.total, 10);
  const batch = await get("study/batch?limit=25");
  assert.equal(batch.cards.length, 11);
  assert.ok(!batch.cards.some((x) => x.id === 1 || x.id === 15));
  const first = await get("study/batch?limit=5");
  assert.equal(first.prefetch.has_more, true);
  const rest = await get("study/batch?cursor=" + first.prefetch.cursor);
  assert.equal(rest.cards.length, 6);
  assert.equal(rest.prefetch.has_more, false);
  assert.deepEqual(
    [...first.cards, ...rest.cards].map((x) => x.id),
    batch.cards.map((x) => x.id),
  );
});

test("preview multimodal decisions are inline only; total allowance spans learners", async (t) => {
  const db = await setup(t);
  const events: string[] = [];
  if (process.env.CAP_HISTORY)
    t.after(() =>
      writeFileSync(
        process.env.CAP_HISTORY!,
        JSON.stringify({
          model: "preview-inference-cap",
          events,
          passed: t.passed,
        }),
      ),
    );
  const send = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (String(url) !== "https://openrouter.ai/api/v1/decisions")
      return send(url, init);
    const { model, state } = JSON.parse(String(init.body));
    assert.equal(model, "google/gemini-decision-2");
    events.push(state[1].type);
    assert.ok(!JSON.stringify(state).includes("http"));
    return Response.json({
      model,
      usage: { cost: 0.0001 },
      answers: {
        recall: { type: "choice", choice: "right", confidence: 0.98 },
      },
    });
  });
  for (const mime of ["audio/mpeg", "application/pdf", "image/png"] as const) {
    const grade = await judge(
      db,
      1,
      "fixture",
      "Q",
      "A",
      "",
      { mime, data: "YQ==" },
      30200,
    );
    assert.ok(grade && grade !== "allowance" && grade.verdict === "right");
  }
  assert.deepEqual(events, ["input_audio", "file", "image_url"]);
  const verdict = await judge(
    db,
    2,
    "fixture",
    "Q",
    "A",
    "",
    { mime: "image/png", data: "YQ==" },
    30200,
  );
  events.push(
    verdict === "allowance" ? "global hold refused" : "exceeded budget",
  );
  assert.equal(verdict, "allowance");
});

test("review receipts retain provider revisions without attributing exact checks to AI", async () => {
  const { receipt } = await import("../src/models.ts");
  for (const model of ["typesafe/jev-1.16", "google/gemini-decision-2"]) {
    const revision = model + "-20261216";
    assert.deepEqual(receipt(revision), { model, served_model: revision });
  }
  assert.deepEqual(receipt("exact"), {});
  assert.deepEqual(receipt("agent"), {});
});

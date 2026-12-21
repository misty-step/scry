import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { gen, property, registerProfile } from "@anomaly/tear/pbt";
import { setup } from "./api-fixture.mts";
import api from "../src/api.ts";
import study from "../src/study.ts";

async function fixture(t: TestContext) {
  const DB = await setup(t);
  const learner = (uid: number, bindings: object = {}) => {
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("uid", uid);
      c.set("token", null);
      await next();
    });
    app.route("/", study);
    app.route("/", api);
    return async (path: string, input?: unknown, status = 200, method = "") => {
      const res = await app.request(
        "/api/v1/" + path,
        {
          method: method || (input ? "POST" : "GET"),
          headers: { "Content-Type": "application/json" },
          body: input ? JSON.stringify(input) : undefined,
        },
        { DB, ...bindings },
      );
      const text = await res.text();
      assert.equal(res.status, status, path + " " + text);
      return JSON.parse(text);
    };
  };
  return { DB, learner };
}
const exact = (idea: string, question: string, answer: string) => ({
  idea,
  question,
  answer,
  exact: true,
});
const memory = (DB: D1Database, uid: number) =>
  DB.prepare(
    "SELECT id,reps,lapses,stability,difficulty,due_at,last_review FROM items WHERE user_id=? ORDER BY id",
  )
    .bind(uid)
    .all()
    .then((r) => r.results);

test("snooze, archive, pin and undo change the queue without touching schedules", async (t) => {
  const { DB, learner } = await fixture(t);
  const call = learner(1);
  const { ids } = await call(
    "items",
    {
      items: [
        exact("Alpha", "A?", "a"),
        exact("Beta", "B?", "b"),
        exact("Gamma", "C?", "c"),
      ],
    },
    201,
  );
  const before = await memory(DB, 1);
  assert.equal((await call("due")).current.id, ids[0]);

  const snoozed = await call("triage", { ids: [ids[0]], snooze_days: 7 });
  assert.equal((await call("due")).current.id, ids[1]);
  let queue = await call("queue");
  assert.deepEqual(
    [queue.due.total, queue.snoozed.total, queue.archived.total],
    [2, 1, 0],
  );
  await call("triage", { restore: snoozed.previous });
  assert.equal((await call("due")).current.id, ids[0]);

  const archived = await call("triage", {
    ids: [ids[0], ids[1]],
    archive: true,
  });
  assert.equal(archived.changed, 2);
  const open = await call("due");
  assert.equal(open.current.id, ids[2]);
  assert.equal(open.due_today, 1);
  queue = await call("queue");
  assert.equal(queue.archived.total, 2);
  assert.equal((await call("items/" + ids[0])).item.archived, true);
  await call("triage", { restore: archived.previous });
  assert.equal((await call("queue")).due.total, 3);

  // A pinned topic comes first, including in an already planned session.
  const gamma = (await call("items/" + ids[2])).item.idea_id;
  await call("ideas/" + gamma, { pinned: true }, 200, "PATCH");
  assert.equal((await call("due")).current.id, ids[2]);
  assert.equal((await call("queue")).due.cards[0].id, ids[2]);
  assert.deepEqual(await memory(DB, 1), before);

  // Only the owner can sort a card.
  await learner(2)("triage", { ids: [ids[0]], archive: true }, 404);
  await learner(2)("items/" + ids[0] + "/bridge", {}, 404);
  assert.equal((await call("queue")).archived.total, 0);
});

test("archived cards stop holding back new cards, and an empty queue has no far-future date", async (t) => {
  const { learner } = await fixture(t);
  const call = learner(1);
  const { ids } = await call(
    "items",
    { items: [exact("Alpha", "A?", "a")] },
    201,
  );
  await call("triage", { ids, archive: true });
  const state = await call("due");
  assert.equal(state.current, null);
  assert.equal(state.next_due_at, "");
});

test("bridge without inference keeps the schedule and lists same-topic cards honestly", async (t) => {
  const { DB, learner } = await fixture(t);
  const call = learner(1);
  const { ids } = await call(
    "items",
    {
      items: [
        exact("Alpha", "A?", "a"),
        exact("Alpha", "A2?", "a2"),
        exact("Unrelated", "Z?", "z"),
      ],
    },
    201,
  );
  const before = await memory(DB, 1);
  const out = await call("items/" + ids[0] + "/bridge", {});
  assert.equal(out.available, false);
  assert.match(out.message, /schedule hasn’t changed/);
  assert.equal(out.answer, undefined);
  assert.equal((await call("queue")).due.total, 3);
  assert.deepEqual(
    out.links.map((l: { id: number }) => l.id),
    [ids[1]],
  );
  assert.deepEqual(await memory(DB, 1), before);
});

test("Moby-Dick words seed once, with their memory aids, per learner", async (t) => {
  const { DB, learner } = await fixture(t);
  const call = learner(1);
  const first = await call("starter-sets/moby-dick-words", {}, 201);
  assert.equal(first.cards, 2);
  await Promise.all([
    call("starter-sets/moby-dick-words", {}),
    call("starter-sets/moby-dick-words", {}),
  ]);
  await learner(2)("starter-sets/moby-dick-words", {}, 201);
  const count = (sql: string) => DB.prepare(sql).first<number>("n");
  assert.equal(await count("SELECT count(*) n FROM items WHERE user_id=1"), 2);
  assert.equal(
    await count("SELECT count(*) n FROM learning_resources WHERE user_id=1"),
    2,
  );
  const { items } = await call("items?q=unctuous");
  assert.equal(items.length, 1);
  const detail = await call("items/" + items[0].id);
  assert.match(detail.resources[0].body, /A Squeeze of the Hand/);
  assert.equal((await call("items?q=quoin")).items.length, 1);
});

// Model: any interleaving of triage, undo, pinning and study keeps schedules and
// history, never serves a set-aside card, and undo restores exactly.
test("triage histories preserve FSRS, history and the set-aside boundary", async (t) => {
  const { DB, learner } = await fixture(t);
  const dir = mkdtempSync(join(tmpdir(), "triage-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  registerProfile("local-d1", { totalGenerationTimeoutMs: 120000 });
  let user = 100;
  const model = property(
    gen.array(
      gen.constantFrom(
        "snooze",
        "week",
        "archive",
        "undo",
        "pin",
        "answer",
        "return",
      ),
      { minLength: 1, maxLength: 8 },
    ),
    async (actions) => {
      const uid = ++user;
      await DB.batch([
        DB.prepare(
          "INSERT INTO users(id,email,auth_subject,created_at) VALUES(?1,?1,?1,1)",
        ).bind(uid),
        DB.prepare(
          "INSERT INTO subscriptions(user_id,customer_ref,subscription_ref,status,period_start,period_end,allowance_micros) VALUES(?1,?1,?1,'active',1,5,500000)",
        ).bind(uid),
      ]);
      const call = learner(uid);
      await call(
        "items",
        {
          items: [
            exact("Alpha", "A?", "a"),
            exact("Beta", "B?", "b"),
            exact("Gamma", "C?", "c"),
          ],
        },
        201,
      );
      const aside = new Set<number>();
      let receipt: { id: number; until: number }[] | null = null;
      let receiptAside = new Set<number>();
      let history = 0;
      for (const action of actions) {
        const before = await memory(DB, uid);
        const state = await call("due");
        const card = state.current;
        if (card) assert(!aside.has(card.id), "a set-aside card was served");
        if (action === "answer" && card) {
          const answer = (await call("items/" + card.id)).item.answer;
          await call("reviews", { item_id: card.id, answer }, 201);
          history++;
          receipt = null;
          continue;
        }
        if (["snooze", "week", "archive"].includes(action) && card) {
          receiptAside = new Set(aside);
          receipt = (
            await call("triage", {
              ids: [card.id],
              ...(action === "archive"
                ? { archive: true }
                : { snooze_days: action === "week" ? 7 : 1 }),
            })
          ).previous;
          aside.add(card.id);
        } else if (action === "undo" && receipt) {
          await call("triage", { restore: receipt });
          aside.clear();
          for (const x of receiptAside) aside.add(x);
          for (const { id, until } of receipt!)
            assert.equal(
              await DB.prepare("SELECT snoozed_until n FROM items WHERE id=?")
                .bind(id)
                .first<number>("n"),
              until,
              "undo did not restore",
            );
          receipt = null;
        } else if (action === "return" && aside.size) {
          const id = [...aside][0];
          await call("triage", { restore: [{ id, until: 0 }] });
          aside.delete(id);
          receipt = null;
        } else if (action === "pin" && card) {
          await call("ideas/" + card.idea_id, { pinned: true }, 200, "PATCH");
        }
        assert.deepEqual(
          await memory(DB, uid),
          before,
          "triage moved a schedule",
        );
      }
      assert.equal(
        await DB.prepare("SELECT count(*) n FROM reviews WHERE user_id=?")
          .bind(uid)
          .first<number>("n"),
        history,
      );
      assert.equal((await memory(DB, uid)).length, 3);
    },
  );
  let report;
  try {
    report = await model.run({
      seed: 1851,
      maxRuns: 25,
      slowCaseMs: 10000,
      profile: "local-d1",
      testId: "triage",
      failureDir: dir,
      replay: process.env.TEAR_REPLAY,
    });
  } catch (e) {
    report = (e as { propertyReport: any }).propertyReport;
    throw e;
  } finally {
    if (process.env.TEAR_SUMMARY && report)
      writeFileSync(
        process.env.TEAR_SUMMARY,
        JSON.stringify(
          {
            kind: "tear",
            model: "Queue triage",
            invariants: [
              "triage, undo and pin never change reps, lapses, stability, difficulty, due date or last review",
              "snoozed and archived cards are never served",
              "undo restores the exact previous snooze",
              "review history and cards are never deleted",
            ],
            verdict: report.status === "passed" ? "PASS" : "FAIL",
            trials: report.runs,
            seed: String(report.seed),
            failure: report.failure,
            replay: process.env.TEAR_REPLAY,
            planted_bug: process.env.TEAR_NOTE,
          },
          null,
          2,
        ),
      );
  }
});

test("an explanation that reveals the answer holds a due card until tomorrow", async (t) => {
  const { DB, learner } = await fixture(t);
  const call = learner(1, { AI_KEY: "test" });
  const { ids } = await call(
    "items",
    { items: [exact("Alpha", "A?", "a"), exact("Alpha", "A2?", "a2")] },
    201,
  );
  const before = await memory(DB, 1);
  const real = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: any, init: any) =>
    String(url).startsWith("https://openrouter.ai/")
      ? Response.json({
          model: "google/gemini-helium",
          usage: { cost: 0.0001 },
          choices: [
            {
              message: {
                content: JSON.stringify({
                  explanation: "They share a topic.",
                  links: [{ id: ids[1], why: "Same topic." }],
                }),
              },
            },
          ],
        })
      : real(url, init),
  );
  const out = await call("items/" + ids[0] + "/bridge", {});
  assert.equal(out.held, true);
  assert.equal((await call("due")).current.id, ids[1]);
  await call("reviews", { item_id: ids[0], answer: "a" }, 409);
  assert.deepEqual(await memory(DB, 1), before);
});

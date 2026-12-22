import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { setup } from "./api-fixture.mts";
import api from "../src/api.ts";

const sql = readFileSync(
  new URL("../migration/nato.sql", import.meta.url),
  "utf8",
)
  .replace(/^--.*$/gm, "")
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);
const letters = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => from + i);

test("NATO: one topic of 26 for new libraries; old ones merge without losing a card, schedule or review", async (t) => {
  const DB = await setup(t);
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.set("uid", 2);
    c.set("token", null);
    await next();
  });
  app.route("/", api);
  const env = { DB };
  await app.request(
    "/api/v1/starter-sets/nato-alphabet",
    { method: "POST" },
    env,
  );
  const { ideas } = await (await app.request("/api/v1/ideas", {}, env)).json();
  const leaf = ideas.filter((i: any) => i.parent_id);
  assert.deepEqual(
    leaf.map((i: any) => [i.title, i.items]),
    [["NATO phonetic alphabet", 26]],
  );

  // Learner 1 added the set when it was three runs of letters.
  await DB.batch([
    DB.prepare(
      "INSERT INTO ideas(id,user_id,parent_id,title,origin,position,created_at,pinned) VALUES(900,1,NULL,'NATO phonetic alphabet','starter:nato-alphabet',0,1,0),(901,1,900,'Letters A–I','starter:nato-alphabet',0,1,0),(902,1,900,'Letters J–R','starter:nato-alphabet',1,1,1),(903,1,900,'Letters S–Z','starter:nato-alphabet',2,1,0),(904,1,NULL,'Letters A–I','',0,1,0)",
    ),
    ...letters(0, 26).map((i) =>
      DB.prepare(
        "INSERT INTO items(id,user_id,idea_id,prompt,answer,created_at,due_at,reps,stability,difficulty,last_review,deleted_at) VALUES(?,1,?,?,'x',1,?,?,?,5,?,?)",
      ).bind(
        1000 + i,
        i < 9 ? 901 : i < 18 ? 902 : 903,
        "NATO alphabet: " + String.fromCharCode(65 + i),
        100 + i,
        +(i % 2),
        i % 2 ? 4 : 0,
        i % 2 ? 50 : 0,
        i === 25 ? 5 : 0,
      ),
    ),
    DB.prepare(
      "INSERT INTO reviews(id,user_id,item_id,session_id,at,answer,verdict,reason) VALUES(1,1,1019,1,50,'Tango','right','')",
    ),
    DB.prepare("INSERT INTO paused_topics VALUES(1,901,1)"),
    DB.prepare(
      "INSERT INTO study_sessions(user_id,started_at,scope_idea_id) VALUES(1,1,903)",
    ),
  ]);
  const state = () =>
    DB.prepare(
      "SELECT id,prompt,answer,due_at,reps,stability,difficulty,last_review,snoozed_until,deleted_at FROM items WHERE user_id=1 ORDER BY id",
    )
      .all()
      .then((r) => r.results);
  const other = () =>
    DB.prepare("SELECT * FROM ideas WHERE user_id=2 ORDER BY id")
      .all()
      .then((r) => r.results);
  const before = await state(),
    theirs = await other();
  const run = () => DB.batch(sql.map((s) => DB.prepare(s)));
  for (const pass of [1, 2]) {
    await run();
    assert.deepEqual(await state(), before, "pass " + pass);
    assert.deepEqual(
      (
        await DB.prepare(
          "SELECT id,title,pinned FROM ideas WHERE user_id=1 ORDER BY id",
        ).all()
      ).results,
      [
        { id: 900, title: "NATO phonetic alphabet", pinned: 0 },
        { id: 901, title: "NATO phonetic alphabet", pinned: 1 },
        { id: 904, title: "Letters A–I", pinned: 0 },
      ],
    );
  }
  assert.equal(
    await DB.prepare(
      "SELECT count(*) n FROM items WHERE user_id=1 AND idea_id=901",
    ).first("n"),
    26,
  );
  assert.equal(
    await DB.prepare(
      "SELECT cards n FROM concept_counts WHERE idea_id=901",
    ).first("n"),
    25,
  );
  assert.equal(
    await DB.prepare("SELECT count(*) n FROM reviews").first("n"),
    1,
  );
  assert.equal(
    await DB.prepare("SELECT count(*) n FROM paused_topics").first("n"),
    0,
  );
  assert.equal(
    await DB.prepare("SELECT scope_idea_id n FROM study_sessions").first("n"),
    901,
  );
  assert.deepEqual(await other(), theirs);
});

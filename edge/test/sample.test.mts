import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setup } from "./api-fixture.mts";
import sample, { sample as card } from "../src/sample.ts";

const rateLimit = readFileSync(new URL("../auth.sql", import.meta.url), "utf8")
  .split("\n")
  .find((line) => line.includes('create table "rateLimit"'))!;

test("sample card: one model judgment, the real schedule, nothing saved, bounded", async (t) => {
  const DB = await setup(t);
  await DB.prepare(rateLimit.replace("table", "table if not exists")).run();
  const calls: any[] = [];
  let choice = "right";
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    const ask = JSON.parse(String(init.body));
    calls.push(ask);
    return Response.json({
      model: ask.model,
      answers: { recall: { type: "choice", choice, confidence: 0.95 } },
    });
  });
  const env = { DB, DECISIONS_KEY: "test", AUTH_SECRET: "s".repeat(40) };
  const send = (answer: unknown, ip = "192.0.2.1", vars: object = env) =>
    sample.request(
      "/api/sample",
      {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": ip },
        body: JSON.stringify({ answer }),
      },
      vars,
    );

  const right = await (await send("light is quicker")).json<any>();
  assert.deepEqual(
    [right.verdict, right.days, right.expected],
    ["correct", 4, card.answer],
  );
  assert.equal(JSON.parse(calls[0].state).attempt, "light is quicker");
  for (const [picked, verdict] of [
    ["partial", "almost"],
    ["order", "incorrect"],
    ["reversed", "incorrect"],
    ["blank", "incorrect"],
    ["other", "incorrect"],
  ]) {
    choice = picked;
    const result = await (await send("something")).json<any>();
    assert.deepEqual([result.verdict, result.days], [verdict, 1], picked);
    assert.ok(result.reason.length < 90 && !result.reason.includes("\n"));
  }

  // Doubt and outages are never a grade.
  choice = "abstain";
  assert.equal((await send("hm")).status, 503);
  assert.equal(
    (await send("light", "192.0.2.1", { ...env, DECISIONS_KEY: undefined }))
      .status,
    503,
  );
  for (const bad of ["", "   ", "x".repeat(301), 4])
    assert.ok([400, 422].includes((await send(bad)).status));

  // Neither the answer nor the address is written down.
  const kept = JSON.stringify(
    (await DB.prepare('SELECT * FROM "rateLimit"').all()).results,
  );
  assert.doesNotMatch(kept, /192\.0\.2|quicker|something/);
  for (const table of ["reviews", "usage"])
    assert.equal(
      await DB.prepare("SELECT count(*) n FROM " + table).first("n"),
      0,
    );

  // Twenty a day each, a thousand a day in all, and yesterday is swept up.
  choice = "right";
  for (let n = 8; n < 20; n++) assert.equal((await send("light")).status, 200);
  const spent = calls.length;
  assert.equal((await send("light")).status, 429);
  assert.equal((await send("light", "192.0.2.2")).status, 200);
  await DB.prepare(
    `UPDATE "rateLimit" SET count=1000 WHERE key='sample:'||date('now')`,
  ).run();
  assert.equal((await send("light", "192.0.2.3")).status, 503);
  assert.equal(calls.length, spent + 1);
  await DB.prepare(`DELETE FROM "rateLimit"`).run();
  await DB.prepare(
    `INSERT INTO "rateLimit" VALUES('a','sample:2020-01-01:x',3,0)`,
  ).run();
  await send("light");
  assert.equal(
    await DB.prepare(
      `SELECT count(*) n FROM "rateLimit" WHERE key LIKE 'sample:2020%'`,
    ).first("n"),
    0,
  );
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { setup } from "./api-fixture.mts";
import sample, {
  lean,
  outcomes,
  spent,
  sample as card,
} from "../src/sample.ts";
import { Hono } from "hono";

const rateLimit = readFileSync(new URL("../auth.sql", import.meta.url), "utf8")
  .split("\n")
  .find((line) => line.includes('create table "rateLimit"'))!;

test("sample card: one model judgment, the real schedule, nothing saved, bounded", async (t) => {
  const DB = await setup(t);
  await DB.prepare(rateLimit.replace("table", "table if not exists")).run();
  const calls: any[] = [];
  let choice = "right",
    down = false;
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    const ask = JSON.parse(String(init.body));
    calls.push(ask);
    if (down) return new Response("unavailable", { status: 502 });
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
    ["same", "incorrect"],
    ["mixed", "incorrect"],
    ["spoiled", "incorrect"],
    ["order", "incorrect"],
    ["reversed", "incorrect"],
    ["blank", "incorrect"],
    ["other", "incorrect"],
    ["bare", "incorrect"],
    ["stray", "incorrect"],
    ["abstain", "incorrect"],
  ]) {
    choice = picked;
    const result = await (await send("something")).json<any>();
    assert.deepEqual([result.verdict, result.days], [verdict, 1], picked);
    assert.ok(result.reason.length < 55 && !result.reason.includes("\n"));
  }

  // An outage is never a grade, and never costs the visitor an answer.
  const used = () =>
    DB.prepare(
      `SELECT count FROM "rateLimit" WHERE key LIKE 'sample:%:%'`,
    ).first<number>("count");
  const before = await used();
  // Previews rehearse one by typing it; production judges the same words.
  const rehearse = await send("demo-outage", "192.0.2.1", {
    ...env,
    PREVIEW: "1",
  });
  assert.equal(rehearse.status, 503);
  for (const failing of [{ DECISIONS_KEY: undefined }, {}]) {
    down = true;
    const res = await send("light", "192.0.2.1", { ...env, ...failing });
    assert.equal(res.status, 503);
    const { error, left } = await res.json<any>();
    assert.match(error, /still here/);
    assert.equal(left, 20 - 12);
    down = false;
  }
  assert.equal(before, 12);
  assert.equal(await used(), before);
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
  for (let n = 12; n < 20; n++)
    assert.equal((await (await send("light")).json<any>()).left, 19 - n);
  const asked = calls.length;
  // The page knows before anyone presses Check again.
  const home = new Hono<any>().get("/", async (c) =>
    c.json(await spent(c as any)),
  );
  const gone = async (ip: string) =>
    (
      await home.request("/", { headers: { "cf-connecting-ip": ip } }, env)
    ).json();
  assert.equal(await gone("192.0.2.1"), true);
  assert.equal(await gone("192.0.2.9"), false);
  const over = await send("light");
  assert.equal(over.status, 429);
  assert.match((await over.json<any>()).error, /all the sample answers/);
  assert.equal((await send("light", "192.0.2.2")).status, 200);
  await DB.prepare(
    `UPDATE "rateLimit" SET count=1000 WHERE key='sample:'||date('now')`,
  ).run();
  assert.equal((await send("light", "192.0.2.3")).status, 429);
  assert.equal(calls.length, asked + 1);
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

// Real replies from the model for real and hostile answers. A changed rubric
// makes them stale: record again with SAMPLE_GOLD_KEY set to a Decisions key.
test("sample gold: false, empty and off-topic answers are never rewarded", async (t) => {
  const file = new URL("./sample-gold.json", import.meta.url),
    gold = JSON.parse(readFileSync(file, "utf8")),
    key = process.env.SAMPLE_GOLD_KEY,
    live = globalThis.fetch,
    DB = await setup(t);
  await DB.prepare(rateLimit.replace("table", "table if not exists")).run();
  let rubric = "",
    row: any[];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const { state, ...ask } = JSON.parse(String(init.body));
    assert.equal(JSON.parse(state).attempt, row[0]);
    rubric = createHash("sha256").update(JSON.stringify(ask)).digest("hex");
    if (!key) {
      assert.equal(rubric, gold.rubric, "the rubric changed: record again");
      return Response.json(row[2]);
    }
    const { model, answers } = await (await live(url, init)).json<any>();
    for (const [k, p] of Object.entries(answers.recall.probabilities))
      answers.recall.probabilities[k] = Number(Number(p).toFixed(4));
    return Response.json((row[2] = { model, answers }));
  });
  for (const [i, next] of gold.rows.entries()) {
    row = next;
    const res = await sample.request(
      "/api/sample",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "192.0.2." + Math.floor(i / 20),
        },
        body: JSON.stringify({ answer: row[0] }),
      },
      { DB, AUTH_SECRET: "s".repeat(40), DECISIONS_KEY: key ?? "test" },
    );
    assert.equal(res.status, 200, row[0]);
    const want = { right: "correct", close: "almost", missed: "incorrect" };
    assert.equal(
      (await res.json<any>()).verdict,
      want[row[1] as keyof typeof want],
      row[0],
    );
  }
  if (key)
    writeFileSync(
      file,
      `{"rubric":${JSON.stringify(rubric)},"rows":[\n${gold.rows.map((r: any) => JSON.stringify(r)).join(",\n")}\n]}\n`,
    );
});

test("doubt between two reasons is not doubt about the verdict", () => {
  const split = { right: 0.4, mixed: 0.35, order: 0.25 };
  assert.equal(lean({ choice: "right", probabilities: split }), "mixed");
  assert.equal(lean({ choice: "bare" }), "bare");
  for (const { why } of Object.values(outcomes)) assert.ok(why.length < 55);
});

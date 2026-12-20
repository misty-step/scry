import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { setup } from "./api-fixture.mts";
import api, { bearer } from "../src/api.ts";
import { metered } from "../src/api-meter.ts";
import { dayBounds } from "../src/api-common.ts";

test("learner-local days include daylight-saving changes", () => {
  for (const [date, hours] of [
    ["2026-03-08T14:00Z", 23],
    ["2026-11-01T14:00Z", 25],
  ] as const) {
    const { start, end } = dayBounds("America/New_York", new Date(date));
    assert.equal(end - start, hours * 3600);
  }
});

test("scoped key lifecycle, owner boundaries and atomic writes", async (t) => {
  const DB = await setup(t);
  const app = new Hono();
  app.use("*", async (c, next) => {
    const raw = c.req.header("authorization"),
      token = raw ? await bearer(DB, raw) : null;
    c.set("uid", raw ? token?.user_id || 0 : 1);
    c.set("token", token);
    await next();
  });
  app.route("/", api);
  const events: string[] = [];
  let success = false;
  const call = async (
    method: string,
    path: string,
    status: number,
    key = "",
    input?: unknown,
  ) => {
    const r = await app.request(
      "/api/" + path,
      {
        method,
        headers: key ? { authorization: key } : {},
        body: JSON.stringify(input),
      },
      { DB },
    );
    events.push(method + " " + path + " " + r.status);
    const raw = await r.text();
    assert.equal(r.status, status, raw);
    return JSON.parse(raw);
  };
  try {
    const migrated = "scry_test_agent_legacy";
    await DB.prepare(
      "INSERT INTO agent_tokens(user_id,name,token_hash,can_add,created_at) VALUES(2,?,?,1,0)",
    )
      .bind("old", createHash("sha256").update(migrated).digest("hex"))
      .run();
    const { key } = await call("POST", "keys", 201, "", {
      name: "Writer",
      can_add: true,
    });
    const reader = (await call("POST", "keys", 201, "", { name: "Reader" }))
      .key;
    const input = {
      items: [
        {
          question: "What is the SI unit of force?",
          idea: "Physics",
          answer: "The newton",
          relatedTags: ["force"],
        },
        { question: "How much force?", answer: "2N", idea: "Physics" },
      ],
    };
    await call("POST", "v1/items", 403, reader, input);
    await call("POST", "keys", 403, key, { name: "invalid" });
    await call("GET", "settings", 403, reader);
    await call("POST", "v1/items", 400, key, { items: [...input.items, null] });
    assert.equal((await call("GET", "v1/stats", 200, key)).library.items, 0);
    const { ids } = await call("POST", "v1/items", 201, key, input);
    assert.equal(ids.length, 2);
    const path = "v1/items/" + ids[0];
    await call("GET", path, 404, migrated);
    await call("PATCH", path, 404, migrated, { answer: "No" });
    await call("DELETE", path, 404, migrated);
    assert.equal(
      (await call("GET", "v1/items?q=unit+force", 200, reader)).total,
      1,
    );
    assert.equal((await call("GET", "v1/ideas", 200, key)).ideas[0].items, 2);
    assert.equal((await call("GET", path, 200, reader)).related.length, 1);
    await call("PATCH", path, 400, key, { answer: null });
    await call("PATCH", path, 422, key, { question: " " });
    await call("PATCH", path, 200, key, {
      answer: "One newton",
      idea: "Forces",
    });
    await call("POST", path + "/snooze", 200, key);
    await call("DELETE", path, 200, key);
    await call("GET", path, 404, key);
    assert.equal((await call("GET", "v1/removed", 200, key)).removed.length, 1);
    await call("POST", path + "/restore", 200, key);
    assert.equal(
      (await call("GET", path, 200, reader)).item.answer,
      "One newton",
    );
    const history = (await call("GET", "v1/history", 200, key)).events;
    assert.ok(
      history.length > 2 && history.every((e) => e.actor === "agent:Writer"),
    );
    await call("POST", "v1/starter-sets/ozymandias", 201, key);
    await call("POST", "v1/starter-sets/ozymandias", 200, key);
    assert.equal((await call("GET", "v1/items", 200, key)).total, 16);
    await call("PATCH", "settings", 200, "", { theme: "dark" });
    await call("POST", "draft", 503, "", { query: "Mechanics" });
    const data = await call("GET", "v1/export", 200, key);
    assert.equal(data.tables.items.length, 16);
    assert.ok(!JSON.stringify(data).includes("token_hash"));
    const list = (await call("GET", "keys", 200)).keys;
    assert.equal(list.length, 2);
    await call("DELETE", "keys/" + list[0].id, 200);
    await call("GET", "v1/stats", 401, key);
    await call("GET", "v1/stats", 200, reader);
    success = true;
  } finally {
    if (process.env.API_HISTORY)
      writeFileSync(
        process.env.API_HISTORY,
        JSON.stringify(
          { model: "scoped-library", events, passed: success },
          null,
          2,
        ),
      );
  }
});

test("parallel holds cannot spend the same allowance", async (t) => {
  const DB = await setup(t);
  await DB.prepare(
    "UPDATE subscriptions SET allowance_micros=10000 WHERE user_id=1",
  ).run();
  const events: string[] = [];
  const run = () =>
    metered(DB, 1, "judge", async () => {
      events.push("dispatched");
      return Response.json({
        model: "fixture",
        usage: { cost: 0.005, prompt_tokens: 5, completion_tokens: 10 },
      });
    });
  let success = false;
  try {
    const codes = (await Promise.all([run(), run()]))
      .map((r) => r.status)
      .sort();
    events.push(codes.join(","));
    assert.deepEqual(codes, [200, 402]);
    assert.equal(
      await DB.prepare(
        "SELECT period_used_micros FROM subscriptions WHERE user_id=1",
      ).first("period_used_micros"),
      5000,
    );
    assert.equal(
      await DB.prepare("SELECT count(*) n FROM reservations").first("n"),
      0,
    );
    assert.equal(
      await DB.prepare("SELECT count(*) n FROM usage").first("n"),
      1,
    );
    success = true;
  } finally {
    if (process.env.METER_HISTORY)
      writeFileSync(
        process.env.METER_HISTORY,
        JSON.stringify(
          { model: "allowance-hold", events, passed: success },
          null,
          2,
        ),
      );
  }
});

test("preview drafting sends notes only to its generative model and requires explicit approval", async (t) => {
  const DB = await setup(t);
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.set("uid", 1);
    c.set("token", null);
    await next();
  });
  app.route("/", api);
  const data = {
    items: [
      {
        idea: "Optics",
        question: "What is dispersion?",
        answer: "Wavelength-dependent refraction.",
      },
    ],
  };
  const send = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (String(url) !== "https://openrouter.ai/api/v1/chat/completions")
      return send(url, init);
    const { model, messages } = JSON.parse(String(init.body));
    assert.equal(model, "google/gemini-helium");
    assert.equal(messages[1].content, "Optics");
    return Response.json({
      model,
      usage: { cost: 0.002 },
      choices: [{ message: { content: JSON.stringify(data) } }],
    });
  });
  const draft = async (query: string) =>
    app.request(
      "/api/draft",
      { method: "POST", body: JSON.stringify({ query }) },
      { DB, PREVIEW: "1", AI_KEY: "test" },
    );
  assert.equal((await draft("🌍".repeat(4000))).status, 422);
  assert.deepEqual(await (await draft("Optics")).json(), {
    ...data,
    model: "google/gemini-helium",
    served_model: "google/gemini-helium",
  });
  assert.equal(await DB.prepare("SELECT count(*) n FROM items").first("n"), 0);
});

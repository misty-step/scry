import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { Hono } from "hono";
import { gen, property, registerProfile } from "@anomaly/tear/pbt";
import { setup } from "./api-fixture.mts";
import api from "../src/api.ts";
import study from "../src/study.ts";

const secret = "DO_NOT_RETURN_THIS_PERSONAL_TOKEN";
async function fixture(t: TestContext, PREVIEW = "1") {
  const DB = await setup(t);
  for (const sql of readFileSync(
    new URL("../migration/readwise.sql", import.meta.url),
    "utf8",
  )
    .split(/;\s*\n/)
    .filter((s) => s.trim()))
    await DB.prepare(sql).run();
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.set("uid", Number(c.req.header("user")));
    c.set("token", c.req.header("agent") ? { can_add: 1 } : null);
    await next();
  });
  app.route("/", study);
  app.route("/", api);
  function learner(user = 1, agent = false) {
    return async (path = "", data?: unknown, status = 200) => {
      const r = await app.request(
        "/api/" + (path.startsWith(":") ? path.slice(1) : "readwise" + path),
        {
          headers: { user: String(user), ...(agent ? { agent: "yes" } : {}) },
          method: data === "delete" ? "DELETE" : data ? "POST" : "GET",
          body: data && data !== "delete" ? JSON.stringify(data) : undefined,
        },
        { DB, AUTH_SECRET: "s".repeat(40), PREVIEW },
      );
      const text = await r.text();
      assert(!text.includes(secret));
      assert.equal(r.status, status, text.slice(0, 200));
      return JSON.parse(text);
    };
  }
  return { DB, learner };
}

test("production Readwise: scoped credentials, paging, cursor, errors and stale responses", async (t) => {
  const { DB, learner } = await fixture(t, "0");
  const a = learner(),
    b = learner(2);
  await learner(0)("", undefined, 401);
  await learner(1, true)("", undefined, 403);
  let status = 204,
    fail = 0,
    edit = false,
    disconnect = false;
  const urls: URL[] = [];
  t.mock.method(globalThis, "fetch", async (req: Request) => {
    const u = new URL(req.url);
    urls.push(u);
    assert.equal(u.origin, "https://readwise.io");
    assert.equal(req.redirect, "manual");
    assert.equal(req.headers.get("authorization"), "Token " + secret);
    if (u.pathname === "/api/v2/auth/")
      return new Response(status === 204 ? null : secret, { status });
    assert.equal(u.pathname, "/api/v2/export/");
    if (disconnect) await a("", "delete");
    const page = u.searchParams.get("pageCursor");
    if (page && fail) {
      if (fail === 500) throw Error(secret);
      return new Response(secret, { status: fail });
    }
    return Response.json({
      nextPageCursor: page ? null : "second",
      results: [
        {
          user_book_id: 4,
          title: "An essay",
          author: "Author",
          source_url: "javascript:alert(1)",
          highlights: [
            {
              id: page ? 6 : 5,
              text: edit ? "The new words." : "The old words.",
              note: "A note.",
            },
          ],
        },
      ],
    });
  });
  await a("", { token: secret });
  assert.equal((await b()).connected, false);
  const sealed = await DB.prepare(
    "SELECT sealed FROM readwise_connections",
  ).first("sealed");
  assert(!String(sealed).includes(secret));
  for (const code of [401, 429]) {
    status = code;
    await a("", { token: secret }, code === 401 ? 422 : 429);
    assert.equal(
      await DB.prepare("SELECT sealed FROM readwise_connections").first(
        "sealed",
      ),
      sealed,
    );
  }
  for (const code of [401, 429, 500]) {
    fail = code;
    await a("/sync", {}, code === 401 ? 422 : code === 429 ? 429 : 502);
    assert.equal((await a()).synced_at, null);
    if (code === 401) {
      assert.equal((await a()).needs_token, true);
      assert.equal(
        await DB.prepare("SELECT sealed FROM readwise_connections").first(
          "sealed",
        ),
        null,
      );
      status = 204;
      await a("", { token: secret });
    }
    assert.equal((await a(":v1/items")).items.length, 0);
  }
  fail = 0;
  const first = await a("/sync", {});
  assert.equal(first.added, 2);
  assert(!urls.at(-1)?.searchParams.has("updatedAfter"));
  edit = true;
  const second = await a("/sync", {});
  assert.equal(second.updated, 2);
  assert.equal(urls.at(-1)?.searchParams.get("updatedAfter"), first.synced_at);
  assert.equal(urls.at(-1)?.searchParams.get("pageCursor"), "second");
  const cards = (await a(":v1/items")).items;
  assert.equal(cards.length, 2);
  assert.equal(cards[0].readwise.text, "The new words.");
  assert.match(cards[0].readwise.url, /^https:/);
  await a(":keys");
  await a(":v1/export");
  await a(":settings");
  status = 204;
  await b("", { token: secret });
  assert.equal((await b("/sync", {})).added, 2);
  assert.equal((await a(":v1/items")).items.length, 2);
  disconnect = true;
  await a("/sync", {}, 409);
  assert.equal((await a()).connected, false);
  assert.equal((await b()).connected, true);
});

test("Readwise history preserves reviewed highlights", async (t) => {
  const { DB, learner } = await fixture(t);
  let user = 2;
  const dir = mkdtempSync(tmpdir() + "/readwise-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  registerProfile("local-d1", { totalGenerationTimeoutMs: 120000 });
  const model = property(
    gen.array(
      gen.constantFrom("sync", "replace", "disconnect", "overlap", "bad"),
      { minLength: 1, maxLength: 6 },
    ),
    async (actions) => {
      user++;
      await DB.batch([
        DB.prepare(
          "INSERT INTO users(id,email,auth_subject,created_at) VALUES(?1,?1,?1,1)",
        ).bind(user),
        DB.prepare(
          "INSERT INTO subscriptions(user_id,customer_ref,subscription_ref,status,period_start,period_end,allowance_micros) VALUES(?1,?1,?1,'active',1,5,500000)",
        ).bind(user),
      ]);
      const call = learner(user);
      const connect = () => call("", { token: "demo-private" });
      const sync = () => call("/sync", {});
      await connect();
      const { item_id } = await sync();
      const card = async () => call(":v1/items/" + item_id);
      const { current } = await call(":v1/due");
      assert.equal(current.id, item_id);
      await call(
        ":v1/reviews",
        { item_id, answer: (await card()).item.answer },
        201,
      );
      const before = await card();
      assert.equal(before.item.schedule.reps, 1);
      assert(before.item.schedule.stability_days > 0);
      let count = 1,
        delta = true;
      for (const action of actions) {
        if (action === "disconnect" || action === "replace") {
          if (action === "disconnect") {
            await call("", "delete");
            await call("/sync", {}, 409);
          }
          await connect();
          delta = false;
        } else if (action === "bad") {
          await call("", { token: "invalid" }, 422);
          await call("", { token: "limited" }, 429);
        } else {
          if (action === "overlap") {
            const both = await Promise.allSettled([sync(), sync()]);
            assert(both.some((r) => r.status === "fulfilled"));
            for (const r of both)
              if (r.status === "rejected") assert.equal(r.reason.actual, 409);
          } else await sync();
          if (delta) count = 2;
          assert.equal(
            (await card()).item.readwise.note,
            delta
              ? "A reminder to eat before I sit down to write."
              : "The body matters, too.",
          );
          delta = true;
        }
        const after = await card();
        assert.deepEqual(after.item.schedule, before.item.schedule);
        assert.deepEqual(after.history, before.history);
        const items = (await call(":v1/items")).items;
        assert.equal(items.length, count);
        assert.equal(new Set(items.map((i) => i.external_id)).size, count);
        assert.equal(new Set(items.map((i) => i.idea_id)).size, 1);
      }
    },
  );
  let report;
  try {
    report = await model.run({
      seed: 725,
      maxRuns: 20,
      // Each trial makes multiple HTTP requests and real local D1 transactions.
      slowCaseMs: 10000,
      profile: "local-d1",
      testId: "readwise",
      failureDir: dir,
      replay: process.env.TEAR_REPLAY,
    });
  } catch (e) {
    report = e.propertyReport;
    throw e;
  } finally {
    if (process.env.TEAR_SUMMARY && report)
      writeFileSync(
        process.env.TEAR_SUMMARY,
        JSON.stringify(
          {
            kind: "tear",
            model: "Readwise",
            invariants: [
              "one card per learner and highlight",
              "same source topic",
              "disconnect blocks sync",
              "review history and FSRS unchanged on edit",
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

test("large Reader library commits all chunks and the cursor together", async (t) => {
  const { DB, learner } = await fixture(t, "0");
  const call = learner();
  const books = Array.from({ length: 210 }, (_, i) => ({
    user_book_id: i + 1,
    title: "Shared title",
    author: "Author " + i,
    highlights: [{ id: i + 1, text: "One small step for a reader." }],
  }));
  t.mock.method(globalThis, "fetch", async (req: Request) =>
    req.url.endsWith("/auth/")
      ? new Response(null, { status: 204 })
      : Response.json({ nextPageCursor: null, results: [...books, books[0]] }),
  );
  await call("", { token: secret });
  await DB.prepare(
    `CREATE TRIGGER reject_late BEFORE INSERT ON items WHEN NEW.source->>'external_id'='210'
    BEGIN SELECT RAISE(ABORT,'late failure'); END`,
  ).run();
  await call("/sync", {}, 502);
  assert.equal((await call()).synced_at, null);
  assert.equal((await call(":v1/items")).total, 0);
  assert.equal((await call(":v1/ideas")).ideas.length, 0);
  await DB.prepare("DROP TRIGGER reject_late").run();
  assert.equal((await call("/sync", {})).added, 210);
  const same = await call("/sync", {});
  assert.equal(same.added + same.updated, 0);
  assert.equal((await call(":v1/items")).total, 210);
  assert.equal((await call(":v1/ideas")).ideas.length, 210);
});

test("sample library: failures during sync preserve cards and the last success across replacement", async (t) => {
  const { learner } = await fixture(t);
  const a = learner();
  await a("", { token: "demo-books" });
  const initial = await a("/sync", {});
  for (const [token, status] of [
    ["demo-limited", 429],
    ["demo-offline", 502],
    ["demo-revoked", 422],
  ] as const) {
    await a("", { token });
    assert.equal((await a()).synced_at, initial.synced_at);
    await a("/sync", {}, status);
    const state = await a();
    assert.equal(state.needs_token, status === 422);
    assert.equal(state.connected, status !== 422);
    assert.equal(state.synced_at, initial.synced_at);
    assert.equal((await a(":v1/items")).total, 1);
  }
  await a("", { token: "demo-recovered" });
  assert.equal((await a()).needs_token, false);
  assert.equal((await a("/sync", {})).added, 0);
});

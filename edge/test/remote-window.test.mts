import { test } from "node:test";
import { strict as assert } from "node:assert";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sample } from "../migration/sample.mts";
import { local, remote } from "../migration/cli.mts";
import { fence } from "../migration/fence.mts";
import { execute } from "../migration/window.mts";

// Exercise the private HTTP adapters against local storage, never the network.
test("operator transport: failed provider gate writes nothing, paginated R2 inventory must be complete", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "operator-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  sample(join(dir, "source.db"));
  const db = new DatabaseSync(join(dir, "source.db"));
  db.exec(
    "UPDATE subscriptions SET subscription_ref='sub_A',customer_ref='cus_A' WHERE user_id=10",
  );
  db.close();
  const source = await fence(dir, join(dir, "source.db"));
  t.after(() => source.close());
  const backend = await local();
  t.after(() => backend.dispose());

  const account = "a".repeat(32),
    id = "b".repeat(36),
    bucket = "scry-import-operator";
  process.env.CLOUDFLARE_ACCOUNT_ID = account;
  process.env.CLOUDFLARE_API_TOKEN = "test";
  const credentials = {
    STRIPE_SECRET_KEY: "rk_live_fixture",
    STRIPE_PRICE_ID: "price_A",
  };
  let accepted = false,
    extra = false,
    writes = 0,
    uploads = 0;
  const cf = "https://api.cloudflare.com/client/v4/accounts/" + account;
  const stripe = "https://api.stripe.com/v1/subscriptions/sub_A";
  const d1 = cf + "/d1/database/" + id;
  const r2 = cf + "/r2/buckets/" + bucket;
  const original = globalThis.fetch;
  const respond = (result: unknown) => Response.json({ success: true, result });
  t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo, init: RequestInit = {}) => {
      const url = typeof input === "string" ? input : input.url;
      if (/^http:\/\/(localhost|127\.0\.0\.1):/.test(url))
        return original(input, init);
      assert.equal(init.redirect, "error");
      if (url === stripe) {
        assert.equal(init.method, "GET");
        return Response.json({
          id: "sub_A",
          customer: "cus_A",
          status: "active",
          livemode: accepted,
          current_period_end: 5,
          cancel_at_period_end: false,
          items: {
            has_more: false,
            data: [{ price: { id: "price_A" }, quantity: 1 }],
          },
        });
      }
      assert.equal(
        new Headers(init.headers).get("authorization"),
        "Bearer test",
      );
      if (url === d1) return respond({ name: bucket });
      if (url === r2 + "/domains/managed") return respond({ enabled: false });
      if (url === r2 + "/domains/custom") return respond({ domains: [] });
      if (url === d1 + "/query") {
        const { sql, params } = JSON.parse(String(init.body));
        if (!/^(SELECT|PRAGMA)/.test(sql)) writes++;
        return respond([
          { success: true, results: await backend.run(sql, params[0]) },
        ]);
      }
      if (url.startsWith(r2 + "/objects?")) {
        if (url.includes("cursor=next"))
          return respond([{ key: "private/10/library.json" }]);
        const result = [];
        for await (const key of backend.images.list()) result.push({ key });
        return Response.json({
          success: true,
          result,
          result_info: { is_truncated: extra, cursor: extra ? "next" : "" },
        });
      }
      assert(url.startsWith(r2 + "/objects/private/10/images/"));
      const key = url.slice((r2 + "/objects/").length);
      if (init.method === "PUT") {
        uploads++;
        assert.equal(new Headers(init.headers).get("if-none-match"), "*");
        await backend.images.put(key, init.body as Uint8Array);
        return respond({});
      }
      const data = await backend.images.read(key);
      return data ? new Response(data) : new Response(null, { status: 404 });
    },
  );
  const target = await remote(id, bucket);
  await assert.rejects(
    execute("sync", source, target, credentials),
    /entitlement mismatch/,
  );
  assert.equal(writes + uploads, 0);
  accepted = true;
  const result = await execute("sync", source, target, credentials);
  assert.equal(result.stripeVerified, 1);
  assert.equal(uploads, 1);
  const completed = writes;
  extra = true;
  await assert.rejects(
    execute("rollback", source, target, credentials),
    /unexpected private object/,
  );
  assert.equal(writes, completed);
  assert.equal(uploads, 1);
});

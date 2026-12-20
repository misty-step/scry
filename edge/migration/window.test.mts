import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { sample } from "./sample.mts";
import { fence } from "./fence.mts";
import { execute } from "./window.mts";
import { local } from "./cli.mts";

test("final sync: fence the writer, keep the last review and refuse stale rollback", async (t) => {
  const events: string[] = [];
  if (process.env.WINDOW_HISTORY)
    t.after(() =>
      writeFileSync(
        process.env.WINDOW_HISTORY!,
        JSON.stringify(
          {
            model: "fenced-final-sync",
            invariant:
              "No stale rollback and no second writer during final sync",
            fixture: true,
            variant: process.env.MIGRATION_VARIANT ?? "original",
            events,
            passed: t.passed,
          },
          null,
          2,
        ),
      ),
    );
  const work = mkdtempSync(join(tmpdir(), "scry-window-"));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const file = join(work, "go.db");
  sample(file);
  const api = new DatabaseSync(file);
  t.after(() => api.close());
  api.exec(
    "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; BEGIN IMMEDIATE",
  );
  await assert.rejects(fence(work, file), /unavailable/);
  api.exec(
    "INSERT INTO reviews(id,user_id,item_id,at,answer,verdict,reason) VALUES(42,10,2,14,'Last answer','right','Agrees');COMMIT;",
  );
  events.push("busy source refused, then last review committed to WAL");
  const source = await fence(work, file);
  t.after(() => source.close());
  assert.throws(() => api.exec("BEGIN IMMEDIATE"), /locked/);
  events.push("independent writer blocked");
  const target = await local();
  t.after(() => target.dispose());
  const call = (cmd: string) => execute(cmd, source, target);
  await assert.rejects(call("rollback"), /no verified destination/);
  const first = await call("sync");
  assert.equal(first.counts.reviews, 2);
  assert.equal(first.imageCount, 1);
  assert.equal(first.stripeVerified, null);
  assert.equal((await call("sync")).manifest, first.manifest);
  assert.equal((await call("auth")).authInstalled, true);
  assert.equal((await call("auth")).manifest, first.manifest);
  assert.equal((await call("rollback")).rollback, "unchanged-data-only");
  events.push(
    "last review preserved; retry, auth install and unchanged rollback checked",
  );
  await target.run(
    "UPDATE subscriptions SET allowance_micros=1 WHERE user_id=10",
  );
  await assert.rejects(call("rollback"), /checksum mismatch: subscriptions/);
  await target.run(
    "UPDATE subscriptions SET allowance_micros=50000 WHERE user_id=10",
  );
  events.push("same-count entitlement drift refused");
  const key = "private/10/library.json";
  await target.images.put(key, new Uint8Array([1]));
  await assert.rejects(call("rollback"), /unexpected private object/);
  await target.env.BUCKET.delete(key);
  events.push("new backup refused");
  await target.run(
    "INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES ('first','Test','one@example.test',1,1,1)",
  );
  events.push("new Better Auth account created after cutover");
  await assert.rejects(call("rollback"), /new sign-in data/);
  events.push("new account blocked reversal");
  source.close();
  for (let n = 0; n < 100 && source.alive(); n++) await sleep(20);
  assert.equal(source.alive(), false);
  await assert.rejects(call("verify"), /source fence/);
  api.exec("UPDATE items SET prompt='after release' WHERE id=2");
  await assert.rejects(fence(work, file), /source fence or snapshot changed/);
  events.push("writer restored only after unlock; stale snapshot rejected");
});

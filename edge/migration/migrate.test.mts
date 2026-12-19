import { URL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { local } from "./cli.mts";
import { migrate } from "./migrate.mts";

function fixture(file: string) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL");
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  db.exec(`
 CREATE TABLE sessions (token_hash TEXT);
 CREATE TABLE local_credentials (password_hash TEXT);
 INSERT INTO sessions VALUES('not for import');
 INSERT INTO local_credentials VALUES('not for import');
 INSERT INTO users(id,email,auth_subject,created_at) VALUES(10,'One@example.test','old-id',100),(11,'two@example.test','alt-id',101),(35,'gone@example.test','deleted',102);
 DELETE FROM users WHERE id=35;
 INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth_secret) VALUES(10,'test','device','key');
 INSERT INTO subscriptions(user_id,customer_ref,subscription_ref,status,period_start,period_end,allowance_micros) VALUES(10,'cus_test','sub_test','active',1,5,50000);
 INSERT INTO processed_events VALUES('evt_test',999);
 INSERT INTO ideas(id,user_id,title,created_at) VALUES(70,10,'Optics',2);
 INSERT INTO ideas(id,user_id,parent_id,title,created_at) VALUES(50,10,70,'Refraction',3);
 INSERT INTO variant_groups VALUES(7,10,50);
 INSERT INTO items(id,user_id,idea_id,prompt,answer,created_at,due_at,stability,variant_group_id) VALUES(2,10,50,'Why?','Light bends',5,9,0.323187294152736,7);
 INSERT INTO learning_resources(id,user_id,item_id,kind,title,body,created_at) VALUES(90,10,2,'article','Café ☕','source',8);
 UPDATE items SET source_material_id=90 WHERE id=2;
 INSERT INTO reviews(id,user_id,item_id,at,answer,verdict,reason) VALUES(41,10,2,12,'Light bends','right','Agrees');
 INSERT INTO feedback(user_id,note,path,card_ref,screenshot_png,created_at) VALUES(10,'note','/','','',11);
 UPDATE feedback SET screenshot_png=zeroblob(524288);
 INSERT INTO agent_tokens(user_id,name,token_hash,can_add,created_at,revoked_at) VALUES(10,'write','hash1',1,2,0),(11,'read','hash2',0,2,7);
 WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<300)
 INSERT INTO usage(user_id,at,kind,cost_micros) SELECT 10,i,'judge',1 FROM n;
 `);
  db.prepare("UPDATE users SET about=? WHERE id=10").run(
    "'; DROP TABLE users; --\0still here",
  );
  db.close();
}

test("replay interrupted import, verify all tables, reject same-count drift", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "scry-migration-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "fixture.db");
  fixture(file);
  const source = readFileSync(file);
  const db = await local();
  const { run } = db;
  t.after(() => db.dispose());
  const events: string[] = [];
  let corruptionDetected = false;
  try {
    let interrupted = false;
    await assert.rejects(
      migrate(file, async (sql, arg) => {
        if (sql.startsWith('INSERT INTO "reviews"')) {
          interrupted = true;
          throw new Error("test interruption");
        }
        return run(sql, arg);
      }),
      /test interruption/,
    );
    assert.equal(interrupted, true);
    events.push("interrupted before reviews");
    const proof = await migrate(file, run);
    events.push("resumed");
    assert.deepEqual(proof.source, proof.destination);
    assert.equal(proof.source.usage.count, 300);
    assert.equal(proof.source.users.count, 2);
    assert.equal(proof.source.agent_tokens.count, 2);
    assert.equal(proof.source.reviews.count, 1);
    assert.equal(proof.source.subscriptions.count, 1);
    assert.equal(proof.source.push_subscriptions.count, 0);
    assert.deepEqual(proof.excludedRows, {
      sessions: 1,
      local_credentials: 1,
      push_subscriptions: 1,
    });
    assert.deepEqual(readdirSync(dir), ["fixture.db"]);
    assert.deepEqual(
      await run(
        "SELECT name FROM sqlite_master WHERE name IN ('sessions','local_credentials')",
      ),
      [],
    );
    assert.deepEqual(
      await run("SELECT seq FROM sqlite_sequence WHERE name='users'"),
      [{ seq: 35 }],
    );
    assert.deepEqual(readFileSync(file), source);
    const replay = await migrate(file, async (sql, arg) => {
      assert.match(sql, /^(SELECT|PRAGMA)/);
      return run(sql, arg);
    });
    assert.equal(replay.replay, true);
    events.push("read-only replay");
    if (process.env.MIGRATION_PROOF)
      writeFileSync(
        process.env.MIGRATION_PROOF,
        JSON.stringify({ ...proof, fixture: true }, null, 2),
      );
    await run("UPDATE agent_tokens SET can_add=1 WHERE user_id=11");
    events.push("changed one token scope; same count");
    await assert.rejects(migrate(file, run), /checksum mismatch: agent_tokens/);
    corruptionDetected = true;
    events.push("scope corruption detected");
    const changed = new DatabaseSync(file);
    changed.exec("UPDATE users SET about='changed' WHERE id=11");
    changed.close();
    await assert.rejects(migrate(file, run), /different snapshot/);
    events.push("refused different snapshot");
  } finally {
    if (process.env.MIGRATION_HISTORY)
      writeFileSync(
        process.env.MIGRATION_HISTORY,
        JSON.stringify(
          {
            model: "snapshot-replay",
            fixture: true,
            variant: process.env.MIGRATION_VARIANT ?? "original",
            invariant:
              "Never accept changed key permissions as a valid replay even with identical table counts",
            events,
            corruptionDetected,
            passed: events.at(-1) === "refused different snapshot",
          },
          null,
          2,
        ),
      );
  }
});

test("refuse a non-empty destination before writing", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "scry-refuse-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "fixture.db");
  fixture(file);
  await assert.rejects(
    migrate(file, async (sql) => {
      assert.match(sql, /^SELECT/);
      return [{ name: "private" }];
    }),
    /destination is not empty/,
  );
});

test("reject cross-owner references before any D1 query", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "scry-cross-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "fixture.db");
  fixture(file);
  const db = new DatabaseSync(file);
  db.exec("UPDATE items SET user_id=11 WHERE id=2");
  db.close();
  await assert.rejects(
    migrate(file, async () => assert.fail("unexpected D1 query")),
    /cross-owner reference/,
  );
});

import { fixture } from "./sample.mts";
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

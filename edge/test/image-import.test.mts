import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { local } from "../migration/cli.mts";
import { migrate } from "../migration/migrate.mts";
import { remoteImages } from "../migration/remote-images.mts";
import { imageKey, digest } from "../src/images.ts";
import api from "../src/api.ts";

test("live library: resume after R2 write, check the bytes, preserve the last good export", async (t) => {
  const events: string[] = [];
  if (process.env.IMAGE_HISTORY)
    t.after(() =>
      writeFileSync(
        process.env.IMAGE_HISTORY!,
        JSON.stringify(
          {
            model: "private-image-recovery",
            fixture: true,
            variant: process.env.MIGRATION_VARIANT ?? "original",
            invariant:
              "A changed private object must not pass verification or replace the last good backup",
            events,
            passed: t.passed,
          },
          null,
          2,
        ),
      ),
    );
  const dir = mkdtempSync(join(tmpdir(), "scry-objects-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "closed.sqlite");
  const source = new DatabaseSync(file);
  for (const name of ["schema", "live"])
    source.exec(
      readFileSync(
        new URL("../migration/" + name + ".sql", import.meta.url),
        "utf8",
      ),
    );
  source.exec(`
    CREATE TABLE _litestream_seq (id INTEGER PRIMARY KEY,seq INTEGER);
    INSERT INTO _litestream_seq VALUES (1,77);
    CREATE TABLE _litestream_lock (id INTEGER);
    INSERT INTO users(id,email,auth_subject,created_at) VALUES (10,'a@example.test','A',1),(11,'b@example.test','B',1);
    INSERT INTO ideas(id,user_id,title,created_at,topic_focus) VALUES(5,10,'Optics',2,1);
    INSERT INTO items(id,user_id,idea_id,prompt,answer,created_at,due_at) VALUES(9,10,5,'Why?','Bending light',5,9);
    INSERT INTO reviews(id,user_id,item_id,at,answer,verdict,reason) VALUES(41,10,9,12,'Light bends','right','Agrees');
    INSERT INTO kept_questions VALUES(3,10,41,'What else bends light?',33);
    INSERT INTO application_checks(user_id,version,comparison,predict,started_at) VALUES(10,'v1',1,1,1);
    INSERT INTO split_settings VALUES(10,4,0,50,1);
    INSERT INTO question_splits(user_id,item_id,original,revision,idea,state,source,created,changed) VALUES(10,9,'why','1',5,'suggested','user',12,12);
    INSERT INTO visual_image_jobs(user_id,request_hash,estimated_cost_cents,created_at) VALUES(10,'waiting',1,1);
  `);
  const png = Buffer.alloc(2_784_840, 42);
  source
    .prepare(
      "INSERT INTO visual_image_jobs(user_id,request_hash,estimated_cost_cents,created_at,data) VALUES(10,'picture',1,1,?)",
    )
    .run(png);
  source.close();
  const { run, images, env, dispose } = await local();
  t.after(() => dispose());
  await assert.rejects(
    migrate(file, async () => assert.fail("wrote without R2")),
    /private R2 binding required/,
  );
  const key = imageKey("10", digest(png));
  await assert.rejects(
    migrate(file, run, {
      ...images,
      put: async (k, data) => {
        await images.put(k, data);
        throw Error("interrupted");
      },
    }),
    /interrupted/,
  );
  events.push("interrupted after object creation");
  const proof = await migrate(file, run, {
    ...images,
    put: async () => assert.fail("overwrote object"),
  });
  assert.equal(proof.imageCount, 1);
  assert.deepEqual(proof.source, proof.destination);
  assert.deepEqual(await run("SELECT topic_focus FROM ideas"), [
    { topic_focus: 1 },
  ]);
  assert.deepEqual(
    await run(
      "SELECT count(data) n,count(r2_sha256) refs FROM visual_image_jobs",
    ),
    [{ n: 0, refs: 1 }],
  );
  assert.equal(await env.BUCKET.get(imageKey("11", digest(png))), null);
  events.push("resumed without overwrite; all digests matched");
  let owner = 10;
  const app = new Hono();
  app.onError((_, c) => c.json({ error: "unavailable" }, 500));
  app.use("*", async (c, next) => {
    c.set("uid", owner);
    c.set("token", null);
    await next();
  });
  app.route("/", api);
  const request = (method: string) =>
    app.request("/api/backup", { method }, env);
  assert.equal((await request("POST")).status, 200);
  const original = await (await request("GET")).text();
  const tables = JSON.parse(original).tables;
  assert.equal(tables.kept_questions.length, 1);
  assert.equal(tables.question_splits.length, 1);
  assert.equal(tables.application_checks.length, 1);
  assert.equal(tables.split_settings.length, 1);
  assert.equal(
    tables.visual_image_jobs.find((j: any) => j.request_hash === "picture")
      .data,
    png.toString("base64"),
  );
  assert.equal(
    tables.visual_image_jobs.find((j: any) => j.request_hash === "waiting")
      .data,
    null,
  );
  assert(!original.includes("r2_sha256"));
  owner = 11;
  assert.equal((await request("GET")).status, 404);
  owner = 10;
  events.push("owner recovered full export; second owner denied");
  await env.BUCKET.put(key, Buffer.alloc(png.length, 43));
  events.push("changed object without changing size or row counts");
  assert.equal((await request("POST")).status, 500);
  assert.equal(await (await request("GET")).text(), original);
  await assert.rejects(migrate(file, run, images), /image checksum mismatch/);
  events.push("corrupt bytes rejected; previous backup intact");
  await env.BUCKET.delete(key);
  await assert.rejects(migrate(file, run, images), /missing private image/);
  assert.equal((await request("POST")).status, 500);
  assert.equal(await (await request("GET")).text(), original);
  events.push("missing object blocked replay and backup replacement");
});

test("remote image transfer refuses an unrelated, public or unverified bucket", async (t) => {
  const bucket = "scry-import-test";
  let managed: unknown = { enabled: true },
    custom: unknown = { domains: [] };
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return Response.json({
      success: true,
      result: url.endsWith("managed") ? managed : custom,
    });
  });
  const open = (name = bucket) => remoteImages("test", "unused", bucket, name);
  await assert.rejects(open("scry-prod-litestream"), /matching private/);
  assert.equal(calls.length, 0);
  await assert.rejects(open(), /no public access/);
  managed = { enabled: false };
  custom = { domains: [{}] };
  await assert.rejects(open(), /no public access/);
  custom = {};
  await assert.rejects(open(), /no public access/);
  assert(calls.every((path) => path.includes("/domains/")));
});

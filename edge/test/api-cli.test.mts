import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import api, { bearer } from "../src/api.ts";
import study from "../src/study.ts";
import { setup } from "./api-fixture.mts";

const run = promisify(execFile);

test("unmodified Go CLI → library, exact recall and history on local D1", async (t) => {
  const cwd = fileURLToPath(new URL("../../", import.meta.url));
  const dir = mkdtempSync(tmpdir() + "/scry-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const binary = dir + "/scry-cli";
  await run("go", ["build", "-o", binary, "./cmd/scry-cli"], { cwd });
  const DB = await setup(t),
    key = "scry_" + randomBytes(30).toString("base64url");
  await DB.prepare(
    "INSERT INTO agent_tokens(user_id,name,token_hash,can_add,created_at) VALUES(1,?,?,1,0)",
  )
    .bind("cli", createHash("sha256").update(key).digest("hex"))
    .run();
  const app = new Hono();
  app.use("*", async (c, next) => {
    const token = await bearer(
      DB,
      c.req.header("authorization")?.replace(/^Bearer /, "") || "",
    );
    c.set("uid", token?.user_id || 0);
    c.set("token", token);
    await next();
  });
  app.route("/", study);
  app.route("/", api);
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const r = await app.request(
      req.url!,
      {
        method: req.method,
        headers: { authorization: req.headers.authorization || "" },
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      },
      { DB },
    );
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(await r.text());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const address = server.address();
  if (typeof address !== "object" || !address) throw Error("missing address");
  const env = {
    SCRY_API_TOKEN: key,
    SCRY_URL: "http://127.0.0.1:" + address.port,
  };
  async function cli(...args: string[]) {
    const { stdout, stderr } = await run(binary, ["--json", ...args], { env });
    assert.equal(stderr, "");
    assert.ok(!stdout.includes(key));
    return JSON.parse(stdout);
  }
  const card = await cli(
    "items",
    "add",
    "--question",
    "Recite a Delphic maxim",
    "--answer",
    "Know thyself",
    "--idea",
    "Wisdom",
    "--exact",
    "--tag",
    "greek",
  );
  assert.equal(card.added, 1);
  const id = String(card.ids[0]);
  assert.equal(
    (await cli("items", "get", "scry#" + id)).item.answer,
    "Know thyself",
  );
  assert.equal((await cli("items", "search", "Delphic")).total, 1);
  assert.equal((await cli("ideas")).ideas[0].title, "Wisdom");
  assert.equal((await cli("due")).current.id, +id);
  const result = await cli("review", id, "--answer", "Know thyself");
  assert.equal(result.review.verdict, "correct");
  assert.equal((await cli("stats")).reviews.all.total, 1);
  assert.ok(
    (await cli("history", "--item", id)).events.some(
      (e) => e.review_id === result.review.id,
    ),
  );
  await cli("items", "delete", id);
  assert.equal((await cli("removed")).removed[0].id, +id);
  await cli("items", "restore", id);
  assert.equal((await cli("stats")).library.items, 1);
});

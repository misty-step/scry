import { getPlatformProxy } from "wrangler";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { TestContext } from "node:test";

export async function setup(t: TestContext) {
  const {
    env: { DB },
    dispose,
  } = await getPlatformProxy<{ DB: D1Database }>({
    configPath: fileURLToPath(
      new URL("../migration/local.json", import.meta.url),
    ),
    remoteBindings: false,
    envFiles: [],
    persist: false,
  });
  t.after(() => dispose());
  const db = new DatabaseSync(":memory:");
  db.exec(
    readFileSync(new URL("../migration/schema.sql", import.meta.url), "utf8"),
  );
  const ddl = db
    .prepare(
      "SELECT sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' AND sql IS NOT NULL ORDER BY rowid",
    )
    .all();
  db.close();
  await DB.batch(ddl.map((d) => DB.prepare(String(d.sql))));
  await DB.batch([
    DB.prepare(
      "INSERT INTO users(id,email,auth_subject,created_at) VALUES(1,'a@example.test','A',1),(2,'b@example.test','B',1)",
    ),
    DB.prepare(
      "INSERT INTO subscriptions(user_id,customer_ref,subscription_ref,status,period_start,period_end,allowance_micros) VALUES(1,'A','one','active',1,5,500000),(2,'B','two','active',1,5,500000)",
    ),
  ]);
  return DB;
}

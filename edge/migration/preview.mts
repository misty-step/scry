import { next } from "../src/study-engine.ts";
import { URL } from "node:url";
// Fixed synthetic data only. Rehearse the full snapshot import on empty local
// D1 and emit just the base inserts for the existing preview, whose triggers
// already populate derived tables. No snapshot path or remote target input.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { local } from "./cli.mts";
import { migrate } from "./migrate.mts";

const dir = mkdtempSync(join(tmpdir(), "scry-preview-"));
const file = join(dir, "trial.sqlite");
const db = new DatabaseSync(file);
db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
for (let i = 10001; i <= 10064; i++) {
  const status = i % 2 ? "ended" : "active";
  const addr = crypto.randomUUID() + "@legacy.invalid";
  db.prepare(
    "INSERT INTO users(id,email,auth_subject,created_at) VALUES(?,?,?,unixepoch()-864000)",
  ).run(i, addr, "fixture:available:" + i);
  db.exec(`
 INSERT INTO subscriptions(user_id,customer_ref,subscription_ref,status,period_start,period_end,allowance_micros)
 VALUES(${i},'fixture:${i}','legacy:${i}','${status}',unixepoch()-2678400,unixepoch()+${status === "active" ? 2419200 : -86400},500000);
 INSERT INTO ideas(id,user_id,title,created_at) VALUES(${i},${i},'Light and colour',unixepoch()-864000);
 INSERT INTO items(id,user_id,idea_id,prompt,answer,created_at,due_at,reps,stability,difficulty,last_review)
 VALUES(${i},${i},${i},'Why does a prism split white light into colours?','Different wavelengths bend by different amounts.',unixepoch()-864000,unixepoch()-60,1,2,5.1618,unixepoch()-172800);
 INSERT INTO reviews(id,user_id,item_id,at,answer,verdict,reason)
 VALUES(${i},${i},${i},unixepoch()-172800,'Each wavelength refracts differently.','right','Different wavelengths bend by different amounts.');
 `);
}
// A matching checksum cannot prove that an imported card can be reviewed.
for (const row of db
  .prepare(
    "SELECT reps,lapses,stability,difficulty,due_at,last_review FROM items",
  )
  .all()) {
  next(
    row as unknown as Parameters<typeof next>[0],
    "right",
    Math.floor(Date.now() / 1000),
  );
}
db.close();
const target = await local();
try {
  const inserts: string[] = [];
  const proof = await migrate(file, async (sql, arg) => {
    if (
      arg &&
      /^INSERT INTO "(users|subscriptions|ideas|items|reviews)"/.test(sql)
    ) {
      const strict = sql.replace(" ON CONFLICT DO NOTHING", "");
      inserts.push(
        strict.replace("?", () => "'" + arg.replaceAll("'", "''") + "'") + ";",
      );
    }
    return target.run(sql, arg);
  });
  console.error(JSON.stringify(proof));
  console.log(inserts.join("\n"));
} finally {
  await target.dispose();
  rmSync(dir, { recursive: true });
}

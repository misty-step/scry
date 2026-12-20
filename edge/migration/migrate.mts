import { URL, pathToFileURL } from "node:url";
// The snapshot supplies data only. Identifiers, SQL and trigger bodies come
// exclusively from the reviewed schema alongside this file.
import { digest, imageKey, readImage, type ReadImage } from "../src/images.ts";
import { verifyEntitlements } from "./entitlements.mts";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

type Row = Record<string, string | number | null>;
type Query = (sql: string, arg?: string) => Promise<Row[]>;
type Column = { name: string; type: string; pk: number };
type Table = { name: string; columns: Column[] };
type Manifest = Record<string, { count: number; sha256: string }>;
type Definition = { name: string; type: string; sql: string };

const excluded = ["sessions", "local_credentials", "push_subscriptions"];
export type Images = {
  read: ReadImage;
  list: () => AsyncIterable<string>;
  put: (key: string, data: Uint8Array) => Promise<void>;
};
type Destination = { images?: Images; keys: Set<string> };
const jobs = "visual_image_jobs";
const replication = ["_litestream_seq", "_litestream_lock"];
const liveSchema = readFileSync(new URL("./live.sql", import.meta.url), "utf8");
const schema = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
const objects =
  "SELECT type,name,sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' AND sql IS NOT NULL ORDER BY rowid";
const marker = "scry_snapshot";
const deferred = new Map([
  ["items", "source_material_id"],
  ["ideas", "parent_id"],
]);

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
function columns(db: DatabaseSync, name: string) {
  return db.prepare(`PRAGMA table_info("${name}")`).all() as Column[];
}

function plan(source: DatabaseSync) {
  const layout = new DatabaseSync(":memory:");
  try {
    const live = !!source
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='application_checks'",
      )
      .get();
    const definition = schema + (live ? liveSchema : "");
    layout.exec(definition);
    layout.exec(
      "ALTER TABLE visual_image_jobs ADD COLUMN r2_sha256 TEXT CHECK(r2_sha256 IS NULL OR (data IS NULL AND length(r2_sha256)=64))",
    );
    const ddl = layout.prepare(objects).all() as Definition[];
    const tables = ddl
      .filter((o) => o.type === "table")
      .map(({ name }) => ({
        name,
        columns: columns(layout, name).filter(
          (c) => name !== jobs || c.name !== "r2_sha256",
        ),
      }));
    const allowed = new Set([
      ...tables.map((t) => t.name),
      ...excluded,
      ...replication,
    ]);
    const actual = source
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'",
      )
      .all();
    check(
      actual.every((t) => allowed.has(String(t.name))),
      "unexpected snapshot tables; check schema revision",
    );
    check(
      source.prepare("PRAGMA quick_check").get()?.quick_check === "ok",
      "snapshot integrity failed",
    );
    check(
      !source.prepare("PRAGMA foreign_key_check").get(),
      "snapshot has broken references",
    );
    check(
      !source.prepare("SELECT 1 FROM interaction_context").get(),
      "snapshot contains an active write context",
    );
    const ordered: Table[] = [];
    const seen = new Set<string>();
    function visit(t: Table) {
      if (seen.has(t.name)) return;
      seen.add(t.name);
      const found = columns(source, t.name);
      check(
        found.length === t.columns.length &&
          t.columns.every((c) =>
            found.some(
              (d) => d.name === c.name && d.type === c.type && d.pk === c.pk,
            ),
          ),
        "snapshot schema mismatch: " + t.name,
      );
      const refs = layout.prepare(`PRAGMA foreign_key_list("${t.name}")`).all();
      for (const fk of refs) {
        const parent = tables.find((p) => p.name === fk.table)!;
        if (fk.from !== deferred.get(t.name)) visit(parent);
        // SQLite's numeric foreign keys can be valid but cross library boundaries.
        if (
          fk.seq === 0 &&
          [t, parent].every((x) => x.columns.some((c) => c.name === "user_id"))
        ) {
          const join = refs
            .filter((k) => k.id === fk.id)
            .map((k) => `c."${k.from}"=p."${k.to}"`)
            .join(" AND ");
          const mismatch = source
            .prepare(
              `SELECT 1 FROM "${t.name}" c JOIN "${parent.name}" p ON ${join} WHERE c.user_id<>p.user_id LIMIT 1`,
            )
            .get();
          check(!mismatch, "cross-owner reference: " + t.name);
        }
      }
      ordered.push(t);
    }
    tables.forEach(visit);
    return { ddl, tables: ordered, definition };
  } finally {
    layout.close();
  }
}

// Keep integer IDs out of JS number conversion. Hex frames arbitrary bytes,
// including NULs, independently of SQL quotes, encodings and JSON escaping.
function projection(t: Table) {
  return t.columns
    .map(({ name, type }) => {
      const k = '"' + name + '"';
      const value =
        type === "REAL"
          ? k
          : type === "INTEGER"
            ? `CAST(${k} AS TEXT)`
            : `CASE WHEN ${k} IS NOT NULL THEN hex(${k}) END`;
      return `${value} AS ${k}`;
    })
    .join(",");
}

function decode({ type }: Column, index: number) {
  const v = `json_extract(value,'$[${index}]')`;
  if (type === "TEXT") return `CAST(unhex(${v}) AS TEXT)`;
  if (type === "BLOB") return `unhex(${v})`;
  return `CAST(${v} AS ${type})`;
}
function page(t: Table, last?: Row, destination = false) {
  const keys = t.columns.filter((c) => c.pk).sort((a, b) => a.pk - b.pk);
  const tuple = keys.map((c) => 'r."' + c.name + '"').join(",");
  const where = last
    ? `WHERE (${tuple}) > (SELECT ${keys.map(decode)} FROM json_each(?))`
    : "";
  const arg = last
    ? JSON.stringify([keys.map((k) => last[k.name])])
    : undefined;
  // Blob rows are deliberately fetched individually.
  const limit = t.columns.some((c) => c.type === "BLOB") ? 1 : 128;
  return {
    sql: `SELECT ${projection(t)}${destination && t.name === jobs ? ",r2_sha256" : ""} FROM "${t.name}" AS r ${where} ORDER BY ${tuple} LIMIT ${limit}`,
    arg,
    limit,
  };
}

async function scan(
  t: Table,
  q: Query,
  copy?: (rows: Row[]) => Promise<void>,
  destination?: Destination,
) {
  let last: Row | undefined,
    count = 0;
  const digest = createHash("sha256");
  digest.update(JSON.stringify(t.columns.map((c) => [c.name, c.type])) + "\n");
  if (!excluded.includes(t.name))
    for (;;) {
      const { sql, arg, limit } = page(t, last, !!destination);
      const rows = await q(sql, arg);
      for (const row of rows) {
        if (destination && t.name === jobs) {
          check(row.data === null, "unexpected inline image");
          if (row.r2_sha256 !== null) {
            check(destination.images, "private R2 binding required");
            const bytes = await readImage(
              destination.images.read,
              String(row.user_id),
              String(row.r2_sha256),
            );
            destination.keys.add(
              imageKey(String(row.user_id), String(row.r2_sha256)),
            );
            row.data = bytes.toString("hex").toUpperCase();
          }
        }
        const values = t.columns.map((c) => row[c.name]);
        check(
          values.every(
            (v) =>
              v !== undefined && (typeof v !== "number" || Number.isFinite(v)),
          ),
          "invalid values: " + t.name,
        );
        check(
          t.columns.every((c) => !c.pk || row[c.name] != null),
          "missing primary key: " + t.name,
        );
        digest.update(JSON.stringify(values) + "\n");
      }
      count += rows.length;
      if (copy && rows.length) await copy(rows);
      if (rows.length < limit) break;
      last = rows.at(-1);
    }
  return { count, sha256: digest.digest("hex") };
}

async function transfer(
  t: Table,
  read: Query,
  write: Query,
  images?: Images,
  links = false,
) {
  const link = deferred.get(t.name);
  const fields = t.columns.map((c) => '"' + c.name + '"');
  const values = t.columns.map((c, i) =>
    c.name === link ? "NULL" : decode(c, i),
  );
  if (t.name === jobs) {
    fields.push("r2_sha256");
    values.push(`json_extract(value,'$[${t.columns.length}]')`);
  }
  const insert = `INSERT INTO "${t.name}" (${fields})
 SELECT ${values} FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`;
  const restore = `UPDATE "${t.name}" AS dest SET "${link}"=CAST(json_extract(j.value,'$[1]') AS INTEGER)
 FROM json_each(?) j WHERE dest.id=CAST(json_extract(j.value,'$[0]') AS INTEGER) AND dest."${link}" IS NULL`;
  await scan(t, read, async (rows) => {
    const data = links
      ? rows.filter((r) => r[link!] != null).map((r) => [r.id, r[link!]])
      : rows.map((r) => t.columns.map((c) => r[c.name]));
    if (t.name === jobs) {
      // Blob pages contain one row. Write the object before recording its
      // pointer. Resume reuses identical bytes; never replace a bad object.
      const i = t.columns.findIndex((c) => c.name === "data");
      const bytes = data[0][i];
      if (bytes === null) data[0].push(null);
      else {
        check(
          images && typeof bytes === "string",
          "private R2 binding required",
        );
        const raw = Buffer.from(bytes, "hex");
        const hash = digest(raw);
        const key = imageKey(String(rows[0].user_id), hash);
        const prior = await images.read(key);
        if (prior === null) await images.put(key, raw);
        else
          check(
            digest(new Uint8Array(prior)) === hash,
            "existing private image mismatch",
          );
        data[0][i] = null;
        data[0].push(hash);
      }
    }
    if (data.length)
      await write(links ? restore : insert, JSON.stringify(data));
  });
}

async function hashes(tables: Table[], q: Query, destination?: Destination) {
  const totals: Manifest = {};
  for (const t of tables)
    totals[t.name] = await scan(t, q, undefined, destination);
  const seq = await q(
    "SELECT name,CAST(seq AS TEXT) AS n FROM sqlite_sequence ORDER BY name",
  );
  totals.sqlite_sequence = {
    count: seq.length,
    sha256: createHash("sha256")
      .update(JSON.stringify(seq.map((r) => [r.name, r.n])))
      .digest("hex"),
  };
  return totals;
}

function compare(source: Manifest, target: Manifest) {
  for (const [name, expected] of Object.entries(source)) {
    const observed = target[name];
    check(expected.count === observed.count, "count mismatch: " + name);
    check(expected.sha256 === observed.sha256, "checksum mismatch: " + name);
  }
}

// Allow only the reviewed, empty Better Auth schema. Never replay data into
// a signed-in instance or equate schema installation with a successful login.
function authObjects() {
  const auth = new DatabaseSync(":memory:");
  try {
    auth.exec(readFileSync(new URL("../auth.sql", import.meta.url), "utf8"));
    return auth.prepare(objects).all() as Definition[];
  } finally {
    auth.close();
  }
}

export async function migrate(
  file: string,
  run: Query,
  images?: Images,
  live?: NodeJS.ProcessEnv,
  action: "copy" | "verify" | "auth" = "copy",
) {
  file = realpathSync(file);
  check(
    statSync(file).isFile() &&
      !["-shm", "-wal", "-journal"].some((s) => existsSync(file + s)),
    "use a single closed snapshot, not an active database",
  );
  // Even a read-only WAL connection can create -shm and -wal siblings.
  // Only immutable, offline snapshots are supported.
  const db = new DatabaseSync(pathToFileURL(file).href + "?immutable=1", {
    readOnly: true,
  });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN");
    const read: Query = async (sql, arg) =>
      db.prepare(sql).all(...(arg === undefined ? [] : [arg])) as Row[];
    const { ddl, tables, definition } = plan(db);
    const imageCount = Number(
      db.prepare("SELECT count(data) n FROM visual_image_jobs").get()!.n,
    );
    check(images || imageCount === 0, "private R2 binding required");
    const stripeVerified = live ? await verifyEntitlements(db, live) : null;
    const excludedRows: Record<string, number> = {};
    for (const name of excluded) {
      const exists = db
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
        .get(name);
      excludedRows[name] = exists
        ? Number(db.prepare(`SELECT count(*) AS n FROM "${name}"`).get()?.n)
        : 0;
    }
    const expected = await hashes(tables, read);
    const signature = createHash("sha256")
      .update(definition)
      .update("r2-images-v1")
      .update(JSON.stringify(expected))
      .digest("hex");
    const all = await run(objects);
    const auth = authObjects();
    const matching = (a: Row, b: Definition) =>
      a.name === b.name && a.type === b.type && a.sql === b.sql;
    const present = all.filter((a) => auth.some((b) => matching(a, b)));
    const current = all.filter((a) => !present.includes(a));
    let phase = "loading";
    if (!all.length) {
      if (images)
        for await (const _ of images.list())
          throw Error("destination bucket is not empty");
      check(action === "copy", "no verified destination");
      await run(
        "CREATE TABLE " +
          marker +
          " (id INTEGER PRIMARY KEY CHECK(id=1), digest TEXT NOT NULL, phase TEXT NOT NULL)",
      );
      await run(`INSERT INTO ${marker} VALUES(1,?,'loading')`, signature);
    } else {
      check(
        current.some((o) => o.name === marker),
        "destination is not empty",
      );
      const [state] = await run(
        "SELECT digest,phase FROM " + marker + " WHERE id=1",
      );
      check(
        state?.digest === signature,
        "different snapshot or interrupted initialization; use a fresh destination",
      );
      phase = String(state.phase);
      check(
        ["loading", "triggers", "verified"].includes(phase),
        "invalid import marker",
      );
    }
    check(
      current.every(
        (o) =>
          o.name === marker ||
          ddl.some(
            (def) =>
              def.name === o.name && def.type === o.type && def.sql === o.sql,
          ),
      ),
      "unexpected destination schema",
    );
    if (action !== "copy" || present.length)
      check(phase === "verified", "unverified destination");
    check(
      present.length === 0 ||
        action === "auth" ||
        present.length === auth.length,
      "incomplete sign-in schema",
    );
    for (const obj of present)
      if (obj.type === "table") {
        check(
          !(await run(`SELECT 1 FROM "${obj.name}" LIMIT 1`)).length,
          "new sign-in data; rollback unsafe",
        );
      }
    const install = async (triggers: boolean) => {
      for (const def of ddl)
        if (
          (def.type === "trigger") === triggers &&
          !current.some((o) => o.name === def.name && o.type === def.type)
        )
          await run(def.sql);
    };
    if (phase === "loading") {
      check(
        !current.some((o) => o.type === "trigger"),
        "unexpected trigger during load",
      );
      await install(false);
      for (const t of tables) await transfer(t, read, run, images);
      for (const t of tables)
        if (deferred.has(t.name)) await transfer(t, read, run, images, true);
      // Deleted records may leave the autoincrement high-water mark above max(id).
      const seq = await read(
        "SELECT name,CAST(seq AS TEXT) AS n FROM sqlite_sequence",
      );
      for (const { name, n } of seq) {
        check(
          tables.some((t) => t.name === name),
          "unknown autoincrement counter",
        );
        await run(
          `INSERT INTO sqlite_sequence(name,seq) SELECT '${name}',0 WHERE NOT EXISTS(SELECT 1 FROM sqlite_sequence WHERE name='${name}')`,
        );
        await run(
          `UPDATE sqlite_sequence SET seq=CAST(? AS INTEGER) WHERE name='${name}'`,
          String(n),
        );
      }
      await run(`UPDATE ${marker} SET phase='triggers' WHERE id=1`);
    }
    // Replay must not manufacture reviews, interactions or cached counts.
    if (phase !== "verified") await install(true);
    const installed = await run(objects);
    check(
      ddl.every((def) =>
        installed.some(
          (o) =>
            o.name === def.name && o.type === def.type && o.sql === def.sql,
        ),
      ),
      "destination schema mismatch",
    );
    check(
      !(await run("PRAGMA foreign_key_check")).length,
      "destination has broken references",
    );
    check(
      !(await run("SELECT 1 FROM push_subscriptions LIMIT 1")).length,
      "unexpected device permissions",
    );
    const keys = new Set<string>();
    const observed = await hashes(tables, run, { images, keys });
    if (images) {
      for await (const key of images.list())
        check(keys.delete(key), "unexpected private object; rollback unsafe");
      check(!keys.size, "missing private objects");
    }
    compare(expected, observed);
    if (phase !== "verified")
      await run(`UPDATE ${marker} SET phase='verified' WHERE id=1`);
    if (action === "auth") {
      for (const def of auth)
        if (!present.some((a) => matching(a, def))) await run(def.sql);
      const final = await run(objects);
      check(
        auth.every((b) => final.some((a) => matching(a, b))),
        "sign-in schema install failed",
      );
    }
    return {
      status: "verified",
      authInstalled: action === "auth" || present.length === auth.length,
      signature,
      imageCount,
      stripeVerified,
      replay: phase === "verified",
      excludedRows,
      source: expected,
      destination: observed,
    };
  } finally {
    db.close();
  }
}

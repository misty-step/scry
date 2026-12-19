import { URL, pathToFileURL } from "node:url";
// The snapshot supplies data only. Identifiers, SQL and trigger bodies come
// exclusively from the reviewed schema alongside this file.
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
    layout.exec(schema);
    const ddl = layout.prepare(objects).all() as Definition[];
    const tables = ddl
      .filter((o) => o.type === "table")
      .map(({ name }) => ({ name, columns: columns(layout, name) }));
    const allowed = new Set([...tables.map((t) => t.name), ...excluded]);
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
    return { ddl, tables: ordered };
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
function page(t: Table, last?: Row) {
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
    sql: `SELECT ${projection(t)} FROM "${t.name}" AS r ${where} ORDER BY ${tuple} LIMIT ${limit}`,
    arg,
    limit,
  };
}

async function scan(t: Table, q: Query, copy?: (rows: Row[]) => Promise<void>) {
  let last: Row | undefined,
    count = 0;
  const digest = createHash("sha256");
  digest.update(JSON.stringify(t.columns.map((c) => [c.name, c.type])) + "\n");
  if (!excluded.includes(t.name))
    for (;;) {
      const { sql, arg, limit } = page(t, last);
      const rows = await q(sql, arg);
      for (const row of rows) {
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

async function transfer(t: Table, read: Query, write: Query, links = false) {
  const link = deferred.get(t.name);
  const fields = t.columns.map((c) => '"' + c.name + '"');
  const values = t.columns.map((c, i) =>
    c.name === link ? "NULL" : decode(c, i),
  );
  const insert = `INSERT INTO "${t.name}" (${fields})
 SELECT ${values} FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`;
  const restore = `UPDATE "${t.name}" AS dest SET "${link}"=CAST(json_extract(j.value,'$[1]') AS INTEGER)
 FROM json_each(?) j WHERE dest.id=CAST(json_extract(j.value,'$[0]') AS INTEGER) AND dest."${link}" IS NULL`;
  await scan(t, read, async (rows) => {
    const data = links
      ? rows.filter((r) => r[link!] != null).map((r) => [r.id, r[link!]])
      : rows.map((r) => t.columns.map((c) => r[c.name]));
    if (data.length)
      await write(links ? restore : insert, JSON.stringify(data));
  });
}

async function hashes(tables: Table[], q: Query) {
  const totals: Manifest = {};
  for (const t of tables) totals[t.name] = await scan(t, q);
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

export async function migrate(file: string, run: Query) {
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
    const { ddl, tables } = plan(db);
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
      .update(schema)
      .update(JSON.stringify(expected))
      .digest("hex");
    const current = await run(objects);
    let phase = "loading";
    if (!current.length) {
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
      for (const t of tables) await transfer(t, read, run);
      for (const t of tables)
        if (deferred.has(t.name)) await transfer(t, read, run, true);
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
    const observed = await hashes(tables, run);
    compare(expected, observed);
    if (phase !== "verified")
      await run(`UPDATE ${marker} SET phase='verified' WHERE id=1`);
    return {
      status: "verified",
      signature,
      replay: phase === "verified",
      excludedRows,
      source: expected,
      destination: observed,
    };
  } finally {
    db.close();
  }
}

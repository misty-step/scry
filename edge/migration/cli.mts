import { getPlatformProxy } from "wrangler";
import { fileURLToPath, URL } from "node:url";
import { resolve } from "node:path";
import { migrate } from "./migrate.mts";

type Query = Parameters<typeof migrate>[1];

export async function local(path?: string) {
  const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({
    configPath: fileURLToPath(new URL("./local.json", import.meta.url)),
    remoteBindings: false,
    envFiles: [],
    persist: path ? { path: resolve(path) } : false,
  });
  const run: Query = async (sql, arg) => {
    const stmt = env.DB.prepare(sql);
    return (await (arg === undefined ? stmt : stmt.bind(arg)).all())
      .results as Awaited<ReturnType<Query>>;
  };
  return { run, dispose };
}

async function remote(id: string): Promise<Query> {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } =
    process.env;
  if (
    !account ||
    !token ||
    !/^[a-f0-9]{32}$/i.test(account) ||
    !/^[a-f0-9-]{36}$/i.test(id)
  )
    throw new Error("D1 target and credentials required");
  const url =
    "https://api.cloudflare.com/client/v4/accounts/" +
    account +
    "/d1/database/" +
    id;
  const headers = {
    Authorization: "Bearer " + token,
    "Content-Type": "application/json",
  };
  const db = await fetch(url, { headers, redirect: "error" });
  if (
    !db.ok ||
    !/^scry-import-[a-z0-9-]+$/.test(
      ((await db.json()) as { result?: { name: string } }).result?.name ?? "",
    )
  )
    throw new Error("requires a dedicated scry-import-* D1");
  return async (sql, arg) => {
    const res = await fetch(url + "/query", {
      method: "POST",
      headers,
      redirect: "error",
      body: JSON.stringify({ sql, params: arg === undefined ? [] : [arg] }),
    });
    if (!res.ok) throw new Error("D1 query failed: HTTP " + res.status);
    const data = (await res.json()) as {
      success: boolean;
      result: { success: boolean; results: Awaited<ReturnType<Query>> }[];
    };
    if (!data.success || data.result?.length !== 1 || !data.result[0].success)
      throw new Error("D1 statement rejected");
    return data.result[0].results;
  };
}

async function main() {
  const [snapshot, mode, target, ...extra] = process.argv.slice(2);
  if (
    !snapshot ||
    !target ||
    extra.length ||
    !["--local", "--remote"].includes(mode)
  )
    throw new Error(
      "usage: node migration/cli.mts SNAPSHOT (--local STATE_DIR | --remote D1_UUID)",
    );
  const db =
    mode === "--local"
      ? await local(target)
      : { run: await remote(target), dispose: async () => {} };
  try {
    const result = await migrate(snapshot, async (sql, arg) => {
      try {
        return await db.run(sql, arg);
      } catch {
        throw new Error("D1 rejected statement; import not verified");
      }
    });
    console.log(JSON.stringify(result));
  } finally {
    await db.dispose();
  }
}
if (import.meta.main)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });

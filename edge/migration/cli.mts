import { remoteImages } from "./remote-images.mts";
import { getPlatformProxy } from "wrangler";
import { fileURLToPath, URL } from "node:url";
import { resolve } from "node:path";
import { migrate, type Images } from "./migrate.mts";

type Query = Parameters<typeof migrate>[1];

export async function local(path?: string) {
  const { env, dispose } = await getPlatformProxy<{
    DB: D1Database;
    BUCKET: R2Bucket;
  }>({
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
  const images: Images = {
    async *list() {
      let cursor: string | undefined;
      do {
        const page: R2Objects = await env.BUCKET.list({ cursor });
        for (const item of page.objects) yield item.key;
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
    },
    read: async (key) => (await env.BUCKET.get(key))?.arrayBuffer() ?? null,
    put: async (key, data) => {
      if (
        !(await env.BUCKET.put(key, data, {
          onlyIf: { etagDoesNotMatch: "*" },
        }))
      )
        throw new Error("private R2 write conflict");
    },
  };
  return { run, dispose, images, env };
}

export async function remote(id: string, bucket: string) {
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
  const name = db.ok
    ? ((await db.json()) as { result?: { name: string } }).result?.name
    : undefined;
  if (!name || !/^scry-import-[a-z0-9-]+$/.test(name))
    throw new Error("requires a dedicated scry-import-* D1");
  const images = await remoteImages(account, token, name, bucket);
  const run: Query = async (sql, arg) => {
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
  return { run, images, dispose: async () => {} };
}

async function main() {
  const [snapshot, mode, target, ...extra] = process.argv.slice(2);
  if (!snapshot || mode !== "--local" || !target || extra.length)
    throw new Error(
      "use cli.mts SNAPSHOT --local STATE_DIR; remote copies require window.mts",
    );
  const db = await local(target);
  try {
    const result = await migrate(
      snapshot,
      async (sql, arg) => {
        try {
          return await db.run(sql, arg);
        } catch {
          throw new Error("D1 rejected statement; import not verified");
        }
      },
      db.images,
    );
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
